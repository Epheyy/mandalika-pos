package server

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"runtime"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/cache"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/db"
	"github.com/mandalika/pos-backend/internal/handlers"
	"github.com/mandalika/pos-backend/internal/httpx"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/observability"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/receiptlink"
	"github.com/mandalika/pos-backend/internal/redact"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/uploads"
	"github.com/mandalika/pos-backend/internal/write"
)

// healthRetryAfterSeconds is the Retry-After on the 503 "db down" health answer.
const healthRetryAfterSeconds = 5

type pinger interface {
	Ping(ctx context.Context) error
}

// healthHandler is the deep check: the database is required (503 when down);
// Redis is an optional cache, so a down or disabled Redis is reported as
// "degraded" with HTTP 200.
func healthHandler(database pinger, c *cache.Cache) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if err := database.Ping(req.Context()); err != nil {
			w.Header().Set("Retry-After", strconv.Itoa(healthRetryAfterSeconds))
			httpx.Err(w, http.StatusServiceUnavailable, "db down")
			return
		}
		redis := c.Status()
		status := "ok"
		if redis != "ok" {
			status = "degraded"
		}
		httpx.JSON(w, http.StatusOK, map[string]string{"status": status, "db": "ok", "redis": redis})
	}
}

// useRequestObservers installs the outermost middleware, in the order that matters: request id and
// client IP first, then the access log, then the panic recoverer. The logger sits outside the
// recoverer so an aborted response (http.ErrAbortHandler, which the recoverer re-panics) is
// still logged.
func useRequestObservers(r chi.Router, cfg *config.Config, sentry *observability.Sentry, sink errorLogSink) {
	r.Use(chimw.RequestID)
	r.Use(mw.ClientIP(cfg.TrustedProxyHops))
	r.Use(mw.RequestLogger)
	r.Use(sentryRecoverer(sentry, sink))
}

// corsOptions is the cross-origin policy. Retry-After is exposed so the POS WebView and the
// Backoffice (both cross-origin) can read it on a 429/503; without it the browser hides the header.
func corsOptions(origins []string) cors.Options {
	return cors.Options{
		AllowedOrigins:   origins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Authorization", "Content-Type", "X-Outlet-Id", "Idempotency-Key"},
		ExposedHeaders:   []string{"Retry-After"},
		AllowCredentials: true,
		MaxAge:           300,
	}
}

func New(cfg *config.Config, database *db.DB, c *cache.Cache, sentry *observability.Sentry) http.Handler {
	r := chi.NewRouter()
	// Built early: the panic recoverer persists backend errors to error_logs.
	wr := write.New(database.Pool)
	useRequestObservers(r, cfg, sentry, wr)
	r.Use(cors.Handler(corsOptions(cfg.CORSOrigins)))
	// Global per-IP rate limit; a POS device bursts on sync but stays modest.
	r.Use(mw.RateLimit(c, "api", cfg.RateLimitRPS*60, time.Minute))
	// Global request-body cap (1 MiB) with a documented exception table.
	r.Use(mw.BodyLimit(bodyLimitFor))
	// Server-side context deadline (15 s default, 28 s for long routes, exempt imports);
	// documented per path in deadlineExceptions.
	r.Use(mw.Deadline(deadlineFor))
	// JSON responses (sync pull included) are gzipped for clients that accept it; OTA and auth are
	// exempt, CSV streams pass through. Remove this line to roll back.
	r.Use(compressJSON(jsonCompressLevel))

	store := auth.NewStore(database.Pool)
	// Rights-version check: a revoked role/permission/outlet stops working within seconds.
	pv := auth.NewPermVersions(c, store.LoadPermVersion, auth.PermVersionOptions{})
	store.Versions = pv
	ah := auth.NewHandler(cfg, store, c)
	rd := read.New(database.Pool)
	os := service.NewOrderService(database.Pool)
	signer := &uploads.Signer{
		CloudName: cfg.CloudinaryName,
		APIKey:    cfg.CloudinaryKey,
		APISecret: cfg.CloudinarySecret,
	}
	syncEngine := syncpkg.New(database.Pool, rd, os, wr)
	syncEngine.LegacyEnvelopeUntil = cfg.SyncLegacyEnvelopeUntil
	syncEngine.StockSeqOff = cfg.SyncStockSeqOff
	syncEngine.ContactKey = syncpkg.DeriveContactKey(cfg.AccessSecret)
	h := handlers.New(rd, c, store, wr, os, syncEngine, signer)
	// ERP outbox relay (plan step 5)
	eo := handlers.NewErpOutbox(database.Pool, config.LoadERPRelay(cfg), cfg.IsProd())
	h.SetErpCatalogRunner(handlers.NewErpCatalogRunner(cfg, database.Pool, slog.Default()))
	h.SetErpIntegrationEnabled(cfg.ERPIntegrationEnabled)
	h.SetCrossOutletLookupLimit(cfg.XOLookupLimit, cfg.XOLookupWindow)
	h.SetReceiptLinkBase(cfg.PublicLinkBaseURL)
	h.SetReceiptLogo(receiptlink.NewLogoCache(cfg.CloudinaryName))

	// Cloud Run reserves /healthz (Google answers 404 before the app sees it), so
	// the same deep check is also served at /livez. No auth, no secrets, no PII.
	health := healthHandler(database.Pool, c)
	r.Get("/healthz", health)
	r.Get("/livez", health)

	// Liveness: process is up. Used by the platform health check; must not
	// touch dependencies so a transient DB blip doesn't kill the instance.
	r.Get("/readyz", func(w http.ResponseWriter, _ *http.Request) {
		httpx.JSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})

	// Public customer receipt + rating page (no auth, no JavaScript, HTML). Outside /api/v1; own
	// per-IP buckets keyed by clientip only. The token in the path is the only credential.
	r.Group(func(r chi.Router) {
		r.With(mw.RateLimitWith(c, "receipt-view", 60, time.Minute, h.ReceiptRateLimited)).Get("/r/{token}", h.ReceiptPage)
		r.With(mw.RateLimitWith(c, "receipt-rate", 10, time.Minute, h.ReceiptRateLimited)).Post("/r/{token}", h.SubmitReceiptRating)
	})

	r.Route("/api/v1", func(r chi.Router) {
		// ERP outbox relay (plan step 5): Cloud Scheduler trigger, shared secret
		// (X-Scheduler-Secret), no JWT. Step 4's /internal/erp/* convention.
		r.With(mw.RateLimit(c, "erp-relay", 30, time.Minute), mw.RequireSchedulerSecret(cfg)).Post("/internal/erp/relay", eo.SchedulerRelay)

		// Credential endpoints get a strict per-IP limit to blunt
		// brute-force and token-spray; the global limit still applies.
		r.Group(func(r chi.Router) {
			r.Use(mw.RateLimit(c, "auth", 10, time.Minute))
			r.Post("/auth/login", ah.Login)
			r.Post("/auth/refresh", ah.Refresh)
			r.Post("/auth/logout", ah.Logout)
		})

		// Public Capgo self-hosted OTA update check (no auth; bare JSON). Its own
		// generous per-IP limit (NOT the strict "auth" bucket) so a whole outlet
		// of tablets polling on app-open behind one NAT can't starve cashier logins.
		r.Group(func(r chi.Router) {
			r.Use(mw.RateLimit(c, "ota", 120, time.Minute))
			r.Post("/ota/check", h.OtaCheck)
		})

		// ERP catalog pull trigger for Cloud Scheduler (plan §4.4, D15): outside RequireAuth,
		// guarded by the X-Scheduler-Secret shared secret and its own small rate-limit bucket.
		r.Group(func(r chi.Router) {
			r.Use(mw.RateLimit(c, "erp-catalog", 10, time.Minute))
			r.Use(mw.RequireSchedulerSecret(cfg))
			r.Post("/internal/erp/catalog-pull", h.ErpCatalogPullScheduler)
		})

		r.Group(func(r chi.Router) {
			r.Use(mw.RequireAuth(cfg, mw.WithRevocation(pv)))
			r.Get("/auth/me", ah.Me)

			// Catalog / reference (any authenticated user; cashier sells).
			r.Get("/products", h.Products)
			r.Get("/products/{id}", h.Product)
			r.Get("/categories", h.Categories)
			r.Get("/bundles", h.Bundles)
			r.Get("/outlets", h.Outlets)
			r.Get("/warehouses", h.Warehouses)
			r.Get("/warehouses/{id}/stock", h.WarehouseStock)
			r.Get("/promotions", h.Promotions)
			r.Get("/discount-codes", h.DiscountCodes)
			r.Get("/loyalty-conditions", h.LoyaltyConditions)
			r.Get("/settings/app", h.AppSettings)
			r.Get("/settings/bundles", h.GetBundleSettings)
			r.Get("/bundles/catalog", h.GetBundleCatalog)
			r.Get("/settings/loyalty", h.LoyaltySettings)

			// Sales (outlet-scoped in repo via resolved Scope).
			r.Get("/orders", h.Orders)
			r.Get("/orders/{id}", h.Order)
			// Ringkasan aggregate: same audience and outlet clamp as /orders, deliberately NOT under view_reports (view_dashboard is
			// UI-only, /orders already serves every authenticated user full rows, and this shows less than /orders).
			r.Get("/reports/dashboard", h.DashboardAggregate)
			r.Get("/shifts", h.Shifts)
			r.Get("/shifts/current", h.CurrentShift)
			r.Get("/shifts/{id}", h.Shift)
			r.Get("/stock-counts", h.StockCounts)
			r.Get("/stock-counts/{id}", h.StockCount)
			// S3 Persetujuan Stok queue; the handler shows each kind only to its permission holder.
			r.Get("/inventory/approvals", h.ListInventoryApprovals)
			// Permintaan Barang reads: request_stock (own outlet) or manage_inventory, checked in the handler.
			r.Get("/requisitions", h.Requisitions)
			r.Get("/requisitions/{id}", h.Requisition)
			// Retur ke Gudang reads: request_stock or manage_inventory, checked in the handler.
			r.Get("/inventory/store-returns", h.ListStoreReturns)
			r.Get("/inventory/store-returns/{id}", h.GetStoreReturn)
			r.Get("/cash-flows", h.CashFlows)

			// ── Sales writes (POS; cashier authenticated, outlet from JWT) ──
			r.Post("/orders", h.CreateOrder)
			// Customer receipt link + WhatsApp message (any role, like POST /orders).
			r.With(mw.RateLimit(c, "wa-link", 30, time.Minute)).Post("/receipt-links", h.CreateReceiptLink)
			r.With(mw.RequirePermission("process_refund")).
				Post("/orders/{id}/refund", h.RefundOrder)
			// A18: online-only return of another outlet's sale, paid from this outlet's open shift.
			r.With(mw.RequirePermission("process_refund")).
				Post("/orders/{id}/cross-outlet-refund", h.RefundCrossOutlet)
			r.With(mw.RequirePermission("process_refund")).
				Get("/cross-outlet-returns/lookup", h.CrossOutletLookup)
			r.With(mw.RequireRole("admin")).
				Get("/cross-outlet-returns/lookups", h.CrossOutletLookups)
			// Riwayat Login: scope (admin all; others verified POS rows of covered outlets) is enforced in the handler.
			r.With(mw.RequirePermission("view_login_history")).Get("/login-events", h.LoginEvents)
			// Void (migration 0092): the Backoffice path needs void_any; the preview also serves a
			// cashier holding void_own_shift (checked in the handler).
			r.With(mw.RequirePermission("void_any")).
				Post("/orders/{id}/void", h.VoidOrder)
			r.With(mw.RequirePermission("void_any")).
				Post("/orders/{id}/void/no-replacement", h.MarkVoidNoReplacement)
			r.Get("/orders/{id}/void-preview", h.VoidPreview)
			r.Post("/shifts", h.OpenShift)
			r.Post("/shifts/{id}/close", h.CloseShift)
			r.Post("/cash-flows", h.CreateCashFlow)
			// Client error reporting (sync/runtime/print) — any authenticated device.
			r.Post("/error-logs", h.CreateErrorLogs)

			// ── Offline sync (plan §5) ──
			r.Get("/sync/version", h.SyncVersion)
			r.Get("/sync/pull", h.SyncPull)
			r.Post("/sync/batch", h.SyncBatch)
			r.Post("/sync/review-items", h.ReportSyncReviewItems)
			// Receipt-number device code (one per install per outlet; see write/device.go).
			r.Post("/pos/devices/register", h.RegisterPOSDevice)
			r.Get("/sync/inbound-transfers", h.GetInboundTransfers)
			r.Get("/sync/outlet-transfers", h.GetOutletTransfers)
			r.Get("/sync/customers/lookup", h.CustomersLookup)
			r.Get("/sync/customers/{id}/profile", h.CustomerProfile) // any role (D-25); outside /customers (A30 guard); order data scope(r)-limited
			r.Post("/sync/loyalty-preview", h.LoyaltyPreview)
			// A08 online step-up for transfer receive. The mint has its own coarse per-IP
			// bucket (each call costs an argon2 hash); the real brake is the server-side
			// per-user lockout in Postgres.
			r.Get("/sync/receive-approvers", h.ListReceiveApprovers)
			// Receipt designer: the draft the Backoffice sent to this outlet for one Tes Cetak (60 minutes).
			r.Get("/sync/receipt-test-print", h.GetReceiptTestPrint)
			r.With(mw.RateLimit(c, "pinstep", 20, time.Minute)).
				Post("/sync/transfer-receive-approvals", h.CreateTransferReceiveApproval)

			// ── Reference-data writes (Backoffice; permission-gated, bump
			// content_version → POS sync wall) ──
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_products"))
				// The shared catalogue changes for every outlet: admin or a "Semua Outlet" manager only.
				r.Use(mw.RequireCatalogueWide())
				r.Post("/products/import", h.ImportProducts) // static path before /products/{id}
				r.Post("/products", h.CreateProduct)
				r.Put("/products/{id}", h.UpdateProduct)
				r.Delete("/products/{id}", h.DeleteProduct)
				r.Post("/categories", h.CreateCategory)
				r.Put("/categories/{id}", h.UpdateCategory)
				r.Delete("/categories/{id}", h.DeleteCategory)
			})
			r.Group(func(r chi.Router) {
				// Bundle prices, outlet price-group assignments and price groups: admin only (owner, 2026-11-28).
				r.Use(handlers.RequireBundleAdmin())
				r.Put("/settings/bundles", h.UpdateBundleSettings)
				r.Post("/price-groups", h.CreatePriceGroup)
				r.Put("/price-groups/{id}", h.RenamePriceGroup)
				r.Delete("/price-groups/{id}", h.DeletePriceGroup)
			})
			r.Group(func(r chi.Router) {
				// Per-outlet price/availability: a covered-only manager works within their own outlets
				// (the handlers filter and refuse by coverage).
				r.Use(mw.RequirePermission("manage_products"))
				// Signing an upload writes nothing (the image URL is saved through a gated route); outlet,
				// warehouse and settings photos use it too, so it is not limited to catalogue-wide callers.
				r.Post("/uploads/sign", h.SignUpload)
				r.Get("/products/{id}/outlet-config", h.GetProductOutletConfig)
				r.Put("/products/{id}/outlet-config", h.PutProductOutletConfig)
			})
			r.Group(func(r chi.Router) {
				// A30: customer data beyond an exact phone lookup. Admin, or manage_customers for a
				// non-cashier; cashiers use /sync/customers/lookup (phone-only) instead.
				r.Use(handlers.RequireCustomerReader())
				r.Get("/customers", h.Customers)
				r.Get("/customers/{id}", h.Customer)
				r.Get("/customers/by-phone", h.CustomersByPhone)
				r.Post("/customers/import", h.ImportCustomers)
				r.Post("/customers", h.CreateCustomer)
				r.Put("/customers/{id}", h.UpdateCustomer)
				r.With(handlers.RequireCustomerDeleter()).Delete("/customers/{id}", h.DeleteCustomer)
				r.Get("/tags", h.Tags)
				r.Post("/tags", h.CreateTag)
				r.Put("/tags/{id}", h.UpdateTag)
				r.Delete("/tags/{id}", h.DeleteTag)
				r.Put("/customers/{id}/tags", h.SetCustomerTags)
				r.Get("/segments", h.Segments)
				r.Post("/segments", h.CreateSegment)
				r.Put("/segments/reorder", h.ReorderSegments)
				r.Put("/segments/{id}", h.UpdateSegment)
				r.Delete("/segments/{id}", h.DeleteSegment)
				r.Get("/customers/reminders", h.Reminders)
				r.Get("/customers/dup-candidates", h.DupCandidates)
				r.Get("/customers/dup-candidates/{id}", h.DupCandidate)
				r.Post("/customers/dup-candidates/{id}/dismiss", h.DismissDupCandidate)
				r.Get("/customers/{id}/interactions", h.Interactions)
				r.Post("/customers/{id}/interactions", h.CreateInteraction)
				r.Delete("/customers/{id}/interactions/{iid}", h.DeleteInteraction)
				r.Get("/customers/{id}/points", h.PointTransactions)
				r.Get("/customers/{id}/reward-grants", h.RewardGrants)
			})

			// Head-office review of refused tablet items (no content-version bump).
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("resolve_sync_review"))
				r.Get("/sync-review-items", h.ListSyncReviewItems)
				r.Post("/sync-review-items/{key}/resolve", h.ResolveSyncReviewItem)
			})
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_promotions"))
				r.Post("/promotions", h.CreatePromotion)
				r.Put("/promotions/{id}", h.UpdatePromotion)
				r.Delete("/promotions/{id}", h.DeletePromotion)
				r.Post("/discount-codes", h.CreateDiscountCode)
				r.Post("/discount-codes/batch", h.CreateDiscountCodeBatch)
				r.Put("/discount-codes/{id}", h.UpdateDiscountCode)
				r.Delete("/discount-codes/{id}", h.DeleteDiscountCode)
			})
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_outlets"))
				r.Post("/outlets", h.CreateOutlet)
				r.Put("/outlets/{id}", h.UpdateOutlet)
				r.Get("/outlets/{id}/giveaway", h.GetOutletGiveaway)
				r.Put("/outlets/{id}/giveaway", h.SetOutletGiveaway)
			})
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_inventory"))
				r.Post("/warehouses", h.CreateWarehouse)
				r.Put("/warehouses/{id}", h.UpdateWarehouse)
				r.Delete("/warehouses/{id}", h.DeleteWarehouse)
				// inventory location stock ops (polymorphic: outlet OR warehouse)
				r.Post("/inventory/goods-receipt", h.CreateLocationGoodsReceipt)
				r.Post("/inventory/adjust", h.AdjustLocationStock)
				// S3 adjustment requests (approval flow). Approve has its own rate bucket.
				r.Get("/inventory/adjustment-requests", h.ListAdjustmentRequests)
				r.Post("/inventory/adjustment-requests", h.CreateAdjustmentRequest)
				r.Get("/inventory/adjustment-requests/{id}", h.GetAdjustmentRequest)
				r.With(mw.RateLimit(c, "invapprove", 20, time.Minute)).
					Post("/inventory/adjustment-requests/{id}/approve", h.ApproveAdjustmentRequest)
				r.Post("/inventory/adjustment-requests/{id}/reject", h.RejectAdjustmentRequest)
				r.Post("/inventory/adjustment-requests/{id}/cancel", h.CancelAdjustmentRequest)
				r.Get("/inventory/stock-io", h.ListStockIO)
				r.Post("/inventory/stock-io", h.CreateStockIO)
				r.Get("/inventory/stock-io/{id}", h.GetStockIO)
				r.Put("/inventory/stock-io/{id}", h.UpdateStockIO)
				r.Post("/inventory/stock-io/{id}/submit", h.SubmitStockIO)
				r.With(mw.RateLimit(c, "invapprove", 20, time.Minute)).
					Post("/inventory/stock-io/{id}/approve", h.ApproveStockIO)
				r.Post("/inventory/stock-io/{id}/reject", h.RejectStockIO)
				r.Post("/inventory/stock-io/{id}/cancel", h.CancelStockIO)
				r.Get("/inventory/last-counted", h.GetLastCounted)
				r.Get("/inventory/stock-health", h.GetStockHealth)
				r.Get("/inventory/dead-stock", h.ListDeadStock)
				r.Get("/inventory/dead-stock/export", h.ExportDeadStock)
				r.Get("/inventory/stock-levels", h.ListStockLevels)
				r.Get("/inventory/stock-levels/export", h.ExportStockLevels)
				r.Put("/inventory/outlet-par", h.SetOutletPar)
				r.Put("/inventory/outlet-max", h.SetOutletMax)
				r.Get("/inventory/overview", h.InventoryOverview)
				r.Get("/inventory/ingredient-overview", h.IngredientOverview)
				r.Get("/inventory/movement-summary", h.MovementSummary)
				// kartu stok: ledger reads (S1)
				r.Get("/inventory/movements", h.ListStockMovements)
				r.Get("/inventory/movements/export", h.ExportStockMovements)
				r.Get("/inventory/movements/summary", h.LedgerMovementSummary)
				r.Get("/inventory/movements/summary/export", h.ExportMovementLedgerSummary)
				r.Get("/inventory/movements/skus", h.MovementSkus)
				r.Get("/inventory/goods-receipts", h.ListGoodsReceipts)
				r.Get("/inventory/goods-receipts/{id}", h.GetGoodsReceipt)
				// transfers (mesh; static path registered before /{id})
				r.Get("/transfers", h.Transfers)
				r.Get("/transfers/location-stock", h.TransferLocationStock)
				r.Get("/transfers/{id}", h.Transfer)
				r.Post("/transfers", h.CreateTransfer)
				r.Put("/transfers/{id}", h.UpdateTransfer)
				r.Post("/transfers/{id}/send", h.SendTransfer)
				r.Post("/transfers/{id}/receive", h.ReceiveTransfer)
				r.Post("/transfers/{id}/cancel", h.CancelTransfer)
				// ingredients (recipe module; flag-gated)
				r.Group(func(r chi.Router) {
					r.Use(mw.RequireRecipesEnabled(rd))
					r.Get("/ingredients", h.Ingredients)
					r.Post("/ingredients/import", h.ImportIngredients)
					r.Post("/ingredients", h.CreateIngredient)
					r.Put("/ingredients/{id}", h.UpdateIngredient)
					r.Delete("/ingredients/{id}", h.DeleteIngredient)
					r.Get("/ingredients/{id}/usage", h.IngredientUsage)
					// polymorphic ingredient stock ops (outlet OR warehouse)
					r.Get("/inventory/ingredient-location-stock", h.IngredientLocationStock)
					r.Post("/inventory/ingredient-goods-receipt", h.CreateIngredientLocationGoodsReceipt)
					r.Post("/inventory/ingredient-adjust", h.AdjustIngredientLocationStock)
					r.Get("/ingredient-categories", h.IngredientCategories)
					r.Post("/ingredient-categories", h.CreateIngredientCategory)
					r.Put("/ingredient-categories/{id}", h.UpdateIngredientCategory)
					r.Delete("/ingredient-categories/{id}", h.DeleteIngredientCategory)
					r.Get("/ingredient-transfers", h.IngredientTransfers)
					r.Get("/ingredient-transfers/{id}", h.IngredientTransfer)
					r.Post("/ingredient-transfers", h.CreateIngredientTransfer)
					r.Post("/ingredient-transfers/{id}/send", h.SendIngredientTransfer)
					r.Post("/ingredient-transfers/{id}/receive", h.ReceiveIngredientTransfer)
					r.Post("/ingredient-transfers/{id}/cancel", h.CancelIngredientTransfer)
					r.Get("/ingredient-stock-counts", h.IngredientStockCounts)
					r.Get("/ingredient-stock-counts/{id}", h.IngredientStockCount)
					r.Post("/ingredient-stock-counts", h.CreateIngredientStockCount)
					r.Post("/ingredient-stock-counts/{id}/start", h.StartIngredientStockCount)
					r.Put("/ingredient-stock-counts/{id}/save", h.SaveIngredientStockCount)
					r.Post("/ingredient-stock-counts/{id}/complete", h.CompleteIngredientStockCount)
					r.Post("/ingredient-stock-counts/{id}/cancel", h.CancelIngredientStockCount)
					// recipes (SP-Recipe-2; per-variant, reuse manage_inventory + recipes flag)
					r.Get("/products/{productId}/recipe-variant-ids", h.RecipeVariantIDs)
					r.Get("/products/{productId}/variants/{variantId}/recipe", h.VariantRecipe)
					r.Post("/products/{productId}/variants/{variantId}/recipe", h.SaveVariantRecipe)
					r.Get("/products/{productId}/variants/{variantId}/recipe/versions", h.RecipeVersions)
					r.Get("/products/{productId}/variants/{variantId}/recipe/versions/{versionId}", h.RecipeVersion)
					r.Post("/products/{productId}/variants/{variantId}/recipe/versions/{versionId}/restore", h.RestoreRecipeVersion)
				})
			})
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_settings"))
				r.Put("/settings/app", h.UpdateAppSettings)
				r.Put("/settings/loyalty", h.UpdateLoyaltySettings)
				r.Get("/pos/devices", h.ListPOSDevices)
				r.Get("/settings/wa-receipt-template", h.GetWaReceiptTemplate)
				r.Put("/settings/wa-receipt-template", h.UpdateWaReceiptTemplate)
				r.Get("/settings/receipt-page", h.GetReceiptPageSettings)
				r.Put("/settings/receipt-page", h.UpdateReceiptPageSettings)
				r.With(mw.RateLimit(c, "receipt-page-preview", 60, time.Minute)).Post("/settings/receipt-page/preview", h.PreviewReceiptPage)
				r.Get("/receipt-templates", h.ListReceiptTemplates)
				r.Post("/receipt-templates", h.CreateReceiptTemplate)
				r.Put("/receipt-templates/assign", h.AssignReceiptTemplate)
				r.Post("/receipt-templates/test-print", h.SendReceiptTestPrint)
				r.Put("/receipt-templates/{id}", h.UpdateReceiptTemplate)
				r.Delete("/receipt-templates/{id}", h.DeleteReceiptTemplate)
				r.Get("/pos-layouts", h.ListPosLayouts)
				r.Post("/pos-layouts", h.CreatePosLayout)
				r.Put("/pos-layouts/assign", h.AssignPosLayout)
				r.Put("/pos-layouts/{id}", h.UpdatePosLayout)
				r.Delete("/pos-layouts/{id}", h.DeletePosLayout)
				r.Post("/customers/{id}/points/adjust", h.AdjustPoints)
				r.Post("/customers/dup-candidates/{id}/merge", h.MergeDupCandidate)
				r.Post("/loyalty-conditions", h.CreateLoyaltyCondition)
				r.Put("/loyalty-conditions/{id}", h.UpdateLoyaltyCondition)
				r.Delete("/loyalty-conditions/{id}", h.DeleteLoyaltyCondition)
				r.Post("/ota/publish", h.OtaPublish)
			})
			// Permintaan Barang, outlet side (request_stock; own outlet from the request context).
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("request_stock"))
				r.Post("/requisitions", h.CreateRequisition)
				r.Put("/requisitions/{id}", h.UpdateRequisition)
				r.Post("/requisitions/{id}/submit", h.SubmitRequisition)
				r.Post("/requisitions/{id}/cancel", h.CancelRequisition)
			})
			// Retur ke Gudang, outlet side (request_stock; own outlet from the request context).
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("request_stock"))
				r.Post("/inventory/store-returns", h.CreateStoreReturn)
				r.Put("/inventory/store-returns/{id}", h.UpdateStoreReturn)
				r.Post("/inventory/store-returns/{id}/submit", h.SubmitStoreReturn)
			})
			// Retur ke Gudang decisions (manage_inventory plus the approver rule in the write layer).
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_inventory"))
				r.With(mw.RateLimit(c, "invapprove", 20, time.Minute)).
					Post("/inventory/store-returns/{id}/approve", h.ApproveStoreReturn)
				r.Post("/inventory/store-returns/{id}/reject", h.RejectStoreReturn)
				r.Post("/inventory/store-returns/{id}/check-in", h.CheckInStoreReturn)
			})
			// Send and cancel: the write layer decides (the creator or an approver sends; the creator
			// cancels before send, an approver after).
			r.Post("/inventory/store-returns/{id}/send", h.SendStoreReturn)
			r.Post("/inventory/store-returns/{id}/cancel", h.CancelStoreReturn)
			// Permintaan Barang, warehouse side (manage_inventory).
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_inventory"))
				r.Post("/requisitions/{id}/approve", h.ApproveRequisition)
				r.Post("/requisitions/{id}/reject", h.RejectRequisition)
				r.Post("/requisitions/{id}/fulfil", h.FulfilRequisition)
			})
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_stock_count"))
				r.Post("/stock-counts", h.CreateStockCount)
				r.Get("/inventory/go-live-check", h.GoLiveCheck)
				r.Put("/stock-counts/{id}", h.UpdateStockCount)
				r.Post("/stock-counts/{id}/complete", h.CompleteStockCount)
				// S3 count approval flow
				r.Post("/stock-counts/{id}/submit", h.SubmitStockCount)
				r.With(mw.RateLimit(c, "invapprove", 20, time.Minute)).
					Post("/stock-counts/{id}/approve", h.ApproveStockCount)
				r.Post("/stock-counts/{id}/reject", h.RejectStockCount)
				// S4 scanner CSV: export the sheet, import counted quantities (no stock change)
				r.Get("/stock-counts/{id}/export", h.ExportStockCount)
				r.Post("/stock-counts/{id}/import", h.ImportStockCount)
				r.Post("/oversell-records/acknowledge", h.AcknowledgeOversell)
			})

			// Tim Sales: the per-outlet sales staff list (admin passes; coverage rules live in the repo).
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("manage_sales_staff"))
				r.Get("/sales-staff", h.ListSalesStaff)
				r.Post("/sales-staff", h.CreateSalesStaff)
				r.Get("/sales-staff/linkable-users", h.ListLinkableSalesStaffUsers)
				r.Put("/sales-staff/{id}", h.UpdateSalesStaff)
			})

			// Reports — permission-gated.
			r.Group(func(r chi.Router) {
				r.Use(mw.RequirePermission("view_reports"))
				r.Get("/reports/summary", h.ReportSummary)
				r.Get("/promo-reward-grants", h.PromoRewardGrants)
				r.Get("/discount-code-report", h.DiscountCodeReport)
				r.Get("/bundle-report", h.BundleReport)
				r.Get("/refund-report", h.RefundReport)
				r.Get("/void-report", h.VoidReport)
				r.Get("/reports/sales-performance", h.SalesPerformance)
				r.Get("/reports/sales-ratings", h.SalesRatings)
				r.Get("/reports/peak-hours", h.PeakHours)
				r.Get("/reports/period-compare", h.PeriodCompare)
				r.Get("/reports/weekly-achievement", h.WeeklyAchievement)
				// Targets and bottle sizes: the shared setting of every outlet, admin or Semua Outlet manager only.
				r.Group(func(r chi.Router) {
					r.Use(mw.RequireCatalogueWide())
					r.Get("/bottle-targets", h.GetBottleTargets)
					r.Put("/bottle-targets", h.SaveBottleTargets)
					r.Get("/bottle-sizes", h.ListBottleSizes)
					r.Put("/bottle-sizes", h.SetBottleSize)
				})
				r.Get("/oversell-report", h.OversellReport)
				r.Get("/oversell-report/open-count", h.OversellOpenCount)
			})

			// Users / roles — admin only.
			r.Group(func(r chi.Router) {
				r.Use(mw.RequireRole("admin"))
				r.Post("/auth/register", h.CreateUser)
				r.Get("/users", h.ListUsers)
				r.Post("/users", h.CreateUser)
				r.Get("/users/{id}", h.GetUser)
				r.Put("/users/{id}", h.UpdateUser)
				r.Put("/users/{id}/receive-pin", h.SetUserReceivePin)
				r.Delete("/users/{id}/receive-pin-lockout", h.ClearUserReceivePinLockout)
				r.Post("/users/{id}/reset-password", ah.AdminResetPassword)
				r.Delete("/users/{id}", h.DeleteUser)
				r.Get("/custom-roles", h.CustomRoles)
				r.Post("/custom-roles", h.CreateCustomRole)
				r.Put("/custom-roles/{id}", h.UpdateCustomRole)
				r.Delete("/custom-roles/{id}", h.DeleteCustomRole)
				r.Get("/error-logs", h.ErrorLogs)

				// ERP outbox relay (plan step 5)
				r.Post("/admin/erp/relay", eo.RunRelay)
				r.Get("/admin/erp/outbox", eo.ListOutbox)
				r.Get("/admin/erp/outbox/{id}", eo.GetOutbox)
				r.Post("/admin/erp/outbox/{id}/retry", eo.RetryOutbox)
			})

			// ERP integration (step 4): admin only.
			r.Group(func(r chi.Router) {
				r.Use(mw.RequireRole("admin"))
				r.Get("/admin/erp/sku-mapping/export", h.ExportSkuMapping)
				r.Post("/admin/erp/sku-mapping/import", h.ImportSkuMapping)
				r.Post("/admin/erp/catalog-pull", h.ErpCatalogPullAdmin)
				r.Get("/admin/erp/sync-runs", h.ErpSyncRuns)
			})
		})
	})

	return r
}

// sentryRecoverer recovers panics, ships them to error tracking, logs a
// structured error, and returns 500 — replacing chi's plain Recoverer so
// crashes are observable in production instead of only on stdout.
// errorLogSink is where recovered panics are persisted (write.Repo in production).
type errorLogSink interface {
	InsertErrorLogs(ctx context.Context, logs []write.ErrorLog) error
}

func sentryRecoverer(s *observability.Sentry, wr errorLogSink) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				rec := recover()
				// A deliberate abort (a stream that failed after its headers went out, like the kartu
				// stok export) must reach net/http, which then drops the connection. Swallowing it
				// would end the chunked body cleanly and hand the client a silently truncated 200.
				if rec == http.ErrAbortHandler {
					panic(rec)
				}
				if rec != nil {
					err, ok := rec.(error)
					if !ok {
						err = fmt.Errorf("panic: %v", rec)
					}
					reqID := chimw.GetReqID(r.Context())
					slog.Error("panic recovered", "err", redact.String(err.Error(), redact.Logs), "path", r.URL.Path, "request_id", reqID)
					s.CaptureError(r.Context(), err, map[string]string{
						"path": r.URL.Path, "request_id": reqID,
					})
					// Persist to the central error log so it shows in Backoffice
					// (best-effort; a fresh ctx since the request ctx is dying).
					buf := make([]byte, 4096)
					n := runtime.Stack(buf, false)
					uid, _ := r.Context().Value(auth.CtxUserID).(string)
					outlet, _ := r.Context().Value(auth.CtxOutletID).(string)
					payload, _ := json.Marshal(map[string]any{"requestId": reqID, "stack": string(buf[:n])})
					_ = wr.InsertErrorLogs(context.Background(), []write.ErrorLog{{
						OutletID: outlet, UserID: uid, Source: "backend", Kind: "panic",
						Action: r.Method + " " + r.URL.Path, Message: err.Error(), Payload: payload,
					}})
					httpx.Err(w, http.StatusInternalServerError, "internal error")
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}
