-- Rolling windows with a transaction lock per hashed IP. No raw IP or tracking number is retained here.
CREATE TABLE shipment_tracking_rate_limits (
 ip_hash text PRIMARY KEY CHECK(length(ip_hash)=64), attempts timestamptz[] NOT NULL DEFAULT '{}', blocked_until timestamptz, touched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shipment_rate_cleanup ON shipment_tracking_rate_limits(touched_at);
CREATE FUNCTION shipment_public_lookup(p_ip_hash text,p_number text) RETURNS jsonb LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE lim shipment_tracking_rate_limits%ROWTYPE; ts timestamptz:=clock_timestamp(); d deliveries%ROWTYPE; history jsonb; current_event jsonb;
BEGIN
 INSERT INTO shipment_tracking_rate_limits(ip_hash) VALUES(p_ip_hash) ON CONFLICT DO NOTHING;
 SELECT * INTO lim FROM shipment_tracking_rate_limits WHERE ip_hash=p_ip_hash FOR UPDATE;
 ts:=clock_timestamp();
 IF lim.blocked_until>ts THEN RETURN jsonb_build_object('limited',true); END IF;
 SELECT coalesce(array_agg(a),'{}') INTO lim.attempts FROM unnest(lim.attempts) a WHERE a>ts-interval '1 day';
 IF cardinality(lim.attempts)>=200 OR (SELECT count(*) FROM unnest(lim.attempts) a WHERE a>ts-interval '1 hour')>=60 OR (SELECT count(*) FROM unnest(lim.attempts) a WHERE a>ts-interval '1 minute')>=10 THEN
  UPDATE shipment_tracking_rate_limits SET attempts=lim.attempts,blocked_until=ts+interval '15 minutes',touched_at=ts WHERE ip_hash=p_ip_hash;
  RETURN jsonb_build_object('limited',true);
 END IF;
 UPDATE shipment_tracking_rate_limits SET attempts=array_append(lim.attempts,ts),blocked_until=NULL,touched_at=ts WHERE ip_hash=p_ip_hash;
 -- Occasional bounded housekeeping, including never-returning IPs.
 IF random()<0.01 THEN DELETE FROM shipment_tracking_rate_limits WHERE ip_hash IN (SELECT ip_hash FROM shipment_tracking_rate_limits WHERE touched_at<ts-interval '2 days' LIMIT 200 FOR UPDATE SKIP LOCKED); END IF;
 IF NOT EXISTS(SELECT 1 FROM settings WHERE key='shipment_tracking_enabled' AND value='true') THEN RETURN jsonb_build_object('disabled',true); END IF;
 SELECT * INTO d FROM deliveries WHERE number=p_number AND tracking_visible AND issued_at IS NOT NULL AND status IN ('issued','delivered','void');
 IF NOT FOUND THEN RETURN jsonb_build_object('shipment',NULL); END IF;
 SELECT coalesce(jsonb_agg(x.info ORDER BY x.priority DESC,x.event_at DESC,x.id DESC),'[]') INTO history FROM (
  SELECT e.id,e.event_at,CASE WHEN e.status_code IN ('DELIVERED','CANCELLED') THEN 1 ELSE 0 END priority,
    jsonb_build_object('code',e.status_code,'label_en',s.label_en,'label_id',s.label_id,'at',e.event_at,'location',e.location,'remarks',e.public_remarks,
     'remarks_en',e.public_remarks_en,'remarks_id',e.public_remarks_id) info
  FROM shipment_tracking_events e JOIN shipment_statuses s ON s.code=e.status_code
  WHERE e.delivery_id=d.id AND e.public_visible AND e.invalidated_at IS NULL AND (e.status_code<>'DELIVERED' OR d.status='delivered')
  ORDER BY priority DESC,e.event_at DESC,e.id DESC LIMIT 500
 ) x;
 current_event:=history->0;
 RETURN jsonb_build_object('shipment',jsonb_build_object('number',d.number,'status',current_event,'origin',d.public_origin,'destination',d.public_destination,'eta',d.eta,'delivered_at',d.delivered_at,'events',history));
END $$;
ALTER TABLE shipment_tracking_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shipment_tracking_rate_limits FROM PUBLIC,anon,authenticated;
GRANT ALL ON shipment_tracking_rate_limits TO service_role;
REVOKE ALL ON FUNCTION shipment_public_lookup(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION shipment_public_lookup(text,text) TO service_role;
-- Do not replace customized navigation or seed only one visible item on a database using default navigation.
INSERT INTO navigation_items(label,href,position,location,visible)
 SELECT 'Track & Trace','/track',coalesce((SELECT max(position) FROM navigation_items WHERE location='header'),0)+1,'header',false
 WHERE EXISTS(SELECT 1 FROM navigation_items WHERE location='header' AND visible) AND NOT EXISTS(SELECT 1 FROM navigation_items WHERE href='/track' AND location='header');
CREATE FUNCTION shipment_dashboard(p_from timestamptz,p_to timestamptz,p_customer integer,p_service text,p_mode text,p_status text,p_stale_hours integer) RETURNS jsonb LANGUAGE sql SET search_path=public,pg_temp AS $$
 WITH x AS (SELECT * FROM shipment_tracking_overview WHERE (p_customer IS NULL OR customer_id=p_customer) AND (p_service='' OR service_type=p_service) AND (p_mode='' OR transport_mode=p_mode) AND (p_status='' OR tracking_status=p_status))
 SELECT jsonb_build_object('active',count(*) FILTER(WHERE status='issued'),'transit',count(*) FILTER(WHERE status='issued' AND tracking_category='transit'),'out_for_delivery',count(*) FILTER(WHERE status='issued' AND tracking_status='OUT_FOR_DELIVERY'),
 'delivered',count(*) FILTER(WHERE status='delivered' AND delivered_at>=p_from AND delivered_at<p_to),'overdue',count(*) FILTER(WHERE status='issued' AND eta<now()),
 'on_time',count(*) FILTER(WHERE status='delivered' AND delivered_at>=p_from AND delivered_at<p_to AND delivered_at<=eta),'with_eta',count(*) FILTER(WHERE status='delivered' AND delivered_at>=p_from AND delivered_at<p_to AND eta IS NOT NULL),
 'exceptions',count(*) FILTER(WHERE status='issued' AND tracking_category='exception'),'stale',count(*) FILTER(WHERE status='issued' AND coalesce(last_event_at,created_at)<now()-make_interval(hours=>least(greatest(p_stale_hours,1),720)))) FROM x
$$;
REVOKE ALL ON FUNCTION shipment_dashboard(timestamptz,timestamptz,integer,text,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION shipment_dashboard(timestamptz,timestamptz,integer,text,text,text,integer) TO service_role;

-- Admin can activate only after the new application has deployed; older code never sees an enabled CMS link before that.
CREATE FUNCTION shipment_set_enabled(p_actor integer,p_enabled boolean) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 INSERT INTO settings(key,value,updated_at) VALUES('shipment_tracking_enabled',p_enabled::text,now()) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at;
 IF p_enabled THEN
  INSERT INTO settings(key,value,updated_at) VALUES('shipment_numbering_opaque','true',now()) ON CONFLICT(key) DO UPDATE SET value='true',updated_at=now();
  UPDATE navigation_items SET visible=true WHERE location='header' AND href='/track';
  IF NOT FOUND AND EXISTS(SELECT 1 FROM navigation_items WHERE location='header' AND visible) THEN
   INSERT INTO navigation_items(label,href,position,location,visible) SELECT 'Track & Trace','/track',coalesce(max(position),0)+1,'header',true FROM navigation_items WHERE location='header';
  END IF;
 ELSE UPDATE navigation_items SET visible=false WHERE location='header' AND href='/track'; END IF;
 PERFORM vr_audit(p_actor,'tracking-activation','delivery',NULL,p_enabled::text);
END $$;
REVOKE ALL ON FUNCTION shipment_set_enabled(integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION shipment_set_enabled(integer,boolean) TO service_role;
