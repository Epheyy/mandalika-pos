package sync

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/service"
)

// Envelope is the capture-time identity the POS stamps on every outbox item (A04):
// who, at which outlet, on which device, in which shift the operation happened. It
// replaces the flush-time request headers as the source of attribution, but only
// after it has been verified against the authenticated caller (see attribute).
type Envelope struct {
	V          int       `json:"v"`
	OutletID   string    `json:"outletId"`
	UserID     string    `json:"userId"`
	DeviceID   string    `json:"deviceId"`
	CapturedAt time.Time `json:"capturedAt"`
	ShiftID    string    `json:"shiftId"`
	AppVersion string    `json:"appVersion"`
	// Offline-cap evidence (A05), all optional so older bundles still attribute.
	// Contact is the last server-signed online contact; ContactDeviceAt the device
	// clock (ms) at that contact; OfflineMs the device-measured time offline at capture.
	Contact         *ContactToken `json:"contact,omitempty"`
	ContactDeviceAt *int64        `json:"contactDeviceAt,omitempty"`
	OfflineMs       *int64        `json:"offlineMs,omitempty"`
	// ShiftOpenKey is the idempotency key of the tablet's still-pending shift_open, stamped
	// only when ShiftID is empty (shift-less attribution). Read only without a ShiftID.
	ShiftOpenKey string `json:"shiftOpenKey,omitempty"`
}

const envelopeVersion = 1

// Refusal texts shown on the tablet's review screen.
const (
	mismatchBadEnvelope = "Identitas transaksi tidak valid dan ditolak oleh server"
	mismatchOtherUser   = "Transaksi dibuat oleh akun lain dan tidak bisa dikirim dengan akun ini"
	mismatchOutlet      = "Akun ini tidak berwenang untuk outlet pada transaksi ini"
	mismatchShift       = "Shift pada transaksi ini milik outlet lain"
	mismatchLegacy      = "Versi aplikasi kasir terlalu lama: transaksi tanpa identitas tidak diterima lagi. Perbarui aplikasi lalu hubungi admin."
)

func mismatch(msg string) error { return apperr.New(apperr.ActorMismatch, msg) }

// canonicalOutletID returns the canonical (lower-case, hyphenated) spelling of an outlet id sent
// in any form uuid.Parse accepts (upper case, no hyphens, urn:uuid:, or a 38-character id whose
// first and last byte it ignores, e.g. braces), or false when it is not a uuid.
func canonicalOutletID(id string) (string, bool) {
	u, err := uuid.Parse(id)
	if err != nil {
		return "", false
	}
	return u.String(), true
}

// canonicalShiftID returns the canonical spelling of a shift id sent in any form uuid.Parse accepts
// (see canonicalOutletID), or the id as sent when it is not a uuid (the shift lookup then reports
// it missing, as before).
func canonicalShiftID(id string) string {
	if u, err := uuid.Parse(id); err == nil {
		return u.String()
	}
	return id
}

// shiftState is what the server knows about a shift id.
type shiftState int

const (
	shiftMissing shiftState = iota // no such shift (or not a uuid)
	shiftOpen
	shiftClosed
	shiftOtherOutlet
)

// attributionLookup is the database surface attribute needs; faked in unit tests.
type attributionLookup interface {
	OutletExists(ctx context.Context, outletID string) (bool, error)
	Shift(ctx context.Context, outletID, shiftID string) (shiftState, error)
	// Applied reports whether an item with this key and type was already applied at
	// scope (an outlet id), and the id/status a replay returns (M3). fp is the request
	// fingerprint of the item being probed; a receipt stored under the same key for a
	// different payload is service.ErrReceiptKeyConflict, never a replay.
	Applied(ctx context.Context, typ, key, scope, fp string) (out appliedOutcome, ok bool, err error)
	// OpenedShift returns the shift a completed shift_open receipt (key, outlet) created, or ""
	// when that open has not landed.
	OpenedShift(ctx context.Context, outletID, key string) (string, error)
}

// appliedOutcome is what a replay of an already-applied item acks.
type appliedOutcome struct {
	ID, Status, RefundState string
	// ReplacementOrderID is set on a void that created a replacement sale (Void phase 2).
	ReplacementOrderID string
}

type poolLookup struct{ q pgxQuerier }

type pgxQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (p poolLookup) OutletExists(ctx context.Context, outletID string) (bool, error) {
	if _, err := uuid.Parse(outletID); err != nil {
		return false, nil // not a uuid cannot be an existing outlet (never reaches SQL: 22P02)
	}
	var one int
	err := p.q.QueryRow(ctx, `SELECT 1 FROM outlets WHERE id=$1 AND is_active`, outletID).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

func (p poolLookup) Shift(ctx context.Context, outletID, shiftID string) (shiftState, error) {
	if _, err := uuid.Parse(shiftID); err != nil {
		return shiftMissing, nil
	}
	var owner, status string
	err := p.q.QueryRow(ctx, `SELECT outlet_id::text, status FROM shifts WHERE id=$1`, shiftID).Scan(&owner, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return shiftMissing, nil
	}
	if err != nil {
		return shiftMissing, err
	}
	switch {
	case !strings.EqualFold(owner, outletID):
		return shiftOtherOutlet, nil
	case status == "closed":
		return shiftClosed, nil
	}
	return shiftOpen, nil
}

func (p poolLookup) OpenedShift(ctx context.Context, outletID, key string) (string, error) {
	var shiftID *string
	err := p.q.QueryRow(ctx, `SELECT outcome->>'orderId' FROM operation_receipts
		WHERE idempotency_key=$1 AND op_type='shift_open' AND scope=$2`, key, outletID).Scan(&shiftID)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && shiftID == nil {
		return "", nil
	}
	if err != nil || !service.IsCanonicalUUID(*shiftID) {
		return "", err
	}
	return *shiftID, nil
}

// Applied implements the already-applied probe: orders via processed_keys, transfer
// receives via the stored receive key, every other keyed op via its receipt. The scope
// (outlet) must match what was recorded, like the receipt replay rule.
func (p poolLookup) Applied(ctx context.Context, typ, key, scope, fp string) (appliedOutcome, bool, error) {
	var id, refundState, replacementID string
	var err error
	status := "ok"
	switch typ {
	case "order":
		status = "duplicate"
		err = p.q.QueryRow(ctx, `SELECT p.order_id::text FROM processed_keys p JOIN orders o ON o.id=p.order_id
			WHERE p.idempotency_key=$1 AND o.outlet_id::text=$2`, key, scope).Scan(&id)
	case "transfer_receive":
		err = p.q.QueryRow(ctx, `SELECT id::text FROM transfers WHERE received_idempotency_key=$1 AND dest_outlet_id::text=$2`, key, scope).Scan(&id)
	case "refund", "void", "shift_open", "shift_close", "cash_flow", "customer_create":
		var outcome []byte
		var stored string
		err = p.q.QueryRow(ctx, `SELECT outcome, fingerprint FROM operation_receipts WHERE idempotency_key=$1 AND op_type=$2 AND scope=$3`, key, typ, scope).Scan(&outcome, &stored)
		if err == nil {
			if stored != fp {
				return appliedOutcome{}, false, service.ErrReceiptKeyConflict
			}
			var o receiptOutcome
			if json.Unmarshal(outcome, &o) != nil || o.OrderID == "" && typ != "customer_create" {
				return appliedOutcome{}, false, nil // receipt not completed: not applied
			}
			id, refundState, replacementID = o.OrderID, o.RefundState, o.ReplacementOrderID
		}
	default:
		return appliedOutcome{}, false, nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return appliedOutcome{}, false, nil
	}
	if err != nil {
		return appliedOutcome{}, false, err
	}
	return appliedOutcome{ID: id, Status: status, RefundState: refundState, ReplacementOrderID: replacementID}, true, nil
}

// alreadyApplied is consulted only when attribution is refused: an item that landed
// before (e.g. the cashier was reassigned after a lost response) must replay as the
// first attempt's result, not go to review, and never apply twice (M3). The replay
// only holds for the same payload: the key was committed for one operation, and a
// different payload under it is a key conflict (review), like RunWithReceipt.
func (e *Engine) alreadyApplied(ctx context.Context, c Caller, it BatchItem) (out appliedOutcome, ok bool, err error) {
	scope := c.OutletID
	var env Envelope
	if len(it.Envelope) > 0 && json.Unmarshal(it.Envelope, &env) == nil && env.OutletID != "" {
		// The probe runs on the refused (request) caller, so it canonicalises the envelope
		// outlet itself: the first attempt was stored under the canonical id. An unparseable
		// outlet is probed as sent and never matches.
		scope = env.OutletID
		if canon, ok := canonicalOutletID(env.OutletID); ok {
			scope = canon
		}
	}
	fp, ferr := service.RequestFingerprint(it.Type, it.Payload)
	if ferr != nil {
		// An unparseable payload cannot equal what a receipt stored: never matches.
		fp = "unparseable-payload"
	}
	return e.lookup().Applied(ctx, it.Type, it.IdempotencyKey, scope, fp)
}

func (e *Engine) lookup() attributionLookup {
	if e.Lookup != nil {
		return e.Lookup
	}
	return poolLookup{q: e.Pool}
}

func (e *Engine) now() time.Time {
	if e.Now != nil {
		return e.Now()
	}
	return time.Now()
}

// attribute decides which identity a batch item is processed as. The returned
// caller replaces the flush-time one everywhere except the version read (which
// stays on the request's outlet header). Rules (A04):
//
//   - No envelope (legacy client): the request caller, with a warning, until
//     LegacyEnvelopeUntil; after that actor_mismatch. Unset cutoff = accept.
//   - v must be 1, userId the authenticated user, deviceId the idempotency-key
//     prefix ("<deviceId>:<uuid>").
//   - outlet: a uuid in any spelling, attributed as its canonical id (anything else is refused);
//     an admin or all-outlets manager may be attributed to any existing outlet; everyone else
//     only to their stored outlet coverage (never a header, never the token).
//   - shift: a uuid in any spelling is looked up and attributed as its canonical id; one that
//     belongs to another outlet is refused; a closed one is accepted (the late sale keeps it);
//     an unknown one (or not a uuid) is accepted with a warning and attributed as no shift.
//
// Mismatches are non-retryable (review); database failures are returned as-is and
// classify as retryable internal errors, so a blip never parks an item.
func (e *Engine) attribute(ctx context.Context, c Caller, it BatchItem) (Caller, error) {
	if len(it.Envelope) == 0 {
		return c, e.legacyItem(c, it)
	}
	var env Envelope
	if json.Unmarshal(it.Envelope, &env) != nil || env.V != envelopeVersion ||
		env.OutletID == "" || env.UserID == "" || env.DeviceID == "" {
		return c, mismatch(mismatchBadEnvelope)
	}
	if env.UserID != c.UserID {
		return c, mismatch(mismatchOtherUser)
	}
	if !strings.HasPrefix(it.IdempotencyKey, env.DeviceID+":") {
		return c, mismatch(mismatchBadEnvelope)
	}
	if c.Role == "" {
		// The users row could not be read (blip or deleted): fail closed but retryable.
		return c, apperr.New(apperr.Internal, "identitas pengguna belum dapat diverifikasi")
	}
	// From here on the envelope outlet is the canonical id: every lookup, the attributed caller
	// and so every write and text comparison downstream (receipt scope, promo outlets, replay
	// probes) see one spelling. Not a uuid cannot be an outlet: refused before any lookup.
	outletID, ok := canonicalOutletID(env.OutletID)
	if !ok {
		return c, mismatch(mismatchOutlet)
	}
	env.OutletID = outletID
	lk := e.lookup()
	if c.Role == "admin" || c.Coverage.All {
		ok, err := lk.OutletExists(ctx, env.OutletID)
		if err != nil {
			return c, err
		}
		if !ok {
			return c, mismatch(mismatchOutlet)
		}
	} else if !c.Coverage.Covers(env.OutletID) {
		return c, mismatch(mismatchOutlet)
	}
	envelopeShift := ""
	if env.ShiftID != "" {
		// Like the outlet: the lookup and the attributed caller see the canonical spelling, because
		// the void own-shift rules compare it with the sale's shift_id as text. Not a uuid stays as
		// sent (still non-empty, so a shiftOpenKey beside it is not read); the lookup reports it missing.
		env.ShiftID = canonicalShiftID(env.ShiftID)
		st, err := lk.Shift(ctx, env.OutletID, env.ShiftID)
		if err != nil {
			return c, err
		}
		switch st {
		case shiftOtherOutlet:
			return c, mismatch(mismatchShift)
		case shiftClosed:
			envelopeShift = env.ShiftID
			slog.Info("sync item for a closed shift (late sale keeps its shift)", "type", it.Type,
				"idempotencyKey", it.IdempotencyKey, "shiftId", env.ShiftID, "outletId", env.OutletID)
		case shiftOpen:
			envelopeShift = env.ShiftID
		case shiftMissing:
			slog.Warn("sync item references an unknown shift", "type", it.Type,
				"idempotencyKey", it.IdempotencyKey, "shiftId", env.ShiftID, "outletId", env.OutletID)
		}
	}
	pendingOpen := ""
	if env.ShiftID == "" && env.ShiftOpenKey != "" {
		opened, pending, err := e.resolveShiftOpenKey(ctx, env, it)
		if err != nil {
			return c, err
		}
		envelopeShift, pendingOpen = opened, pending
	}
	out := c
	out.OutletID = env.OutletID
	out.EnvelopeShiftID = envelopeShift
	out.PendingShiftOpenKey = pendingOpen
	out.EnvelopeDeviceID = env.DeviceID
	return out, nil
}

// resolveShiftOpenKey reads the envelope's shiftOpenKey (shift-less attribution). A key without the
// envelope's device prefix is ignored with a warning, never a refusal. A completed open at the
// attributed outlet gives its shift; otherwise the key is carried for the write to resolve.
func (e *Engine) resolveShiftOpenKey(ctx context.Context, env Envelope, it BatchItem) (shiftID, pendingKey string, err error) {
	if !strings.HasPrefix(env.ShiftOpenKey, env.DeviceID+":") {
		slog.Warn("sync item carries a shiftOpenKey of another device; ignored", "type", it.Type,
			"idempotencyKey", it.IdempotencyKey, "outletId", env.OutletID)
		return "", "", nil
	}
	opened, err := e.lookup().OpenedShift(ctx, env.OutletID, env.ShiftOpenKey)
	if err != nil {
		return "", "", err
	}
	if opened != "" {
		return opened, "", nil
	}
	return "", env.ShiftOpenKey, nil
}

// legacyItem applies the no-envelope policy. It never touches the database.
func (e *Engine) legacyItem(c Caller, it BatchItem) error {
	if !e.LegacyEnvelopeUntil.IsZero() && !e.now().Before(e.LegacyEnvelopeUntil) {
		return mismatch(mismatchLegacy)
	}
	slog.Warn("sync item without capture envelope (legacy client)", "type", it.Type,
		"idempotencyKey", it.IdempotencyKey, "outletId", c.OutletID, "userId", c.UserID)
	return nil
}

// payloadShift reconciles a shift id carried in an order or cash_flow payload with
// the attributed outlet. It runs only for enveloped items (legacy behaviour is
// untouched). A uuid in any spelling is looked up and returned as its canonical id,
// like the envelope shift. A shift of another outlet is refused; an unknown one (or
// not a uuid) is dropped to NULL, because the FK violation it would otherwise raise
// is classified retryable and would never succeed.
func (e *Engine) payloadShift(ctx context.Context, c Caller, it BatchItem, shiftID string) (string, error) {
	if shiftID == "" || len(it.Envelope) == 0 {
		return shiftID, nil
	}
	shiftID = canonicalShiftID(shiftID)
	st, err := e.lookup().Shift(ctx, c.OutletID, shiftID)
	if err != nil {
		return "", err
	}
	switch st {
	case shiftOtherOutlet:
		return "", mismatch(mismatchShift)
	case shiftMissing:
		slog.Warn("sync item payload references an unknown shift; stored without one", "type", it.Type,
			"idempotencyKey", it.IdempotencyKey, "shiftId", shiftID, "outletId", c.OutletID)
		return "", nil
	}
	return shiftID, nil
}
