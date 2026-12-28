-- 0009_visit_share_report: the visit report a shared visit belongs to (the client's id, no foreign key), so that its page
-- can say what condition the person found the place in. NULL for a visit shared without one.
ALTER TABLE visit_shares ADD COLUMN report_id TEXT;
