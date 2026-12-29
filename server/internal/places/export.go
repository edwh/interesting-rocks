package places

import (
	"context"
	"database/sql"
	"fmt"

	"interestingrocks/internal/hiding"

	"interestingrocks/internal/store"
)

// The export's part (new-places.md 5.1): places not yet exported that go out (Goes: accepted, or waiting and sent
// under post-review, decision I-92) go into the file's "places"; places that were exported and then taken down or
// refused, and not yet removed, into its "removed"; one transaction marks them with the batch.

// PostReviewFrom is the first version of the place agreement under which a new place goes out with the next export
// before the owner has looked at it, and is checked afterwards (decision I-92). Under older versions the phone said
// every place is checked first, and that promise is kept while hiding.KeepOldPromise.
const PostReviewFrom = 3

// postReviewFrom is the oldest version whose waiting places go out: all of them once the promise is switched off.
func postReviewFrom() int64 {
	if hiding.KeepOldPromise() {
		return PostReviewFrom
	}
	return 0
}

// Goes is the SQL of whether proposal p (joined to its sender u, if any) goes out with the next export: accepted, or
// waiting, sent under post-review, with a layer chosen (one sent as "not sure" waits for the owner to choose), from an
// account neither muted nor the store reviewer's. GoesUnchecked is its Go twin for a waiting one.
func Goes() string {
	return `(p.state = 'accepted' OR p.state = 'pending' AND p.agreement >= ` + fmt.Sprint(postReviewFrom()) +
		` AND p.layer IS NOT NULL AND u.id IS NOT NULL AND u.muted_at IS NULL AND u.sandbox = 0)`
}

// GoesUnchecked says whether a waiting proposal goes out before review (the account's standing apart).
func (it Item) GoesUnchecked() bool {
	return it.State == "pending" && it.Agreement >= postReviewFrom() && it.Layer != nil
}

func qToAdd() string {
	return `SELECT ` + cols + ` FROM proposals p LEFT JOIN users u ON u.id = p.user_id WHERE p.exported_in IS NULL AND ` + Goes() + ` ORDER BY p.id`
}

const (
	qToRemove  = `SELECT ` + cols + ` FROM proposals p WHERE p.state IN ('taken_down', 'rejected') AND p.exported_in IS NOT NULL AND p.removed_in IS NULL ORDER BY p.id`
	qAddedIn   = `SELECT ` + cols + ` FROM proposals p WHERE p.exported_in = ? ORDER BY p.id`
	qRemovedIn = `SELECT ` + cols + ` FROM proposals p WHERE p.removed_in = ? ORDER BY p.id`
)

func init() {
	for name, q := range map[string]string{"place.to_add": qToAdd(), "place.to_remove": qToRemove, "place.added_in": qAddedIn, "place.removed_in": qRemovedIn} {
		store.RegisterQuery(name, q)
	}
}

// ForExport are the places the next export writes: added (going out, never exported) and removed (taken down or
// refused after being exported, not yet removed), each sorted by id.
func ForExport(ctx context.Context, q Querier) (added, removed []Item, err error) {
	if added, err = ScanAll(q.QueryContext(ctx, qToAdd())); err != nil {
		return nil, nil, fmt.Errorf("places: export: %w", err)
	}
	if removed, err = ScanAll(q.QueryContext(ctx, qToRemove)); err != nil {
		return nil, nil, fmt.Errorf("places: export: %w", err)
	}
	return added, removed, nil
}

// InBatch are the places an earlier export wrote (for --redo), each sorted by id.
func InBatch(ctx context.Context, q Querier, batch int64) (added, removed []Item, err error) {
	if added, err = ScanAll(q.QueryContext(ctx, qAddedIn, batch)); err != nil {
		return nil, nil, fmt.Errorf("places: export batch: %w", err)
	}
	if removed, err = ScanAll(q.QueryContext(ctx, qRemovedIn, batch)); err != nil {
		return nil, nil, fmt.Errorf("places: export batch: %w", err)
	}
	return added, removed, nil
}

// MarkExported records, inside the export's transaction, that batch published added and removed removed.
func MarkExported(ctx context.Context, tx *sql.Tx, batch int64, added, removed []Item) error {
	for _, it := range added {
		if _, err := tx.ExecContext(ctx, `UPDATE proposals SET exported_in = ? WHERE seq = ? AND exported_in IS NULL`, batch, it.Seq); err != nil {
			return fmt.Errorf("places: mark exported: %w", err)
		}
	}
	for _, it := range removed {
		if _, err := tx.ExecContext(ctx, `UPDATE proposals SET removed_in = ? WHERE seq = ? AND removed_in IS NULL`, batch, it.Seq); err != nil {
			return fmt.Errorf("places: mark removed: %w", err)
		}
	}
	return nil
}
