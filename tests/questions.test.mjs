// Every ready question, for every hub, year and battery length the visitor can choose.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { makeQuestions } from "../site/questions.js";

const read = (name) => JSON.parse(readFileSync(new URL(`../site/data/${name}.json`, import.meta.url)));
const data = read("results"), groups = makeQuestions(data, read("plan"));
const questions = Object.values(groups).flatMap((g) => Object.entries(g));
const values = { cost: 250, upkeep: 10, size: 50, toll: 3 };
const states = data.hubs.flatMap((hub) => data.years.flatMap((year) => [1, 2, 4].map((hours) => ({ hub, year, hours }))));
const run = (key, s, v = values) => Object.fromEntries(questions)[key][1](s, v);
const find = (s, strategy = "spike_aware") => data.runs.find((r) => r.hub === s.hub && r.year === s.year
  && r.hours === s.hours && r.strategy === strategy && r.efficiency === undefined && r.wear_cost === undefined);

test("there are 50 different questions", () => {
  assert.equal(questions.length, 50);
  assert.equal(new Set(questions.map(([, q]) => q[0])).size, 50);
});

test("every answer is complete in every state", () => {
  for (const [key, [, answer]] of questions) for (const s of states) for (const v of [values, { cost: 0, upkeep: 0, size: 0, toll: 0 }]) {
    const a = answer(s, v), where = `${key} ${JSON.stringify(s)}`;
    assert.doesNotMatch([a.headline, a.detail, a.note, a.unit].join(" "), /undefined|NaN|Infinity|null/, where);
    for (const b of a.bars) assert.ok(Number.isFinite(b.value) && b.name !== undefined, where);
  }
});

test("headline numbers agree with the backtest", () => {
  for (const s of states) {
    const r = find(s), top = find(s, "ceiling");
    assert.ok(run("earn", s).headline.includes("$" + r.revenue.toFixed(2)));
    assert.ok(run("max", s).headline.includes(Math.round(r.revenue / top.revenue * 100) + "%"));
    const months = r.months.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(months - r.revenue * r.days / 365 * 12) < 0.12, "months add up to the year");
    assert.ok(Math.abs(r.mean_day * r.days - months) < 0.12, "days add up to the year");
    assert.ok(r.revenue <= top.revenue && r.net <= r.revenue);
  }
});

test("statements written as fixed text are true for every choice", () => {
  for (const s of states) {
    const at = (hours, strategy) => find({ ...s, hours }, strategy).revenue;
    assert.ok(at(1) < at(2) && at(2) < at(4), "longer batteries earn more in total");
    assert.ok(at(4) / at(4, "ceiling") > at(1) / at(1, "ceiling"), "longer batteries get closer to the maximum");
    assert.ok(find(s).mean_day > find(s).median_day, "a few good days pull the average up");
  }
});
