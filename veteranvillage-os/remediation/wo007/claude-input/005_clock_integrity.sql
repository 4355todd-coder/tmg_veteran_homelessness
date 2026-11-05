-- Proposed 005: closes R1, R2, R3 found in WO-006. Forward-only; 001-004 untouched.
BEGIN;
-- R1 + R2: self-recorded events must be near server time and follow a valid sequence.
-- Corrections (supervisor path, already validated in 004) are exempt from both checks.
CREATE FUNCTION vv_private.check_clock_sequence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE last_type TEXT;
BEGIN
 IF NEW.event_type='CORRECTION' THEN RETURN NEW; END IF;
 IF NEW.effective_at < clock_timestamp()-interval '5 minutes' THEN
  RAISE EXCEPTION 'Late clock entry: request a supervisor correction' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM vv.staff_shifts WHERE facility_id=NEW.facility_id AND id=NEW.shift_id FOR UPDATE;
 SELECT event_type INTO last_type FROM vv.staff_clock_events
  WHERE facility_id=NEW.facility_id AND shift_id=NEW.shift_id AND event_type<>'CORRECTION'
  ORDER BY event_number DESC LIMIT 1;
 IF NOT ((last_type IS NULL AND NEW.event_type='CLOCK_IN')
      OR (last_type IN ('CLOCK_IN','BREAK_END') AND NEW.event_type IN ('BREAK_START','CLOCK_OUT'))
      OR (last_type='BREAK_START' AND NEW.event_type='BREAK_END')) THEN
  RAISE EXCEPTION 'Clock event % not allowed after %', NEW.event_type, coalesce(last_type,'no events') USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vv_private.check_clock_sequence() FROM PUBLIC;
CREATE TRIGGER check_clock_sequence BEFORE INSERT ON vv.staff_clock_events
 FOR EACH ROW EXECUTE FUNCTION vv_private.check_clock_sequence();

-- R3: once anyone has clocked against a shift, its schedule is frozen.
CREATE FUNCTION vv_private.freeze_worked_schedule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.scheduled_end IS DISTINCT FROM OLD.scheduled_end)
    AND (OLD.clock_in_time IS NOT NULL OR EXISTS (SELECT 1 FROM vv.staff_clock_events e
          WHERE e.facility_id=OLD.facility_id AND e.shift_id=OLD.id)) THEN
  RAISE EXCEPTION 'Schedule of a worked shift is frozen' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vv_private.freeze_worked_schedule() FROM PUBLIC;
CREATE TRIGGER freeze_worked_schedule BEFORE UPDATE ON vv.staff_shifts
 FOR EACH ROW EXECUTE FUNCTION vv_private.freeze_worked_schedule();
COMMIT;
