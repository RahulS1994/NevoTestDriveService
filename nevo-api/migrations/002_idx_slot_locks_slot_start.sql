-- Safe, additive index. Makes the daily cleanup query fast:
--   DELETE FROM slot_locks WHERE slot_start < now() - interval '1 day';
-- See docs/known-issues.md §2 for the cleanup script and schedule.
CREATE INDEX IF NOT EXISTS idx_slot_locks_slot_start
    ON slot_locks (slot_start);
