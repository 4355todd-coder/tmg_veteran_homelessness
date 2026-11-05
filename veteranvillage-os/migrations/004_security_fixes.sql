-- WO005 / Claude audit 004. Additive forward remediation; 001–003 are immutable.
BEGIN;
-- C-1: identity helpers must not re-enter their own forced owner policies.
ALTER TABLE vv.staff_users NO FORCE ROW LEVEL SECURITY;
ALTER TABLE vv.veterans NO FORCE ROW LEVEL SECURITY;
-- Definers run as a named no-login maintenance owner, never as the application.
-- Explicit owner policies replace the accidental superuser bypass used by earlier tests.
DO $$ DECLARE t RECORD; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='vv' LOOP
  EXECUTE format('CREATE POLICY maintenance_owner ON vv.%I TO %I USING (true) WITH CHECK (true)',t.tablename,current_user);
 END LOOP;
END $$;

-- C-2: only a recorded human acknowledgment permits a status transition.
CREATE FUNCTION vv_private.guard_alert_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE sid UUID;
BEGIN
 IF TG_OP='UPDATE' AND OLD.status IN ('RESOLVED','FALSE_ALARM') AND
    (NEW.status IS DISTINCT FROM OLD.status OR NEW.resolved_by_staff_id IS DISTINCT FROM OLD.resolved_by_staff_id OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at) THEN
  RAISE EXCEPTION 'Closed alert metadata is immutable' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' AND OLD.status<>'ACTIVE' AND NEW.status='ACTIVE' THEN
  RAISE EXCEPTION 'Alert cannot be reset to ACTIVE' USING ERRCODE='42501';
 END IF;
 IF NEW.status<>'ACTIVE' AND NOT EXISTS(SELECT 1 FROM vv.emergency_acknowledgments a WHERE a.facility_id=NEW.facility_id AND a.alert_id=NEW.id) THEN
  RAISE EXCEPTION 'Alert status requires a human acknowledgment' USING ERRCODE='42501';
 END IF;
 IF NEW.status IN ('RESOLVED','FALSE_ALARM') THEN
  SELECT id INTO sid FROM vv.staff_users WHERE facility_id=NEW.facility_id AND auth_user_id=auth.uid() AND is_active;
  IF vv_private.staff_role(NEW.facility_id) NOT IN ('SUPER_ADMIN','DUTY_OFFICER') OR sid IS NULL OR NEW.resolved_by_staff_id IS DISTINCT FROM sid OR coalesce(btrim(NEW.resolution_notes),'')='' THEN
   RAISE EXCEPTION 'Closing requires authenticated resolver and notes' USING ERRCODE='42501';
  END IF;
  IF TG_OP='INSERT' OR OLD.status NOT IN ('RESOLVED','FALSE_ALARM') THEN NEW.resolved_at:=clock_timestamp(); END IF;
 ELSIF NEW.resolved_by_staff_id IS NOT NULL OR NEW.resolved_at IS NOT NULL OR NEW.resolution_notes IS NOT NULL THEN
  RAISE EXCEPTION 'Resolution metadata requires a terminal state' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_alert_status BEFORE INSERT OR UPDATE ON vv.emergency_alerts FOR EACH ROW EXECUTE FUNCTION vv_private.guard_alert_status();
CREATE FUNCTION vv_private.guard_acknowledgment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE state TEXT;
BEGIN
 SELECT status INTO STRICT state FROM vv.emergency_alerts WHERE facility_id=NEW.facility_id AND id=NEW.alert_id FOR UPDATE;
 IF state IN ('RESOLVED','FALSE_ALARM') OR coalesce(btrim(NEW.response_action),'')='' THEN
  RAISE EXCEPTION 'Human response action on an open alert required' USING ERRCODE='42501';
 END IF;
 NEW.acknowledged_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER guard_acknowledgment BEFORE INSERT ON vv.emergency_acknowledgments FOR EACH ROW EXECUTE FUNCTION vv_private.guard_acknowledgment();

-- H-1: freeze historical clock columns and breaks; append corrections instead.
REVOKE UPDATE ON vv.staff_shifts FROM authenticated;
GRANT UPDATE(scheduled_start,scheduled_end,duty_role_title,station_location,supervisor_signoff_id) ON vv.staff_shifts TO authenticated;
REVOKE INSERT,UPDATE ON vv.staff_breaks FROM authenticated;
CREATE FUNCTION vv_private.freeze_legacy_clock() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.clock_in_time IS NOT NULL OR NEW.clock_out_time IS NOT NULL THEN RAISE EXCEPTION 'Use immutable clock events' USING ERRCODE='42501'; END IF;
 ELSIF NEW.clock_in_time IS DISTINCT FROM OLD.clock_in_time OR NEW.clock_out_time IS DISTINCT FROM OLD.clock_out_time THEN
  RAISE EXCEPTION 'Legacy clock fields are frozen; append a correction' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER freeze_legacy_clock BEFORE INSERT OR UPDATE ON vv.staff_shifts FOR EACH ROW EXECUTE FUNCTION vv_private.freeze_legacy_clock();
CREATE TRIGGER immutable_legacy_breaks BEFORE UPDATE OR DELETE ON vv.staff_breaks FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();
CREATE TABLE vv.staff_clock_events(
 facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 event_number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
 shift_id UUID NOT NULL,
 staff_user_id UUID NOT NULL,
 recorded_by UUID NOT NULL,
 event_type TEXT NOT NULL CHECK(event_type IN ('CLOCK_IN','CLOCK_OUT','BREAK_START','BREAK_END','CORRECTION')),
 effective_at TIMESTAMPTZ NOT NULL,
 recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 is_paid BOOLEAN,
 correction_of UUID,
 correction_reason TEXT,
 UNIQUE(facility_id,id),
 FOREIGN KEY(facility_id,shift_id) REFERENCES vv.staff_shifts(facility_id,id),
 FOREIGN KEY(facility_id,staff_user_id) REFERENCES vv.staff_users(facility_id,id),
 FOREIGN KEY(facility_id,recorded_by) REFERENCES vv.staff_users(facility_id,id),
 FOREIGN KEY(facility_id,correction_of) REFERENCES vv.staff_clock_events(facility_id,id),
 CHECK((event_type='CORRECTION')=(correction_of IS NOT NULL)),
 CHECK((event_type='BREAK_START')=(is_paid IS NOT NULL)),
 CHECK(event_type<>'CORRECTION' OR coalesce(length(btrim(correction_reason)),0)>0)
);
CREATE INDEX clock_event_shift_order ON vv.staff_clock_events(facility_id,shift_id,event_number);
ALTER TABLE vv.staff_clock_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.staff_clock_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN EXECUTE format('CREATE POLICY maintenance_owner ON vv.staff_clock_events TO %I USING(true) WITH CHECK(true)',current_user); END $$;
CREATE POLICY read_clock_events ON vv.staff_clock_events FOR SELECT TO authenticated USING(vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR') OR (vv_private.staff_role(facility_id) IS NOT NULL AND vv_private.own_staff(facility_id,staff_user_id)));
CREATE POLICY insert_clock_events ON vv.staff_clock_events FOR INSERT TO authenticated WITH CHECK(vv_private.staff_role(facility_id) IS NOT NULL AND (vv_private.own_staff(facility_id,staff_user_id) OR vv_private.staff_role(facility_id)='SUPER_ADMIN'));
GRANT SELECT ON vv.staff_clock_events TO authenticated;
GRANT INSERT(facility_id,id,shift_id,staff_user_id,recorded_by,event_type,effective_at,is_paid,correction_of,correction_reason) ON vv.staff_clock_events TO authenticated;
GRANT USAGE ON SEQUENCE vv.staff_clock_events_event_number_seq TO authenticated;
CREATE FUNCTION vv_private.validate_clock_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE sid UUID; staff UUID; original vv.staff_clock_events;
BEGIN
 SELECT id INTO sid FROM vv.staff_users WHERE facility_id=NEW.facility_id AND auth_user_id=auth.uid() AND is_active;
 SELECT staff_user_id INTO STRICT staff FROM vv.staff_shifts WHERE facility_id=NEW.facility_id AND id=NEW.shift_id FOR UPDATE;
 IF sid IS NULL OR vv_private.staff_role(NEW.facility_id) IS NULL OR NEW.recorded_by IS DISTINCT FROM sid OR NEW.staff_user_id IS DISTINCT FROM staff THEN
  RAISE EXCEPTION 'Clock actor/shift identity mismatch' USING ERRCODE='42501';
 END IF;
 IF NEW.effective_at>clock_timestamp()+interval '120 seconds' THEN RAISE EXCEPTION 'Future clock event rejected'; END IF;
 IF NEW.event_type='CORRECTION' THEN
  SELECT * INTO STRICT original FROM vv.staff_clock_events WHERE facility_id=NEW.facility_id AND id=NEW.correction_of;
  IF vv_private.staff_role(NEW.facility_id)<>'SUPER_ADMIN' OR sid=NEW.staff_user_id OR original.shift_id<>NEW.shift_id OR original.staff_user_id<>NEW.staff_user_id OR original.event_type='CORRECTION' THEN
   RAISE EXCEPTION 'Independent supervisor correction required' USING ERRCODE='42501';
  END IF;
 ELSIF sid<>NEW.staff_user_id OR NEW.correction_reason IS NOT NULL THEN
  RAISE EXCEPTION 'Employee may record only own clock events' USING ERRCODE='42501';
 END IF;
 NEW.recorded_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER validate_clock_event BEFORE INSERT ON vv.staff_clock_events FOR EACH ROW EXECUTE FUNCTION vv_private.validate_clock_event();
CREATE TRIGGER immutable_clock_events BEFORE UPDATE OR DELETE ON vv.staff_clock_events FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();

-- H-2: only a new named human decision can change protected housing fields.
ALTER TABLE vv.housing_decisions ADD COLUMN approved_stay_tier INTEGER CHECK(approved_stay_tier IN (30,60,90));
REVOKE UPDATE ON vv.veterans FROM authenticated;
GRANT UPDATE(first_name,last_name,phone_number,assigned_case_manager_id) ON vv.veterans TO authenticated;
CREATE FUNCTION vv_private.guard_housing_fields() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.stay_tier<>30 OR NEW.extension_status<>'NONE' OR NOT NEW.is_active THEN RAISE EXCEPTION 'Initial housing status requires standard defaults' USING ERRCODE='42501'; END IF;
 ELSIF (NEW.stay_tier IS DISTINCT FROM OLD.stay_tier OR NEW.extension_status IS DISTINCT FROM OLD.extension_status OR NEW.is_active IS DISTINCT FROM OLD.is_active) AND pg_trigger_depth()<2 THEN
  RAISE EXCEPTION 'Protected housing fields require a named human decision' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_housing_fields BEFORE INSERT OR UPDATE ON vv.veterans FOR EACH ROW EXECUTE FUNCTION vv_private.guard_housing_fields();
CREATE FUNCTION vv_private.apply_housing_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tier INTEGER;
BEGIN
 SELECT stay_tier INTO STRICT tier FROM vv.veterans WHERE facility_id=NEW.facility_id AND id=NEW.veteran_id FOR UPDATE;
 IF NEW.decision_type='EXTENSION' THEN
  IF NEW.decision NOT IN ('APPROVED','DENIED') THEN RAISE EXCEPTION 'Invalid extension decision'; END IF;
  IF NEW.decision='APPROVED' THEN
   IF NEW.approved_stay_tier IS NULL OR NEW.approved_stay_tier<=tier THEN RAISE EXCEPTION 'Approved extension requires an increased stay tier'; END IF;
   UPDATE vv.veterans SET extension_status='APPROVED',stay_tier=NEW.approved_stay_tier WHERE facility_id=NEW.facility_id AND id=NEW.veteran_id;
  ELSE
   IF NEW.approved_stay_tier IS NOT NULL THEN RAISE EXCEPTION 'Denied extension cannot change tier'; END IF;
   UPDATE vv.veterans SET extension_status='DENIED' WHERE facility_id=NEW.facility_id AND id=NEW.veteran_id;
  END IF;
 ELSE
  IF NEW.approved_stay_tier IS NOT NULL THEN RAISE EXCEPTION 'Unexpected stay tier'; END IF;
  IF NEW.decision_type='EXIT' AND NEW.decision='APPROVED' THEN UPDATE vv.veterans SET is_active=false WHERE facility_id=NEW.facility_id AND id=NEW.veteran_id;
  ELSIF NEW.decision_type='REINSTATE' AND NEW.decision='APPROVED' THEN UPDATE vv.veterans SET is_active=true WHERE facility_id=NEW.facility_id AND id=NEW.veteran_id;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER apply_housing_decision AFTER INSERT ON vv.housing_decisions FOR EACH ROW EXECUTE FUNCTION vv_private.apply_housing_decision();

-- H-3: row guards do not intercept TRUNCATE; statement guards do.
DO $$ DECLARE n TEXT; BEGIN
 FOREACH n IN ARRAY ARRAY['verifiable_audit_ledger','ledger_archive_receipts','resident_consents','emergency_acknowledgments','housing_decisions','staff_clock_events','staff_breaks'] LOOP
  EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON vv.%I FOR EACH STATEMENT EXECUTE FUNCTION vv_private.reject_mutation()',n);
 END LOOP;
END $$;

-- H-4: closed category schemas shared with src/payload-policy.mjs.
CREATE FUNCTION vv_private.validate_ledger_payload(category TEXT,p JSONB) RETURNS BOOLEAN
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE permitted TEXT[]; k TEXT; item JSONB;
BEGIN
 permitted:=CASE category
  WHEN 'RECORD_CHANGED' THEN ARRAY['status','is_active','assigned_case_manager_id']
  WHEN 'SOS_ACKNOWLEDGED' THEN ARRAY['status','response_action']
  WHEN 'CLOCK_EVENT_RECORDED' THEN ARRAY['event_type','effective_at','is_paid']
  WHEN 'HOUSING_DECISION_RECORDED' THEN ARRAY['decision','stay_tier','extension_status'] ELSE NULL END;
 IF permitted IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR NOT(p ?& ARRAY['record_id','fields','field_hmacs']) OR (SELECT count(*) FROM jsonb_object_keys(p))<>3 THEN RETURN false; END IF;
 IF jsonb_typeof(p->'record_id') IS DISTINCT FROM 'string' OR (p->>'record_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR jsonb_typeof(p->'fields') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'field_hmacs') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 IF jsonb_array_length(p->'fields')<1 OR jsonb_array_length(p->'fields')>cardinality(permitted) OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(p->'fields'))<>jsonb_array_length(p->'fields') THEN RETURN false; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p->'fields') LOOP
  IF jsonb_typeof(item)<>'string' OR NOT((item#>>'{}')=ANY(permitted)) THEN RETURN false; END IF;
 END LOOP;
 IF (SELECT count(*) FROM jsonb_object_keys(p->'field_hmacs'))<>jsonb_array_length(p->'fields') THEN RETURN false; END IF;
 FOR k IN SELECT jsonb_object_keys(p->'field_hmacs') LOOP
  IF NOT(p->'fields' ? k) OR jsonb_typeof(p->'field_hmacs'->k)<>'string' OR (p->'field_hmacs'->>k)!~'^[0-9a-f]{64}$' THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION vv_private.guard_ledger_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE e JSONB;
BEGIN
 e:=convert_from(NEW.canonical_payload_bytes,'UTF8')::jsonb;
 IF NOT vv_private.validate_ledger_payload(e->>'event_category',e->'payload') THEN RAISE EXCEPTION 'Ledger payload privacy policy rejected' USING ERRCODE='22023'; END IF;
 IF e->>'amendment_reason' IS NOT NULL AND e->>'amendment_reason' NOT IN ('DATA_CORRECTION','TIME_CORRECTION','DECISION_CORRECTION') THEN RAISE EXCEPTION 'Ledger correction reason code required'; END IF;
 IF abs(extract(epoch FROM clock_timestamp()-NEW.timestamp_utc))>120 THEN RAISE EXCEPTION 'Ledger timestamp outside 120 second window'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_ledger_insert BEFORE INSERT ON vv.verifiable_audit_ledger FOR EACH ROW EXECUTE FUNCTION vv_private.guard_ledger_insert();
-- L-2 additional defense: at most one successor for each global-chain hash.
ALTER TABLE vv.verifiable_audit_ledger ADD CONSTRAINT ledger_one_successor UNIQUE(previous_record_hash);
ALTER FUNCTION vv.append_ledger(UUID,BYTEA) SET lock_timeout='2s';

-- H-5: complete SQL export, privileged custodian only. No end-user role membership.
CREATE ROLE vv_custodian NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA vv TO vv_custodian;
CREATE FUNCTION vv.export_ledger() RETURNS SETOF JSONB LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('facility_id',facility_id::text,'sequence_id',sequence_id::text,'record_uuid',record_uuid::text,'timestamp_utc',to_char(timestamp_utc AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'actor_id',actor_id::text,'actor_role',actor_role,'actor_signature_token',actor_signature_token,'event_category',event_category,'target_veteran_id',target_veteran_id::text,'canonical_payload_base64',replace(encode(canonical_payload_bytes,'base64'),chr(10),''),'amends_sequence_id',amends_sequence_id::text,'amendment_reason',amendment_reason,'previous_record_hash',previous_record_hash,'current_record_hash',current_record_hash)
 FROM vv.verifiable_audit_ledger ORDER BY sequence_id
$$;
REVOKE ALL ON FUNCTION vv.export_ledger() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vv.export_ledger() TO vv_custodian;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vv_private FROM PUBLIC;
COMMIT;
