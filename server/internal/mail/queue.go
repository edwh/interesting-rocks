package mail

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"time"
)

// Queue sends mail after the answer to a web form has been written, so the time the form takes does not show
// whether an address matched (D-SRV-15). One worker, a bounded buffer, one deadline per send or job, no retry. A
// full queue drops the message and logs one line; a send that fails logs one line. Lines name the kind only.
//
// The worker also runs jobs (Go): the deletion form hands it the typed address, so the lookup and the write
// happen after the answer has ended, not between the flush and the end of the answer (SD-9). A job may return a
// message, which the worker sends at once.
type Queue struct {
	m       Mailer
	log     *slog.Logger
	ch      chan item
	timeout time.Duration
	wg      sync.WaitGroup
	mu      sync.RWMutex
	closed  bool
}

// Job is work for the queue's worker. It returns a message to send, or ok false for none.
type Job func(ctx context.Context) (msg Message, ok bool)

// item is a message to send or a job to run.
type item struct {
	msg  Message
	job  Job
	name string // the job's name, for the log
}

// NewQueue starts the worker. log receives the queue's lines (nil discards them); give it the server's logger so
// the owner can see mail that is not being delivered (SA-06).
func NewQueue(m Mailer, log *slog.Logger, buffer int, sendTimeout time.Duration) *Queue {
	if log == nil {
		log = slog.New(slog.NewJSONHandler(io.Discard, nil))
	}
	if buffer < 1 {
		buffer = 64
	}
	q := &Queue{m: m, log: log, ch: make(chan item, buffer), timeout: sendTimeout}
	q.wg.Add(1)
	go q.work()
	return q
}

func (q *Queue) work() {
	defer q.wg.Done()
	for it := range q.ch {
		ctx, cancel := context.WithTimeout(context.Background(), q.timeout)
		msg, send := it.msg, true
		if it.job != nil {
			msg, send = it.job(ctx)
		}
		if send {
			if err := q.m.Send(ctx, msg); err != nil {
				// The kind only: the error text of a mailer never holds the address (SV-MAIL-13).
				q.log.Warn("queued mail not sent", "kind", msg.Kind, "err", err.Error())
			}
		}
		cancel()
	}
}

// put hands an item to the worker without waiting; false when the buffer is full or the queue is closed.
func (q *Queue) put(it item) bool {
	q.mu.RLock()
	defer q.mu.RUnlock()
	if q.closed {
		return false
	}
	select {
	case q.ch <- it:
		return true
	default:
		return false
	}
}

// Enqueue accepts a message without waiting for the send. It returns false (and logs one line naming the kind)
// when the buffer is full or the queue is closed.
func (q *Queue) Enqueue(m Message) bool {
	if !q.put(item{msg: m}) {
		q.log.Warn("mail queue full: message dropped", "kind", m.Kind)
		return false
	}
	return true
}

// Go accepts a job to run in the worker, in order with the messages, with the queue's send deadline in its
// context. It returns false (and logs one line naming the job) when the buffer is full or the queue is closed.
func (q *Queue) Go(name string, job Job) bool {
	if !q.put(item{job: job, name: name}) {
		q.log.Warn("mail queue full: job dropped", "job", name)
		return false
	}
	return true
}

// Close stops accepting messages, lets the worker finish what is queued and waits for it.
func (q *Queue) Close() {
	q.mu.Lock()
	if !q.closed {
		q.closed = true
		close(q.ch)
	}
	q.mu.Unlock()
	q.wg.Wait()
}
