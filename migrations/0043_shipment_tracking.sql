-- Shipment tracking extends the existing Delivery Note. Existing numbers and tokens are immutable.
ALTER TABLE deliveries ADD COLUMN commodity text NOT NULL DEFAULT '', ADD COLUMN service_type text NOT NULL DEFAULT '',
  ADD COLUMN transport_mode text NOT NULL DEFAULT '', ADD COLUMN etd timestamptz, ADD COLUMN eta timestamptz,
  ADD COLUMN tracking_visible boolean NOT NULL DEFAULT false, ADD COLUMN public_origin text NOT NULL DEFAULT '', ADD COLUMN public_destination text NOT NULL DEFAULT '';
-- Existing notes are private until reviewed. New notes become eligible when issued (never while draft).
ALTER TABLE deliveries ALTER COLUMN tracking_visible SET DEFAULT true;
INSERT INTO settings(key,value) VALUES('shipment_tracking_enabled','false'),('shipment_numbering_opaque','false') ON CONFLICT(key) DO NOTHING;
CREATE TABLE shipment_statuses (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_]{1,39}$'), label_en text NOT NULL, label_id text NOT NULL,
  category text NOT NULL CHECK (category IN ('registered','pickup','transit','delivery','exception','terminal')),
  position integer NOT NULL DEFAULT 0, active boolean NOT NULL DEFAULT true, system_only boolean NOT NULL DEFAULT false,
  public_default boolean NOT NULL DEFAULT true, notify boolean NOT NULL DEFAULT false, color text NOT NULL DEFAULT '#64717C' CHECK(color ~ '^#[0-9A-Fa-f]{6}$'), public_remarks_en text NOT NULL DEFAULT '', public_remarks_id text NOT NULL DEFAULT ''
);
INSERT INTO shipment_statuses(code,label_en,label_id,category,position,system_only) VALUES
 ('REGISTERED','Shipment registered','Pengiriman terdaftar','registered',10,true),
 ('AWAITING_PICKUP','Awaiting pickup','Menunggu penjemputan','pickup',20,false),
 ('PICKED_UP','Picked up','Barang dijemput','pickup',30,false),
 ('DEPARTED','Departed','Barang diberangkatkan','transit',40,false),
 ('IN_TRANSIT','In transit','Dalam perjalanan','transit',50,false),
 ('ARRIVED_HUB','Arrived at hub','Tiba di hub','transit',60,false),
 ('CUSTOMS_CLEARANCE','Customs clearance','Proses kepabeanan','transit',70,false),
 ('CUSTOMS_CLEARED','Customs cleared','Kepabeanan selesai','transit',80,false),
 ('ARRIVED_DESTINATION','Arrived at destination','Tiba di tujuan','transit',90,false),
 ('OUT_FOR_DELIVERY','Out for delivery','Menuju penerima','delivery',100,false),
 ('DELIVERED','Delivered','Barang diterima','terminal',110,true),
 ('DELAYED','Shipment delayed','Pengiriman tertunda','exception',120,false),
 ('ATTEMPT_FAILED','Delivery attempt failed','Pengantaran belum berhasil','exception',130,false),
 ('ON_HOLD','On hold','Pengiriman tertahan','exception',140,false),
 ('CANCELLED','Cancelled','Pengiriman dibatalkan','terminal',150,true);
UPDATE shipment_statuses SET color=CASE category WHEN 'terminal' THEN '#287A52' WHEN 'exception' THEN '#B43E31' WHEN 'transit' THEN '#356B99' ELSE '#64717C' END;
UPDATE shipment_statuses SET color='#B43E31' WHERE code='CANCELLED';
CREATE TABLE shipment_tracking_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, delivery_id integer NOT NULL REFERENCES deliveries(id),
  status_code text NOT NULL REFERENCES shipment_statuses(code), event_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
  location text NOT NULL DEFAULT '', public_remarks text NOT NULL DEFAULT '', public_remarks_en text NOT NULL DEFAULT '', public_remarks_id text NOT NULL DEFAULT '', internal_remarks text NOT NULL DEFAULT '',
  public_visible boolean NOT NULL DEFAULT false, notify_requested boolean NOT NULL DEFAULT false, actor_id integer REFERENCES users(id),
  source text NOT NULL CHECK(source IN ('system','pod','manual','import','historical')), event_key text NOT NULL UNIQUE,
  proof_id integer REFERENCES delivery_proofs(id), supersedes_id bigint REFERENCES shipment_tracking_events(id),
  invalidated_at timestamptz, invalidated_by integer REFERENCES users(id), invalidation_reason text,
  CHECK (length(location)<=120 AND length(public_remarks)<=500 AND length(internal_remarks)<=2000)
);
CREATE INDEX shipment_events_timeline ON shipment_tracking_events(delivery_id,event_at DESC,id DESC) WHERE invalidated_at IS NULL;
CREATE INDEX shipment_events_proof ON shipment_tracking_events(proof_id) WHERE proof_id IS NOT NULL;
CREATE TABLE shipment_tracking_evidence (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_id bigint NOT NULL REFERENCES shipment_tracking_events(id),
 storage_key text NOT NULL UNIQUE, sha256 text NOT NULL, content_type text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shipment_import_batches (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, digest text NOT NULL UNIQUE, actor_id integer REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), row_count integer NOT NULL
);
-- 80 random bits: UUID v4's first 48 and last 32 bits are not version/variant bits. Encode in Crockford Base32.
CREATE FUNCTION shipment_next_number() RETURNS text LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; h text; bits bit(80); candidate text; i integer; attempt integer;
BEGIN
 FOR attempt IN 1..20 LOOP
  h := replace(gen_random_uuid()::text,'-','');
  bits := (('x'||substr(h,1,12)||right(h,8))::bit(80));
  candidate := 'DLV-VORA-';
  FOR i IN 0..15 LOOP candidate := candidate||substr(alphabet, substring(bits from i*5+1 for 5)::integer+1,1); END LOOP;
  PERFORM pg_advisory_xact_lock(hashtextextended(candidate,0));
  IF NOT EXISTS(SELECT 1 FROM deliveries WHERE number=candidate) THEN RETURN candidate; END IF;
 END LOOP;
 RAISE EXCEPTION 'Could not allocate delivery number';
END $$;
-- Use the existing creation function below; all commercial validations are unchanged.
CREATE OR REPLACE FUNCTION delivery_create(p_actor integer, p jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
DECLARE v_customer integer := nullif(p->>'customer_id', '')::integer; v_quotation integer := nullif(p->>'quotation_id', '')::integer; v_q quotations%ROWTYPE; v_number text; v_id integer;
BEGIN
  IF v_customer IS NULL THEN PERFORM vr_fail(422, 'Select the customer'); END IF;
  PERFORM 1 FROM customers WHERE id = v_customer;
  IF NOT FOUND THEN PERFORM vr_fail(422, 'Select an existing customer'); END IF;
  IF v_quotation IS NULL THEN PERFORM vr_fail(422, 'Select one of the customer''s validated quotations'); END IF;
  SELECT * INTO v_q FROM quotations WHERE id = v_quotation FOR SHARE;
  IF NOT FOUND OR v_q.customer_id IS DISTINCT FROM v_customer THEN PERFORM vr_fail(422, 'The quotation does not belong to this customer'); END IF;
  IF v_q.status <> 'validated' THEN PERFORM vr_fail(409, 'Delivery notes can only be made for a validated quotation'); END IF;
  IF length(btrim(coalesce(p->>'shipper_name', ''))) = 0 OR length(btrim(coalesce(p->>'shipper_address', ''))) = 0 THEN PERFORM vr_fail(422, 'Write the shipper''s name and full address'); END IF;
  IF length(btrim(coalesce(p->>'consignee_name', ''))) = 0 OR length(btrim(coalesce(p->>'consignee_address', ''))) = 0 THEN PERFORM vr_fail(422, 'Write the consignee''s name and full address'); END IF;
  IF jsonb_typeof(p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'items') = 0 THEN PERFORM vr_fail(422, 'Add at least one item'); END IF;
  v_number := CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='shipment_numbering_opaque' AND value='true') THEN shipment_next_number() ELSE vr_next_number('DLV', vr_public_code('customers', v_customer), p->>'delivery_date') END;
  INSERT INTO deliveries (number, status, customer_id, quotation_id,
      shipper_name, shipper_address, shipper_contact, shipper_phone, shipper_email,
      consignee_name, consignee_address, consignee_contact, consignee_phone, consignee_email, origin, destination,
      shipment_reference, po_number, carrier, vehicle, vehicle_plate, driver_name, driver_phone, delivery_date, notes, capture_token, view_token, created_by)
    VALUES (v_number, 'draft', v_customer, v_quotation,
      p->>'shipper_name', p->>'shipper_address', coalesce(p->>'shipper_contact', ''), coalesce(p->>'shipper_phone', ''), coalesce(p->>'shipper_email', ''),
      p->>'consignee_name', p->>'consignee_address', p->>'consignee_contact', p->>'consignee_phone', p->>'consignee_email', p->>'origin', p->>'destination',
      p->>'shipment_reference', p->>'po_number', p->>'carrier', p->>'vehicle', p->>'vehicle_plate', p->>'driver_name', p->>'driver_phone', p->>'delivery_date', p->>'notes',
      p->>'capture_token', p->>'view_token', p_actor)
    RETURNING id INTO v_id;
  INSERT INTO delivery_items (delivery_id, position, description, quantity, unit, remarks)
    SELECT v_id, (t.ord - 1)::integer, t.x->>'description', t.x->>'quantity', t.x->>'unit', t.x->>'remarks' FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS t(x, ord);
  PERFORM vr_audit(p_actor, 'create', 'delivery', v_id, v_number || ' for quotation ' || v_q.number);
  RETURN v_id;
END
$fn$;

-- Backfill without inventing transit history or triggering email. Historical visibility remains false.
INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,public_visible,source,event_key)
 SELECT id,'REGISTERED',issued_at,true,'historical','registered:'||id FROM deliveries WHERE issued_at IS NOT NULL;
INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,public_visible,source,event_key,proof_id)
 SELECT d.id,'DELIVERED',p.server_time,true,'historical','pod:'||p.id,p.id FROM deliveries d JOIN delivery_proofs p ON p.delivery_id=d.id AND p.status='submitted' WHERE d.status='delivered';
INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,public_visible,source,event_key)
 SELECT id,'CANCELLED',updated_at,true,'historical','cancelled:'||id FROM deliveries WHERE status='void' AND issued_at IS NOT NULL;
CREATE FUNCTION shipment_sync_delivery() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE proof delivery_proofs%ROWTYPE;
BEGIN
 IF NEW.status=OLD.status THEN RETURN NEW; END IF;
 IF NEW.status='issued' AND OLD.status='draft' THEN
  INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,public_visible,notify_requested,source,event_key)
   VALUES(NEW.id,'REGISTERED',NEW.issued_at,true,true,'system','registered:'||NEW.id) ON CONFLICT(event_key) DO NOTHING;
 ELSIF NEW.status='delivered' THEN
  SELECT * INTO STRICT proof FROM delivery_proofs WHERE delivery_id=NEW.id AND status='submitted';
  INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,public_visible,source,event_key,proof_id)
   VALUES(NEW.id,'DELIVERED',proof.server_time,true,'pod','pod:'||proof.id,proof.id) ON CONFLICT(event_key) DO NOTHING;
 ELSIF NEW.status='issued' AND OLD.status='delivered' THEN
  UPDATE shipment_tracking_events e SET invalidated_at=now(),invalidated_by=p.rejected_by,invalidation_reason='POD rejected: '||p.reject_reason
   FROM delivery_proofs p WHERE e.delivery_id=NEW.id AND e.proof_id=p.id AND p.status='rejected' AND e.invalidated_at IS NULL;
 ELSIF NEW.status='void' AND NEW.issued_at IS NOT NULL THEN
  INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,public_visible,notify_requested,source,event_key)
   VALUES(NEW.id,'CANCELLED',NEW.updated_at,true,true,'system','cancelled:'||NEW.id) ON CONFLICT(event_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER shipment_sync_delivery AFTER UPDATE OF status ON deliveries FOR EACH ROW EXECUTE FUNCTION shipment_sync_delivery();
CREATE FUNCTION shipment_assert_public_text(p_value text) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF coalesce(p_value,'') ~* '([[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}|https?://|[0-9][0-9 ()+.-]{8,}[0-9])' THEN PERFORM vr_fail(422,'Public text appears to contain contact details or a private URL'); END IF;
END $$;
CREATE FUNCTION shipment_metadata(p_actor integer,p_id integer,p jsonb) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE d deliveries%ROWTYPE; v_etd timestamptz := nullif(p->>'etd','')::timestamptz; v_eta timestamptz := nullif(p->>'eta','')::timestamptz;
BEGIN
 SELECT * INTO d FROM deliveries WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN PERFORM vr_fail(404,'Delivery not found'); END IF;
 IF NOT (p?'etd') THEN v_etd:=d.etd; END IF; IF NOT (p?'eta') THEN v_eta:=d.eta; END IF;
 IF v_etd IS NOT NULL AND v_eta IS NOT NULL AND v_eta<v_etd THEN PERFORM vr_fail(422,'ETA cannot precede ETD'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(p) WHERE key IN ('commodity','service_type','transport_mode','public_origin','public_destination') AND length(value)>120) THEN PERFORM vr_fail(422,'Metadata is too long'); END IF;
 PERFORM shipment_assert_public_text(p->>'public_origin'); PERFORM shipment_assert_public_text(p->>'public_destination');
 UPDATE deliveries SET commodity=coalesce(p->>'commodity',commodity),service_type=coalesce(p->>'service_type',service_type),transport_mode=coalesce(p->>'transport_mode',transport_mode),
  etd=CASE WHEN p?'etd' THEN v_etd ELSE etd END,eta=CASE WHEN p?'eta' THEN v_eta ELSE eta END,tracking_visible=coalesce((p->>'tracking_visible')::boolean,tracking_visible),
  public_origin=coalesce(p->>'public_origin',public_origin),public_destination=coalesce(p->>'public_destination',public_destination) WHERE id=p_id;
 INSERT INTO audit_logs(actor_id,verb,object_type,object_id,summary) VALUES(p_actor,'tracking-metadata','delivery',p_id,d.number||' prior='||jsonb_build_object('commodity',d.commodity,'service_type',d.service_type,'transport_mode',d.transport_mode,'etd',d.etd,'eta',d.eta,'tracking_visible',d.tracking_visible,'public_origin',d.public_origin,'public_destination',d.public_destination)::text||' new='||p::text);
END $$;
CREATE FUNCTION shipment_add_event(p_actor integer,p_id integer,p jsonb) RETURNS bigint LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE d deliveries%ROWTYPE; s shipment_statuses%ROWTYPE; e shipment_tracking_events%ROWTYPE; v_at timestamptz := (p->>'event_at')::timestamptz; v_id bigint; v_key text := p->>'event_key'; v_old bigint := nullif(p->>'supersedes_id','')::bigint;
BEGIN
 SELECT * INTO d FROM deliveries WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN PERFORM vr_fail(404,'Delivery not found'); END IF;
 IF v_key IS NULL OR length(v_key)>180 OR v_key !~ '^(manual|import):[a-zA-Z0-9:-]+$' THEN PERFORM vr_fail(422,'Invalid event key'); END IF;
 SELECT * INTO e FROM shipment_tracking_events WHERE event_key=v_key;
 IF FOUND THEN IF e.delivery_id<>p_id THEN PERFORM vr_fail(409,'Event key conflict'); END IF; RETURN e.id; END IF;
 IF d.status<>'issued' AND NOT (v_old IS NOT NULL AND d.status IN ('delivered','void')) THEN PERFORM vr_fail(409,'Only an issued shipment can receive a new manual milestone'); END IF;
 SELECT * INTO s FROM shipment_statuses WHERE code=p->>'status_code' AND active AND NOT system_only;
 IF NOT FOUND THEN PERFORM vr_fail(422,'Select an active manual status'); END IF;
 IF v_at IS NULL OR v_at>now()+interval '5 minutes' OR (d.status='delivered' AND v_at>d.delivered_at) OR (d.status='void' AND v_at>d.updated_at) THEN PERFORM vr_fail(422,'Invalid event time'); END IF;
 IF coalesce((p->>'public_visible')::boolean,s.public_default) THEN PERFORM shipment_assert_public_text(p->>'location'); PERFORM shipment_assert_public_text(p->>'public_remarks'); END IF;
 IF v_old IS NOT NULL THEN
  SELECT * INTO e FROM shipment_tracking_events WHERE id=v_old AND delivery_id=p_id AND invalidated_at IS NULL AND source IN ('manual','import') FOR UPDATE;
  IF NOT FOUND OR length(btrim(coalesce(p->>'reason','')))<5 THEN PERFORM vr_fail(422,'A valid milestone and correction reason are required'); END IF;
  UPDATE shipment_tracking_events SET invalidated_at=now(),invalidated_by=p_actor,invalidation_reason=left(p->>'reason',500) WHERE id=v_old;
 END IF;
 INSERT INTO shipment_tracking_events(delivery_id,status_code,event_at,location,public_remarks,public_remarks_en,public_remarks_id,internal_remarks,public_visible,notify_requested,actor_id,source,event_key,supersedes_id)
 VALUES(p_id,s.code,v_at,coalesce(p->>'location',''),coalesce(p->>'public_remarks',''),s.public_remarks_en,s.public_remarks_id,coalesce(p->>'internal_remarks',''),coalesce((p->>'public_visible')::boolean,s.public_default),(d.status='issued' AND coalesce((p->>'notify_requested')::boolean,false)),p_actor,split_part(v_key,':',1),v_key,v_old) RETURNING id INTO v_id;
 IF p?'evidence' THEN
  INSERT INTO shipment_tracking_evidence(event_id,storage_key,sha256,content_type) VALUES(v_id,p->'evidence'->>'key',p->'evidence'->>'sha256',p->'evidence'->>'content_type');
 END IF;
 PERFORM vr_audit(p_actor,CASE WHEN v_old IS NULL THEN 'tracking-event' ELSE 'tracking-correction' END,'delivery',p_id,d.number||' event '||v_id||' '||s.code);
 RETURN v_id;
END $$;
CREATE FUNCTION shipment_save_status(p_actor integer,p jsonb) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE old shipment_statuses%ROWTYPE; c text := p->>'code';
BEGIN
 SELECT * INTO old FROM shipment_statuses WHERE code=c FOR UPDATE;
 IF c IS NULL OR c !~ '^[A-Z][A-Z0-9_]{1,39}$' OR length(btrim(coalesce(p->>'label_en',''))) NOT BETWEEN 1 AND 100 OR length(btrim(coalesce(p->>'label_id',''))) NOT BETWEEN 1 AND 100 THEN PERFORM vr_fail(422,'Invalid status code or label'); END IF;
 IF NOT coalesce(old.system_only,false) AND p->>'category' NOT IN ('registered','pickup','transit','delivery','exception') THEN PERFORM vr_fail(422,'Invalid manual category'); END IF;
 PERFORM shipment_assert_public_text(p->>'label_en'); PERFORM shipment_assert_public_text(p->>'label_id'); PERFORM shipment_assert_public_text(p->>'public_remarks_en'); PERFORM shipment_assert_public_text(p->>'public_remarks_id');
 INSERT INTO shipment_statuses(code,label_en,label_id,category,position,active,system_only,public_default,notify,color,public_remarks_en,public_remarks_id)
 VALUES(c,p->>'label_en',p->>'label_id',CASE WHEN old.system_only THEN old.category ELSE p->>'category' END,(p->>'position')::integer,CASE WHEN old.system_only THEN true ELSE (p->>'active')::boolean END,coalesce(old.system_only,false),CASE WHEN old.system_only THEN true ELSE (p->>'public_default')::boolean END,CASE WHEN c='DELIVERED' THEN false ELSE (p->>'notify')::boolean END,coalesce(nullif(p->>'color',''),old.color,'#64717C'),left(coalesce(p->>'public_remarks_en',''),500),left(coalesce(p->>'public_remarks_id',''),500))
 ON CONFLICT(code) DO UPDATE SET label_en=excluded.label_en,label_id=excluded.label_id,category=excluded.category,position=excluded.position,active=excluded.active,public_default=excluded.public_default,notify=excluded.notify,color=excluded.color,public_remarks_en=excluded.public_remarks_en,public_remarks_id=excluded.public_remarks_id;
 INSERT INTO audit_logs(actor_id,verb,object_type,object_id,summary) VALUES(p_actor,'tracking-status-config','delivery',NULL,c||' prior='||coalesce(to_jsonb(old)::text,'')||' new='||p::text);
END $$;
CREATE FUNCTION shipment_import(p_actor integer,p_digest text,p_rows jsonb) RETURNS integer LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r jsonb; d_id integer; n integer := jsonb_array_length(p_rows); b_id bigint;
BEGIN
 IF n IS NULL OR n NOT BETWEEN 1 AND 200 THEN PERFORM vr_fail(422,'Import must contain 1 to 200 rows'); END IF;
 INSERT INTO shipment_import_batches(digest,actor_id,row_count) VALUES(p_digest,p_actor,n) ON CONFLICT(digest) DO NOTHING RETURNING id INTO b_id;
 IF b_id IS NULL THEN RETURN 0; END IF;
 -- Deterministic lock order prevents overlapping batch deadlocks.
 PERFORM d.id FROM deliveries d WHERE d.number IN (SELECT x->>'number' FROM jsonb_array_elements(p_rows) x) ORDER BY d.id FOR UPDATE;
 FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  SELECT id INTO d_id FROM deliveries WHERE number=r->>'number';
  IF NOT FOUND THEN PERFORM vr_fail(422,'Unknown tracking number: '||coalesce(r->>'number','')); END IF;
  IF EXISTS(SELECT 1 FROM shipment_tracking_events WHERE event_key=r->>'event_key' AND delivery_id=d_id) THEN CONTINUE; END IF;
  IF r?'metadata' THEN PERFORM shipment_metadata(p_actor,d_id,r->'metadata'); END IF;
  PERFORM shipment_add_event(p_actor,d_id,r);
 END LOOP;
 RETURN n;
END $$;
-- Internal projection; the public RPC will never return this view's private columns.
CREATE VIEW shipment_tracking_overview WITH (security_invoker=true) AS
 SELECT d.id,d.number,d.status,d.customer_id,d.origin,d.destination,d.shipment_reference,d.consignee_name,d.created_at,d.delivered_at,d.eta,d.etd,d.service_type,d.transport_mode,d.commodity,d.tracking_visible,
   e.status_code AS tracking_status,e.event_at AS last_event_at,s.category AS tracking_category
 FROM deliveries d LEFT JOIN LATERAL (SELECT status_code,event_at FROM shipment_tracking_events WHERE delivery_id=d.id AND invalidated_at IS NULL ORDER BY CASE WHEN status_code IN ('DELIVERED','CANCELLED') THEN 1 ELSE 0 END DESC,event_at DESC,id DESC LIMIT 1) e ON true
 LEFT JOIN shipment_statuses s ON s.code=e.status_code;
CREATE INDEX shipments_eta ON deliveries(eta) WHERE status='issued';
DO $$ DECLARE t text; f record; BEGIN
 FOREACH t IN ARRAY ARRAY['shipment_statuses','shipment_tracking_events','shipment_tracking_evidence','shipment_import_batches'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,anon,authenticated',t); EXECUTE format('GRANT ALL ON %I TO service_role',t);
 END LOOP;
 REVOKE ALL ON shipment_tracking_overview FROM PUBLIC,anon,authenticated; GRANT SELECT ON shipment_tracking_overview TO service_role;
 GRANT USAGE,SELECT ON SEQUENCE shipment_tracking_events_id_seq,shipment_tracking_evidence_id_seq,shipment_import_batches_id_seq TO service_role;
 FOR f IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('shipment_next_number','shipment_assert_public_text','shipment_sync_delivery','shipment_metadata','shipment_add_event','shipment_save_status','shipment_import') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.sig); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.sig);
 END LOOP;
END $$;
