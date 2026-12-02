# Pool Tracker Live Scoring Apps Script

This directory contains two Apps Script projects:

- `central/`: standalone registry, operator web app, Ably webhook receiver, tracker generation, score synchronization, reconciliation, alerts, termination, and retention cleanup.
- `bound/`: minimal launcher copied with the approved Pool Tracker master. It contains no webhook secret or central registry logic.

The regional standings importers are intentionally not changed here.

## Central Script Properties

Set these properties before installation:

| Property | Required | Meaning |
| --- | --- | --- |
| `REGISTRY_SPREADSHEET_ID` | yes | Admin-only central registry workbook. |
| `LIVE_SCORING_BASE_URL` | yes | Public Cheabs Live Scoring origin, without a trailing slash. |
| `WEBHOOK_SECRET` | yes | High-entropy bearer secret included only in the Ably webhook URL and Script Properties. |
| `MASTER_TEMPLATE_SPREADSHEET_ID` | yes for installation | Untouched approved Pool Tracker master that receives the version and fingerprint marker. |
| `ALLOWED_WORKSPACE_DOMAIN` | no | Defaults to `chrvavb.org`. |
| `TRACKER_SHARED_DRIVE_ID` | no | Defaults to `0AHWrAO_N7aMQUk9PVA`. |

## Installation order

1. Create the admin-only registry spreadsheet and set `REGISTRY_SPREADSHEET_ID`.
2. Copy the files in `central/` into one standalone Apps Script project owned by the production maintainer account.
3. Enable **Show `appsscript.json` manifest file in editor settings**, copy the central manifest into that project, and enable the Drive advanced service. The manifest includes `script.scriptapp`, which is required to install and replace the reconciliation and retention triggers. The one central manifest is shared by both web-app deployments.
4. Run `installPoolTrackerRegistry()` once.
5. Run `installPoolTrackerTriggers()` once to create the ten-minute reconciliation and daily retention triggers.
6. Set `MASTER_TEMPLATE_SPREADSHEET_ID` and run `installPoolTrackerTemplateMarker()` once against the approved, pristine master tracker. Apps Script's editor cannot pass function arguments through the Run button. The installer stores the version and structural fingerprint as document-visible developer metadata.
7. Create two versioned web-app deployments from the same code version:
   - Operator: access limited to the CHRVA Workspace domain; execute as the deploying account.
   - Webhook: anonymous access; execute as the deploying account.
8. Put the operator deployment URL into `bound/LiveScoringLauncher.gs`, then install that file and the updated `teamPopulator.gs` in the approved master tracker's bound project. Merge `bound/appsscript.json` into the bound project's existing manifest rather than deleting unrelated dependencies or OAuth scopes already required by other tracker scripts.
9. Configure the Ably generic HTTP webhook as **Single request**, JSON, and enveloped. This scoring integration is low-volume and latency-sensitive, so batch mode's queuing tradeoff is not appropriate. Filter channels with `^cheabs:live-scoring:event:`. Its URL is the anonymous deployment URL plus `?secret=<WEBHOOK_SECRET>`.

Apps Script uses the same `doGet` and `doPost` code in both deployments. The operator path requires a signed-in allowed-domain identity and a spreadsheet ID. The webhook path requires the secret and accepts only Ably message envelopes.

The access settings are configured separately when each central web-app deployment is created. Do not create a second central `appsscript.json`: the operator deployment is domain restricted, while the webhook deployment allows anonymous requests and relies on the webhook secret.

## Important constraints

- A tracker must be a structurally fresh copy of the marked master.
- Connect reads only published pools from the public Live Scoring event endpoint.
- Supported single-pool sizes are 3 through 7 teams. Exact combined layouts are `[4,4]`, `[5,5]`, and `[4,4,4]`.
- Pools with more than three sets per match are rejected.
- Pool-play scores only are synchronized.
- `match.updatedAt` is the sole state ordering value.
- The current regional standings importers do not safely aggregate multiple tabs for one division; that work remains deferred.

## Exec URLS

Operator: https://script.google.com/a/macros/chrvavb.org/s/AKfycbxwN08mX04qCgPaSPFhKooyIH06A22mlEgsn_ZnVdYgMUECq91sNXKB_6M8Htp4DAn0/exec

Ably Webhook V1: https://script.google.com/macros/s/AKfycbyRu65bDPYrFbR92kJ6GENn7MAgLVZbNZLIuKN-v7zB7-5bQEmzBpG5GAt5BXByLNiB/exec
