-- Contract-level instalment billing. Historical invoices keep their original path.
CREATE TABLE billing_milestones (
 id serial PRIMARY KEY, quotation_id integer NOT NULL REFERENCES quotations(id),
 position integer NOT NULL CHECK(position BETWEEN 1 AND 10),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 100),
 trigger_kind text NOT NULL CHECK(trigger_kind IN ('approval','pickup','delivered','date','manual')),
 trigger_date date, basis_points integer NOT NULL CHECK(basis_points BETWEEN 1 AND 10000),
 subtotal_minor bigint NOT NULL CHECK(subtotal_minor>=0), tax_minor bigint NOT NULL CHECK(tax_minor>=0),
 total_minor bigint NOT NULL CHECK(total_minor>0 AND total_minor=subtotal_minor+tax_minor),
 UNIQUE(quotation_id,position), CHECK((trigger_kind='date')=(trigger_date IS NOT NULL))
);
ALTER TABLE billing_milestones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing_milestones FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON billing_milestones TO service_role;
ALTER TABLE invoices ADD COLUMN billing_milestone_id integer REFERENCES billing_milestones(id);
CREATE UNIQUE INDEX invoice_milestone_live ON invoices(billing_milestone_id) WHERE billing_milestone_id IS NOT NULL AND status<>'void';

CREATE FUNCTION billing_plan_save(p_actor integer,p_quotation integer,p_rows jsonb,p_confirm boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE q quotations%ROWTYPE; r jsonb; pos integer:=0; cumulative integer:=0; bp integer; s bigint:=0; t bigint:=0; ns bigint; nt bigint; k text; dt date;
BEGIN
 SELECT * INTO q FROM quotations WHERE id=p_quotation FOR UPDATE;
 IF NOT FOUND OR q.status IS DISTINCT FROM 'validated' OR q.customer_id IS NULL THEN PERFORM vr_fail(409,'A validated customer quotation is required'); END IF;
 IF NOT coalesce(p_confirm,false) THEN PERFORM vr_fail(422,'Confirm the schedule matches the approved payment terms'); END IF;
 IF EXISTS(SELECT 1 FROM invoices WHERE quotation_id=q.id AND (status<>'void' OR billing_milestone_id IS NOT NULL)) THEN PERFORM vr_fail(409,'The billing plan is locked after invoicing begins'); END IF;
 IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN PERFORM vr_fail(422,'Invalid billing schedule'); END IF;
 IF jsonb_array_length(p_rows)>10 THEN PERFORM vr_fail(422,'Use at most 10 milestones'); END IF;
 DELETE FROM billing_milestones WHERE quotation_id=q.id;
 IF jsonb_array_length(p_rows)=0 THEN PERFORM vr_audit(p_actor,'clear-billing-plan','quotation',q.id,q.number); RETURN; END IF;
 IF q.total_minor IS NULL OR q.subtotal_minor IS NULL OR q.tax_minor IS NULL OR q.total_minor<=0 OR q.total_minor<>q.subtotal_minor+q.tax_minor THEN PERFORM vr_fail(409,'The quotation has invalid or unsupported totals'); END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  pos:=pos+1; bp:=(r->>'basis_points')::integer; k:=r->>'trigger_kind'; dt:=nullif(r->>'trigger_date','')::date;
  IF bp IS NULL OR bp<=0 OR bp>10000 OR cumulative+bp>10000 OR k IS NULL OR k NOT IN ('approval','pickup','delivered','date','manual') OR (k='date')<>(dt IS NOT NULL) OR coalesce(length(btrim(r->>'label')),0) NOT BETWEEN 1 AND 100 THEN PERFORM vr_fail(422,'Invalid milestone row'); END IF;
  cumulative:=cumulative+bp;
  ns:=round(q.subtotal_minor::numeric*cumulative/10000)::bigint; nt:=round(q.tax_minor::numeric*cumulative/10000)::bigint;
  IF ns+nt-s-t<=0 THEN PERFORM vr_fail(422,'A milestone rounds to zero'); END IF;
  INSERT INTO billing_milestones(quotation_id,position,label,trigger_kind,trigger_date,basis_points,subtotal_minor,tax_minor,total_minor)
  VALUES(q.id,pos,btrim(r->>'label'),k,dt,bp,ns-s,nt-t,ns+nt-s-t);
  s:=ns; t:=nt;
 END LOOP;
 IF cumulative<>10000 THEN PERFORM vr_fail(422,'Payment milestones must total exactly 100%'); END IF;
 PERFORM vr_audit(p_actor,'save-billing-plan','quotation',q.id,q.number||': '||p_rows::text);
END $$;

-- Readiness is based on operational evidence, not public visibility or a future ETA.
CREATE FUNCTION billing_milestone_ready(p_id integer) RETURNS boolean LANGUAGE sql VOLATILE SET search_path=public,pg_temp AS $$
 SELECT coalesce((SELECT q.status='validated' AND NOT EXISTS(
   SELECT 1 FROM billing_milestones prev WHERE prev.quotation_id=m.quotation_id AND prev.position<m.position
   AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.billing_milestone_id=prev.id AND i.status IN ('issued','partially_paid','paid'))
 ) AND CASE m.trigger_kind
  WHEN 'approval' THEN true WHEN 'manual' THEN true
  WHEN 'date' THEN m.trigger_date <= (now() AT TIME ZONE 'Asia/Jakarta')::date
  WHEN 'pickup' THEN EXISTS(SELECT 1 FROM deliveries d WHERE d.quotation_id=q.id AND d.status<>'void') AND NOT EXISTS(
   SELECT 1 FROM deliveries d WHERE d.quotation_id=q.id AND d.status<>'void' AND NOT (
    d.status IN ('issued','delivered') AND EXISTS(SELECT 1 FROM shipment_tracking_events e WHERE e.delivery_id=d.id AND e.status_code='PICKED_UP' AND e.invalidated_at IS NULL AND e.event_at<=now())
   ))
  WHEN 'delivered' THEN EXISTS(SELECT 1 FROM deliveries d WHERE d.quotation_id=q.id AND d.status<>'void') AND NOT EXISTS(
   SELECT 1 FROM deliveries d WHERE d.quotation_id=q.id AND d.status<>'void' AND (d.status<>'delivered' OR NOT EXISTS(SELECT 1 FROM delivery_proofs p WHERE p.delivery_id=d.id AND p.status='submitted'))
  ) ELSE false END
 FROM billing_milestones m JOIN quotations q ON q.id=m.quotation_id WHERE m.id=p_id),false)
$$;

-- Serialize ordinary and staged billing against the plan. No old endpoint may bypass the contract cap.
CREATE FUNCTION billing_invoice_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE m billing_milestones%ROWTYPE; q quotations%ROWTYPE;
BEGIN
 IF NEW.quotation_id IS NULL THEN
  IF NEW.billing_milestone_id IS NOT NULL THEN PERFORM vr_fail(409,'Milestone requires a quotation'); END IF;
  IF TG_OP='UPDATE' THEN IF OLD.billing_milestone_id IS NOT NULL THEN PERFORM vr_fail(409,'Invoice billing allocation is immutable'); END IF; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='INSERT' THEN
  SELECT * INTO q FROM quotations WHERE id=NEW.quotation_id FOR UPDATE;
  IF NEW.billing_milestone_id IS NULL THEN
   IF EXISTS(SELECT 1 FROM billing_milestones WHERE quotation_id=NEW.quotation_id) THEN PERFORM vr_fail(409,'Use the quotation billing schedule instead of a standard invoice'); END IF;
   RETURN NEW;
  END IF;
 ELSE
  IF NEW.billing_milestone_id IS DISTINCT FROM OLD.billing_milestone_id THEN PERFORM vr_fail(409,'Invoice billing allocation is immutable'); END IF;
  IF NEW.billing_milestone_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO q FROM quotations WHERE id=NEW.quotation_id;
 END IF;
 SELECT * INTO m FROM billing_milestones WHERE id=NEW.billing_milestone_id;
 IF NOT FOUND OR m.quotation_id IS DISTINCT FROM NEW.quotation_id OR q.customer_id IS DISTINCT FROM NEW.customer_id OR q.currency IS DISTINCT FROM NEW.currency OR NEW.subtotal_minor IS DISTINCT FROM m.subtotal_minor OR NEW.tax_minor IS DISTINCT FROM m.tax_minor OR NEW.total_minor IS DISTINCT FROM m.total_minor OR coalesce(NEW.discount_minor,0)<>0 OR coalesce(NEW.withholding_minor,0)<>0 THEN PERFORM vr_fail(409,'Invoice must match its approved billing allocation'); END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'draft' OR NOT billing_milestone_ready(m.id) THEN PERFORM vr_fail(409,'Billing milestone is not ready'); END IF;
 ELSE
  IF OLD.status='draft' AND NEW.status='issued' THEN
   -- Lock operational records so the issue check sees committed tracking/POD changes.
   PERFORM id FROM deliveries WHERE quotation_id=m.quotation_id ORDER BY id FOR UPDATE;
   IF NOT billing_milestone_ready(m.id) THEN PERFORM vr_fail(409,'Billing milestone is no longer ready'); END IF;
   IF m.trigger_kind='delivered' AND NOT EXISTS(SELECT 1 FROM billing_milestones WHERE quotation_id=m.quotation_id AND position>m.position) AND EXISTS(SELECT 1 FROM deliveries d WHERE d.quotation_id=m.quotation_id AND d.status<>'void' AND NOT EXISTS(SELECT 1 FROM invoice_delivery_notes l WHERE l.invoice_id=NEW.id AND l.delivery_id=d.id AND l.released_at IS NULL)) THEN PERFORM vr_fail(409,'Shipment scope changed; void the draft and recreate this milestone'); END IF;
  END IF;
  IF NEW.status='void' AND OLD.status<>'void' AND EXISTS(SELECT 1 FROM billing_milestones x JOIN invoices i ON i.billing_milestone_id=x.id WHERE x.quotation_id=m.quotation_id AND x.position>m.position AND i.status<>'void') THEN PERFORM vr_fail(409,'Void later unpaid milestones first'); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_invoice_guard_trigger BEFORE INSERT OR UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION billing_invoice_guard();

-- Lock quotation scope while creating delivery notes; do not add new jobs after a final POD invoice was reserved.
CREATE FUNCTION billing_delivery_scope_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.quotation_id IS NOT NULL THEN
  PERFORM id FROM quotations WHERE id=NEW.quotation_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM billing_milestones m JOIN invoices i ON i.billing_milestone_id=m.id WHERE m.quotation_id=NEW.quotation_id AND m.trigger_kind='delivered' AND i.status<>'void' AND NOT EXISTS(SELECT 1 FROM billing_milestones x WHERE x.quotation_id=m.quotation_id AND x.position>m.position)) THEN PERFORM vr_fail(409,'Final delivery billing already reserved the shipment scope'); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_delivery_scope_insert BEFORE INSERT ON deliveries FOR EACH ROW EXECUTE FUNCTION billing_delivery_scope_guard();

CREATE FUNCTION billing_amount(p_amount bigint,p_currency text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT p_currency||' '||CASE WHEN p_currency IN ('IDR','JPY','KRW') THEN p_amount::text ELSE (p_amount::numeric/100)::numeric(22,2)::text END
$$;

-- One invoice per milestone, using the same numbering, bank snapshots, verification and receipt primitives as ordinary invoices.
CREATE FUNCTION billing_invoice_create(p_actor integer,p_milestone integer,p_due date,p_bank integer,p_confirm boolean) RETURNS integer
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE m billing_milestones%ROWTYPE; q quotations%ROWTYPE; c customers%ROWTYPE; b bank_accounts%ROWTYPE; v_id integer; v_number text; v_day text:=vr_today(); v_due text; v_notes text; v_prior bigint; v_paid bigint; v_prev text; v_final boolean; v_source integer;
BEGIN
 SELECT * INTO m FROM billing_milestones WHERE id=p_milestone;
 IF NOT FOUND THEN PERFORM vr_fail(404,'Billing milestone not found'); END IF;
 SELECT * INTO q FROM quotations WHERE id=m.quotation_id FOR UPDATE;
 SELECT * INTO m FROM billing_milestones WHERE id=p_milestone;
 IF NOT FOUND THEN PERFORM vr_fail(409,'Billing plan changed; reload the quotation'); END IF;
 IF NOT coalesce(p_confirm,false) THEN PERFORM vr_fail(422,'Confirm the milestone and shipment scope'); END IF;
 PERFORM id FROM deliveries WHERE quotation_id=q.id ORDER BY id FOR UPDATE;
 IF NOT billing_milestone_ready(m.id) THEN PERFORM vr_fail(409,'Earlier invoices or milestone evidence are missing'); END IF;
 IF EXISTS(SELECT 1 FROM invoices WHERE billing_milestone_id=m.id AND status<>'void') THEN PERFORM vr_fail(409,'This milestone already has an active invoice'); END IF;
 SELECT * INTO c FROM customers WHERE id=q.customer_id;
 IF NOT FOUND OR c.currency<>q.currency THEN PERFORM vr_fail(409,'Customer currency no longer matches the quotation'); END IF;
 v_due:=coalesce(p_due,(v_day::date+coalesce(c.terms_days,0)))::text;
 IF v_due<v_day THEN PERFORM vr_fail(422,'Due date cannot precede the issue date'); END IF;
 SELECT * INTO b FROM bank_accounts WHERE id=p_bank AND active AND currency=q.currency;
 IF NOT FOUND THEN PERFORM vr_fail(422,'Select an active bank account in the quotation currency'); END IF;
 SELECT coalesce(sum(i.total_minor),0),coalesce(sum(i.total_minor-i.outstanding_minor),0),string_agg(i.number,', ' ORDER BY x.position) INTO v_prior,v_paid,v_prev FROM invoices i JOIN billing_milestones x ON x.id=i.billing_milestone_id WHERE x.quotation_id=q.id AND x.position<m.position AND i.status IN ('issued','partially_paid','paid');
 v_final:=NOT EXISTS(SELECT 1 FROM billing_milestones WHERE quotation_id=q.id AND position>m.position);
 SELECT id INTO v_source FROM invoices WHERE billing_milestone_id=m.id AND status='void' ORDER BY id DESC LIMIT 1;
 v_number:=vr_next_number('INV',vr_public_code('customers',c.id),v_day);
 v_notes:= 'Payment milestone '||m.position||': '||m.label||' ('||(m.basis_points::numeric/100)::numeric(6,2)::text||'%). Quotation '||q.number||'.' || E'\n' ||
  'Contract total: '||billing_amount(q.total_minor,q.currency)||'. Earlier installments billed: '||billing_amount(v_prior,q.currency)||'. Confirmed against earlier invoices at draft creation: '||billing_amount(v_paid,q.currency)||'.' || E'\n' ||
  'This invoice charges only '||billing_amount(m.total_minor,q.currency)||'. Earlier invoices remain separate; any unpaid amount on them is not charged again.'||coalesce(E'\n'||'Earlier invoice references: '||v_prev,'');
 INSERT INTO invoices(number,customer_id,quotation_id,billing_milestone_id,recreated_from_id,status,currency,issued_at,due_at,po_number,shipment_reference,service_mode,origin,destination,transport_document_ref,notes,tax_percent,withholding_percent,discount_minor,subtotal_minor,tax_minor,withholding_minor,total_minor,outstanding_minor)
 VALUES(v_number,c.id,q.id,m.id,v_source,'draft',q.currency,v_day,v_due,'','',coalesce(q.service_mode,''),coalesce(q.origin,''),coalesce(q.destination,''),'',v_notes,q.tax_percent,'0',0,m.subtotal_minor,m.tax_minor,0,m.total_minor,m.total_minor) RETURNING id INTO v_id;
 INSERT INTO invoice_items(invoice_id,description,unit,quantity,price_minor,amount_minor) VALUES(v_id,'Installment '||m.position||': '||m.label||' ('||(m.basis_points::numeric/100)::numeric(6,2)::text||'%) - '||q.number,'installment','1',m.subtotal_minor,m.subtotal_minor);
 INSERT INTO invoice_bank_instructions(invoice_id,bank_account_id,bank_name,account_number,account_holder,currency,branch,swift_code,position) VALUES(v_id,b.id,b.bank_name,b.account_number,b.account_holder,b.currency,b.branch,b.swift_code,0);
 IF v_final AND m.trigger_kind='delivered' THEN
  INSERT INTO invoice_delivery_notes(invoice_id,delivery_id) SELECT v_id,id FROM deliveries WHERE quotation_id=q.id AND status<>'void' ORDER BY id;
 END IF;
 PERFORM vr_create_verification('invoice',v_id);
 PERFORM vr_create_prepayment(v_id,c.id,q.currency,m.total_minor,v_day,q.currency<>'IDR' OR m.total_minor>5000000);
 PERFORM vr_audit(p_actor,'create-milestone-invoice','invoice',v_id,v_number||' for '||q.number||' milestone '||m.position);
 RETURN v_id;
END $$;

CREATE FUNCTION billing_invoice_edit(p_actor integer,p_id integer,p_due date,p_bank integer) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE i invoices%ROWTYPE; b bank_accounts%ROWTYPE;
BEGIN
 SELECT * INTO i FROM invoices WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR i.billing_milestone_id IS NULL OR i.status<>'draft' THEN PERFORM vr_fail(409,'Only a milestone invoice draft can be edited here'); END IF;
 IF p_due IS NULL OR p_due<i.issued_at::date THEN PERFORM vr_fail(422,'Invalid due date'); END IF;
 IF EXISTS(SELECT 1 FROM document_artifacts WHERE kind='invoice' AND document_id=i.id) OR EXISTS(SELECT 1 FROM prepayment_receipts r WHERE r.invoice_id=i.id AND r.status<>'void' AND (r.status<>'draft' OR r.stamp_storage_key IS NOT NULL OR EXISTS(SELECT 1 FROM document_artifacts a WHERE a.kind='prepayment' AND a.document_id=r.id))) THEN PERFORM vr_fail(409,'Issued evidence prevents editing'); END IF;
 SELECT * INTO b FROM bank_accounts WHERE id=p_bank AND active AND currency=i.currency;
 IF NOT FOUND THEN PERFORM vr_fail(422,'Select an active bank account in the invoice currency'); END IF;
 UPDATE invoices SET due_at=p_due::text WHERE id=i.id;
 DELETE FROM invoice_bank_instructions WHERE invoice_id=i.id;
 INSERT INTO invoice_bank_instructions(invoice_id,bank_account_id,bank_name,account_number,account_holder,currency,branch,swift_code,position) VALUES(i.id,b.id,b.bank_name,b.account_number,b.account_holder,b.currency,b.branch,b.swift_code,0);
 PERFORM vr_audit(p_actor,'edit-milestone-draft','invoice',i.id,i.number);
END $$;

CREATE FUNCTION billing_plan_summary(p_quotation integer) RETURNS jsonb LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('locked',EXISTS(SELECT 1 FROM invoices WHERE quotation_id=p_quotation AND (status<>'void' OR billing_milestone_id IS NOT NULL)),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'position',m.position,'label',m.label,'trigger_kind',m.trigger_kind,'trigger_date',m.trigger_date,'basis_points',m.basis_points,'total_minor',m.total_minor,'ready',billing_milestone_ready(m.id),'invoice_id',i.id,'invoice_number',i.number,'invoice_status',i.status,'outstanding_minor',i.outstanding_minor) ORDER BY m.position) FROM billing_milestones m LEFT JOIN invoices i ON i.billing_milestone_id=m.id AND i.status<>'void' WHERE m.quotation_id=p_quotation),'[]'),
 'billed',coalesce((SELECT sum(total_minor) FROM invoices WHERE quotation_id=p_quotation AND status IN ('issued','partially_paid','paid')),0),
 'draft',coalesce((SELECT sum(total_minor) FROM invoices WHERE quotation_id=p_quotation AND status='draft'),0),
 'paid',coalesce((SELECT sum(total_minor-outstanding_minor) FROM invoices WHERE quotation_id=p_quotation AND status IN ('issued','partially_paid','paid')),0),
 'outstanding',coalesce((SELECT sum(outstanding_minor) FROM invoices WHERE quotation_id=p_quotation AND status IN ('issued','partially_paid','paid')),0))
$$;

REVOKE ALL ON FUNCTION billing_plan_save(integer,integer,jsonb,boolean),billing_milestone_ready(integer),billing_invoice_guard(),billing_delivery_scope_guard(),billing_amount(bigint,text),billing_invoice_create(integer,integer,date,integer,boolean),billing_invoice_edit(integer,integer,date,integer),billing_plan_summary(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION billing_plan_save(integer,integer,jsonb,boolean),billing_milestone_ready(integer),billing_invoice_guard(),billing_delivery_scope_guard(),billing_amount(bigint,text),billing_invoice_create(integer,integer,date,integer,boolean),billing_invoice_edit(integer,integer,date,integer),billing_plan_summary(integer) TO service_role;

CREATE OR REPLACE FUNCTION invoice_save_draft(p_actor integer, p jsonb, p_edit integer, p_source integer) RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
DECLARE
  v_cust customers%ROWTYPE; v_q quotations%ROWTYPE; v_quotation integer := nullif(p->>'quotation_id', '')::integer; v_dels integer[]; v_d deliveries%ROWTYPE; v_del_id integer;
  v_ids integer[]; v_bank bank_accounts%ROWTYPE; v_default integer; v_number text; v_id integer; v_bank_id integer; v_pos integer := 0; v_item jsonb; v_billed bigint; v_old invoices%ROWTYPE; v_pre prepayment_receipts%ROWTYPE;
BEGIN
  IF EXISTS(SELECT 1 FROM invoices WHERE id IN (p_edit,p_source) AND billing_milestone_id IS NOT NULL) THEN PERFORM vr_fail(409,'Use the milestone invoice workflow'); END IF;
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

CREATE OR REPLACE FUNCTION invoice_set_status(p_actor integer, p_id integer, p_action text) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$
DECLARE v_inv invoices%ROWTYPE; v_cancelled integer; v_quote integer;
BEGIN
  SELECT quotation_id INTO v_quote FROM invoices WHERE id=p_id AND billing_milestone_id IS NOT NULL;
  IF v_quote IS NOT NULL THEN PERFORM id FROM quotations WHERE id=v_quote FOR UPDATE; END IF;
  SELECT * INTO v_inv FROM invoices WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM vr_fail(404, 'Invoice not found'); END IF;
  IF p_action = 'issue' AND v_inv.status = 'draft' THEN
    UPDATE invoices SET status = 'issued' WHERE id = p_id;
    PERFORM vr_release_prepayment(p_id);
  ELSIF p_action = 'void' AND v_inv.status NOT IN ('void', 'paid', 'partially_paid') THEN
    UPDATE invoices SET status = 'void' WHERE id = p_id;
    UPDATE document_verification_tokens SET revoked = TRUE WHERE kind = 'invoice' AND document_id = p_id;
    PERFORM vr_void_prepayments_of(p_id);
    UPDATE invoice_delivery_notes SET released_at = now() WHERE invoice_id = p_id AND released_at IS NULL;
    WITH c AS (UPDATE payments SET status = 'cancelled' WHERE invoice_id = p_id AND status = 'pending_confirmation' RETURNING id) SELECT count(*) INTO v_cancelled FROM c;
    IF v_cancelled > 0 THEN PERFORM vr_audit(p_actor, 'cancel-unconfirmed-payment', 'invoice', p_id, v_cancelled || ' open payment claim(s) cancelled with the void'); END IF;
  ELSE
    PERFORM vr_fail(409, 'Invalid state change. Reverse confirmed payments (void their receipts) before voiding an invoice');
  END IF;
  PERFORM vr_audit(p_actor, p_action, 'invoice', p_id, v_inv.number);
END
$fn$;

NOTIFY pgrst,'reload schema';
