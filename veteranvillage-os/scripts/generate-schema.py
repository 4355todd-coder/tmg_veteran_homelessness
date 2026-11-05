"""Generate additive PostgreSQL DDL from the immutable baseline plus ADR-001 additions."""
from pathlib import Path
import hashlib, json, re, sys

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'baseline/VeteranVillage-OS-v1.2.0-corrected-build-sheet.json'
assert hashlib.sha256(BASE.read_bytes()).hexdigest() == 'a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723'
spec = json.loads(BASE.read_bytes())
out = ["-- Generated from authoritative V1.2.0; additions documented in ADR-001.\nBEGIN;",
       "CREATE SCHEMA vv; CREATE SCHEMA vv_private;",
       "REVOKE ALL ON SCHEMA vv_private FROM PUBLIC; REVOKE ALL ON SCHEMA vv FROM PUBLIC;",
       "CREATE TABLE vv_private.facilities (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), code TEXT UNIQUE NOT NULL);",
       "CREATE TABLE vv_private.memberships (facility_id UUID NOT NULL REFERENCES vv_private.facilities(id), auth_user_id UUID NOT NULL REFERENCES auth.users(id), role TEXT NOT NULL CHECK(role IN ('RESIDENT','SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER','DRIVER','HOUSING_SPECIALIST','MAINTENANCE','AUDITOR')), resident_id UUID, active BOOLEAN NOT NULL DEFAULT true, PRIMARY KEY(facility_id,auth_user_id), CHECK((role='RESIDENT') = (resident_id IS NOT NULL)));"
       ]
fks = []
for table in spec['database_schema']['tables']:
    name = table['name']
    cols = ['facility_id UUID NOT NULL REFERENCES vv_private.facilities(id)']
    for col in table['columns']:
        constraints = col['constraints']
        match = re.search(r'REFERENCES (\w+)\((\w+)\)', constraints)
        if match:
            parent, pk = match.groups()
            constraints = constraints[:match.start()] + constraints[match.end():]
            fks.append(f'ALTER TABLE vv.{name} ADD FOREIGN KEY(facility_id,{col["name"]}) REFERENCES vv.{parent}(facility_id,{pk});')
        cols.append(col['name']+' '+col['type']+' '+constraints)
    if name == 'feedback_tickets':
        cols.append('subject_staff_id UUID')
        fks.append('ALTER TABLE vv.feedback_tickets ADD FOREIGN KEY(facility_id,subject_staff_id) REFERENCES vv.staff_users(facility_id,id);')
    pk = 'sequence_id' if name == 'verifiable_audit_ledger' else 'id'
    cols.append(f'UNIQUE(facility_id,{pk})')
    cols += table['checks']
    if name == 'locations':
        cols.remove('UNIQUE(building_name,room_number,bed_identifier)')
        cols.append('UNIQUE(facility_id,building_name,room_number,bed_identifier)')
    if name in ('coverage_requirements','coverage_gap_events'):
        cols.append('FOREIGN KEY(facility_id,facility_code) REFERENCES vv_private.facilities(id,code)')
    if name == 'coverage_requirements': cols.append('CHECK(effective_until IS NULL OR effective_until > effective_from)')
    if name == 'agency_events': cols += ['CHECK(end_time > start_time)', 'CHECK(slot_duration_minutes > 0)']
    if name == 'verifiable_audit_ledger':
        cols += ["CHECK(previous_record_hash ~ '^[0-9a-f]{64}$')", "CHECK(current_record_hash ~ '^[0-9a-f]{64}$')", 'CHECK(amends_sequence_id IS NULL OR (amends_sequence_id < sequence_id AND length(trim(amendment_reason)) > 0))']
    out.append(f'CREATE TABLE vv.{name} (\n  '+',\n  '.join(cols)+'\n);')
    out.append(f'CREATE INDEX {name}_facility_idx ON vv.{name}(facility_id);')
    for i, idx in enumerate(table['indexes']):
        out.append(f'CREATE UNIQUE INDEX {name}_baseline_{i} ON vv.{name}'+idx.removeprefix('UNIQUE')+';')
out.insert(5, 'ALTER TABLE vv_private.facilities ADD UNIQUE(id,code);')
out += fks
out += [
    'ALTER TABLE vv_private.memberships ADD FOREIGN KEY(facility_id,resident_id) REFERENCES vv.veterans(facility_id,id);',
    "CREATE FUNCTION vv_private.staff_role(f UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT m.role FROM vv_private.memberships m JOIN vv.staff_users s ON s.facility_id=m.facility_id AND s.auth_user_id=m.auth_user_id AND s.role=m.role AND s.is_active WHERE m.facility_id=f AND m.auth_user_id=auth.uid() AND m.active AND m.role<>'RESIDENT' AND auth.jwt()->>'aal'='aal2' $$;",
    "CREATE FUNCTION vv_private.is_resident(f UUID,r UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT EXISTS(SELECT 1 FROM vv_private.memberships m JOIN vv.veterans v ON v.facility_id=m.facility_id AND v.id=m.resident_id AND v.auth_user_id=m.auth_user_id AND v.is_active WHERE m.facility_id=f AND m.auth_user_id=auth.uid() AND m.active AND m.role='RESIDENT' AND m.resident_id=r) $$;",
    "CREATE FUNCTION vv_private.facility_member(f UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT vv_private.staff_role(f) IS NOT NULL OR EXISTS(SELECT 1 FROM vv_private.memberships m JOIN vv.veterans v ON v.facility_id=m.facility_id AND v.id=m.resident_id AND v.auth_user_id=m.auth_user_id AND v.is_active WHERE m.facility_id=f AND m.auth_user_id=auth.uid() AND m.active AND m.role='RESIDENT') $$;",
    "CREATE FUNCTION vv_private.own_staff(f UUID,sid UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT EXISTS(SELECT 1 FROM vv.staff_users WHERE facility_id=f AND id=sid AND auth_user_id=auth.uid() AND is_active) $$;",
    "CREATE FUNCTION vv_private.reject_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN RAISE EXCEPTION 'Immutable record: append a correction' USING ERRCODE='42501'; END $$;",
    'GRANT USAGE ON SCHEMA vv, vv_private TO authenticated;',
    'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vv_private FROM PUBLIC;',
    'GRANT EXECUTE ON FUNCTION vv_private.staff_role(UUID),vv_private.is_resident(UUID,UUID),vv_private.facility_member(UUID),vv_private.own_staff(UUID,UUID) TO authenticated;'
]
roles = {
 'locations':['SUPER_ADMIN','DUTY_OFFICER','MAINTENANCE'],
 'veterans':['SUPER_ADMIN','CASE_MANAGER'],
 'bed_assignments':['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'],
 'resident_consents':['SUPER_ADMIN','CASE_MANAGER'],
 'staff_shifts':['SUPER_ADMIN','DUTY_OFFICER'], 'staff_breaks':['SUPER_ADMIN','DUTY_OFFICER'],
 'coverage_requirements':['SUPER_ADMIN'], 'coverage_gap_events':['SUPER_ADMIN','DUTY_OFFICER'],
 'presence_logs':['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'], 'nightly_checks':['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'],
 'meal_logs':['SUPER_ADMIN','CASE_MANAGER','DUTY_OFFICER'],
 'emergency_alerts':['SUPER_ADMIN','DUTY_OFFICER'], 'emergency_dispatch_attempts':['SUPER_ADMIN','DUTY_OFFICER'], 'emergency_acknowledgments':['SUPER_ADMIN','DUTY_OFFICER'],
 'housing_stabilization_goals':['SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'], 'housing_barrier_actions':['SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'], 'housing_decisions':['SUPER_ADMIN','CASE_MANAGER','HOUSING_SPECIALIST'],
 'transport_requests':['SUPER_ADMIN','CASE_MANAGER','DRIVER'], 'resident_admin_tasks':['SUPER_ADMIN','CASE_MANAGER'],
 'agency_events':['SUPER_ADMIN','CASE_MANAGER'], 'audit_export_jobs':['SUPER_ADMIN','AUDITOR']
}
resident_tables = {'veterans':'id','bed_assignments':'veteran_id','resident_consents':'veteran_id','presence_logs':'veteran_id','nightly_checks':'veteran_id','meal_logs':'veteran_id','emergency_alerts':'veteran_id','housing_stabilization_goals':'veteran_id','housing_decisions':'veteran_id','transport_requests':'veteran_id','resident_admin_tasks':'veteran_id'}
for table in spec['database_schema']['tables']:
    name=table['name']; write=roles.get(name,[])
    read = list(dict.fromkeys(write+['AUDITOR','SUPER_ADMIN']))
    # Privacy: auditors can inspect normal records; no broad driver/maintenance reads.
    expr='vv_private.staff_role(facility_id) IN ('+','.join("'"+r+"'" for r in read)+')'
    if name in resident_tables: expr+=f' OR vv_private.is_resident(facility_id,{resident_tables[name]})'
    if name == 'agency_events': expr='vv_private.facility_member(facility_id)'
    if name == 'staff_users': expr="vv_private.staff_role(facility_id) IN ('SUPER_ADMIN','AUDITOR') OR (auth_user_id=auth.uid() AND vv_private.staff_role(facility_id) IS NOT NULL)"
    if name == 'feedback_tickets': expr="(vv_private.staff_role(facility_id)='AUDITOR' AND (subject_staff_id IS NULL OR NOT vv_private.own_staff(facility_id,subject_staff_id))) OR vv_private.is_resident(facility_id,veteran_id)"
    out += [f'ALTER TABLE vv.{name} ENABLE ROW LEVEL SECURITY;', f'ALTER TABLE vv.{name} FORCE ROW LEVEL SECURITY;',f'GRANT SELECT ON vv.{name} TO authenticated;',f'CREATE POLICY read_{name} ON vv.{name} FOR SELECT TO authenticated USING ({expr});']
    if write:
        w='vv_private.staff_role(facility_id) IN ('+','.join("'"+r+"'" for r in write)+')'
        out += [f'GRANT INSERT ON vv.{name} TO authenticated;', f'CREATE POLICY insert_{name} ON vv.{name} FOR INSERT TO authenticated WITH CHECK ({w});']
        if name not in ['resident_consents','housing_decisions','emergency_acknowledgments']:
            out += [f'GRANT UPDATE ON vv.{name} TO authenticated;',f'CREATE POLICY update_{name} ON vv.{name} FOR UPDATE TO authenticated USING ({w}) WITH CHECK ({w});']
    if name in ['verifiable_audit_ledger','ledger_archive_receipts','resident_consents','housing_decisions','emergency_acknowledgments']:
        out.append(f'CREATE TRIGGER immutable_{name} BEFORE UPDATE OR DELETE ON vv.{name} FOR EACH ROW EXECUTE FUNCTION vv_private.reject_mutation();')
out += [
    # Never allow facility moves through an update even when the caller belongs to both facilities.
    "CREATE FUNCTION vv_private.fixed_facility() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN IF NEW.facility_id <> OLD.facility_id THEN RAISE EXCEPTION 'Facility reassignment forbidden' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;",
    # Credential and subject binding for consequential staff records.
    "CREATE FUNCTION vv_private.bind_actor() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$ DECLARE sid UUID; BEGIN SELECT id INTO STRICT sid FROM vv.staff_users WHERE facility_id=NEW.facility_id AND auth_user_id=auth.uid() AND is_active; IF TG_TABLE_NAME='housing_decisions' THEN IF NEW.authorized_by<>sid OR length(trim(NEW.reason))=0 OR coalesce(length(trim(NEW.appeal_information)),0)=0 THEN RAISE EXCEPTION 'Named human approver, reason and appeal required' USING ERRCODE='42501'; END IF; ELSIF TG_TABLE_NAME='emergency_acknowledgments' THEN IF NEW.staff_user_id<>sid THEN RAISE EXCEPTION 'Cannot acknowledge for another staff member' USING ERRCODE='42501'; END IF; ELSIF TG_TABLE_NAME='resident_consents' THEN IF NEW.recorded_by IS DISTINCT FROM sid THEN RAISE EXCEPTION 'Consent recorder must match authenticated staff' USING ERRCODE='42501'; END IF; END IF; RETURN NEW; END $$;"
]
for table in spec['database_schema']['tables']:
    n=table['name'];out.append(f'CREATE TRIGGER fixed_facility_{n} BEFORE UPDATE ON vv.{n} FOR EACH ROW EXECUTE FUNCTION vv_private.fixed_facility();')
for n in ['housing_decisions','emergency_acknowledgments','resident_consents']:
    out.append(f'CREATE TRIGGER bind_actor_{n} BEFORE INSERT ON vv.{n} FOR EACH ROW EXECUTE FUNCTION vv_private.bind_actor();')
out += ["""
REVOKE ALL ON ALL TABLES IN SCHEMA vv_private FROM PUBLIC,authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA vv FROM PUBLIC,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vv_private FROM PUBLIC;
COMMIT;
"""]
generated = ('\n'.join(out).rstrip()+'\n').encode('utf-8')
destination = ROOT/'migrations/001_schema.sql'
if '--check' in sys.argv:
    assert destination.read_bytes() == generated, 'Generated schema differs from checked artifact'
    print('Schema regeneration byte-for-byte: PASS')
else:
    destination.write_bytes(generated)
