import fetch from "node-fetch";

export const ALLOWED_ORIGIN = "https://www.chrva.org";
export const DEFAULT_SEASON = "2026";
export const ALLOWED_SEASONS = new Set(["2026", "2027"]);

const TEAM_PLAYER_ID_COLUMNS = ["player1_id", "player2_id", "player3_id", "player4_id"];
const TEAM_PLAYER_LIST_COLUMNS = [
  "usav_members",
  "usav members",
  "usav_member_ids",
  "usav member ids",
  "members"
];

export function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

export function firstQueryValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

export function requestedSeason(req) {
  const season = String(firstQueryValue(req.query.season) || DEFAULT_SEASON).trim();
  if (!ALLOWED_SEASONS.has(season)) {
    throw new Error("season must be 2026 or 2027");
  }
  return season;
}

export function numberFor(value) {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatDisplayName(value) {
  const name = String(value || "").trim();
  const commaIndex = name.indexOf(",");
  if (commaIndex === -1) return name;

  const lastName = name.slice(0, commaIndex).trim();
  const firstName = name.slice(commaIndex + 1).trim();
  return [firstName, lastName].filter(Boolean).join(" ");
}

export function normalizeTeamDivision(value) {
  const division = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  if (["A", "AA", "A/AA", "AA/A"].includes(division)) return "A/AA";
  if (["B", "BB", "B/BB", "BB/B"].includes(division)) return "B/BB";
  return division;
}

const BASE_POINTS = {
  GOLD: {
    1: 200,
    2: 170,
    3: 145,
    5: 120,
    9: 100
  },
  SILVER: {
    1: 100,
    2: 85,
    3: 70
  },
  DNMP: 40
};

function teamMultiplier(totalTeams) {
  const teams = numberFor(totalTeams);
  if (teams >= 4 && teams <= 5) return 0.6;
  if (teams >= 6 && teams <= 7) return 0.7;
  if (teams >= 8 && teams <= 9) return 0.8;
  if (teams >= 10 && teams <= 12) return 0.9;
  if (teams >= 13) return 1;
  return 1;
}

function finishNumber(finish) {
  const match = String(finish || "").match(/\d+/);
  return match ? Number(match[0]) : 0;
}

export function calculatePoints(result, tournament) {
  const finish = String(result.finish || "").trim().toUpperCase();
  const bracket = String(result.bracket || "").trim().toUpperCase();
  const multiplier = teamMultiplier(tournament?.total_teams);

  if (finish === "DNMP" || bracket === "DNMP") {
    return {
      points: Math.round(BASE_POINTS.DNMP * multiplier),
      basePoints: BASE_POINTS.DNMP,
      formula: `${BASE_POINTS.DNMP} x ${Math.round(multiplier * 100)}%`
    };
  }

  const basePoints = BASE_POINTS[bracket]?.[finishNumber(finish)] || 0;
  return {
    points: Math.round(basePoints * multiplier),
    formula: `${basePoints} x ${Math.round(multiplier * 100)}%`
  };
}

export function normalizeDate(value) {
  if (!value) return "";
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toISOString().slice(0, 10);
}

export function unwrapSheet(payload, key) {
  if (!payload || Array.isArray(payload)) return [];
  if (Array.isArray(payload[key])) return payload[key];

  const normalizedKey = key.toLowerCase();
  const matchingKey = Object.keys(payload).find((payloadKey) => payloadKey.toLowerCase() === normalizedKey);
  return matchingKey && Array.isArray(payload[matchingKey]) ? payload[matchingKey] : [];
}

export function tournamentKey(row) {
  return `${String(row.season || "").trim()}::${String(row.tournament_id || "").trim()}`;
}

export function indexTournaments(rows) {
  return new Map(rows.map((row) => [tournamentKey(row), row]).filter(([key]) => !key.endsWith("::")));
}

export function indexPlayers(rows) {
  return new Map(
    rows
      .map((row) => [String(row.usav_member_id || "").trim(), row])
      .filter(([usavMemberId]) => usavMemberId)
  );
}

export function groupTeamsByTournament(rows) {
  const grouped = new Map();

  for (const row of rows) {
    const key = tournamentKey(row);
    if (key.endsWith("::")) continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }

  return grouped;
}

export function teamPlayerIds(team) {
  const valueForColumn = (key) => {
    const normalizedKey = key.toLowerCase();
    const matchingEntry = Object.entries(team || {})
      .find(([column]) => column.trim().toLowerCase() === normalizedKey);
    return matchingEntry ? matchingEntry[1] : "";
  };
  const splitPlayerIds = (value) => String(value || "")
    .split(/[,;\n|]+/)
    .map((playerId) => playerId.trim())
    .filter(Boolean);

  return Array.from(new Set([
    ...TEAM_PLAYER_ID_COLUMNS.map((key) => String(valueForColumn(key) || "").trim()).filter(Boolean),
    ...TEAM_PLAYER_LIST_COLUMNS.flatMap((key) => splitPlayerIds(valueForColumn(key)))
  ]));
}

export function createCachedSheetFetcher({ url, cacheTtlMs, errorLabel }) {
  let cachedSheetPayload = null;
  let cachedSheetPayloadAt = 0;
  let pendingSheetPayload = null;

  return async function fetchSheetPayload() {
    const now = Date.now();
    if (cachedSheetPayload && now - cachedSheetPayloadAt < cacheTtlMs) {
      return cachedSheetPayload;
    }

    if (pendingSheetPayload) {
      return pendingSheetPayload;
    }

    pendingSheetPayload = fetch(url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to fetch ${errorLabel}: ${response.status}`);
        }
        return response.json();
      })
      .then((payload) => {
        cachedSheetPayload = payload;
        cachedSheetPayloadAt = Date.now();
        return payload;
      })
      .finally(() => {
        pendingSheetPayload = null;
      });

    return pendingSheetPayload;
  };
}
