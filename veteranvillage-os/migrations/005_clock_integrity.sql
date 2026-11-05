-- WO007 / audit 006, forward-only. Original proposal is preserved in claude-input/.
BEGIN;
ALTER TABLE vv.staff_shifts ADD COLUMN clock_event_revision BIGINT NOT NULL DEFAULT 0 CHECK(clock_event_revision>=0);
-- A table-level INSERT grant covers newly added columns too: replace it explicitly.
REVOKE INSERT ON vv.staff_shifts FROM authenticated;
GRANT INSERT(facility_id,id,staff_user_id,scheduled_start,scheduled_end,clock_in_time,clock_out_time,duty_role_title,station_location,supervisor_signoff_id,created_at) ON vv.staff_shifts TO authenticated;
-- No client INSERT/UPDATE grant on the revision: only the definer guard changes it.
CREATE FUNCTION vv_private.clock_transition_ok(prior TEXT,following TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN prior IS NULL THEN coalesce(following='CLOCK_IN',false)
 WHEN prior IN ('CLOCK_IN','BREAK_END') THEN coalesce(following IN ('BREAK_START','CLOCK_OUT'),false)
 WHEN prior='BREAK_START' THEN coalesce(following='BREAK_END',false)
 ELSE false END
$$;
CREATE FUNCTION vv_private.check_clock_sequence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item RECORD; state TEXT:=NULL; prior_time TIMESTAMPTZ; effective TIMESTAMPTZ; target_found BOOLEAN:=false;
BEGIN
 -- UPDATE, not just SELECT FOR UPDATE: stale repeatable-read snapshots must abort.
 UPDATE vv.staff_shifts SET clock_event_revision=clock_event_revision+1
  WHERE facility_id=NEW.facility_id AND id=NEW.shift_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Clock event requires an existing scheduled shift' USING ERRCODE='23503'; END IF;
 IF NEW.event_type<>'CORRECTION' AND NEW.effective_at<clock_timestamp()-interval '5 minutes' THEN
  RAISE EXCEPTION 'Late clock entry: request an independent supervisor correction' USING ERRCODE='42501';
 END IF;
 -- Validate the existing projected stream, including the newest correction per original.
 -- Legacy ambiguity is retained for review, never silently repaired or extended.
 FOR item IN
  SELECT e.id,e.event_type,e.effective_at,
   (SELECT c.effective_at FROM vv.staff_clock_events c WHERE c.facility_id=e.facility_id
    AND c.shift_id=e.shift_id AND c.correction_of=e.id AND c.event_type='CORRECTION'
    ORDER BY c.event_number DESC LIMIT 1) AS correction_time
  FROM vv.staff_clock_events e WHERE e.facility_id=NEW.facility_id AND e.shift_id=NEW.shift_id
   AND e.event_type<>'CORRECTION' ORDER BY e.event_number
 LOOP
  effective:=coalesce(item.correction_time,item.effective_at);
  IF NEW.event_type='CORRECTION' AND item.id=NEW.correction_of THEN effective:=NEW.effective_at; target_found:=true; END IF;
  IF NOT vv_private.clock_transition_ok(state,item.event_type) THEN
   RAISE EXCEPTION 'Existing clock history is invalid; independent review required' USING ERRCODE='42501';
  END IF;
  IF prior_time IS NOT NULL AND effective<prior_time THEN
   RAISE EXCEPTION 'Clock correction or event violates chronological order' USING ERRCODE='42501';
  END IF;
  state:=item.event_type;prior_time:=effective;
 END LOOP;
 IF NEW.event_type='CORRECTION' THEN
  IF NOT target_found THEN RAISE EXCEPTION 'Correction must reference an original event in this shift' USING ERRCODE='42501'; END IF;
  -- 004 still requires a distinct SUPER_ADMIN supervisor, matching actor and target.
 ELSE
  IF NOT vv_private.clock_transition_ok(state,NEW.event_type) THEN
   RAISE EXCEPTION 'Clock event % not allowed after %',NEW.event_type,coalesce(state,'no events') USING ERRCODE='42501';
  END IF;
  IF prior_time IS NOT NULL AND NEW.effective_at<prior_time THEN
   RAISE EXCEPTION 'Clock event violates chronological order' USING ERRCODE='42501';
  END IF;
 END IF;
 -- Defaults are evaluated before BEFORE triggers. Allocate the authoritative order
 -- after serialization so delayed callers cannot insert a lower number afterwards.
 NEW.event_number:=nextval('vv.staff_clock_events_event_number_seq'::regclass);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vv_private.clock_transition_ok(TEXT,TEXT),vv_private.check_clock_sequence() FROM PUBLIC;
CREATE TRIGGER check_clock_sequence BEFORE INSERT ON vv.staff_clock_events
 FOR EACH ROW EXECUTE FUNCTION vv_private.check_clock_sequence();

CREATE FUNCTION vv_private.freeze_worked_schedule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.scheduled_end IS DISTINCT FROM OLD.scheduled_end
     OR NEW.staff_user_id IS DISTINCT FROM OLD.staff_user_id OR NEW.duty_role_title IS DISTINCT FROM OLD.duty_role_title)
    AND (OLD.clock_in_time IS NOT NULL OR OLD.clock_out_time IS NOT NULL OR OLD.clock_event_revision>0
      OR EXISTS(SELECT 1 FROM vv.staff_clock_events e WHERE e.facility_id=OLD.facility_id AND e.shift_id=OLD.id)
      OR EXISTS(SELECT 1 FROM vv.staff_breaks b WHERE b.facility_id=OLD.facility_id AND b.shift_id=OLD.id)) THEN
  RAISE EXCEPTION 'Schedule and coverage role of a worked shift are frozen' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vv_private.freeze_worked_schedule() FROM PUBLIC;
CREATE TRIGGER freeze_worked_schedule BEFORE UPDATE ON vv.staff_shifts
 FOR EACH ROW EXECUTE FUNCTION vv_private.freeze_worked_schedule();
COMMIT;
