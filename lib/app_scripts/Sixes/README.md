# 6s tournament importer

Install the same three Apps Script project files in both the **Mens Standings** and **Womens Standings** spreadsheets:

- `importer.gs`
- `importDialog.gs`
- `import-dialog.html` (the Apps Script HTML filename must be `import-dialog`)

The script refuses to run when bound to any spreadsheet other than the two IDs in `SIXES_CONFIG.standingsIds`.

## Expected Pool Tracker layout

- `Teams`: team names in row 1, the exact division-tab name in row 2, and every player reference from row 3 downward. A reference may be an ID, a name, `ID--Name`, or `Name--ID`. A single hyphen remains part of a name. Blank cells are ignored, including gaps between populated cells.
- One division tab per division, such as `Women AA` or `Men BB`. The importer selects only Teams columns whose row-2 value matches the chosen division tab.
- The dialog's tracker format selects the bracket-cell layout; the division tab selects which completed bracket to read.

## Import behavior

- Uses an existing nonblank standings `team_id` when the normalized team name already exists.
- Fills a blank existing `team_id` with `<season-start>-<normalized-team-name>`.
- Adds a standings team only when no normalized name match exists.
- Adds missing season teams to Roster DB with division derived from the division tab; Club and Team Contact are blank.
- Resolves every Pool Tracker player against Roster DB and writes the team to `<season-start>-Team` (for example, `2026-Team`).
- Defaults missing-player gender to Male in Mens Standings and Female in Womens Standings; the recovery field remains editable.
- Rejects duplicate players, ambiguous player names, duplicate normalized teams, and team-ID collisions.
- `Replace` replaces only the tournament's Results rows. Persistent team records and current-season roster assignments remain.

Always run **Preview** before Import or Replace.
