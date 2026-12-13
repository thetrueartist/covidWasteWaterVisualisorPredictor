import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ACTIVITIES,
  ADVICE_QUANTILE,
  LEVEL_IDS,
  VULNERABLE_BONUS,
  activityById,
  adviceLevel,
  adviceLevelId,
  advise,
  adviseEach,
  expectedLevel,
  lowestWeek,
  oneHot,
  outlookRank,
  planWeeks,
  quantileLevel,
  riskScore,
  verdictForScore,
  verdictRank,
} from "../../site/js/advisor.js";
import { weekEnding, toISO } from "../../site/js/dates.js";

const rank = (probs, activity, vulnerable = false) => verdictRank(verdictForScore(riskScore(probs, activity, vulnerable)).id);

test("week ending is the following Sunday (or today if Sunday)", () => {
  assert.equal(toISO(weekEnding(new Date(2026, 9, 2))), "2026-10-04"); // Friday
  assert.equal(toISO(weekEnding(new Date(2026, 9, 4))), "2026-10-04"); // Sunday
  assert.equal(toISO(weekEnding(new Date(2026, 9, 5))), "2026-10-11"); // Monday
});

test("higher levels never give a gentler verdict", () => {
  for (const a of ACTIVITIES) {
    let prev = -1;
    for (const id of LEVEL_IDS) {
      const r = rank(oneHot(id), a);
      assert.ok(r >= prev, `${a.id} at ${id}`);
      prev = r;
    }
  }
});

test("being at higher risk never gives a gentler verdict", () => {
  for (const a of ACTIVITIES) {
    for (const id of LEVEL_IDS) assert.ok(rank(oneHot(id), a, true) >= rank(oneHot(id), a, false));
  }
});

test("sensible anchors", () => {
  assert.equal(verdictForScore(riskScore(oneHot("very_high"), activityById("outdoors"), false)).id, "go");
  assert.equal(verdictForScore(riskScore(oneHot("very_low"), activityById("crowd"), false)).id, "go");
  assert.equal(verdictForScore(riskScore(oneHot("very_high"), activityById("crowd"), false)).id, "avoid");
  assert.equal(verdictForScore(riskScore(oneHot("high"), activityById("visit_vulnerable"), false)).id, "postpone");
});

test("expected level averages over uncertainty", () => {
  assert.equal(expectedLevel(oneHot("very_low")), 0.5);
  assert.equal(expectedLevel([0, 0, 0.5, 0.5, 0]), 3);
});

const region = {
  latest: { date: "2026-09-20", category: "moderate", index: 55 },
  forecast: ["2026-09-27", "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01"].map((date, i) => ({
    date,
    probs: i < 3 ? [0, 0, 0.1, 0.8, 0.1] : [0.3, 0.5, 0.2, 0, 0],
    category: i < 3 ? "high" : "low",
    index: i < 3 ? 70 : 30,
  })),
};

test("planWeeks maps calendar weeks onto forecast weeks", () => {
  const weeks = planWeeks(region, new Date(2026, 9, 2), 4);
  assert.deepEqual(weeks.map((w) => w.date), ["2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25"]);
  assert.ok(weeks.every((w) => w.available && w.source === "forecast"));
  const late = planWeeks(region, new Date(2026, 10, 20), 2);
  assert.equal(late[0].available, false);
});

test("planWeeks uses the measurement when this week has been reported", () => {
  const weeks = planWeeks(region, new Date(2026, 8, 18), 2);
  assert.equal(weeks[0].source, "measured");
  assert.deepEqual(weeks[0].probs, oneHot("moderate"));
});

test("advise suggests a gentler week when there is one", () => {
  const weeks = planWeeks(region, new Date(2026, 9, 2), 4);
  const result = advise({ weeks, weekIndex: 0, activity: activityById("crowd"), vulnerable: false });
  assert.ok(result.better, "expected a better week");
  assert.equal(result.better.week.date, "2026-10-18");
  assert.ok(result.tips.length > 0);
  assert.equal(lowestWeek(weeks), 2);
});

test("adviseEach keeps viruses separate and finds a week that suits all of them", async () => {
  const { adviseEach } = await import("../../site/js/advisor.js");
  const mk = (cats) => ({
    latest: { date: "2026-09-20", category: "low", index: 30 },
    forecast: ["2026-09-27", "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01"].map((date, i) => ({
      date, probs: oneHot(cats[i]), category: cats[i], index: 50,
    })),
  });
  const today = new Date(2026, 9, 2);
  const byVirus = {
    covid: planWeeks(mk(["very_low", "very_low", "very_low", "very_low", "very_low", "very_low"]), today, 4),
    flu: planWeeks(mk(["high", "very_high", "very_high", "low", "low", "low"]), today, 4),
  };
  const out = adviseEach({ byVirus, weekIndex: 0, activity: activityById("crowd"), vulnerable: false });
  assert.equal(out.results.covid.verdict.id, "go");
  assert.equal(out.results.flu.verdict.id, "avoid"); // this week = w/e 4 Oct: very high flu + packed crowd
  assert.equal(out.results.covid.level.id, "very_low"); // verdicts stay per virus
  assert.equal(out.strictest.virus, "flu");
  assert.equal(out.better.week.date, "2026-10-18"); // first week flu drops to low
  assert.ok(out.tips.length > 0);
});

test("adviseEach never calls a week better when a virus has no forecast for it", async () => {
  const { adviseEach } = await import("../../site/js/advisor.js");
  const mk = (cats) => ({
    latest: { date: "2026-09-20", category: "low", index: 30 },
    forecast: cats.map((c, i) => ({
      date: ["2026-09-27", "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01"][i], probs: oneHot(c), category: c, index: 50,
    })),
  });
  const today = new Date(2026, 9, 2);
  const byVirus = {
    covid: planWeeks(mk(["very_low", "very_low", "very_low", "very_low", "very_low", "very_low"]), today, 4),
    rsv: planWeeks(mk(["very_high", "very_high"]), today, 4), // stale area: forecast stops early
  };
  assert.ok(!byVirus.rsv[2].available);
  const out = adviseEach({ byVirus, weekIndex: 0, activity: activityById("crowd"), vulnerable: true });
  assert.equal(out.strictest.virus, "rsv");
  assert.equal(out.better, null); // the weeks after it have no RSV forecast, so they're not "better"
});

// ---------- the advice goes on the forecast's middle level ----------

test("quantileLevel: the first level whose running total reaches the quantile", () => {
  for (const [i, id] of LEVEL_IDS.entries()) {
    for (const at of [0.05, 0.5, 0.95, 1]) assert.equal(quantileLevel(oneHot(id), at), i + 0.5);
  }
  assert.equal(quantileLevel([0, 0, 0, 0.6, 0.4], 0.5), 3.5);
  assert.equal(quantileLevel([0.1, 0.2, 0.3, 0.3, 0.1], 0.25), 1.5);
  assert.equal(quantileLevel([0.1, 0.2, 0.3, 0.3, 0.1], 0.75), 3.5);
});

test("quantileLevel: reaching the quantile exactly counts", () => {
  assert.equal(quantileLevel([0.5, 0.5, 0, 0, 0], 0.5), 0.5);
  assert.equal(quantileLevel([0.25, 0.25, 0.5, 0, 0], 0.5), 1.5);
  assert.equal(quantileLevel([0.1, 0.4, 0.5, 0, 0], 0.5), 1.5);
});

test("quantileLevel: probabilities summing to just under 1", () => {
  // Published probabilities are rounded to 3 decimals.
  assert.equal(quantileLevel([0.333, 0.333, 0.333, 0, 0], 0.5), 1.5);
  assert.equal(quantileLevel([0.2, 0.2, 0.2, 0.2, 0.199], 0.5), 2.5);
  // Nothing reaches the quantile: the top level, even if it has no probability.
  assert.equal(quantileLevel([0.2, 0.2, 0.2, 0.2, 0.199], 0.9995), 4.5);
  assert.equal(quantileLevel([0.333, 0.333, 0.333, 0, 0], 1), 4.5);
  assert.equal(quantileLevel([0, 0, 0, 0, 0], 0.5), 4.5);
});

test("quantileLevel: a plain running total, with no allowance for rounding", () => {
  // 0.7 + 0.1 is 0.7999999999999999 in floating point, so 0.8 is first reached at the third level.
  assert.ok(0.7 + 0.1 < 0.8);
  assert.equal(quantileLevel([0.7, 0.1, 0.2, 0, 0], 0.8), 2.5);
  // and 0.1 + 0.2 is just over 0.3, so 0.3 is reached at the second.
  assert.equal(quantileLevel([0.1, 0.2, 0.7, 0, 0], 0.3), 1.5);
});

test("the advice level is the median", () => {
  assert.equal(ADVICE_QUANTILE, 0.5);
  const probs = [0.1, 0.15, 0.3, 0.35, 0.1];
  assert.equal(adviceLevel(probs), quantileLevel(probs, 0.5));
  assert.equal(adviceLevel(probs), 2.5);
  assert.equal(adviceLevel([0.52, 0.48, 0, 0, 0]), 0.5); // a quantile above 0.52 would give 1.5
  for (const id of LEVEL_IDS) {
    assert.equal(adviceLevel(oneHot(id)), expectedLevel(oneHot(id))); // a measured week is unchanged
    assert.equal(adviceLevelId(oneHot(id)), id);
  }
  assert.equal(adviceLevelId([0.45, 0, 0, 0, 0.55]), "very_high");
  assert.equal(adviceLevelId([0.2, 0.2, 0.2, 0.2, 0.199]), "moderate");
});

test("verdicts follow the median level, not the average", () => {
  const crowd = activityById("crowd");
  // Mostly very low with a real chance of very high: the average says moderate, the median very low.
  const quietMostly = [0.55, 0, 0, 0, 0.45];
  assert.ok(expectedLevel(quietMostly) > 2);
  assert.equal(riskScore(quietMostly, crowd, false), 0.5 + crowd.exposure);
  assert.equal(verdictForScore(riskScore(quietMostly, crowd, false)).id, "go");
  // The other way round: the median is very high, though the average is only moderate.
  const busyMostly = [0.45, 0, 0, 0, 0.55];
  assert.ok(expectedLevel(busyMostly) < 3);
  assert.equal(verdictForScore(riskScore(busyMostly, crowd, false)).id, "avoid");
  assert.equal(riskScore(busyMostly, crowd, true), 4.5 + crowd.exposure + VULNERABLE_BONUS);
});

test("advise and adviseEach use the median level for the verdict and the better week", () => {
  const dates = ["2026-09-27", "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01"];
  const region = {
    latest: { date: "2026-09-20", category: "moderate", index: 55 },
    forecast: dates.map((date, i) => ({
      date,
      // The first three weeks: median very high, average 2.7. Then low.
      probs: i < 3 ? [0.45, 0, 0, 0, 0.55] : [0, 1, 0, 0, 0],
      category: i < 3 ? "very_high" : "low",
      index: 50,
    })),
  };
  const weeks = planWeeks(region, new Date(2026, 9, 2), 4);
  const crowd = activityById("crowd");
  const result = advise({ weeks, weekIndex: 0, activity: crowd, vulnerable: false });
  assert.equal(result.verdict.id, "avoid"); // the average would have said "consider postponing"
  assert.equal(result.better.week.date, "2026-10-18");
  assert.equal(result.better.verdict.id, "precautions");
  const each = adviseEach({ byVirus: { covid: weeks }, weekIndex: 0, activity: crowd, vulnerable: false });
  assert.equal(each.results.covid.verdict.id, "avoid");
  assert.equal(each.strictest.score, 4.5 + crowd.exposure);
  assert.equal(each.better.week.date, "2026-10-18");
});

test("lowestWeek ranks by the advice level, then by the average", () => {
  const week = (probs, available = true) => ({ available, probs });
  // Week 0 has the lower average but the higher median, so week 1 looks lower to the advice.
  const weeks = [week([0.45, 0, 0, 0, 0.55]), week([0, 0, 1, 0, 0])];
  assert.ok(expectedLevel(weeks[0].probs) < expectedLevel(weeks[1].probs) + 0.5);
  assert.equal(lowestWeek(weeks), 1);
  // Same median: the lower average wins; a full tie keeps the first.
  assert.equal(lowestWeek([week([0, 0.6, 0.4, 0, 0]), week([0.4, 0.2, 0.4, 0, 0])]), 1);
  assert.equal(lowestWeek([week([0, 1, 0, 0, 0]), week([0, 1, 0, 0, 0])]), 0);
  assert.equal(lowestWeek([week(oneHot("very_low"), false), week(oneHot("high"))]), 1);
  assert.equal(lowestWeek([]), -1);
});

test("the outlook order, the lowest week, the verdicts and the general advice agree", () => {
  // Random forecasts, rounded like the published ones, so sums wander a little off 1.
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const randomProbs = () => {
    const raw = LEVEL_IDS.map(() => rand() ** 3);
    const total = raw.reduce((a, b) => a + b, 0);
    return raw.map((x) => Math.round((1000 * x) / total) / 1000);
  };
  for (let trial = 0; trial < 300; trial++) {
    const weeks = Array.from({ length: 4 }, () => ({ available: true, probs: randomProbs() }));
    const ranks = weeks.map((w) => outlookRank(w.probs));
    const best = lowestWeek(weeks);
    assert.equal(best, ranks.indexOf(Math.min(...ranks)));
    for (const w of weeks) {
      const level = adviceLevel(w.probs);
      assert.equal(LEVEL_IDS.indexOf(adviceLevelId(w.probs)) + 0.5, level);
      assert.equal(Math.floor(outlookRank(w.probs)), Math.floor(level)); // the tie-break never crosses a level
      for (const a of ACTIVITIES) assert.equal(riskScore(w.probs, a, false), level + a.exposure + (a.protectsOthers ? VULNERABLE_BONUS : 0));
      // No other week has a gentler verdict than the lowest one, for any activity.
      for (const a of ACTIVITIES) {
        const rankAt = (i) => verdictRank(verdictForScore(riskScore(weeks[i].probs, a, false)).id);
        assert.ok(weeks.every((_, i) => rankAt(best) <= rankAt(i)));
      }
    }
  }
});
