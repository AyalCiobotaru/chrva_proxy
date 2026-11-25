import assert from "node:assert/strict";
import { normalizeTeamDivision } from "../lib/points-core.js";

assert.equal(normalizeTeamDivision("A"), "A/AA");
assert.equal(normalizeTeamDivision("AA"), "A/AA");
assert.equal(normalizeTeamDivision("A / AA"), "A/AA");
assert.equal(normalizeTeamDivision("B"), "B/BB");
assert.equal(normalizeTeamDivision("BB"), "B/BB");
assert.equal(normalizeTeamDivision("B/BB"), "B/BB");
assert.equal(normalizeTeamDivision("Open"), "OPEN");

console.log("Team division normalization tests passed.");
