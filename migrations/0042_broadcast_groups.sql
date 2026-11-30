-- Named contact groups reuse existing tags as membership keys. Existing campaigns remain compatible.
CREATE TABLE public.broadcast_contact_groups (
  tag text PRIMARY KEY CHECK (length(tag) BETWEEN 1 AND 100 AND tag=lower(btrim(tag))),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.broadcast_contact_groups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_contact_groups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.broadcast_contact_groups TO service_role;
INSERT INTO public.broadcast_contact_groups(tag,name)
SELECT DISTINCT t.tag,t.tag FROM public.broadcast_contacts c CROSS JOIN LATERAL unnest(c.tags) AS t(tag)
WHERE length(t.tag) BETWEEN 1 AND 100 AND t.tag=lower(btrim(t.tag))
ON CONFLICT (tag) DO NOTHING;

-- Existing tags appear automatically, including the imported lead group. Empty named groups also appear.
CREATE FUNCTION public.broadcast_group_list() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $fn$
  WITH memberships AS (
    SELECT t.tag, count(DISTINCT c.id)::integer AS total,
      count(DISTINCT c.id) FILTER (WHERE c.consent_status='subscribed')::integer AS eligible
    FROM public.broadcast_contacts c CROSS JOIN LATERAL unnest(c.tags) AS t(tag)
    WHERE length(t.tag) BETWEEN 1 AND 100 GROUP BY t.tag
  ), group_rows AS (
    SELECT coalesce(g.tag,m.tag) AS tag, coalesce(g.name,m.tag) AS name,
      coalesce(m.total,0) AS total, coalesce(m.eligible,0) AS eligible
    FROM public.broadcast_contact_groups g FULL JOIN memberships m ON g.tag=m.tag
  )
  SELECT coalesce(jsonb_agg(to_jsonb(group_rows) ORDER BY lower(name),tag),'[]'::jsonb) FROM group_rows;
$fn$;

-- Selected records only. Never promote unsubscribed contacts or change existing consent records.
-- Evidence is supplied by an authorised admin and must cover every selected unverified recipient.
CREATE FUNCTION public.broadcast_bulk_contacts(p_ids bigint[], p_action text, p_tag text, p_evidence text, p_actor integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public,pg_temp AS $fn$
DECLARE n integer; selected_count integer; changed integer; v_tag text:=lower(btrim(coalesce(p_tag,''))); evidence text:=btrim(coalesce(p_evidence,''));
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids)=0 OR cardinality(p_ids)>10000 THEN
    PERFORM public.vr_fail(422,'Select 1 to 10000 contacts');
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('verify','add_group','remove_group') THEN
    PERFORM public.vr_fail(422,'Invalid bulk action');
  END IF;
  SELECT count(DISTINCT x) INTO n FROM unnest(p_ids) x;
  -- Row locks ensure concurrent unsubscribe is never overwritten by this operation.
  PERFORM id FROM public.broadcast_contacts WHERE id=ANY(p_ids) ORDER BY id FOR UPDATE;
  SELECT count(*) INTO selected_count FROM public.broadcast_contacts WHERE id=ANY(p_ids);
  IF selected_count<>n THEN PERFORM public.vr_fail(409,'Contact selection changed; reload and select again'); END IF;
  IF p_action='verify' THEN
    IF length(evidence)<8 OR length(evidence)>1900 OR p_actor IS NULL THEN
      PERFORM public.vr_fail(422,'Documented opt-in evidence and admin identity are required');
    END IF;
    UPDATE public.broadcast_contacts SET consent_status='subscribed',
      consent_evidence=evidence || ' [Recorded by admin ID ' || p_actor::text || ']',
      consent_at=now(), updated_at=now()
    WHERE id=ANY(p_ids) AND consent_status='unverified' AND unsubscribed_at IS NULL;
  ELSE
    IF length(v_tag)=0 OR length(v_tag)>100 OR NOT (
      EXISTS (SELECT 1 FROM public.broadcast_contact_groups WHERE tag=v_tag) OR
      EXISTS (SELECT 1 FROM public.broadcast_contacts WHERE v_tag=ANY(tags))
    ) THEN PERFORM public.vr_fail(422,'Choose an existing contact group'); END IF;
    INSERT INTO public.broadcast_contact_groups(tag,name) VALUES(v_tag,v_tag) ON CONFLICT (tag) DO NOTHING;
    IF p_action='add_group' THEN
      IF EXISTS (SELECT 1 FROM public.broadcast_contacts WHERE id=ANY(p_ids) AND NOT(v_tag=ANY(tags)) AND cardinality(tags)>=30) THEN
        PERFORM public.vr_fail(422,'A selected contact already has 30 tags; remove an unused group first');
      END IF;
      UPDATE public.broadcast_contacts SET tags=array_append(tags,v_tag), updated_at=now()
      WHERE id=ANY(p_ids) AND NOT(v_tag=ANY(tags));
    ELSE
      UPDATE public.broadcast_contacts SET tags=array_remove(tags,v_tag), updated_at=now()
      WHERE id=ANY(p_ids) AND v_tag=ANY(tags);
    END IF;
  END IF;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN jsonb_build_object('selected',selected_count,'changed',changed,'skipped',selected_count-changed);
END $fn$;
REVOKE ALL ON FUNCTION public.broadcast_group_list() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.broadcast_bulk_contacts(bigint[],text,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.broadcast_group_list() TO service_role;
GRANT EXECUTE ON FUNCTION public.broadcast_bulk_contacts(bigint[],text,text,text,integer) TO service_role;
