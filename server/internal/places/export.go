package places

import (
	"context"
	"database/sql"
	"fmt"

	"interestingrocks/internal/store"
)

// The export's part (new-places.md 5.1): accepted places not yet exported go into the file's "places", taken-down
// places that were exported and not yet removed into its "removed"; one transaction marks them with the batch.

const (
	qToAdd     = `SELECT ` + cols + ` FROM proposals p WHERE p.state = 'accepted' AND p.exported_in IS NULL ORDER BY p.id`
	qToRemove  = `SELECT ` + cols + ` FROM proposals p WHERE p.state = 'taken_down' AND p.exported_in IS NOT NULL AND p.removed_in IS NULL ORDER BY p.id`
	qAddedIn   = `SELECT ` + cols + ` FROM proposals p WHERE p.exported_in = ? ORDER BY p.id`
	qRemovedIn = `SELECT ` + cols + ` FROM proposals p WHERE p.removed_in = ? ORDER BY p.id`
)

func init() {
	for name, q := range map[string]string{"place.to_add": qToAdd, "place.to_remove": qToRemove, "place.added_in": qAddedIn, "place.removed_in": qRemovedIn} {
		store.RegisterQuery(name, q)
	}
}

// ForExport are the places the next export writes: added (accepted, never exported) and removed (taken down after
// being exported, not yet removed), each sorted by id.
func ForExport(ctx context.Context, q Querier) (added, removed []Item, err error) {
	if added, err = ScanAll(q.QueryContext(ctx, qToAdd)); err != nil {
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
