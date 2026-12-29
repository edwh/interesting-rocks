-- 0012_status_queue: the places whose public status has to be worked out again (decision I-81). What changes a report notes
-- its place here in the same transaction; the nightly publish works the places off in the order of `turn`, a random number,
-- so that the public feed shows neither when a visit was logged nor which places changed because of one person.
CREATE TABLE status_due (
  place_id TEXT    PRIMARY KEY,
  turn     INTEGER NOT NULL DEFAULT (random())
) STRICT;
CREATE INDEX status_due_turn ON status_due(turn);
-- The roll-up of a place without reading the bodies of its reports.
CREATE INDEX reports_status ON reports(place_id, user_id, day, created_at, band, outcome, condition, needs, access, gone) WHERE status = 'active';
