package mail

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"time"
)

// Queue sends mail after the answer to a web form has been written, so the time the form takes does not show
// whether an address matched (D-SRV-15). One worker, a bounded buffer, one deadline per send, no retry. A full
// queue drops the message and logs one line.
type Queue struct {
	m       Mailer
	log     *slog.Logger
	ch      chan Message
	timeout time.Duration
	wg      sync.WaitGroup
	once    sync.Once
}

// NewQueue starts the worker. logw receives JSON log lines (nil discards them).
func NewQueue(m Mailer, logw io.Writer, buffer int, sendTimeout time.Duration) *Queue {
	if logw == nil {
		logw = io.Discard
	}
	if buffer < 1 {
		buffer = 64
	}
	q := &Queue{m: m, log: slog.New(slog.NewJSONHandler(logw, nil)), ch: make(chan Message, buffer), timeout: sendTimeout}
	q.wg.Add(1)
	go q.work()
	return q
}

func (q *Queue) work() {
	defer q.wg.Done()
	for msg := range q.ch {
		ctx, cancel := context.WithTimeout(context.Background(), q.timeout)
		err := q.m.Send(ctx, msg)
		cancel()
		if err != nil {
			// The kind only: the error text of a mailer never holds the address (SV-MAIL-13).
			q.log.Warn("queued mail not sent", "kind", msg.Kind, "err", err.Error())
		}
	}
}

// Enqueue accepts a message without waiting for the send. It returns false (and logs one line naming the kind)
// when the buffer is full.
func (q *Queue) Enqueue(m Message) bool {
	select {
	case q.ch <- m:
		return true
	default:
		q.log.Warn("mail queue full: message dropped", "kind", m.Kind)
		return false
	}
}

// Close stops accepting messages, lets the worker finish what is queued and waits for it.
func (q *Queue) Close() {
	q.once.Do(func() { close(q.ch) })
	q.wg.Wait()
}
