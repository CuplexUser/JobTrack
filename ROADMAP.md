# Roadmap

A living list of directions for JobTrack — not commitments or dates, just the
things worth doing next in rough priority order.

## 1. Background tray app via npm global install — ✅ published

`apps/tray` (package name `jobtrack`) runs the API and the built web UI as one
process, with a Windows tray icon (open UI / toggle autostart / open settings /
quit) — see the README's [Tray app](README.md#tray-app) section. All four packages
— `@jobtrack/shared`, `@jobtrack/api`, `@jobtrack/mcp` and `jobtrack` — are live on
the npm registry now (see [`docs/publishing.md`](docs/publishing.md) for the
packaging approach and republish steps). `JOBTRACK_HOME` gives the installed CLI a
real per-user data directory instead of assuming a monorepo layout on disk.

`apps/mcp` (`@jobtrack/mcp`) followed the same approach — a `bin/jobtrack-mcp.js`
entry point that defaults to the *same* `JOBTRACK_HOME` as the tray app, so
installing both shares one database automatically.

What's left before this matches the original vision:

- The Node.js prerequisite is gone **on Windows**: `windows/` builds a per-user
  installer carrying its own pinned `node.exe` and a pruned `node_modules` built
  from the published tarball, so nothing has to be installed first — see
  [`windows/README.md`](windows/README.md). Elsewhere the trade-off stands as
  documented, since it runs the TypeScript sources via `tsx` rather than a
  compiled, dependency-free binary.
- That installer also replaces the `systray` icon with a native one, adds a
  settings dialog over the same `.env`, and supervises the server (see item 5).
  `npm install -g jobtrack` is unchanged and remains the route everywhere else.
- No tray icon on macOS/Linux yet (runs headless there today).
- Publishing now runs from GitHub Actions rather than a maintainer's laptop —
  see item 9.

## 2. `.env.example` + onboarding — ✅ done

Added at the repo root, covering every var `apps/api/src/config.ts` reads. The
tray app's "Open App Settings" also seeds `.env` from it automatically on first
use.

## 3. Capture postings from the web — ✅ done

Three routes in, all landing as a job opening through the same `createOpening` path and
carrying the same duplicate verdict the New Application form shows: a link the API fetches
and reads `schema.org/JobPosting` JSON-LD from, pasted text parsed locally, and a browser
extension (`apps/extension`, MV3, loaded unpacked) that reads the page already open in the
browser. See [`docs/capture.md`](docs/capture.md).

The extension is the part that matters, and the reason is worth recording so it does not get
"improved" into something that cannot work: **LinkedIn, Indeed and Glassdoor have no usable
API for this and block servers from reading postings.** Fetching them server-side is against
their terms and fails in practice (auth wall, HTTP 999). Reading the page the user already
has open, in their own session, when they press a button, is a different thing entirely —
and it is the only route that works on those three.

It came with a security fix it made urgent. The API bound to `127.0.0.1` but ran
`cors({ origin: true })` with no authentication, so any page open in the browser on the same
machine could read and write the whole database. Origins are now judged by an allowlist,
with a generated token (`data/api-token`) as the door for anything else — which is how the
extension, whose `chrome-extension://<id>` origin cannot be known in advance, gets in.

What's left:

- Site selectors (`apps/extension/src/sites.ts`) are pinned to LinkedIn's, Indeed's and
  Glassdoor's current markup and will break when those change. Kept in one table so a break
  is a one-line fix; the JSON-LD and text routes are unaffected either way.
- ~~Firefox is untested~~ Released for Firefox, signed by Mozilla and self-distributed, with
  automatic updates from GitHub Pages and a **Connect to JobTrack** button instead of pasting
  the token (see item 14).
- No Chromium store listing. The Chrome Web Store now charges a $25 registration fee, and
  Microsoft's Partner Center blocked the Edge registration without a reason. Chromium users
  load it unpacked for now; `npm run package` already builds a Chromium zip for when a listing
  exists.

## 4. A dashboard that reads the history — ✅ done

The pipeline card counted each application once, by its *current* status, which made the
funnel invisible: an application that reached interview and was then rejected showed up
only as rejected. It now derives what each application *ever reached* from `statusEvents`,
so the conversion rate between stages means something. Added alongside it: applications per
month over 24 months, and a "gone quiet" list — live applications with no follow-up date
that nothing has moved in three weeks, which is exactly the set nothing else surfaces.

Charts are inline SVG (`apps/web/src/components/charts/`) against the `--jt-*` palette
variables: no charting dependency in the bundle the tray ships, and both themes work for
free. One deliberate limit, in `buildFunnel`: an application imported straight in at
`interview` has no earlier history, and none is invented for it — inferring the stages it
"must have" passed through would quietly inflate every conversion rate above it.

Worth doing next, now that captured postings fill `sourceName` reliably: response rate and
median days-to-first-reply broken down by source.

## 5. Hot-swap DB switching

DB target switching (`apps/api/src/db/targets.ts`) currently works by having the
server self-exit and relying on an external process supervisor (pm2, systemd,
Docker's restart policy) to bring it back up — a documented caveat in the README.
The Windows installer's host is now that supervisor: it treats any exit it did
not ask for as a restart, which covers the deliberate self-exit and a crash under
one rule, so switching targets there needs nothing external. The caveat still
stands for `npm run tray` and for macOS/Linux, so an in-process hot-swap that
avoids the restart entirely is still worth exploring.

## 6. Split docs into a `/docs` folder — 🚧 started

`docs/publishing.md` now holds the npm-publishing walkthrough (moved out of the
Tray app section). Still to move out of the root `README.md` (~350 lines): the
storage/Postgres, import/export, MCP server, backup & restore, and
dependency-override sections, once the root README is slimmed to an overview,
quick start, and links.

## 7. CI pipeline — ✅ done

`.github/workflows/ci.yml` runs `npm run typecheck` and the vitest suite (263
tests across `apps/api`, `apps/web`, and `packages/shared`) on every push to
`main` and every pull request, so regressions are caught before merge. Nothing
there needs the network — the search suite runs on `FakeEmbedder` rather than
downloading a transformers model, and the capture tests stub `fetch` rather
than reaching a real job site.

## 8. Real backup encryption — ✅ done

Backups can now be encrypted with age (`apps/api/src/backup/crypto.ts`): to a
passphrase, or to public keys, including YubiKeys and other hardware keys through
age plugins. They also run automatically to a folder on a schedule, with retention
(`apps/api/src/backup/auto-backup.ts`). See the README's "Backup & restore". Still
open: destinations beyond a folder (WebDAV, S3, SFTP), and decrypting a
plugin-encrypted backup inside the app instead of with the age tool.

## 9. Publish from GitHub Actions with provenance — ✅ done

`.github/workflows/publish.yml` replaces the run-from-a-laptop step. It's manual
(`workflow_dispatch`) and defaults to a dry run, so a real publish is always a
deliberate choice — the workflow's stand-in for `publish-all.ps1`'s typed `yes`.

Authentication is npm trusted publishing (OIDC), not a stored `NPM_TOKEN`, and
`npm publish --provenance` attaches a signed Sigstore attestation binding each
tarball to the exact workflow run and commit SHA. Both need `id-token: write`, a
public repo and public packages. The one manual setup step is per-package: each of
the four needs a trusted publisher configured on npmjs.com naming this repo and the
workflow filename — see [`docs/publishing.md`](docs/publishing.md#publishing-from-github-actions).

The gates a local script couldn't enforce now live in
`scripts/check-publishable.mjs`, which runs before anything is published:

- A package whose version is already on the registry **with different contents**
  fails the build. That's the defect that shipped `@jobtrack/api`'s post-refactor
  sources under an already-published version number — npm kept serving the old
  tarball and the installed CLI failed on an import that didn't exist yet — turned
  into a red build rather than a broken global install.
- It compares the published tarball against a freshly packed one rather than
  comparing version numbers, so it catches source drift that a version check can't
  see. Line endings are normalized first, since tarballs packed on Windows carry
  CRLF where a Linux CI checkout has LF.
- A package that bundles sources it doesn't own declares them (`apps/tray` stages a
  built `apps/web` plus the root `.env.example` into `vendor/`). Those reach the
  tarball only as build output, which is excluded from the comparison, so git
  answers instead: did any of them change after the commit that set the current
  version? Not theoretical — `jobtrack@1.0.6` was live on npm with a web UI two
  commits stale, missing the note-editing work, and nothing would have caught it.
- Publishing happens from a clean checkout, so `prepack`-staged assets are always
  rebuilt from source — the second failure was a stale `apps/tray/vendor` from an
  earlier publish shadowing a freshly built web UI.

The dependency order (`@jobtrack/shared` → `@jobtrack/api` → the two leaf packages)
and the already-published skip both carry over from `publish-all.ps1`, which stays
around for local dry runs.

What's left: `publish-all.ps1` and the workflow now encode the same package list in
two places. And the bundled-sources list is hand-maintained — if `apps/web` grows a
dependency on something outside itself, that path has to be added to the tray's
`bundles` entry by hand or the gate won't see it.

## 10. Claude Desktop does the chores — ✅ done

The MCP server grew from record keeping into workflows. `capture_posting` reads a posting
from a link or pasted text through the same ingest path the web app uses; `get_agenda` (also
`GET /api/agenda`) collects what is waiting today; `bulk_change_status` handles "mark these
ghosted"; `find_duplicate_groups` exposes the duplicates sweep. Prompts script the routine
work end to end: `weekly_review`, `triage_openings`, `log_email_update`,
`prepare_application`, `interview_prep` and `draft_outreach`. Every prompt asks before
changing anything, and there are still no delete tools.

The MCP suite now runs a real MCP client against the server over an in-memory transport, so
a tool whose schema cannot be advertised, or a result that breaks once serialized, fails CI.

## 11. Networking — ✅ done

People, conversations, reconnect dates and links to applications, plus an import of
LinkedIn's own `Connections.csv` export. The duplicate check names who you know at a company
before you apply. See [`docs/networking.md`](docs/networking.md), including why contacts
reference employers by name rather than by company record.

Worth doing next:

- People on the Openings page, the way the application page shows them.
- An email-address match, so a pasted recruiter email in `log_email_update` finds the person
  as well as the application.

## 12. Profile, fit ranking, rules and reminders — ✅ done

A profile on the Settings page ranks saved openings 0 to 100, with every point explained:
title, location, work mode, salary floor and keywords by rule, plus how close a posting reads
to the user's summary by meaning, using the local embedder. Two rules are opt-in, each with a
preview: a default follow-up date for new applications, and auto-ghosting long-silent ones on
an hourly, idempotent background job. The Windows tray host polls the agenda and notifies when
follow-ups and reconnects come due. See [`docs/automation.md`](docs/automation.md).

Worth doing next:

- Notifications on macOS and Linux, where the npm tray app has no balloon support today.
- Learning from outcomes: nudging the weights toward what actually led to interviews.

## 13. Automatic job feeds

Planned: saved searches that poll public, terms-friendly sources (Arbetsförmedlingen's
JobTech API, Greenhouse/Lever/Ashby boards for companies you watch) and drop new matches in
as openings, deduplicated against what is already saved. No LinkedIn scraping, for the same
reasons given in item 3.

## 14. The browser extension, installed like any other add-on — ✅ done

Loading the clipper unpacked meant developer mode, and a browser that keeps switching such
extensions off. It is now released for Firefox 140 or newer: signed by Mozilla through
`web-ext sign --channel unlisted` (no public listing, no fee), attached to a `clipper-v*` GitHub
release by `.github/workflows/extension-release.yml`, and served with its update manifest from
GitHub Pages, so installed copies update themselves. The same push-a-version-bump gesture as
npm and the Windows installer releases it.

Setup no longer involves copying a token out of a file: **Connect to JobTrack** opens a page
JobTrack serves, the user presses **Allow**, and the token passes to the extension through a
route only JobTrack's own pages can call. See [`docs/capture.md`](docs/capture.md).

Worth doing next:

- A Chromium store listing, once there is an account to publish from (see item 3).

## 15. Cover letters ready before you apply — ✅ done

A saved opening already holds the posting, and the profile holds the CV, so Claude can write
the cover letter long before the user sits down to apply. `save_cover_letter` and
`get_cover_letter` keep one letter per opening (in a `cover_letters` table of its own, since
`ensureTable` never adds a column to an existing table), and `write_cover_letters` drafts one
for every opening that lacks one, best fit first. `prepare_application` now reads the profile
instead of asking for a CV, and saves its letter the same way.

Openings got a page of their own, `/openings/:id`, with the posting and the letter side by
side and a Copy button. The list marks which openings have a letter. Converting moves the
letter to the application, where the application page shows it.
