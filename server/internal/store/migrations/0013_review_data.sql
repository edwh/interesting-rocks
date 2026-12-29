-- 0013_review_data: the data changes the weekly source check holds back for the owner, and his answers (decision I-93).
-- The check replaces the whole list over ssh (rocks-server review-data put) and reads the answers back
-- (rocks-server review-data answers). An item is kept as the JSON it was checked as; an answer is for one version of
-- one key, and counts only while that version is the one listed.
CREATE TABLE data_held (
  key     TEXT    PRIMARY KEY,
  version TEXT    NOT NULL,
  pos     INTEGER NOT NULL,          -- the order of the list as put
  item    TEXT    NOT NULL           -- the item's JSON, checked
) STRICT;
CREATE TABLE data_answers (
  key     TEXT    PRIMARY KEY,       -- the latest answer for each key: a new one replaces it
  version TEXT    NOT NULL,
  answer  TEXT    NOT NULL CHECK (answer IN ('yes','no')),
  at      INTEGER NOT NULL           -- no user: only reviewers answer, and who did is not needed
) STRICT;
CREATE INDEX data_answers_at ON data_answers(at);
