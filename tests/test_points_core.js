import assert from "node:assert/strict";
import { calculatePoints, normalizeTeamDivision } from "../lib/points-core.js";

assert.equal(normalizeTeamDivision("A"), "A/AA");
assert.equal(normalizeTeamDivision("AA"), "A/AA");
assert.equal(normalizeTeamDivision("A / AA"), "A/AA");
assert.equal(normalizeTeamDivision("B"), "B/BB");
assert.equal(normalizeTeamDivision("BB"), "B/BB");
assert.equal(normalizeTeamDivision("B/BB"), "B/BB");
assert.equal(normalizeTeamDivision("Open"), "OPEN");

assert.deepEqual(
  calculatePoints({ bracket: "Gold", finish: "9th" }, { total_teams: 13 }),
  { points: 100, formula: "100 x 100%" }
);
assert.deepEqual(
  calculatePoints({ bracket: "GOLD", finish: "9" }, { total_teams: 10 }),
  { points: 90, formula: "100 x 90%" }
);

console.log("Points core tests passed.");
