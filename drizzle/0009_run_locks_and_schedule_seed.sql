-- Payroll phase 3: run lifecycle, payslip locking, append-only schedule data, default pay schedule.
-- Safe to run more than once.

-- A run only moves forward: draft → computed → submitted → approved → released, with "return" from submitted to
-- computed and cancellation of unsubmitted runs. Released and cancelled runs never change, and runs are never deleted.
CREATE OR REPLACE FUNCTION payroll_run_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll runs are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('released', 'cancelled') THEN
    RAISE EXCEPTION 'a % payroll run cannot change', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.kind <> OLD.kind OR NEW.starts_on <> OLD.starts_on OR NEW.ends_on <> OLD.ends_on
     OR NEW.pay_date <> OLD.pay_date OR NEW.prepared_by <> OLD.prepared_by THEN
    RAISE EXCEPTION 'a payroll run''s period and preparer cannot change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('computed', 'cancelled'))
    OR (OLD.status = 'computed' AND NEW.status IN ('submitted', 'cancelled'))
    OR (OLD.status = 'submitted' AND NEW.status IN ('computed', 'approved'))
    OR (OLD.status = 'approved' AND NEW.status = 'released')
  ) THEN
    RAISE EXCEPTION 'a payroll run cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER payroll_runs_guard
  BEFORE UPDATE OR DELETE ON payroll_runs
  FOR EACH ROW EXECUTE FUNCTION payroll_run_guard();
--> statement-breakpoint
-- Payslips and their lines are frozen once their run is submitted (and stay frozen when approved, released or
-- cancelled). Draft and computed runs replace their payslips when recomputed.
CREATE OR REPLACE FUNCTION payslip_lock() RETURNS trigger AS $$
DECLARE
  run uuid;
  run_state run_status;
BEGIN
  IF TG_TABLE_NAME = 'payslips' THEN
    run := COALESCE(NEW.run_id, OLD.run_id);
  ELSE
    SELECT run_id INTO run FROM payslips WHERE id = COALESCE(NEW.payslip_id, OLD.payslip_id);
  END IF;
  SELECT status INTO run_state FROM payroll_runs WHERE id = run;
  IF run_state IN ('submitted', 'approved', 'released', 'cancelled') THEN
    RAISE EXCEPTION 'payslips of a % payroll run cannot change', run_state USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER payslips_lock
  BEFORE INSERT OR UPDATE OR DELETE ON payslips
  FOR EACH ROW EXECUTE FUNCTION payslip_lock();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER payslip_lines_lock
  BEFORE INSERT OR UPDATE OR DELETE ON payslip_lines
  FOR EACH ROW EXECUTE FUNCTION payslip_lock();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER pay_schedule_versions_append_only
  BEFORE UPDATE OR DELETE ON pay_schedule_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER pay_date_overrides_append_only
  BEFORE UPDATE OR DELETE ON pay_date_overrides
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON pay_schedule_versions, pay_date_overrides FROM arnic_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON payroll_runs FROM arnic_app;
--> statement-breakpoint
-- Default schedule (src/server/payroll/periods.ts DEFAULT_PAY_SCHEDULE): 1st–15th paid on the 15th, 16th–end paid on
-- the last day, pay dates moved off weekends and holidays.
INSERT INTO pay_schedule_versions (effective_from, schedule, reason) VALUES
  ('2000-01-01', '{"payrolls":[{"start":{"day":1,"previousMonth":false},"end":{"day":15,"previousMonth":false},"payDay":15},{"start":{"day":16,"previousMonth":false},"end":{"day":"end","previousMonth":false},"payDay":"end"}],"moveOffNonBankingDays":true}'::jsonb, 'Default pay schedule')
ON CONFLICT (effective_from) DO NOTHING;
