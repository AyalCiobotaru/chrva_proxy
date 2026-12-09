# CHRVA web, spreadsheet, and tournament automation

This repository contains the integration code behind several CHRVA adult-program tools. Despite the historical repository name, it is not one proxy service. It contains Vercel APIs, SportsEngine HTML fragments, shared Python/JavaScript logic, Google Apps Script projects, and the Pool Tracker connection to Cheabs Live Scoring.

## System overview

```text
PUBLIC WEBSITE AND DATA

Google Sheets
    |  Apps Script JSON or Google Sheets API
    v
Vercel API (chrva-proxy)
    |
    v
HTML embedded in chrva.org SportsEngine pages
    |
    v
Players, team directors, and site visitors
```

```text
TOURNAMENT SCORING AND STANDINGS

Cheabs Live Scoring
    |
    | match updates through Ably
    v
Central Pool Tracker Apps Script
    |                     |
    | stores mappings     | writes pool-play scores
    v                     v
Registry spreadsheet    Tournament Pool Tracker
                              |
                              | post-tournament import
                              v
                       Regional Standings
                              |
                              | Apps Script JSON
                              v
                       Vercel points APIs
                              |
                              v
                       chrva.org standings pages
```

The boundaries matter. Cheabs Live Scoring publishes match state but does not know Google Sheet IDs or write to Pool Trackers. The central Apps Script owns tracker setup, mappings, webhook processing, reconciliation, and termination.

## Repository map

```text
chrva_proxy/
|-- api/                 Vercel serverless functions
|-- assets/              AES guide images and fillable roster PDF
|-- docs/                Design and implementation notes
|-- html/                SportsEngine-ready HTML/CSS/JavaScript fragments
|-- lib/                 Shared API logic and Apps Script source
|   -- app_scripts/
|       |-- PoolTrackerLiveScoring/
|       |-- RevCo_4s/
|       |-- Sixes/
|       -- teamPopulator.gs
|-- tests/               Python and Node tests
|-- package.json         Node dependency and scripts
|-- requirements.txt     Python dependencies
|-- vercel.json          Public rewrites and asset packaging
```

## Production services

| Surface | Location | Purpose |
| --- | --- | --- |
| CHRVA website | `https://www.chrva.org` | Hosts pages containing the fragments from `html/`. |
| Vercel API | `https://chrva-proxy.vercel.app` | Hosts `api/`. |
| Cheabs Live Scoring | `https://cheabs-live-scoring.vercel.app` | Creates events, publishes pools, scores matches, and publishes match messages. |
| Central operator web app | See `lib/app_scripts/PoolTrackerLiveScoring/README.md` | Signed-in CHRVA users connect, inspect, and terminate Pool Trackers. |
| Central webhook web app | Same feature README | Receives authenticated Ably deliveries. Never expose its secret query string. |

## Google Shared Drive

Operational files are in the [CHRVA Shared Drive](https://drive.google.com/drive/folders/0AHWrAO_N7aMQUk9PVA) (`0AHWrAO_N7aMQUk9PVA`):

- [Pool Sheets](https://drive.google.com/drive/folders/1E_sMU6O_DMwK_mNZjyWHTyXbLDb7kTuV)
  - [Pool Trackers master](https://docs.google.com/spreadsheets/d/1Amob_wBT0KLY9NSTF2-k2NU4Q6HbzUjbux11MSHZQLk/edit), the pristine tournament template
  - tournament copies may live in any descendant folder in this Shared Drive
- [Regional Standings](https://drive.google.com/drive/folders/1yZ-Ylotc6xuappnf27tHeVaKRXZjv3fs)
  - [Mens Standings](https://docs.google.com/spreadsheets/d/1CgQzQBIjicZdVdjrltIDzPcyOcgeBrykIN2NsTD5yd0/edit)
  - [Womens Standings](https://docs.google.com/spreadsheets/d/1iIKGG1KeDrxTtVJyGanslJN8dKlQVaZf_75jxQjL6FI/edit)
  - [RevCo Standings](https://docs.google.com/spreadsheets/d/1gAzoECDFywDmxSo_JXdBbdZRdPp4WY-kjxSyLjqyPGQ/edit)
- [Roster DB](https://docs.google.com/spreadsheets/d/163KRvuAwLEnsrAMUmMGL0uBrfiDXzBNBwvv7MgWLbTs/edit), at the Shared Drive root

The central live-scoring registry is a separate admin-only spreadsheet. Its ID belongs in the central project's `REGISTRY_SPREADSHEET_ID` Script Property, not source control. The current-registrations workbook is selected by Vercel's `REGISTRATIONS_SHEET_ID` variable.

These locations were verified from Drive metadata. IDs in code remain the runtime bindings even if a file is moved.

## Vercel API

`vercel.json` maps stable public paths to these implementations:

| Route | Implementation | Called by | Purpose |
| --- | --- | --- | --- |
| `/api/chrva` | `api/chrva.js` | `Interested_Players.html` | Proxies `GS_SCRIPT_URL`. |
| `/api/subs` | `api/sub-list.js` | `Sub_list.html` | Proxies `GS_SUB_URL`. |
| `/api/free-agents` | `api/free-agent.js` | `Free_Agent.html` | Proxies `GS_FREE_AGENT_URL`. |
| `/api/current-registrations` | `api/current-registrations.py` | `Current_Registrations.html` | Reads and filters the registrations workbook. |
| `/api/teams` | `api/teams.py` | `Roster_Generator.html` | Lists season teams from Roster DB. |
| `/api/roster` | `api/roster.py` | `Roster_Generator.html` | Generates one filled roster PDF. |
| `/api/rosters` | `api/rosters.py` | `Roster_Generator.html` | Generates a ZIP of roster PDFs. |
| `/api/player-points` | `api/player-points.js` | `player_points.html` | Calculates individual standings. |
| `/api/mens-teams` | `api/mens-teams.js` | `mens_team_points.html` | Calculates men's team standings. |
| `/api/womens-teams` | `api/womens-teams.js` | `womens_team_points.html` | Calculates women's team standings. |
| `/api/assets` | `api/assets.js` | `aes-how-to.html` | Serves allow-listed image assets. |

`api/sportsEngine.js` is an older SportsEngine OAuth implementation. It has no `vercel.json` rewrite, and the current `/api/chrva` route does not call it. Do not assume the current proxy routes are SportsEngine-authenticated merely because this legacy file exists.

### Environment variables

| Variable | Consumer | Meaning |
| --- | --- | --- |
| `GS_SCRIPT_URL` | `/api/chrva`, legacy `sportsEngine.js` | Interested-player Apps Script JSON URL. |
| `GS_SUB_URL` | `/api/subs` | Substitute-list Apps Script URL. |
| `GS_FREE_AGENT_URL` | `/api/free-agents` | Free-agent Apps Script URL. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Python Sheets endpoints | Complete service-account JSON. Share every source workbook with that service account. |
| `SHEET_ID` | roster endpoints, optional | Roster DB override; defaults to the committed Roster DB ID. |
| `REGISTRATIONS_SHEET_ID` | current registrations | Workbook with `Tournaments` and `Registrations`. |
| `REGISTRATIONS_DEV_ORIGIN` | current registrations, optional | Extra development CORS origin. Production allows `https://www.chrva.org`. |
| `GS_PLAYER_POINTS_URL` | player points | Player standings Apps Script URL; `GS_PLAYER_RESULTS_URL` is the fallback. |
| `GS_MENS_TEAM_POINTS_URL` | men's points | Men's standings URL; `GS_MENS_TEAMS_URL` is the fallback. |
| `GS_WOMENS_TEAM_POINTS_URL` | women's points | Women's standings URL; `GS_WOMENS_TEAMS_URL` is the fallback. |
| `PLAYER_POINTS_CACHE_TTL_MS` | player points, optional | Upstream cache duration; default five minutes. |
| `TEAM_POINTS_CACHE_TTL_MS` | team points, optional | Upstream cache duration; default five minutes. |
| `SE_CLIENT_ID`, `SE_CLIENT_SECRET` | legacy `sportsEngine.js` | SportsEngine OAuth credentials. |

Never commit service-account JSON, webhook secrets, OAuth secrets, or secret-bearing deployment URLs.

### Shared logic

- `lib/roster_core.py` authenticates to Sheets; reads `Players`, `Teams`, and `Staff`; builds fields; loads `assets/Blank_Roster_Fillable_V2.pdf`; and fills the AcroForm.
- `lib/current_registrations_core.py` validates headers, parses dates/rosters, filters public data, and builds the response. `docs/current-registrations-plan.md` records the detailed contract.
- `lib/points-core.js` contains shared normalization, points rules, multipliers, season selection, upstream caching, and CORS helpers for all points endpoints.
- `lib/google-apps-script-reference.js` is reference source for the standings JSON web app. Player payloads use `Players`, `Tournaments`, `Results`, and `Teams`; team payloads use `Teams`, `Tournaments`, and `Results`.
- `lib/current-registrations-apps-script.js` timestamps edits in the registrations sheet. It is not the public endpoint.

## HTML files

`html/` files are fragments pasted into SportsEngine page/code blocks. They are not deployed automatically by a repository commit.

| File | What it does | Connection |
| --- | --- | --- |
| `Current_Registrations.html` | Current/history registration cards, filters, refresh/error states, event links. | `/api/current-registrations` |
| `Free_Agent.html` | Responsive DataTable and event-query filtering. | `/api/free-agents` |
| `Interested_Players.html` | Interested-player table. | `/api/chrva` |
| `Sub_list.html` | Substitute-player DataTable. | `/api/subs` |
| `Roster_Generator.html` | Single PDF and multi-team ZIP generation for registered or one-day teams. | `/api/teams`, `/api/roster`, `/api/rosters` |
| `player_points.html` | Searchable, paginated player standings and event detail. | `/api/player-points` |
| `mens_team_points.html` | Men's team standings and event detail. | `/api/mens-teams` |
| `womens_team_points.html` | Women's team standings and event detail. | `/api/womens-teams` |
| `tournament_schedule.html` | Adult schedule built from CSV text embedded in the file. | No schedule API; edit embedded CSV. |
| `aes-how-to.html` | Illustrated AES setup/registration guide. | `/api/assets?name=...` |
| `faq.html` | Adult-program FAQ. | Static CHRVA/AES links. |

`assets/` contains AES screenshots and the roster PDF template. `api/assets.js` serves supported images only; `roster_core.py` loads the PDF internally.

## Pool Tracker live-scoring connection

Source lives in `lib/app_scripts/PoolTrackerLiveScoring/`. Read its [deployment instructions](lib/app_scripts/PoolTrackerLiveScoring/README.md) before installing it.

### End-to-end flow

1. A tournament director completes the event setup in Cheabs Live Scoring and publishes every pool.
2. The director makes a structurally fresh copy of the Pool Trackers master inside the CHRVA Shared Drive.
3. The TD then bounds the central operator deployment with the copied spreadsheet by using the `Pool Tracker` -> `Connect / Live Scoring Status` menu options in the copied pool tracker.
4. The director enters the Live Scoring event code and confirms the generated plan.
5. Central code validates the template fingerprint, event topology, Shared Drive, Workspace user, and one-tracker-per-event rule.
6. It creates/renames division tabs, populates teams, writes mappings to the registry, and creates `_Live Scoring` status.
7. Live Scoring publishes `match-updated` to Ably; Ably posts an enveloped JSON message to the webhook deployment.
8. Central code validates identity/mapping, orders by `match.updatedAt`, and writes final set scores. A newer `final: false` clears them.
9. Ten-minute reconciliation repairs missed/delayed webhooks. A daily trigger purges retained history.
10. The operator page displays the active event/connection and permits authorized termination.

Live Scoring contains no tracker IDs, roster/member rules, or Sheets credentials.

### Central standalone project

All `central/` files form one Apps Script project:

| File | Responsibility |
| --- | --- |
| `Config.gs` | Constants, Script Properties, normalization, authentication helpers. |
| `Registry.gs` | Installs/accesses `Registrations`, `PoolMappings`, `MatchMappings`, `Deliveries`, `Audit`, and `Admins`. |
| `TemplatePlanner.gs` | Marks/fingerprints the master, validates copies, fetches event state, maps layouts. |
| `Connection.gs` | Preview/connect, tracker generation, mapping, backfill, verification, termination. |
| `Runtime.gs` | Webhook parsing, ordered writes, reconciliation, alerts, suspension/recovery, retention. |
| `Operator.gs` | Operator `doGet`, state, and trigger installation. |
| `Operator.html` | Connect/status/terminate UI. |
| `appsscript.json` | Scopes, runtime, timezone, and advanced Drive service. |

It has two versioned web-app deployments from the same code: a CHRVA-domain operator deployment and an anonymous webhook deployment protected by `WEBHOOK_SECRET` plus payload validation.

Required Script Properties: `REGISTRY_SPREADSHEET_ID`, `LIVE_SCORING_BASE_URL`, `WEBHOOK_SECRET`, `MASTER_TEMPLATE_SPREADSHEET_ID`. Optional: `ALLOWED_WORKSPACE_DOMAIN` (default `chrvavb.org`) and `TRACKER_SHARED_DRIVE_ID` (default `0AHWrAO_N7aMQUk9PVA`).

### Bound master project

- `bound/LiveScoringLauncher.gs` opens the operator for the active tracker. Configure the operator URL, never the secret webhook URL.
- `bound/appsscript.json` provides launcher scopes; merge it with existing manifest requirements.
- `app_scripts/teamPopulator.gs` creates the `Pool Tracker` menu, reads division sheets, populates `Teams`, and matches current-season teams in Roster DB. When the launcher is present it adds `Connect / Live Scoring status`.

### Constraints

- A tracker must be a structurally fresh copy of the currently fingerprinted master.
- Only published pool-play matches are mapped; playoffs are excluded.
- Single-pool tabs support 3–7 teams.
- Combined tabs support exactly `[4,4]`, `[5,5]`, or `[4,4,4]` pools.
- A division may span multiple tabs if it cannot fit one supported layout.
- More than three sets per match is rejected.
- An event has exactly one active tracker.
- `match.updatedAt` is the sole state-ordering value.
- Registry mappings are authoritative; the tracker is an output.
- Current regional importers do not safely aggregate multiple tabs for one division; that remains required follow-up work.

## Pool Tracker to Regional Standings

These Apps Scripts run after tournaments; they do not participate in live delivery.

```text
Pool Tracker Teams + completed division brackets
  -> importer Preview
  -> Roster DB identity resolution
  -> Mens/Womens/RevCo Standings (Tournaments, Results, Teams, Players as applicable)
```

Always Preview before Import or Replace. Replace removes only the selected tournament's result rows, not persistent teams or current-season roster assignments.

### Sixes

Install `Sixes/importer.gs`, `importDialog.gs`, and `import-dialog.html` in both Mens and Womens Standings. The HTML file must be named `import-dialog` in Apps Script. `test.js` is the local harness and `README.md` documents the sheet contract.

The importer refuses other destination IDs. Tracker `Teams` uses team names in row 1, exact division-tab names in row 2, and all player references below. References may be ID, name, `ID--Name`, or `Name--ID`; it collects all populated players, not only six.

### RevCo 4s

`RevCo_4s/importer.gs` contains templates, placement reading, validation, and writes. `playerImport.gs` resolves/adds players and can resync the tournament. `importDialog.gs` and `import-dialog.html` implement preview/import/replace. `test.js` is the local harness.

The constants at the top of `importer.gs` contain a legacy/example source tournament. They are not evidence of the current event; the dialog is the normal operator path.

### Team populator

`teamPopulator.gs` structurally identifies used division sheets, collects team names, preserves appropriate existing team data, detects duplicates, finds Roster DB matches, asks the operator to confirm, and writes the downstream `Teams` layout.

It defines `onOpen`. Apps Script only has one effective function of a given name, so combine menus deliberately if installing another script with `onOpen` in the same project.

## Current registrations workbook

The `REGISTRATIONS_SHEET_ID` workbook requires:

- `Tournaments`: `Tournament ID`, `Name`, `Start Date`, `End Date`, `Registration Deadline`, `Registration URL`, `Free Agent URL`, `Published`
- `Registrations`: `Tournament ID`, `Team Name`, `Division`, `Roster`, `Updated At`

The endpoint reads unformatted values, validates headers, excludes unpublished data, groups registrations, and uses America/New_York for date decisions. See `docs/current-registrations-plan.md` for the response contract.

## Development and deployment

### Install

```powershell
npm install
python -m pip install -r requirements.txt
```

There is no `npm start`. Use the Vercel CLI for local endpoint hosting or test shared logic directly.

### Tests

```powershell
npm run test:pool-tracker-live-scoring
node lib/app_scripts/Sixes/test.js
node lib/app_scripts/RevCo_4s/test.js
node lib/app_scripts/teamPopulator.test.js
node --test tests/test_points_core.js
python -m unittest tests/test_current_registrations_core.py tests/test_roster_seasons.py
```

The default `npm test` is a failing placeholder. Apps Script tests mock Google services; they cannot prove scopes, trigger ownership, Drive permissions, deployments, or live sheet structure.

### Vercel/API changes

1. Update implementation/shared logic and tests.
2. Add a `vercel.json` rewrite for every new public route.
3. Store required variables in Vercel, never the repository.
4. Verify CORS from the real `https://www.chrva.org` page.
5. Update asset allow-list/packaging when adding asset types.

### HTML changes

Edit the fragment, preserve SportsEngine compatibility, paste/publish it in the matching CHRVA page, then test mobile and desktop against production. A commit does not deploy HTML to chrva.org.

### Apps Script changes

1. Copy every file for that project; Apps Script does not resolve repository imports.
2. Copy or merge `appsscript.json` and enable manifest visibility.
3. Create a new version and point the deployment at it. Saving editor code does not change a versioned deployment.
4. Reinstall triggers only when definitions or ownership change; normal deployments do not require rerunning every installer.
5. After changing pristine Pool Tracker formulas/structure, rerun `installPoolTrackerTemplateMarker()` to store the new version/fingerprint.

## Security and operational cautions

- The webhook is anonymous by necessity; protect it with the secret URL plus strict validation. Rotate both if exposed.
- Keep the operator restricted to signed-in CHRVA users. Connection/termination is further limited to the original connector and configured admins.
- Central scripts execute as their deploying owner. Disabling/removing that account can break deployments, triggers, and access.
- Sharing a sheet with a human does not grant the Vercel service account access.
- Some legacy proxy endpoints use broad CORS and forward Apps Script data. Review public-data expectations before adding sensitive columns.
- Spreadsheet IDs are identifiers, not secrets. Credentials and webhook/OAuth secrets are secrets.
- Apps Script, Vercel caches, and Ably can add latency. Ten-minute reconciliation is recovery, not the normal live path.

## Known limitations / follow-up

- Update both Sixes and RevCo importers to combine a division spread across multiple tracker tabs.
- Decide whether legacy `api/sportsEngine.js` should regain a route or be removed after checking external callers.
- Make `npm test` run the actual suite.
- SportsEngine HTML and copied Apps Script projects can drift from source; record and verify deployments.
- Prefer the RevCo dialog over legacy hard-coded example configuration.
- Update this Drive map if files move; stable IDs continue working, but the human documentation will be stale.

## Cross-system change checklist

Trace each affected layer:

- source sheet schema and permissions;
- Apps Script source, manifest, deployment version, and triggers;
- Vercel variables, route, shared logic, cache, and CORS;
- HTML fragment and actual SportsEngine page;
- targeted tests plus controlled live verification;
- this README and feature-specific documentation.
