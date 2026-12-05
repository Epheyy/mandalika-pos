package read

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/mandalika/pos-backend/internal/api"
)

// LoginEventScope says which login_events rows the caller may see. The handler derives it from the
// token; the reader enforces it in SQL so no filter can widen it.
type LoginEventScope struct {
	Admin      bool     // every row
	AllOutlets bool     // non-admin covering "Semua Outlet": any verified POS sign-in
	OutletIDs  []string // non-admin covering these outlets only
}

// LoginEventFilter narrows the Riwayat Login list. Zero values mean "no filter".
type LoginEventFilter struct {
	From, To                 *time.Time // From inclusive, To exclusive
	Result, App, OutletID, Q string
	Scope                    LoginEventScope
}

const loginEventObj = `json_build_object('id',l.id,'occurredAt',l.occurred_at,'result',l.result,'reason',l.reason,
  'userId',l.user_id,'userName',l.user_name,'email',l.email,'app',l.app,'outletId',l.outlet_id,
  'outletName',ou.name,'terminalCode',l.terminal_code,'terminalStatus',l.terminal_status,
  'userAgent',l.user_agent,'ip',l.ip,'appVersion',l.app_version,'nativeVersionCode',l.native_version_code)`

// likeEscaper makes a user string literal inside an ILIKE pattern (ESCAPE '\').
var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// LoginEvents lists login attempts newest first. Rows older than login_history_days are never
// returned. A non-admin sees only verified POS sign-ins of a known user at covered outlets.
func (r *Repo) LoginEvents(ctx context.Context, f LoginEventFilter, page, limit int) ([]api.LoginEvent, int, error) {
	args := []any{}
	cond := ` WHERE l.occurred_at >= now() - make_interval(days => (SELECT login_history_days FROM app_settings WHERE id = 1))`
	add := func(clause string, val any) {
		args = append(args, val)
		cond += " AND " + fmt.Sprintf(clause, len(args))
	}
	if !f.Scope.Admin {
		cond += ` AND l.app = 'pos' AND l.terminal_status = 'verified' AND l.user_id IS NOT NULL AND l.outlet_id IS NOT NULL`
		if !f.Scope.AllOutlets {
			if len(f.Scope.OutletIDs) == 0 {
				return []api.LoginEvent{}, 0, nil
			}
			add("l.outlet_id = ANY($%d::uuid[])", f.Scope.OutletIDs)
		}
	}
	if f.Result != "" {
		add("l.result = $%d", f.Result)
	}
	if f.App != "" {
		add("l.app = $%d", f.App)
	}
	if f.OutletID != "" {
		add("l.outlet_id = $%d::uuid", f.OutletID)
	}
	if f.From != nil {
		add("l.occurred_at >= $%d", *f.From)
	}
	if f.To != nil {
		add("l.occurred_at < $%d", *f.To)
	}
	if f.Q != "" {
		add(`(l.email ILIKE $%[1]d ESCAPE '\' OR l.user_name ILIKE $%[1]d ESCAPE '\' OR l.ip ILIKE $%[1]d ESCAPE '\')`,
			"%"+likeEscaper.Replace(f.Q)+"%")
	}
	args = append(args, limit, off(page, limit))
	sql := fmt.Sprintf(`WITH t AS (SELECT count(*) AS n FROM login_events l%[1]s),
	     pg AS (SELECT l.id, l.occurred_at FROM login_events l%[1]s
	             ORDER BY l.occurred_at DESC, l.id DESC LIMIT $%[2]d OFFSET $%[3]d)
	SELECT CASE WHEN pg.id IS NULL THEN NULL ELSE %[4]s END, t.n
	  FROM t LEFT JOIN pg ON true
	  LEFT JOIN login_events l ON l.id = pg.id
	  LEFT JOIN outlets ou ON ou.id = l.outlet_id
	 ORDER BY pg.occurred_at DESC, pg.id DESC`,
		cond, len(args)-1, len(args), loginEventObj)
	return pagedCountJSON[api.LoginEvent](ctx, r.Pool, sql, args...)
}
