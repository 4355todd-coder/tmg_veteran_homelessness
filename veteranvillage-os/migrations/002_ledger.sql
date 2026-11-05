-- Trusted append entry point. Service signs JCS bytes; independent verifier checks signatures.
BEGIN;
CREATE ROLE vv_writer NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA vv TO vv_writer;
CREATE FUNCTION vv.writer_identity(p_facility UUID) RETURNS TABLE(actor_id UUID,actor_role TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF vv_private.staff_role(p_facility) IS NULL THEN RAISE EXCEPTION 'MFA staff required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT s.id,s.role FROM vv.staff_users s WHERE s.facility_id=p_facility AND s.auth_user_id=auth.uid() AND s.is_active;
END $$;
REVOKE ALL ON FUNCTION vv.writer_identity(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vv.writer_identity(UUID) TO vv_writer;
CREATE FUNCTION vv.ledger_head(p_facility UUID) RETURNS TABLE(next_sequence TEXT,previous_hash TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF vv_private.staff_role(p_facility) IS NULL THEN RAISE EXCEPTION 'MFA staff required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT coalesce(max(sequence_id),0)::bigint+1 || '', coalesce((SELECT current_record_hash FROM vv.verifiable_audit_ledger ORDER BY sequence_id DESC LIMIT 1),repeat('0',64)) FROM vv.verifiable_audit_ledger;
END $$;
REVOKE ALL ON FUNCTION vv.ledger_head(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vv.ledger_head(UUID) TO vv_writer;
CREATE FUNCTION vv.append_ledger(p_facility UUID, p_bytes BYTEA) RETURNS vv.verifiable_audit_ledger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e JSONB; s vv.staff_users; previous TEXT; next_sequence BIGINT; result vv.verifiable_audit_ledger;
BEGIN
 IF vv_private.staff_role(p_facility) NOT IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE','AUDITOR') OR vv_private.staff_role(p_facility) IS NULL THEN
  RAISE EXCEPTION 'Authenticated MFA staff membership required' USING ERRCODE='42501';
 END IF;
 IF octet_length(p_bytes)>1048576 THEN RAISE EXCEPTION 'Envelope too large'; END IF;
 SELECT * INTO STRICT s FROM vv.staff_users WHERE facility_id=p_facility AND auth_user_id=auth.uid() AND is_active;
 e := convert_from(p_bytes,'UTF8')::jsonb;
 IF e->>'version' IS DISTINCT FROM '1' OR (e->>'facility_id')::uuid IS DISTINCT FROM p_facility OR (e->>'actor_id')::uuid IS DISTINCT FROM s.id OR e->>'actor_role' IS DISTINCT FROM s.role OR jsonb_typeof(e->'payload') IS DISTINCT FROM 'object' OR coalesce(length(e->>'signature'),0)<>88 OR coalesce(length(e->>'key_id'),0)=0 OR coalesce(length(e->>'event_category'),0)=0 THEN
  RAISE EXCEPTION 'Envelope identity or required fields invalid' USING ERRCODE='42501';
 END IF;
 -- Global chain: all facilities share a serialized sequence; a complete export is custodian-only.
 PERFORM pg_advisory_xact_lock(878500120);
 SELECT current_record_hash,sequence_id+1 INTO previous,next_sequence FROM vv.verifiable_audit_ledger ORDER BY sequence_id DESC LIMIT 1;
 previous := coalesce(previous,repeat('0',64)); next_sequence := coalesce(next_sequence,1);
 IF e->>'sequence_id' IS DISTINCT FROM next_sequence::text OR e->>'previous_record_hash' IS DISTINCT FROM previous THEN
  RAISE EXCEPTION 'Stale chain head; retry transaction' USING ERRCODE='40001';
 END IF;
 INSERT INTO vv.verifiable_audit_ledger(facility_id,sequence_id,record_uuid,timestamp_utc,actor_id,actor_role,actor_signature_token,event_category,target_veteran_id,canonical_payload_bytes,amends_sequence_id,amendment_reason,previous_record_hash,current_record_hash)
 OVERRIDING SYSTEM VALUE VALUES(p_facility,next_sequence,(e->>'record_uuid')::uuid,(e->>'timestamp_utc')::timestamptz,s.id,s.role,e->>'signature',e->>'event_category',(e->>'target_veteran_id')::uuid,p_bytes,(e->>'amends_sequence_id')::bigint,e->>'amendment_reason',previous,
 encode(sha256(convert_to('VeteranVillage-OS:ledger:v1','UTF8') || decode('00','hex') || decode(previous,'hex') || p_bytes),'hex')) RETURNING * INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vv.append_ledger(UUID,BYTEA) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vv.append_ledger(UUID,BYTEA) TO vv_writer;

-- Receipts are inserted only by an approved archive worker after independent verification.
-- Worker role provisioning and external object retention activation are deliberately absent.
-- No application role has INSERT/UPDATE/DELETE/TRUNCATE on receipts or direct ledger INSERT.
COMMIT;
