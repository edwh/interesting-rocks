package api

import (
	"context"

	"interestingrocks/internal/prune"
)

func init() {
	// The retention rules of design 3.4 that are not sign-in's: withdrawn reports after 30 days, pending parts stale
	// after 90, removal markers after 400 days, declined suggestions after 180, and the weekly PRAGMA optimize.
	RegisterPrune("retention", func(ctx context.Context, s *Server) error {
		res, err := prune.Retention(ctx, s.DB, s.Clock.Now())
		s.log.Info("pruned", "step", "retention", "reports", res["reports"], "report_parts", res["report_parts"],
			"place_status", res["place_status"], "suggestions", res["suggestions"], "optimize", res["optimize"])
		return err
	})
}
