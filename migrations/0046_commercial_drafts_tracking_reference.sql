-- Draft editing / document recreation. Original issued documents and verification links are immutable.
ALTER TABLE quotations ADD COLUMN recreated_from_id integer REFERENCES quotations(id);
ALTER TABLE invoices ADD COLUMN recreated_from_id integer REFERENCES invoices(id);
CREATE UNIQUE INDEX quotation_replacement_draft ON quotations(recreated_from_id) WHERE recreated_from_id IS NOT NULL AND status='draft';
CREATE UNIQUE INDEX invoice_replacement_live ON invoices(recreated_from_id) WHERE recreated_from_id IS NOT NULL AND status<>'void';
-- A reference is not a secret. Use an independent access code, never POD credentials.
ALTER TABLE deliveries ADD COLUMN reference_access_code text NOT NULL DEFAULT replace(gen_random_uuid()::text,'-','');
ALTER TABLE deliveries ADD CONSTRAINT delivery_reference_code_format CHECK(reference_access_code ~ '^[a-f0-9]{32}$');
CREATE UNIQUE INDEX delivery_reference_code_unique ON deliveries(reference_access_code);

CREATE OR REPLACE FUNCTION quotation_save_draft(p_actor integer, p jsonb, p_edit integer, p_source integer) RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
DECLARE
  v_customer integer := nullif(p->>'customer_id', '')::integer; v_lead integer := nullif(p->>'lead_id', '')::integer; v_currency text; v_number text; v_id integer; v_item jsonb;
  v_lead_customer integer; v_name text; v_old quotations%ROWTYPE;
BEGIN
  IF p_edit IS NOT NULL AND p_source IS NOT NULL THEN PERFORM vr_fail(422,'Choose edit or recreate, not both'); END IF;
  IF p_edit IS NOT NULL OR p_source IS NOT NULL THEN
    SELECT * INTO v_old FROM quotations WHERE id=coalesce(p_edit,p_source) FOR UPDATE;
    IF NOT FOUND THEN PERFORM vr_fail(404,'Quotation not found'); END IF;
    IF v_old.customer_id IS DISTINCT FROM v_customer OR v_old.lead_id IS DISTINCT FROM v_lead OR v_old.currency IS DISTINCT FROM p->>'currency' THEN PERFORM vr_fail(409,'Original customer, lead and currency must be retained'); END IF;
    IF p_edit IS NOT NULL AND v_old.status IS DISTINCT FROM 'draft' THEN PERFORM vr_fail(409,'Only drafts can be edited'); END IF;
    IF p_source IS NOT NULL AND NOT coalesce((v_old.status IN ('rejected','void') OR (v_old.status IN ('issued','awaiting_approval') AND v_old.valid_until < to_char(now() AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD'))),false) THEN PERFORM vr_fail(409,'Quotation is not eligible for recreation'); END IF;
    IF p_source IS NOT NULL AND EXISTS(SELECT 1 FROM quotations WHERE recreated_from_id=p_source AND status='draft') THEN PERFORM vr_fail(409,'A replacement draft already exists'); END IF;
  END IF;
  IF v_customer IS NULL THEN PERFORM vr_fail(422, 'Select the customer this quotation is for'); END IF;
  SELECT currency, name INTO v_currency, v_name FROM customers WHERE id = v_customer;
  IF NOT FOUND THEN PERFORM vr_fail(422, 'Select an existing customer'); END IF;
  IF v_currency <> p->>'currency' THEN PERFORM vr_fail(409, 'The customer''s currency changed while the quotation was being prepared: try again'); END IF;
  IF jsonb_typeof(p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'items') = 0 THEN PERFORM vr_fail(422, 'Add at least one charge item'); END IF;
  IF v_lead IS NOT NULL THEN
    SELECT customer_id INTO v_lead_customer FROM leads WHERE id = v_lead FOR UPDATE;
    IF NOT FOUND THEN PERFORM vr_fail(422, 'The lead does not exist'); END IF;
    IF v_lead_customer IS NOT NULL AND v_lead_customer <> v_customer THEN PERFORM vr_fail(409, 'This lead belongs to another customer'); END IF;
    IF v_lead_customer IS NULL THEN
      UPDATE leads SET customer_id = v_customer, converted_at = now(), converted_by = p_actor, updated_at = now() WHERE id = v_lead;
      INSERT INTO lead_activities (lead_id, actor_id, message) VALUES (v_lead, p_actor, 'Linked to the customer ' || v_name || ' when a quotation was made');
    END IF;
  END IF;
  IF p_edit IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM document_artifacts WHERE kind='quotation' AND document_id=p_edit) OR EXISTS(SELECT 1 FROM quotation_approvals WHERE quotation_id=p_edit) THEN PERFORM vr_fail(409,'A draft with issued evidence cannot be edited'); END IF;
    UPDATE quotations SET issued_at=p->>'issued_at',valid_until=p->>'valid_until',payment_terms=p->>'payment_terms',terms_conditions=p->>'terms_conditions',notes=p->>'notes',tax_percent=p->>'tax_percent',subtotal_minor=(p->>'subtotal_minor')::bigint,tax_minor=(p->>'tax_minor')::bigint,total_minor=(p->>'total_minor')::bigint,pic_name=coalesce(p->>'pic_name',''),pic_email=coalesce(p->>'pic_email',''),pic_phone=coalesce(p->>'pic_phone',''),service_mode=coalesce(p->>'service_mode',''),origin=coalesce(p->>'origin',''),destination=coalesce(p->>'destination',''),cargo_info=coalesce(p->>'cargo_info','') WHERE id=p_edit;
    DELETE FROM quotation_items WHERE quotation_id=p_edit;
    v_id:=p_edit; v_number:=v_old.number;
  ELSE
  v_number := vr_next_number('QUO', vr_public_code('customers', v_customer), p->>'issued_at');
  INSERT INTO quotations (number, customer_id, lead_id, status, currency, issued_at, valid_until, payment_terms, terms_conditions, notes, tax_percent, subtotal_minor, tax_minor, total_minor,
                          pic_name, pic_email, pic_phone, service_mode, origin, destination, cargo_info)
    VALUES (v_number, v_customer, v_lead, 'draft', v_currency, p->>'issued_at', p->>'valid_until', p->>'payment_terms', p->>'terms_conditions', p->>'notes', p->>'tax_percent',
            (p->>'subtotal_minor')::bigint, (p->>'tax_minor')::bigint, (p->>'total_minor')::bigint,
            coalesce(p->>'pic_name', ''), coalesce(p->>'pic_email', ''), coalesce(p->>'pic_phone', ''), coalesce(p->>'service_mode', ''), coalesce(p->>'origin', ''),
            coalesce(p->>'destination', ''), coalesce(p->>'cargo_info', '')) RETURNING id INTO v_id;
  IF p_source IS NOT NULL THEN UPDATE quotations SET recreated_from_id=p_source WHERE id=v_id; END IF;
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    INSERT INTO quotation_items (quotation_id, description, unit, quantity, price_minor, amount_minor)
      VALUES (v_id, v_item->>'description', v_item->>'unit', v_item->>'quantity', (v_item->>'price_minor')::bigint, (v_item->>'amount_minor')::bigint);
  END LOOP;
  IF p_edit IS NULL THEN PERFORM vr_create_verification('quotation', v_id); END IF;
  PERFORM vr_audit(p_actor, CASE WHEN p_edit IS NOT NULL THEN 'edit-draft' WHEN p_source IS NOT NULL THEN 'recreate' ELSE 'create' END, 'quotation', v_id, v_number || coalesce(' from '||v_old.number,''));
  RETURN v_id;
END
$fn$;

CREATE OR REPLACE FUNCTION invoice_save_draft(p_actor integer, p jsonb, p_edit integer, p_source integer) RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
DECLARE
  v_cust customers%ROWTYPE; v_q quotations%ROWTYPE; v_quotation integer := nullif(p->>'quotation_id', '')::integer; v_dels integer[]; v_d deliveries%ROWTYPE; v_del_id integer;
  v_ids integer[]; v_bank bank_accounts%ROWTYPE; v_default integer; v_number text; v_id integer; v_bank_id integer; v_pos integer := 0; v_item jsonb; v_billed bigint; v_old invoices%ROWTYPE; v_pre prepayment_receipts%ROWTYPE;
BEGIN
  SELECT * INTO v_cust FROM customers WHERE id = (p->>'customer_id')::integer;
  IF NOT FOUND THEN PERFORM vr_fail(422, 'Select an existing customer'); END IF;
  IF v_cust.currency <> p->>'currency' THEN PERFORM vr_fail(409, 'The customer''s currency changed while the invoice was being prepared: try again'); END IF;
  IF v_quotation IS NULL THEN PERFORM vr_fail(422, 'Select one of the customer''s validated quotations'); END IF;
  SELECT * INTO v_q FROM quotations WHERE id = v_quotation FOR UPDATE;
  IF NOT FOUND OR v_q.customer_id IS DISTINCT FROM v_cust.id THEN PERFORM vr_fail(422, 'The quotation does not belong to this customer'); END IF;
  IF v_q.status <> 'validated' THEN PERFORM vr_fail(409, 'Only a validated quotation can be invoiced'); END IF;
  IF v_q.currency <> v_cust.currency THEN PERFORM vr_fail(409, 'The quotation and the invoice must be in the same currency'); END IF;

  IF p_edit IS NOT NULL AND p_source IS NOT NULL THEN PERFORM vr_fail(422,'Choose edit or recreate, not both'); END IF;
  IF p_edit IS NOT NULL OR p_source IS NOT NULL THEN
    SELECT * INTO v_old FROM invoices WHERE id=coalesce(p_edit,p_source) FOR UPDATE;
    IF NOT FOUND THEN PERFORM vr_fail(404,'Invoice not found'); END IF;
    IF v_old.customer_id IS DISTINCT FROM v_cust.id OR v_old.quotation_id IS DISTINCT FROM v_quotation OR v_old.currency IS DISTINCT FROM v_cust.currency THEN PERFORM vr_fail(409,'Original customer, quotation and currency must be retained'); END IF;
    IF p_edit IS NOT NULL AND v_old.status IS DISTINCT FROM 'draft' THEN PERFORM vr_fail(409,'Only drafts can be edited'); END IF;
    IF p_source IS NOT NULL AND v_old.status IS DISTINCT FROM 'void' THEN PERFORM vr_fail(409,'Only void invoices can be recreated'); END IF;
    IF EXISTS(SELECT 1 FROM payments WHERE invoice_id=v_old.id AND coalesce(status,'') NOT IN ('cancelled','void')) OR EXISTS(SELECT 1 FROM receipts WHERE invoice_id=v_old.id AND status IS DISTINCT FROM 'void') THEN PERFORM vr_fail(409,'Invoice has payment activity; resolve it first'); END IF;
    IF p_source IS NOT NULL AND EXISTS(SELECT 1 FROM invoices WHERE recreated_from_id=p_source AND status<>'void') THEN PERFORM vr_fail(409,'An active replacement invoice already exists'); END IF;
  END IF;
  SELECT coalesce(array_agg(DISTINCT t.value::integer ORDER BY t.value::integer), '{}') INTO v_dels FROM jsonb_array_elements_text(coalesce(p->'delivery_ids', '[]'::jsonb)) AS t(value);
  IF (p_edit IS NOT NULL OR p_source IS NOT NULL) AND v_dels IS DISTINCT FROM (SELECT coalesce(array_agg(DISTINCT delivery_id ORDER BY delivery_id),'{}'::integer[]) FROM invoice_delivery_notes WHERE invoice_id=v_old.id AND (p_source IS NOT NULL OR released_at IS NULL)) THEN PERFORM vr_fail(409,'The original delivery notes must be retained'); END IF;
  IF cardinality(v_dels) = 0 THEN PERFORM vr_fail(422, 'Select at least one delivery note to bill'); END IF;
  IF cardinality(v_dels) <> jsonb_array_length(p->'delivery_ids') THEN PERFORM vr_fail(422, 'A delivery note was selected twice'); END IF;
  FOREACH v_del_id IN ARRAY v_dels LOOP
    SELECT * INTO v_d FROM deliveries WHERE id = v_del_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM vr_fail(422, 'A selected delivery note does not exist'); END IF;
    IF v_d.customer_id IS DISTINCT FROM v_cust.id THEN PERFORM vr_fail(422, 'Delivery note ' || v_d.number || ' belongs to another customer'); END IF;
    IF v_d.quotation_id IS DISTINCT FROM v_quotation THEN PERFORM vr_fail(422, 'Delivery note ' || v_d.number || ' belongs to another quotation'); END IF;
    IF v_d.status <> 'delivered' OR NOT EXISTS(SELECT 1 FROM delivery_proofs WHERE delivery_id=v_del_id AND status='submitted') THEN PERFORM vr_fail(409, 'Delivery note ' || v_d.number || ' has no recorded proof of delivery yet'); END IF;
    IF EXISTS (SELECT 1 FROM invoice_delivery_notes WHERE delivery_id = v_del_id AND released_at IS NULL AND invoice_id IS DISTINCT FROM p_edit) THEN PERFORM vr_fail(409, 'Delivery note ' || v_d.number || ' is already billed on another invoice'); END IF;
  END LOOP;
  SELECT coalesce(sum(subtotal_minor), 0)::bigint INTO v_billed FROM invoices WHERE quotation_id = v_quotation AND status <> 'void' AND id IS DISTINCT FROM p_edit;
  IF v_billed + (p->>'subtotal_minor')::bigint > v_q.subtotal_minor AND NOT coalesce((p->>'over_quotation_ack')::boolean, FALSE) THEN
    PERFORM vr_fail(409, format('The invoices for this quotation would total %s against %s quoted: check the amounts, or acknowledge that this is intended', v_billed + (p->>'subtotal_minor')::bigint, v_q.subtotal_minor));
  END IF;

  SELECT coalesce(array_agg(t.value::integer ORDER BY t.ord), '{}') INTO v_ids FROM jsonb_array_elements_text(coalesce(p->'bank_ids', '[]'::jsonb)) WITH ORDINALITY AS t(value, ord);
  IF cardinality(v_ids) = 0 THEN
    SELECT id INTO v_default FROM bank_accounts WHERE currency = v_cust.currency AND active AND is_default;
    IF FOUND THEN v_ids := ARRAY[v_default]; END IF;
  END IF;
  FOREACH v_bank_id IN ARRAY v_ids LOOP
    SELECT * INTO v_bank FROM bank_accounts WHERE id = v_bank_id;
    IF NOT FOUND OR NOT v_bank.active OR v_bank.currency <> v_cust.currency THEN PERFORM vr_fail(422, 'Only active bank accounts in the invoice currency can be selected'); END IF;
  END LOOP;

  IF p_edit IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM document_artifacts WHERE kind='invoice' AND document_id=p_edit) THEN PERFORM vr_fail(409,'An issued artifact cannot be edited'); END IF;
    SELECT * INTO v_pre FROM prepayment_receipts WHERE invoice_id=p_edit AND status<>'void' FOR UPDATE;
    IF FOUND AND (v_pre.status<>'draft' OR v_pre.stamp_storage_key IS NOT NULL OR EXISTS(SELECT 1 FROM document_artifacts WHERE kind='prepayment' AND document_id=v_pre.id)) THEN PERFORM vr_fail(409,'The pre-payment receipt is no longer an editable draft'); END IF;
    UPDATE invoices SET issued_at=p->>'issued_at',due_at=p->>'due_at',po_number=p->>'po_number',shipment_reference=p->>'shipment_reference',service_mode=p->>'service_mode',origin=p->>'origin',destination=p->>'destination',transport_document_ref=p->>'transport_document_ref',notes=p->>'notes',tax_percent=p->>'tax_percent',withholding_percent=p->>'withholding_percent',discount_minor=(p->>'discount_minor')::bigint,subtotal_minor=(p->>'subtotal_minor')::bigint,tax_minor=(p->>'tax_minor')::bigint,withholding_minor=(p->>'withholding_minor')::bigint,total_minor=(p->>'total_minor')::bigint,outstanding_minor=(p->>'total_minor')::bigint WHERE id=p_edit;
    DELETE FROM invoice_items WHERE invoice_id=p_edit;
    DELETE FROM invoice_bank_instructions WHERE invoice_id=p_edit;
    v_id:=p_edit; v_number:=v_old.number;
  ELSE
  v_number := vr_next_number('INV', vr_public_code('customers', v_cust.id), p->>'issued_at');
  INSERT INTO invoices (number, customer_id, quotation_id, status, currency, issued_at, due_at, po_number, shipment_reference, service_mode, origin, destination,
      transport_document_ref, notes, tax_percent, withholding_percent, discount_minor, subtotal_minor, tax_minor, withholding_minor, total_minor, outstanding_minor)
    VALUES (v_number, v_cust.id, v_quotation, 'draft', v_cust.currency, p->>'issued_at', p->>'due_at', p->>'po_number', p->>'shipment_reference', p->>'service_mode', p->>'origin', p->>'destination',
      p->>'transport_document_ref', p->>'notes', p->>'tax_percent', p->>'withholding_percent', (p->>'discount_minor')::bigint, (p->>'subtotal_minor')::bigint, (p->>'tax_minor')::bigint,
      (p->>'withholding_minor')::bigint, (p->>'total_minor')::bigint, (p->>'total_minor')::bigint) RETURNING id INTO v_id;
  FOREACH v_del_id IN ARRAY v_dels LOOP
    INSERT INTO invoice_delivery_notes (invoice_id, delivery_id) VALUES (v_id, v_del_id);
  END LOOP;
  IF p_source IS NOT NULL THEN UPDATE invoices SET recreated_from_id=p_source WHERE id=v_id; END IF;
  END IF;
  FOREACH v_bank_id IN ARRAY v_ids LOOP
    SELECT * INTO v_bank FROM bank_accounts WHERE id = v_bank_id;
    INSERT INTO invoice_bank_instructions (invoice_id, bank_account_id, bank_name, account_number, account_holder, currency, branch, swift_code, position)
      VALUES (v_id, v_bank.id, v_bank.bank_name, v_bank.account_number, v_bank.account_holder, v_bank.currency, v_bank.branch, v_bank.swift_code, v_pos);
    v_pos := v_pos + 1;
  END LOOP;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    INSERT INTO invoice_items (invoice_id, description, unit, quantity, price_minor, amount_minor)
      VALUES (v_id, v_item->>'description', v_item->>'unit', v_item->>'quantity', (v_item->>'price_minor')::bigint, (v_item->>'amount_minor')::bigint);
  END LOOP;
  IF p_edit IS NULL THEN PERFORM vr_create_verification('invoice', v_id); END IF;
  -- Every invoice comes with its pre-payment receipt (a draft until the invoice is issued). It is not a payment: it never changes the balance.
  IF p_edit IS NOT NULL AND v_pre.id IS NOT NULL AND (p->>'total_minor')::bigint <= 0 THEN
    PERFORM vr_void_prepayments_of(v_id);
  ELSIF p_edit IS NOT NULL AND v_pre.id IS NOT NULL THEN
    UPDATE prepayment_receipts SET amount_minor=(p->>'total_minor')::bigint,stamp_required=coalesce((p->>'stamp_required')::boolean,FALSE) WHERE id=v_pre.id;
  ELSE
    PERFORM vr_create_prepayment(v_id, v_cust.id, v_cust.currency, (p->>'total_minor')::bigint, p->>'issued_at', coalesce((p->>'stamp_required')::boolean, FALSE));
  END IF;
  PERFORM vr_audit(p_actor, CASE WHEN p_edit IS NOT NULL THEN 'edit-draft' WHEN p_source IS NOT NULL THEN 'recreate' ELSE 'create' END, 'invoice', v_id, v_number || ' for quotation ' || v_q.number || coalesce(' from '||v_old.number,''));
  RETURN v_id;
END
$fn$;

CREATE FUNCTION shipment_public_lookup_v2(p_ip_hash text,p_number text,p_access_code text) RETURNS jsonb LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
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
 -- Canonical tracking has priority. Reference search requires a separate high-entropy access credential.
 SELECT * INTO d FROM deliveries WHERE number=p_number AND tracking_visible AND issued_at IS NOT NULL AND status IN ('issued','delivered','void');
 IF NOT FOUND AND p_access_code ~ '^[a-f0-9]{32}$' AND length(p_number) BETWEEN 1 AND 120 THEN
  SELECT * INTO d FROM deliveries WHERE upper(btrim(shipment_reference))=p_number AND reference_access_code=p_access_code AND tracking_visible AND issued_at IS NOT NULL AND status IN ('issued','delivered','void');
 END IF;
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

REVOKE ALL ON FUNCTION quotation_save_draft(integer,jsonb,integer,integer),invoice_save_draft(integer,jsonb,integer,integer),shipment_public_lookup_v2(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION quotation_save_draft(integer,jsonb,integer,integer),invoice_save_draft(integer,jsonb,integer,integer),shipment_public_lookup_v2(text,text,text) TO service_role;
CREATE FUNCTION shipment_filter_options() RETURNS jsonb LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('services',coalesce((SELECT jsonb_agg(s ORDER BY s) FROM (SELECT DISTINCT service_type s FROM deliveries WHERE btrim(service_type)<>'') x),'[]'::jsonb), 'modes',coalesce((SELECT jsonb_agg(m ORDER BY m) FROM (SELECT DISTINCT transport_mode m FROM deliveries WHERE btrim(transport_mode)<>'') x),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION shipment_filter_options() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION shipment_filter_options() TO service_role;
NOTIFY pgrst, 'reload schema';
