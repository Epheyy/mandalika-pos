# Plan: rename the deploy branch to `main`, add a staging environment

Date: 2026-12-18, Part 1 revised 2026-12-20. Status: **Part 1 done 2026-12-20 (PRs #220, #221). Part 2 moved to
`docs/plans/2026-12-20-staging-plan.md`.**

## Why

- The live branch is called `prod-hardening`, a name left over from the hardening work. `main` is what people expect.
- Today every release goes straight to the only environment. Before the first outlet goes live, releases should be
  tested on a copy first, with its own data, so a mistake never reaches a store.

## Part 1: rename `prod-hardening` to `main`

Two small code changes around one short sitting. Nothing about the live system changes except the branch name.
Revised 2026-12-20: change 1 makes the checks and scripts accept both names **before** the rename, so there is no
moment where they disagree with the branch name.

### What depends on the name

| Place | Today | Change 1 (before the rename) | After the rename |
|---|---|---|---|
| GitHub default branch | `prod-hardening` | | `main` (GitHub moves it with the rename) |
| Ruleset "protect prod-hardening" (no force-push, no delete, no bypass) | `refs/heads/prod-hardening` | | add `refs/heads/main` **before** the rename; remove the old name after; a second ruleset blocks re-creating `prod-hardening` |
| Push triggers in `quality`, `backend`, `postgres`, `browser`, `dependency-security` | `[prod-hardening, 'gate/**']` | `[prod-hardening, main, 'gate/**']` | change 2: `[main, 'gate/**']` |
| `react-doctor.yml` push trigger | `["main"]` (never ran: `main` was stale) | removed, stays PR-only as today | |
| `scripts/deploy-backend.sh` | deploys only commits on `origin/prod-hardening` | deploys only commits on origin's default branch, which must be `main` or `prod-hardening` | change 2: `main` only |
| `scripts/lib/require-green-ci.sh` | fetch without prune | fetch with `--prune`, so a renamed branch stops counting as "pushed" | change 2: drop the old name from messages |
| Instruction docs: `AGENTS.md`, `RUNBOOK.md`, `HANDOFF.md` (current-state text only), `ONBOARDING.md`, `scripts/ci/README.md`, `docs/runbooks/ci-mirror-org.md` | `prod-hardening` | | change 2: `main` |
| **Cloudflare Pages production branch** | `prod-hardening` | | `main`, **set by the owner** in Settings > Build > Branch control |
| Laptop and other clones (incl. the UI/UX developer's) | branch `prod-hardening` | | `git branch -m prod-hardening main`, `git fetch origin --prune`, `git branch -u origin/main main`, `git remote set-head origin -a` |
| Mirror repository (`mandalika-ci`), default `prod-hardening` | backup CI only | | rename its branch too, **before** any push of `main` to it |
| Outside the repo: the disk-cleanup script and Claude's notes | `origin/prod-hardening` | | update in the same sitting |

The old dated notes in `docs/`, `AUDIT_REPORT.md`, the history entries in `HANDOFF.md` and two printer comments keep the
old name as history. There are no open pull requests to move.

### Steps

1. **Change 1** (this PR): both names accepted. Opus review, CI green, merged with the owner's OK under
   `[CF-Pages-Skip]` (no Backoffice change), then the push checks green on `prod-hardening`.
2. **Rehearsal**, with the owner's OK, on a throwaway branch with the same two rulesets the sitting will use
   (no delete / no force-push on the old and new names; no creating the old name), renamed through the API, then
   everything removed. It also checks that re-creating the old name is refused. GitHub's documentation does not say
   whether a ruleset that blocks deletion also blocks a rename. If the rehearsal is refused, the fallback is agreed
   now: the owner turns the ruleset off for the rename only, then on again.
3. **Before the sitting:** every open session and the UI/UX developer are told not to push until it is over. The
   laptop's own `prod-hardening` is far behind and still linked to GitHub; the block on re-creating the old name
   (3.1) makes a stray push from it harmless.
4. **The sitting**, with the owner at the Cloudflare dashboard, and no releases during it. Each step is checked
   before the next.
   1. Check that `main` does not exist on GitHub (otherwise the new protection would make it undeletable and the
      rename would fail). Save the ruleset as it is (the rollback copy), add `refs/heads/main` with a full-body
      update, read it back. Add a separate ruleset that blocks creating `prod-hardening`, so nobody can bring the
      old name back once it is gone, whether from a stale clone or this laptop.
   2. Owner sets the Cloudflare production branch to `main`, **before** the rename if Cloudflare accepts a branch
      that does not exist yet (then no push can publish production from the old name at any moment), otherwise
      straight after step 4.3.
   3. Rename on GitHub through the API; check that the default branch reads `main`.
   4. Remove `refs/heads/prod-hardening` from the first ruleset (the creation block stays).
   5. **Change 2** (docs, and the old name dropped from triggers and scripts) merged into `main` **without**
      `[CF-Pages-Skip]`: its push runs every check on `main` and rebuilds the Backoffice from `main`, the proof that
      Cloudflare follows the new name. The Backoffice content does not change.
   6. Mirror renamed, then `main` pushed to it. Laptop updated. Cleanup script and notes updated. The UI/UX
      developer and any open sessions told the new name and the clone commands.
5. Record it in `HANDOFF.md`.

**Rollback, in this order:** revert change 2 on `main` (deploys accept both names again); delete the creation
block; restore the saved ruleset with both names; rename `main` back to `prod-hardening`; set Cloudflare back.
Change 1 can stay. Server and database are not involved.

**Risk:** a push to `main` before Cloudflare is switched builds only a preview, so the live Backoffice keeps its last
build until the switch. Nothing breaks; it just does not update.

## Part 2: a staging environment

Superseded by the detailed plan `docs/plans/2026-12-20-staging-plan.md`, which builds in the owner's answers of 2026-12-20.

## Not known from the repository

Cloudflare's current preview variables and branch controls, the production `CORS_ORIGINS` value, the scheduler jobs'
settings, and Supabase limits. These are checked during setup.

## Out of scope

Pointing production at the real ERP, moving to Cloud SQL, and the go-live checklist. Each needs its own plan.
