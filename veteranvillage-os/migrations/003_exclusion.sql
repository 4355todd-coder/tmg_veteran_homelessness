BEGIN;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
SET LOCAL search_path=pg_catalog,extensions,public;
ALTER TABLE vv.bed_assignments ADD CONSTRAINT bed_location_no_overlap EXCLUDE USING gist
 (facility_id WITH =,location_id WITH =,tstzrange(assigned_at,released_at,'[)') WITH &&);
ALTER TABLE vv.bed_assignments ADD CONSTRAINT bed_resident_no_overlap EXCLUDE USING gist
 (facility_id WITH =,veteran_id WITH =,tstzrange(assigned_at,released_at,'[)') WITH &&);
ALTER TABLE vv.staff_shifts ADD CONSTRAINT staff_schedule_no_overlap EXCLUDE USING gist
 (facility_id WITH =,staff_user_id WITH =,tstzrange(scheduled_start,scheduled_end,'[)') WITH &&);
COMMIT;
