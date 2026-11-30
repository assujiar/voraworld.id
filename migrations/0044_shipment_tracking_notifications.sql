-- Durable notification intents, independent of broadcast. Existing POD events retain their original queue dedupe keys.
CREATE TABLE shipment_notification_intents (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_id bigint NOT NULL REFERENCES shipment_tracking_events(id),
 kind text NOT NULL CHECK(kind IN ('milestone','pod_customer','pod_admin')), recipient text NOT NULL DEFAULT '',
 dedupe_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), next_attempt_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz, attempts integer NOT NULL DEFAULT 0, last_error text NOT NULL DEFAULT ''
);
CREATE INDEX shipment_notification_pending ON shipment_notification_intents(next_attempt_at,id) WHERE completed_at IS NULL;
INSERT INTO email_templates(key,subject,html) VALUES('shipment_milestone',$v$VORA shipment $tracking_number: $shipment_status$v$,$v$<p>Shipment <strong>$tracking_number</strong>: $shipment_status.</p><p>$event_at WIB</p><p>Track your shipment: <a href="$tracking_url">Track &amp; Trace</a>.</p><p>VORA | Freight & Logistics</p>$v$) ON CONFLICT(key) DO NOTHING;
INSERT INTO email_rules(key,enabled) VALUES('shipment_milestone',false) ON CONFLICT(key) DO NOTHING;
ALTER TABLE shipment_statuses ADD COLUMN notify_consignee boolean NOT NULL DEFAULT true, ADD COLUMN notify_shipper boolean NOT NULL DEFAULT false, ADD COLUMN notify_customer boolean NOT NULL DEFAULT false;
CREATE FUNCTION shipment_save_recipients(p_actor integer,p_code text,p_consignee boolean,p_shipper boolean,p_customer boolean) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 UPDATE shipment_statuses SET notify_consignee=p_consignee,notify_shipper=p_shipper,notify_customer=p_customer WHERE code=p_code AND code<>'DELIVERED';
 IF FOUND THEN PERFORM vr_audit(p_actor,'tracking-recipients','delivery',NULL,p_code||' consignee='||p_consignee||' shipper='||p_shipper||' customer='||p_customer); END IF;
END $$;
-- New event only; historical events already inserted in 0043 are never emailed by this migration.
CREATE FUNCTION shipment_notification_event() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE d deliveries%ROWTYPE; s shipment_statuses%ROWTYPE; recipient_email text;
BEGIN
 SELECT * INTO d FROM deliveries WHERE id=NEW.delivery_id;
 IF NEW.source='pod' AND NEW.proof_id IS NOT NULL THEN
  IF d.consignee_email<>'' AND EXISTS(SELECT 1 FROM email_rules WHERE key='delivery_received_customer' AND enabled) THEN
   INSERT INTO shipment_notification_intents(event_id,kind,recipient,dedupe_key) VALUES(NEW.id,'pod_customer',d.consignee_email,'delivery-received-customer-'||NEW.proof_id) ON CONFLICT DO NOTHING;
  END IF;
  IF EXISTS(SELECT 1 FROM email_rules WHERE key='delivery_received_admin' AND enabled) THEN
   INSERT INTO shipment_notification_intents(event_id,kind,dedupe_key) VALUES(NEW.id,'pod_admin','delivery-received-admin-'||NEW.proof_id) ON CONFLICT DO NOTHING;
  END IF;
 ELSIF NEW.notify_requested AND NEW.public_visible AND d.tracking_visible AND EXISTS(SELECT 1 FROM settings WHERE key='shipment_tracking_enabled' AND value='true') THEN
  SELECT * INTO s FROM shipment_statuses WHERE code=NEW.status_code;
  IF s.notify AND EXISTS(SELECT 1 FROM email_rules WHERE key='shipment_milestone' AND enabled) THEN
   -- Consignee, shipper and customer email addresses are selected only from the canonical delivery/customer record.
   -- Default is consignee; the status master controls the configured recipient role(s).
   FOR recipient_email IN SELECT DISTINCT lower(btrim(x)) FROM unnest(ARRAY[
     CASE WHEN s.notify_consignee THEN d.consignee_email END,
     CASE WHEN s.notify_shipper THEN d.shipper_email END,
     CASE WHEN s.notify_customer THEN (SELECT email FROM customers WHERE id=d.customer_id) END]) x WHERE btrim(coalesce(x,''))<>'' LOOP
    INSERT INTO shipment_notification_intents(event_id,kind,recipient,dedupe_key) VALUES(NEW.id,'milestone',recipient_email,'shipment-event-'||NEW.id||'-'||md5(recipient_email)) ON CONFLICT DO NOTHING;
   END LOOP;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER shipment_notification_event AFTER INSERT ON shipment_tracking_events FOR EACH ROW EXECUTE FUNCTION shipment_notification_event();
-- Stop waiting messages when their event becomes invalid. A message already accepted by SMTP cannot be recalled.
CREATE FUNCTION shipment_cancel_notification() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.invalidated_at IS NOT NULL AND OLD.invalidated_at IS NULL THEN
  UPDATE shipment_notification_intents SET completed_at=now(),last_error='Event invalidated' WHERE event_id=NEW.id AND completed_at IS NULL;
  UPDATE email_jobs SET status='failed',error='Tracking event invalidated; do not retry' WHERE status IN ('queued','retry') AND dedupe_key IN (SELECT dedupe_key FROM shipment_notification_intents WHERE event_id=NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER shipment_cancel_notification AFTER UPDATE OF invalidated_at ON shipment_tracking_events FOR EACH ROW EXECUTE FUNCTION shipment_cancel_notification();
-- Concurrent workers claim intents with a short lease. Queue insert uses the existing unique dedupe_key.
CREATE FUNCTION shipment_claim_notifications(p_limit integer) RETURNS SETOF shipment_notification_intents LANGUAGE sql SET search_path=public,pg_temp AS $$
 UPDATE shipment_notification_intents SET next_attempt_at=now()+interval '5 minutes',attempts=attempts+1
 WHERE id IN (SELECT id FROM shipment_notification_intents WHERE completed_at IS NULL AND next_attempt_at<=now() ORDER BY id LIMIT least(greatest(p_limit,1),30) FOR UPDATE SKIP LOCKED) RETURNING *
$$;
-- Also protect against manual retry of a superseded event and late enqueue racing with rejection.
CREATE FUNCTION shipment_mail_is_valid(p_dedupe text) RETURNS boolean LANGUAGE sql SET search_path=public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM shipment_notification_intents n JOIN shipment_tracking_events e ON e.id=n.event_id JOIN deliveries d ON d.id=e.delivery_id
 WHERE n.dedupe_key=p_dedupe AND (e.invalidated_at IS NOT NULL OR (n.kind='milestone' AND (NOT d.tracking_visible OR NOT e.public_visible))))
 AND NOT EXISTS(SELECT 1 FROM delivery_proofs p WHERE p.status='rejected' AND (p_dedupe='delivery-received-customer-'||p.id OR p_dedupe='delivery-received-admin-'||p.id OR p_dedupe LIKE 'delivery-resend-'||p.id||'-%'))
$$;
ALTER TABLE shipment_notification_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shipment_notification_intents FROM PUBLIC,anon,authenticated;
GRANT ALL ON shipment_notification_intents TO service_role;
GRANT USAGE,SELECT ON SEQUENCE shipment_notification_intents_id_seq TO service_role;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('shipment_notification_event','shipment_cancel_notification','shipment_claim_notifications','shipment_mail_is_valid','shipment_save_recipients') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.sig); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.sig);
 END LOOP;
END $$;
