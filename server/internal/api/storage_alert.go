package api

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/storage"
)

// storageUses measures what can fill up: every disk the server writes to (once each, however many of its folders are on it),
// the number of files each can hold, and the space set aside for photos.
func (s *Server) storageUses(ctx context.Context) ([]storage.Use, error) {
	var out []storage.Use
	var errs []error
	dirs := []string{s.Cfg.StateDir, filepath.Dir(s.Cfg.DBPath), s.Cfg.ExportDir, s.Cfg.DataDir}
	if s.Cfg.PhotosEnabled {
		dirs = append(dirs, s.Cfg.PhotoDir)
	}
	seen := map[uint64]bool{}
	for i, dir := range dirs {
		d, ok := photo.DiskOf(dir)
		if !ok {
			if i == 0 { // the others may not have been made yet, and are inside it unless set otherwise
				errs = append(errs, fmt.Errorf("the disk of %s cannot be measured", dir))
			}
			continue
		}
		if seen[d.ID] {
			continue
		}
		seen[d.ID] = true
		out = append(out, storage.Use{Key: "disk:" + dir, Kind: "disk", Where: dir, Used: d.Used, Total: d.Total, Floor: int64(s.Cfg.MinFreeMB) << 20})
		if d.FilesTotal > 0 { // some file systems have no such limit
			out = append(out, storage.Use{Key: "files:" + dir, Kind: "files", Where: dir, Used: d.FilesUsed, Total: d.FilesTotal, Floor: d.FilesTotal / 100})
		}
	}
	if s.Cfg.PhotosEnabled {
		used, err := photo.Used(ctx, s.DB.R)
		if err != nil {
			errs = append(errs, err)
		} else {
			// New photos are refused from the room of one round of uploads below the budget (photoAPI.isFull).
			out = append(out, storage.Use{Key: "photos", Kind: "photos", Used: used, Total: int64(s.Cfg.PhotoBudgetMB) << 20, Floor: photo.BudgetRoomMB << 20})
		}
	}
	return out, errors.Join(errs...)
}

func (s *Server) newStorageWatch() *storage.Watcher {
	return &storage.Watcher{DB: s.DB, Mail: s.Mail, Log: s.log, Link: s.Cfg.PublicURL + "/review", Uses: s.storageUses,
		To: func() []string {
			if len(s.Cfg.AlertEmails) > 0 {
				return s.Cfg.AlertEmails
			}
			return *s.reviewers.Load()
		}}
}

// StorageAlert runs one check at the clock's time.
func (s *Server) StorageAlert(ctx context.Context) error { return s.storage.Check(ctx, s.Clock.Now()) }

// StorageLines says how full everything is, for the command line; StorageTest sends the email that proves alerts arrive.
func (s *Server) StorageLines(ctx context.Context) ([]string, error) {
	uses, err := s.storageUses(ctx)
	var out []string
	for _, u := range uses {
		out = append(out, fmt.Sprintf("%s: %d%% used, %s", u.Key, u.Percent(), [...]string{"fine", "low", "very low", "full"}[u.Level(0)]))
	}
	return out, err
}

func (s *Server) StorageTest(ctx context.Context) error { return s.storage.Test(ctx) }

// RunStorageAlert checks at the start and then every storage.CheckEvery, until ctx ends.
func (s *Server) RunStorageAlert(ctx context.Context) {
	if !mail.Configured(s.Mail) {
		s.log.Warn("storage alerts off: no mailer is configured")
		return
	}
	for {
		if err := s.StorageAlert(ctx); err != nil && ctx.Err() == nil {
			s.log.Error("storage alert failed", "err", err.Error())
		}
		select {
		case <-ctx.Done():
			return
		case <-s.wait(storage.CheckEvery):
		}
	}
}
