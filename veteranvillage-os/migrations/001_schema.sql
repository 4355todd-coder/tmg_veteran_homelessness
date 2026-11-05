-- Generated from authoritative V1.2.0; additions documented in ADR-001.
BEGIN;
CREATE SCHEMA vv; CREATE SCHEMA vv_private;
REVOKE ALL ON SCHEMA vv_private FROM PUBLIC; REVOKE ALL ON SCHEMA vv FROM PUBLIC;
CREATE TABLE vv_private.facilities (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), code TEXT UNIQUE NOT NULL);
CREATE TABLE vv_private.memberships (facility_id UUID NOT NULL REFERENCES vv_private.facilities(id), auth_user_id UUID NOT NULL REFERENCES auth.users(id), role TEXT NOT NULL CHECK(role IN ('RESIDENT','SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE','AUDITOR')), resident_id UUID, active BOOLEAN NOT NULL DEFAULT true, PRIMARY KEY(facility_id,auth_user_id), CHECK((role='RESIDENT') = (resident_id IS NOT NULL)));
ALTER TABLE vv_private.facilities ADD UNIQUE(id,code);
CREATE TABLE vv.locations (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  building_name TEXT NOT NULL,
  room_number TEXT NOT NULL,
  bed_identifier TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id),
  UNIQUE(facility_id,building_name,room_number,bed_identifier)
);
CREATE INDEX locations_facility_idx ON vv.locations(facility_id);
CREATE TABLE vv.staff_users (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id),
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE','AUDITOR')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id)
);
CREATE INDEX staff_users_facility_idx ON vv.staff_users(facility_id);
CREATE TABLE vv.veterans (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  assigned_case_manager_id UUID  ,
  intake_date DATE NOT NULL,
  stay_tier INTEGER NOT NULL DEFAULT 30 CHECK(stay_tier IN (30,60,90)),
  extension_status TEXT NOT NULL DEFAULT 'NONE' CHECK(extension_status IN ('NONE','ELIGIBLE','REQUESTED','APPROVED','DENIED')),
  phone_number TEXT ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id)
);
CREATE INDEX veterans_facility_idx ON vv.veterans(facility_id);
CREATE TABLE vv.bed_assignments (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  location_id UUID  NOT NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ ,
  UNIQUE(facility_id,id),
  CHECK(released_at IS NULL OR released_at > assigned_at)
);
CREATE INDEX bed_assignments_facility_idx ON vv.bed_assignments(facility_id);
CREATE UNIQUE INDEX bed_assignments_baseline_0 ON vv.bed_assignments(location_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX bed_assignments_baseline_1 ON vv.bed_assignments(veteran_id) WHERE released_at IS NULL;
CREATE TABLE vv.resident_consents (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  consent_type TEXT NOT NULL CHECK(consent_type IN ('GEOFENCE','VOICE')),
  policy_version TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('GRANTED','WITHDRAWN','DECLINED')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by UUID ,
  channel TEXT NOT NULL,
  evidence_reference TEXT ,
  UNIQUE(facility_id,id)
);
CREATE INDEX resident_consents_facility_idx ON vv.resident_consents(facility_id);
CREATE TABLE vv.staff_shifts (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_user_id UUID  NOT NULL,
  scheduled_start TIMESTAMPTZ NOT NULL,
  scheduled_end TIMESTAMPTZ NOT NULL,
  clock_in_time TIMESTAMPTZ ,
  clock_out_time TIMESTAMPTZ ,
  duty_role_title TEXT NOT NULL,
  station_location TEXT NOT NULL,
  supervisor_signoff_id UUID  ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id),
  CHECK(scheduled_end > scheduled_start),
  CHECK(clock_out_time IS NULL OR (clock_in_time IS NOT NULL AND clock_out_time >= clock_in_time))
);
CREATE INDEX staff_shifts_facility_idx ON vv.staff_shifts(facility_id);
CREATE TABLE vv.staff_breaks (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID  NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ ,
  is_paid BOOLEAN NOT NULL,
  coverage_replacement_shift_id UUID ,
  UNIQUE(facility_id,id),
  CHECK(ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX staff_breaks_facility_idx ON vv.staff_breaks(facility_id);
CREATE TABLE vv.coverage_requirements (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_code TEXT NOT NULL,
  duty_role_title TEXT NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ ,
  required_count INTEGER NOT NULL CHECK(required_count >= 0),
  source_document_ref TEXT NOT NULL,
  approved_by UUID  NOT NULL,
  UNIQUE(facility_id,id),
  FOREIGN KEY(facility_id,facility_code) REFERENCES vv_private.facilities(id,code),
  CHECK(effective_until IS NULL OR effective_until > effective_from)
);
CREATE INDEX coverage_requirements_facility_idx ON vv.coverage_requirements(facility_id);
CREATE TABLE vv.coverage_gap_events (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_code TEXT NOT NULL,
  duty_role_title TEXT NOT NULL,
  gap_started_at TIMESTAMPTZ NOT NULL,
  gap_ended_at TIMESTAMPTZ ,
  status TEXT NOT NULL CHECK(status IN ('OPEN','ACKNOWLEDGED','RESOLVED','FALSE_POSITIVE')),
  reason TEXT NOT NULL,
  acknowledged_by UUID  ,
  acknowledged_at TIMESTAMPTZ ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id),
  FOREIGN KEY(facility_id,facility_code) REFERENCES vv_private.facilities(id,code)
);
CREATE INDEX coverage_gap_events_facility_idx ON vv.coverage_gap_events(facility_id);
CREATE TABLE vv.presence_logs (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('ON_PROPERTY','AWAY_AUTHORIZED_PASS','AWAY_GENERAL')),
  verification_source TEXT NOT NULL CHECK(verification_source IN ('VOLUNTARY_GEOFENCE','KIOSK_INTERACTION','STAFF_OVERRIDE')),
  event_timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id)
);
CREATE INDEX presence_logs_facility_idx ON vv.presence_logs(facility_id);
CREATE TABLE vv.nightly_checks (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  check_date DATE NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('CONFIRMED_ON_SITE','PERMITTED_LEAVE','UNACCOUNTED','STAFF_VERIFIED')),
  method TEXT NOT NULL CHECK(method IN ('APP_SELF','KIOSK','VOICE_AGENT','STAFF_DOOR_VISIT')),
  verified_on_site BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id)
);
CREATE INDEX nightly_checks_facility_idx ON vv.nightly_checks(facility_id);
CREATE TABLE vv.meal_logs (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  meal_slot TEXT NOT NULL CHECK(meal_slot IN ('BREAKFAST_8AM','LUNCH_12PM','DINNER_6PM')),
  source TEXT NOT NULL CHECK(source IN ('FREEZER','PANTRY_SELF','SPONSORED','SKIPPED','OFF_SITE')),
  item_taken TEXT ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id)
);
CREATE INDEX meal_logs_facility_idx ON vv.meal_logs(facility_id);
CREATE TABLE vv.emergency_alerts (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  ,
  location_id UUID  ,
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ACKNOWLEDGED','DISPATCHED','RESOLVED','FALSE_ALARM')),
  resolved_by_staff_id UUID  ,
  resolution_notes TEXT ,
  resolved_at TIMESTAMPTZ ,
  client_event_id UUID UNIQUE NOT NULL,
  UNIQUE(facility_id,id)
);
CREATE INDEX emergency_alerts_facility_idx ON vv.emergency_alerts(facility_id);
CREATE TABLE vv.emergency_dispatch_attempts (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID  NOT NULL,
  channel TEXT NOT NULL CHECK(channel IN ('WEBSOCKET','TWILIO','TELNYX','LOCAL_GATEWAY','LOCAL_SIREN')),
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_message_id TEXT ,
  delivery_state TEXT NOT NULL CHECK(delivery_state IN ('QUEUED','SENT','DELIVERED','FAILED','UNKNOWN')),
  failure_code TEXT ,
  idempotency_key TEXT UNIQUE NOT NULL,
  UNIQUE(facility_id,id)
);
CREATE INDEX emergency_dispatch_attempts_facility_idx ON vv.emergency_dispatch_attempts(facility_id);
CREATE TABLE vv.emergency_acknowledgments (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID  NOT NULL,
  staff_user_id UUID  NOT NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  response_action TEXT NOT NULL,
  UNIQUE(facility_id,id)
);
CREATE INDEX emergency_acknowledgments_facility_idx ON vv.emergency_acknowledgments(facility_id);
CREATE TABLE vv.housing_stabilization_goals (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  housing_track TEXT NOT NULL CHECK(housing_track IN ('HUD_VASH','SSVF_RAPID_REHOUSING','INDEPENDENT','FAMILY_REUNIFICATION')),
  voucher_status TEXT NOT NULL DEFAULT 'NOT_APPLIED' CHECK(voucher_status IN ('NOT_APPLIED','APPLICATION_PENDING','VOUCHER_ISSUED','UNIT_SEARCHING','INSPECTION_PENDING','LEASE_SIGNED')),
  target_transition_date DATE ,
  actual_exit_date DATE ,
  exit_destination_type TEXT ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id)
);
CREATE INDEX housing_stabilization_goals_facility_idx ON vv.housing_stabilization_goals(facility_id);
CREATE TABLE vv.housing_barrier_actions (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id UUID  NOT NULL,
  barrier_type TEXT NOT NULL CHECK(barrier_type IN ('ID_RESTORATION','BENEFITS_CLAIM','DEBT_RESOLUTION','LANDLORD_NEGOTIATION','SECURITY_DEPOSIT','OTHER')),
  action_item TEXT NOT NULL,
  assigned_staff_id UUID  ,
  due_date DATE ,
  is_resolved BOOLEAN NOT NULL DEFAULT false,
  resolved_date DATE ,
  UNIQUE(facility_id,id)
);
CREATE INDEX housing_barrier_actions_facility_idx ON vv.housing_barrier_actions(facility_id);
CREATE TABLE vv.housing_decisions (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  decision_type TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT NOT NULL,
  authorized_by UUID  NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  appeal_information TEXT ,
  UNIQUE(facility_id,id)
);
CREATE INDEX housing_decisions_facility_idx ON vv.housing_decisions(facility_id);
CREATE TABLE vv.transport_requests (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  destination_name TEXT NOT NULL,
  destination_address TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('VA_MEDICAL','PHARMACY','HOUSING_SEARCH','LEGAL_WORK','PERSONAL')),
  departure_time TIMESTAMPTZ NOT NULL,
  return_time TIMESTAMPTZ ,
  mobility_needs TEXT NOT NULL DEFAULT 'STANDARD' CHECK(mobility_needs IN ('STANDARD','WHEELCHAIR','WALKER','OTHER')),
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK(status IN ('REQUESTED','APPROVED','DISPATCHED','COMPLETED','DENIED')),
  assigned_driver_id UUID  ,
  UNIQUE(facility_id,id)
);
CREATE INDEX transport_requests_facility_idx ON vv.transport_requests(facility_id);
CREATE TABLE vv.resident_admin_tasks (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  veteran_id UUID  NOT NULL,
  assigned_staff_id UUID  NOT NULL,
  task_title TEXT NOT NULL,
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','OVERDUE','COMPLETED','EXEMPT')),
  completed_at TIMESTAMPTZ ,
  compliance_notes TEXT ,
  UNIQUE(facility_id,id)
);
CREATE INDEX resident_admin_tasks_facility_idx ON vv.resident_admin_tasks(facility_id);
CREATE TABLE vv.agency_events (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_name TEXT NOT NULL,
  event_title TEXT NOT NULL,
  event_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  slot_duration_minutes INTEGER NOT NULL DEFAULT 30,
  location_description TEXT NOT NULL,
  UNIQUE(facility_id,id),
  CHECK(end_time > start_time),
  CHECK(slot_duration_minutes > 0)
);
CREATE INDEX agency_events_facility_idx ON vv.agency_events(facility_id);
CREATE TABLE vv.feedback_tickets (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_type TEXT NOT NULL CHECK(ticket_type IN ('COMPLAINT','SUGGESTION')),
  is_anonymous BOOLEAN NOT NULL DEFAULT false,
  veteran_id UUID  ,
  category TEXT NOT NULL CHECK(category IN ('FACILITY','FOOD_PANTRY','NOISE','STAFF_CONDUCT','SAFETY','GENERAL')),
  severity TEXT NOT NULL DEFAULT 'STANDARD' CHECK(severity IN ('LOW','STANDARD','URGENT')),
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK(status IN ('SUBMITTED','UNDER_REVIEW','ACTION_TAKEN','RESOLVED')),
  admin_restricted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  subject_staff_id UUID,
  UNIQUE(facility_id,id)
);
CREATE INDEX feedback_tickets_facility_idx ON vv.feedback_tickets(facility_id);
CREATE TABLE vv.verifiable_audit_ledger (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  sequence_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  record_uuid UUID UNIQUE NOT NULL,
  timestamp_utc TIMESTAMPTZ NOT NULL,
  actor_id UUID NOT NULL,
  actor_role TEXT NOT NULL,
  actor_signature_token TEXT NOT NULL,
  event_category TEXT NOT NULL,
  target_veteran_id UUID  ,
  canonical_payload_bytes BYTEA NOT NULL,
  amends_sequence_id BIGINT ,
  amendment_reason TEXT ,
  previous_record_hash TEXT NOT NULL,
  current_record_hash TEXT UNIQUE NOT NULL,
  UNIQUE(facility_id,sequence_id),
  CHECK(octet_length(canonical_payload_bytes)>0),
  CHECK(previous_record_hash ~ '^[0-9a-f]{64}$'),
  CHECK(current_record_hash ~ '^[0-9a-f]{64}$'),
  CHECK(amends_sequence_id IS NULL OR (amends_sequence_id < sequence_id AND length(trim(amendment_reason)) > 0))
);
CREATE INDEX verifiable_audit_ledger_facility_idx ON vv.verifiable_audit_ledger(facility_id);
CREATE TABLE vv.ledger_archive_receipts (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ledger_sequence_from BIGINT NOT NULL,
  ledger_sequence_to BIGINT NOT NULL,
  merkle_root TEXT NOT NULL,
  object_uri TEXT NOT NULL,
  object_version_id TEXT NOT NULL,
  retention_until TIMESTAMPTZ NOT NULL,
  object_lock_mode TEXT NOT NULL CHECK(object_lock_mode='COMPLIANCE'),
  tsa_token_object_uri TEXT ,
  anchored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id,id),
  CHECK(ledger_sequence_to >= ledger_sequence_from)
);
CREATE INDEX ledger_archive_receipts_facility_idx ON vv.ledger_archive_receipts(facility_id);
CREATE TABLE vv.audit_export_jobs (
  facility_id UUID NOT NULL REFERENCES vv_private.facilities(id),
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by UUID  NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL,
  verification_result JSONB ,
  artifact_uri TEXT ,
  certifier_id UUID ,
  UNIQUE(facility_id,id)
);
CREATE INDEX audit_export_jobs_facility_idx ON vv.audit_export_jobs(facility_id);
ALTER TABLE vv.veterans ADD FOREIGN KEY(facility_id,assigned_case_manager_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.bed_assignments ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.bed_assignments ADD FOREIGN KEY(facility_id,location_id) REFERENCES vv.locations(facility_id,id);
ALTER TABLE vv.resident_consents ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.staff_shifts ADD FOREIGN KEY(facility_id,staff_user_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.staff_shifts ADD FOREIGN KEY(facility_id,supervisor_signoff_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.staff_breaks ADD FOREIGN KEY(facility_id,shift_id) REFERENCES vv.staff_shifts(facility_id,id);
ALTER TABLE vv.staff_breaks ADD FOREIGN KEY(facility_id,coverage_replacement_shift_id) REFERENCES vv.staff_shifts(facility_id,id);
ALTER TABLE vv.coverage_requirements ADD FOREIGN KEY(facility_id,approved_by) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.coverage_gap_events ADD FOREIGN KEY(facility_id,acknowledged_by) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.presence_logs ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.nightly_checks ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.meal_logs ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.emergency_alerts ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.emergency_alerts ADD FOREIGN KEY(facility_id,location_id) REFERENCES vv.locations(facility_id,id);
ALTER TABLE vv.emergency_alerts ADD FOREIGN KEY(facility_id,resolved_by_staff_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.emergency_dispatch_attempts ADD FOREIGN KEY(facility_id,alert_id) REFERENCES vv.emergency_alerts(facility_id,id);
ALTER TABLE vv.emergency_acknowledgments ADD FOREIGN KEY(facility_id,alert_id) REFERENCES vv.emergency_alerts(facility_id,id);
ALTER TABLE vv.emergency_acknowledgments ADD FOREIGN KEY(facility_id,staff_user_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.housing_stabilization_goals ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.housing_barrier_actions ADD FOREIGN KEY(facility_id,goal_id) REFERENCES vv.housing_stabilization_goals(facility_id,id);
ALTER TABLE vv.housing_barrier_actions ADD FOREIGN KEY(facility_id,assigned_staff_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.housing_decisions ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.housing_decisions ADD FOREIGN KEY(facility_id,authorized_by) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.transport_requests ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.transport_requests ADD FOREIGN KEY(facility_id,assigned_driver_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.resident_admin_tasks ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.resident_admin_tasks ADD FOREIGN KEY(facility_id,assigned_staff_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.feedback_tickets ADD FOREIGN KEY(facility_id,veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.feedback_tickets ADD FOREIGN KEY(facility_id,subject_staff_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.verifiable_audit_ledger ADD FOREIGN KEY(facility_id,target_veteran_id) REFERENCES vv.veterans(facility_id,id);
ALTER TABLE vv.verifiable_audit_ledger ADD FOREIGN KEY(facility_id,amends_sequence_id) REFERENCES vv.verifiable_audit_ledger(facility_id,sequence_id);
ALTER TABLE vv.audit_export_jobs ADD FOREIGN KEY(facility_id,requested_by) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv.audit_export_jobs ADD FOREIGN KEY(facility_id,certifier_id) REFERENCES vv.staff_users(facility_id,id);
ALTER TABLE vv_private.memberships ADD FOREIGN KEY(facility_id,resident_id) REFERENCES vv.veterans(facility_id,id);
CREATE FUNCTION vv_private.staff_role(f UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT m.role FROM vv_private.memberships m JOIN vv.staff_users s ON s.facility_id=m.facility_id AND s.auth_user_id=m.auth_user_id AND s.role=m.role AND s.is_active WHERE m.facility_id=f AND m.auth_user_id=auth.uid() AND m.active AND m.role<>'RESIDENT' AND auth.jwt()->>'aal'='aal2' $$;
CREATE FUNCTION vv_private.is_resident(f UUID,r UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT EXISTS(SELECT 1 FROM vv_private.memberships m JOIN vv.veterans v ON v.facility_id=m.facility_id AND v.id=m.resident_id AND v.auth_user_id=m.auth_user_id AND v.is_active WHERE m.facility_id=f AND m.auth_user_id=auth.uid() AND m.active AND m.role='RESIDENT' AND m.resident_id=r) $$;
CREATE FUNCTION vv_private.facility_member(f UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT vv_private.staff_role(f) IS NOT NULL OR EXISTS(SELECT 1 FROM vv_private.memberships m JOIN vv.veterans v ON v.facility_id=m.facility_id AND v.id=m.resident_id AND v.auth_user_id=m.auth_user_id AND v.is_active WHERE m.facility_id=f AND m.auth_user_id=auth.uid() AND m.active AND m.role='RESIDENT') $$;
CREATE FUNCTION vv_private.own_staff(f UUID,sid UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT EXISTS(SELECT 1 FROM vv.staff_users WHERE facility_id=f AND id=sid AND auth_user_id=auth.uid() AND is_active) $$;
CREATE FUNCTION vv_private.reject_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RAISE EXCEPTION 'Immutable record: append a correction' USING ERRCODE='42501'; END $$;
GRANT USAGE ON SCHEMA vv, vv_private TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vv_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vv_private.staff_role(UUID),vv_private.is_resident(UUID,UUID),vv_private.facility_member(UUID),vv_private.own_staff(UUID,UUID) TO authenticated;
ALTER TABLE vv.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.locations FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.locations TO authenticated;
CREATE POLICY read_locations ON vv.locations FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','MAINTENANCE','AUDITOR'));
GRANT INSERT ON vv.locations TO authenticated;
CREATE POLICY insert_locations ON vv.locations FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','MAINTENANCE'));
GRANT UPDATE ON vv.locations TO authenticated;
CREATE POLICY update_locations ON vv.locations FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','MAINTENANCE')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','MAINTENANCE'));
ALTER TABLE vv.staff_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.staff_users FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.staff_users TO authenticated;
CREATE POLICY read_staff_users ON vv.staff_users FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR') OR (auth_user_id=auth.uid() AND vv_private.staff_role(facility_id) IS NOT NULL));
ALTER TABLE vv.veterans ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.veterans FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.veterans TO authenticated;
CREATE POLICY read_veterans ON vv.veterans FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','AUDITOR') OR vv_private.is_resident(facility_id,id));
GRANT INSERT ON vv.veterans TO authenticated;
CREATE POLICY insert_veterans ON vv.veterans FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
GRANT UPDATE ON vv.veterans TO authenticated;
CREATE POLICY update_veterans ON vv.veterans FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
ALTER TABLE vv.bed_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.bed_assignments FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.bed_assignments TO authenticated;
CREATE POLICY read_bed_assignments ON vv.bed_assignments FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.bed_assignments TO authenticated;
CREATE POLICY insert_bed_assignments ON vv.bed_assignments FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
GRANT UPDATE ON vv.bed_assignments TO authenticated;
CREATE POLICY update_bed_assignments ON vv.bed_assignments FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
ALTER TABLE vv.resident_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.resident_consents FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.resident_consents TO authenticated;
CREATE POLICY read_resident_consents ON vv.resident_consents FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.resident_consents TO authenticated;
CREATE POLICY insert_resident_consents ON vv.resident_consents FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
CREATE TRIGGER immutable_resident_consents BEFORE UPDATE OR DELETE ON vv.resident_consents FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();
ALTER TABLE vv.staff_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.staff_shifts FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.staff_shifts TO authenticated;
CREATE POLICY read_staff_shifts ON vv.staff_shifts FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR'));
GRANT INSERT ON vv.staff_shifts TO authenticated;
CREATE POLICY insert_staff_shifts ON vv.staff_shifts FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
GRANT UPDATE ON vv.staff_shifts TO authenticated;
CREATE POLICY update_staff_shifts ON vv.staff_shifts FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
ALTER TABLE vv.staff_breaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.staff_breaks FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.staff_breaks TO authenticated;
CREATE POLICY read_staff_breaks ON vv.staff_breaks FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR'));
GRANT INSERT ON vv.staff_breaks TO authenticated;
CREATE POLICY insert_staff_breaks ON vv.staff_breaks FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
GRANT UPDATE ON vv.staff_breaks TO authenticated;
CREATE POLICY update_staff_breaks ON vv.staff_breaks FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
ALTER TABLE vv.coverage_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.coverage_requirements FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.coverage_requirements TO authenticated;
CREATE POLICY read_coverage_requirements ON vv.coverage_requirements FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR'));
GRANT INSERT ON vv.coverage_requirements TO authenticated;
CREATE POLICY insert_coverage_requirements ON vv.coverage_requirements FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN'));
GRANT UPDATE ON vv.coverage_requirements TO authenticated;
CREATE POLICY update_coverage_requirements ON vv.coverage_requirements FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN'));
ALTER TABLE vv.coverage_gap_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.coverage_gap_events FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.coverage_gap_events TO authenticated;
CREATE POLICY read_coverage_gap_events ON vv.coverage_gap_events FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR'));
GRANT INSERT ON vv.coverage_gap_events TO authenticated;
CREATE POLICY insert_coverage_gap_events ON vv.coverage_gap_events FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
GRANT UPDATE ON vv.coverage_gap_events TO authenticated;
CREATE POLICY update_coverage_gap_events ON vv.coverage_gap_events FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
ALTER TABLE vv.presence_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.presence_logs FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.presence_logs TO authenticated;
CREATE POLICY read_presence_logs ON vv.presence_logs FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.presence_logs TO authenticated;
CREATE POLICY insert_presence_logs ON vv.presence_logs FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
GRANT UPDATE ON vv.presence_logs TO authenticated;
CREATE POLICY update_presence_logs ON vv.presence_logs FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
ALTER TABLE vv.nightly_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.nightly_checks FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.nightly_checks TO authenticated;
CREATE POLICY read_nightly_checks ON vv.nightly_checks FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.nightly_checks TO authenticated;
CREATE POLICY insert_nightly_checks ON vv.nightly_checks FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
GRANT UPDATE ON vv.nightly_checks TO authenticated;
CREATE POLICY update_nightly_checks ON vv.nightly_checks FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
ALTER TABLE vv.meal_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.meal_logs FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.meal_logs TO authenticated;
CREATE POLICY read_meal_logs ON vv.meal_logs FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.meal_logs TO authenticated;
CREATE POLICY insert_meal_logs ON vv.meal_logs FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
GRANT UPDATE ON vv.meal_logs TO authenticated;
CREATE POLICY update_meal_logs ON vv.meal_logs FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'));
ALTER TABLE vv.emergency_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.emergency_alerts FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.emergency_alerts TO authenticated;
CREATE POLICY read_emergency_alerts ON vv.emergency_alerts FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.emergency_alerts TO authenticated;
CREATE POLICY insert_emergency_alerts ON vv.emergency_alerts FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
GRANT UPDATE ON vv.emergency_alerts TO authenticated;
CREATE POLICY update_emergency_alerts ON vv.emergency_alerts FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
ALTER TABLE vv.emergency_dispatch_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.emergency_dispatch_attempts FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.emergency_dispatch_attempts TO authenticated;
CREATE POLICY read_emergency_dispatch_attempts ON vv.emergency_dispatch_attempts FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR'));
GRANT INSERT ON vv.emergency_dispatch_attempts TO authenticated;
CREATE POLICY insert_emergency_dispatch_attempts ON vv.emergency_dispatch_attempts FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
GRANT UPDATE ON vv.emergency_dispatch_attempts TO authenticated;
CREATE POLICY update_emergency_dispatch_attempts ON vv.emergency_dispatch_attempts FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
ALTER TABLE vv.emergency_acknowledgments ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.emergency_acknowledgments FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.emergency_acknowledgments TO authenticated;
CREATE POLICY read_emergency_acknowledgments ON vv.emergency_acknowledgments FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER','AUDITOR'));
GRANT INSERT ON vv.emergency_acknowledgments TO authenticated;
CREATE POLICY insert_emergency_acknowledgments ON vv.emergency_acknowledgments FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','DUTY_OFFICER'));
CREATE TRIGGER immutable_emergency_acknowledgments BEFORE UPDATE OR DELETE ON vv.emergency_acknowledgments FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();
ALTER TABLE vv.housing_stabilization_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.housing_stabilization_goals FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.housing_stabilization_goals TO authenticated;
CREATE POLICY read_housing_stabilization_goals ON vv.housing_stabilization_goals FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.housing_stabilization_goals TO authenticated;
CREATE POLICY insert_housing_stabilization_goals ON vv.housing_stabilization_goals FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'));
GRANT UPDATE ON vv.housing_stabilization_goals TO authenticated;
CREATE POLICY update_housing_stabilization_goals ON vv.housing_stabilization_goals FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'));
ALTER TABLE vv.housing_barrier_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.housing_barrier_actions FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.housing_barrier_actions TO authenticated;
CREATE POLICY read_housing_barrier_actions ON vv.housing_barrier_actions FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST','AUDITOR'));
GRANT INSERT ON vv.housing_barrier_actions TO authenticated;
CREATE POLICY insert_housing_barrier_actions ON vv.housing_barrier_actions FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'));
GRANT UPDATE ON vv.housing_barrier_actions TO authenticated;
CREATE POLICY update_housing_barrier_actions ON vv.housing_barrier_actions FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'));
ALTER TABLE vv.housing_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.housing_decisions FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.housing_decisions TO authenticated;
CREATE POLICY read_housing_decisions ON vv.housing_decisions FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.housing_decisions TO authenticated;
CREATE POLICY insert_housing_decisions ON vv.housing_decisions FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'));
CREATE TRIGGER immutable_housing_decisions BEFORE UPDATE OR DELETE ON vv.housing_decisions FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();
ALTER TABLE vv.transport_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.transport_requests FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.transport_requests TO authenticated;
CREATE POLICY read_transport_requests ON vv.transport_requests FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DRIVER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.transport_requests TO authenticated;
CREATE POLICY insert_transport_requests ON vv.transport_requests FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DRIVER'));
GRANT UPDATE ON vv.transport_requests TO authenticated;
CREATE POLICY update_transport_requests ON vv.transport_requests FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DRIVER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','DRIVER'));
ALTER TABLE vv.resident_admin_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.resident_admin_tasks FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.resident_admin_tasks TO authenticated;
CREATE POLICY read_resident_admin_tasks ON vv.resident_admin_tasks FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER','AUDITOR') OR vv_private.is_resident(facility_id,veteran_id));
GRANT INSERT ON vv.resident_admin_tasks TO authenticated;
CREATE POLICY insert_resident_admin_tasks ON vv.resident_admin_tasks FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
GRANT UPDATE ON vv.resident_admin_tasks TO authenticated;
CREATE POLICY update_resident_admin_tasks ON vv.resident_admin_tasks FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
ALTER TABLE vv.agency_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.agency_events FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.agency_events TO authenticated;
CREATE POLICY read_agency_events ON vv.agency_events FOR SELECT TO authenticated USING (vv_private.facility_member(facility_id));
GRANT INSERT ON vv.agency_events TO authenticated;
CREATE POLICY insert_agency_events ON vv.agency_events FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
GRANT UPDATE ON vv.agency_events TO authenticated;
CREATE POLICY update_agency_events ON vv.agency_events FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','CASE_MANAGER'));
ALTER TABLE vv.feedback_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.feedback_tickets FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.feedback_tickets TO authenticated;
CREATE POLICY read_feedback_tickets ON vv.feedback_tickets FOR SELECT TO authenticated USING ((vv_private.staff_role(facility_id)='AUDITOR' AND (subject_staff_id IS NULL OR NOT vv_private.own_staff(facility_id,subject_staff_id))) OR vv_private.is_resident(facility_id,veteran_id));
ALTER TABLE vv.verifiable_audit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.verifiable_audit_ledger FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.verifiable_audit_ledger TO authenticated;
CREATE POLICY read_verifiable_audit_ledger ON vv.verifiable_audit_ledger FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('AUDITOR','SUPER_ADMIN'));
CREATE TRIGGER immutable_verifiable_audit_ledger BEFORE UPDATE OR DELETE ON vv.verifiable_audit_ledger FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();
ALTER TABLE vv.ledger_archive_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.ledger_archive_receipts FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.ledger_archive_receipts TO authenticated;
CREATE POLICY read_ledger_archive_receipts ON vv.ledger_archive_receipts FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('AUDITOR','SUPER_ADMIN'));
CREATE TRIGGER immutable_ledger_archive_receipts BEFORE UPDATE OR DELETE ON vv.ledger_archive_receipts FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();
ALTER TABLE vv.audit_export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE vv.audit_export_jobs FORCE ROW LEVEL SECURITY;
GRANT SELECT ON vv.audit_export_jobs TO authenticated;
CREATE POLICY read_audit_export_jobs ON vv.audit_export_jobs FOR SELECT TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR'));
GRANT INSERT ON vv.audit_export_jobs TO authenticated;
CREATE POLICY insert_audit_export_jobs ON vv.audit_export_jobs FOR INSERT TO authenticated WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR'));
GRANT UPDATE ON vv.audit_export_jobs TO authenticated;
CREATE POLICY update_audit_export_jobs ON vv.audit_export_jobs FOR UPDATE TO authenticated USING (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR')) WITH CHECK (vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR'));
CREATE FUNCTION vv_private.fixed_facility() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN IF NEW.facility_id <> OLD.facility_id THEN RAISE EXCEPTION 'Facility reassignment forbidden' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
CREATE FUNCTION vv_private.bind_actor() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$ DECLARE sid UUID; BEGIN SELECT id INTO STRICT sid FROM vv.staff_users WHERE facility_id=NEW.facility_id AND auth_user_id=auth.uid() AND is_active; IF TG_TABLE_NAME='housing_decisions' THEN IF NEW.authorized_by<>sid OR length(trim(NEW.reason))=0 OR coalesce(length(trim(NEW.appeal_information)),0)=0 THEN RAISE EXCEPTION 'Named human approver, reason and appeal required' USING ERRCODE='42501'; END IF; ELSIF TG_TABLE_NAME='emergency_acknowledgments' THEN IF NEW.staff_user_id<>sid THEN RAISE EXCEPTION 'Cannot acknowledge for another staff member' USING ERRCODE='42501'; END IF; ELSIF TG_TABLE_NAME='resident_consents' THEN IF NEW.recorded_by IS DISTINCT FROM sid THEN RAISE EXCEPTION 'Consent recorder must match authenticated staff' USING ERRCODE='42501'; END IF; END IF; RETURN NEW; END $$;
CREATE TRIGGER fixed_facility_locations BEFORE UPDATE ON vv.locations FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_staff_users BEFORE UPDATE ON vv.staff_users FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_veterans BEFORE UPDATE ON vv.veterans FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_bed_assignments BEFORE UPDATE ON vv.bed_assignments FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_resident_consents BEFORE UPDATE ON vv.resident_consents FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_staff_shifts BEFORE UPDATE ON vv.staff_shifts FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_staff_breaks BEFORE UPDATE ON vv.staff_breaks FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_coverage_requirements BEFORE UPDATE ON vv.coverage_requirements FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_coverage_gap_events BEFORE UPDATE ON vv.coverage_gap_events FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_presence_logs BEFORE UPDATE ON vv.presence_logs FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_nightly_checks BEFORE UPDATE ON vv.nightly_checks FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_meal_logs BEFORE UPDATE ON vv.meal_logs FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_emergency_alerts BEFORE UPDATE ON vv.emergency_alerts FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_emergency_dispatch_attempts BEFORE UPDATE ON vv.emergency_dispatch_attempts FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_emergency_acknowledgments BEFORE UPDATE ON vv.emergency_acknowledgments FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_housing_stabilization_goals BEFORE UPDATE ON vv.housing_stabilization_goals FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_housing_barrier_actions BEFORE UPDATE ON vv.housing_barrier_actions FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_housing_decisions BEFORE UPDATE ON vv.housing_decisions FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_transport_requests BEFORE UPDATE ON vv.transport_requests FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_resident_admin_tasks BEFORE UPDATE ON vv.resident_admin_tasks FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_agency_events BEFORE UPDATE ON vv.agency_events FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_feedback_tickets BEFORE UPDATE ON vv.feedback_tickets FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_verifiable_audit_ledger BEFORE UPDATE ON vv.verifiable_audit_ledger FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_ledger_archive_receipts BEFORE UPDATE ON vv.ledger_archive_receipts FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER fixed_facility_audit_export_jobs BEFORE UPDATE ON vv.audit_export_jobs FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();
CREATE TRIGGER bind_actor_housing_decisions BEFORE INSERT ON vv.housing_decisions FOR EACH ROW EXECUTE FUNCTION vv_private.bind_actor();
CREATE TRIGGER bind_actor_emergency_acknowledgments BEFORE INSERT ON vv.emergency_acknowledgments FOR EACH ROW EXECUTE FUNCTION vv_private.bind_actor();
CREATE TRIGGER bind_actor_resident_consents BEFORE INSERT ON vv.resident_consents FOR EACH ROW EXECUTE FUNCTION vv_private.bind_actor();

REVOKE ALL ON ALL TABLES IN SCHEMA vv_private FROM PUBLIC,authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA vv FROM PUBLIC,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vv_private FROM PUBLIC;
COMMIT;
