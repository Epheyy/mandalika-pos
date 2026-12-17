package write

import "github.com/mandalika/pos-backend/internal/apperr"

// A stock count of a central warehouse is for people who manage inventory: the HTTP layer resolves
// manage_inventory (admins included) into the `warehouse` argument of every count write, and the write
// refuses here, once the count row is read under its lock, so the location comes from the database and
// never from the request. A refusal looks like an outlet count of another outlet: ErrNotFound.

// requireCountAccess refuses a warehouse count to a caller without the inventory right.
func requireCountAccess(loc countLoc, warehouse bool) error {
	if loc.isWarehouse() && !warehouse {
		return ErrNotFound
	}
	return nil
}

// errWarehouseCreate answers a create that names a warehouse to a caller without the inventory right
// (there is no row yet to hide, so the refusal is explicit, like a location outside the caller's scope).
var errWarehouseCreate = apperr.New(apperr.Forbidden, "tidak berwenang membuat stock count gudang")
