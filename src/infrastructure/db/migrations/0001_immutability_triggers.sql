-- Ledger and audit log are append-only. Balance = SUM(ledger), so an edited or deleted
-- ledger row would silently change balances. These triggers make that impossible at the
-- database level, regardless of which code path runs.

CREATE TRIGGER IF NOT EXISTS leave_ledger_no_update
BEFORE UPDATE ON leave_ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'leave_ledger_entries is append-only');
END;--> statement-breakpoint

CREATE TRIGGER IF NOT EXISTS leave_ledger_no_delete
BEFORE DELETE ON leave_ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'leave_ledger_entries is append-only');
END;--> statement-breakpoint

CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;--> statement-breakpoint

CREATE TRIGGER IF NOT EXISTS audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;--> statement-breakpoint

-- Attendance may only reference a leave application for On Leave / Half Day rows.
CREATE TRIGGER IF NOT EXISTS attendance_leave_link_ck
BEFORE INSERT ON attendance
WHEN NEW.leave_application_id IS NOT NULL AND NEW.status NOT IN ('on_leave', 'half_day')
BEGIN
  SELECT RAISE(ABORT, 'leave_application_id only allowed for on_leave/half_day attendance');
END;
