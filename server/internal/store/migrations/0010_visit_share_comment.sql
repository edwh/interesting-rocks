-- 0010_visit_share_comment: the comment whose words a shared visit shows (the client's id, no foreign key), so that a
-- comment refused or removed is gone from the page as a photo is. `words` and `credit` stay for a visit shared by hand.
ALTER TABLE visit_shares ADD COLUMN comment_id TEXT;
