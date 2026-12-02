# Slice 1 plan: problem tags for low stars

Spec: `2026-12-02-digital-receipt-page-spec.md` (slice 1). Owner approved 2026-12-02 "Approve as
recommended": 1-3 stars = problem set, 4-5 = praise set, no tags before a star is picked, problem
set = Kurang ramah, Kurang membantu, Kurang paham produk, Lama menunggu, Produk tidak sesuai.

## T1 backend (Sonnet implementer, then Opus review)

1. `backend/internal/receiptlink/page.go`
   - Replace `Tags` with `PraiseTags` (ramah, membantu, paham_produk, cepat - unchanged) and
     `ProblemTags` (kurang_ramah "Kurang ramah", kurang_membantu "Kurang membantu",
     kurang_paham_produk "Kurang paham produk", lama_menunggu "Lama menunggu",
     produk_tidak_sesuai "Produk tidak sesuai"), plus `const LowStarMax = 3`.
   - `TagLabel(code)` looks in both sets. New `TagsFor(stars int)` = ProblemTags when
     1 <= stars <= LowStarMax, else PraiseTags. `IsProblemTag(code)` if a caller needs it.
   - `FormChoices(star, checked)` returns stars plus two choice lists (`PraiseChoices`,
     `ProblemChoices`); `PageData` gets both instead of `TagChoices`. Headings as constants:
     "Apa yang berkesan? (boleh dikosongkan)" / "Apa yang kurang? (boleh dikosongkan)".
2. `handlers/receipt_page.go`: `cleanRatingTags(in, stars)` keeps only codes of `TagsFor(stars)`,
   once each, in form order; call it after the stars are parsed (for a stars error, keep the form's
   valid codes of both sets so the re-shown form keeps the ticks). Thank-you state unchanged
   (labels via `TagLabel`, now both sets).
3. `page.html` + `style.html`, CSS only (CSP stays exactly as it is; no script):
   - One `fieldset` "Beri bintang" (legend kept) holds, in this order: the five radios (`s5..s1`
     as today, still `required`), the `.stars` row of labels, then two tag `fieldset`s
     (`.tg-good`, `.tg-bad`, each with its own legend). Radios are visually hidden as today.
   - Star fill: per-star rules, e.g. `#s3:checked~.stars label[for=s1]`, `...[for=s2]`,
     `...[for=s3]` (fill the picked star and every lower one); hover keeps the sibling trick inside
     `.stars`. Focus ring: `#sN:focus-visible~.stars label[for=sN]`. Tag focus unchanged.
   - Groups: both hidden by default; `#s5:checked~.tg-good,#s4:checked~.tg-good{display:block}`,
     `#s3:checked~.tg-bad,#s2:checked~.tg-bad,#s1:checked~.tg-bad{display:block}`.
     Note nested fieldsets: if the tag groups sit inside the star fieldset, give the inner ones
     the same reset; alternatively put the radios, labels and both groups in a `div.rategrid`
     with `role="radiogroup" aria-label="Beri bintang"` - pick whichever keeps the legend/name for
     screen readers and the same visual spacing as today.
   - No-CSS fallback: both groups and all radios are plain form controls (works, server filters).
4. Migration `NNNN_rating_problem_tags.sql` (use 0109 for now; renumber at merge if taken):
   drop the 0103 CHECK on `order_ratings.tags` (Postgres names an inline column CHECK
   `order_ratings_tags_check`; confirm in a gate database) and add a named one
   `order_ratings_tags_known` with the nine codes. Short lock timeout like other migrations.
5. Tests
   - Unit: `TagsFor` boundaries (0, 1, 3, 4, 5); `cleanRatingTags` drops a praise code at 2 stars
     and a problem code at 5, keeps order, dedupes, drops "bogus".
   - Render (`render_test.go`/`samples_test.go`): both groups present with their legends and the
     nine `t-<code>` inputs; star radios precede `.stars`, `.tg-good`, `.tg-bad` in the markup;
     re-shown form keeps `checked`; the CSP header unchanged; no `<script`.
   - PostgreSQL CR gate (`TestCustomerRatingPostgres`, port 26488): POST 2 stars with
     `kurang_ramah` + `ramah` stores only `kurang_ramah`; a direct insert of an unknown code is
     refused by the CHECK; existing assertions still pass.
6. `go test ./...` in backend, `gofmt`, `go vet`; run the CR gate locally if docker is available.

## T2 Backoffice (Sonnet implementer, then Opus review)

- `screens/reports/salesPerformance.ts`: label map gains the five codes; export
  `isProblemTag(code)`.
- `SalesPerformanceTab.tsx`: problem chips use the muted danger tokens already in the Backoffice
  theme (no new colours), praise chips unchanged; unknown codes still raw.
- Tests in `salesPerformance.test.ts` / `SalesPerformanceTab.test.tsx`.
- `corepack pnpm --filter backoffice test` + typecheck.

## T3 check (me)

Local backend, a test order link, the page at 360 px: no star, 5 stars, 2 stars, error re-show,
thank-you with problem tags; compare with the spec table and with today's page (same look apart
from the swap). Screenshots to `docs/plans/2026-12-02-digital-receipt-page/`.

## Release (owner go-ahead each step)

All five gates green on `gate/rating-low-star-tags`; check the latest migration number on origin
right before merge; backend first (migration), then Backoffice publish. No POS/OTA.
