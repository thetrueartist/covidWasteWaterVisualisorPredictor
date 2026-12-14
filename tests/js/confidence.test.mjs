import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BACK_TEST_WHY,
  LOW_NOTE_MIN_PCT,
  NOISY_SITES,
  RATINGS,
  SHOW_RATINGS,
  backTestRow,
  checkFor,
  levelLine,
  liveState,
  noisyNote,
  percentPair,
  rangeLine,
  ratingFor,
  risingNote,
  sourceLine,
  weekCheck,
} from "../../site/js/confidence.js";
import { formatDate } from "../../site/js/format.js";
import { cleanRow, parseTrackRecord } from "../../site/js/track.js";
import { NEAR_LINE, checkAll, checkCell, checkNoisy, checkRising, nearLine } from "./site_numbers.mjs";

const live = (h, weeks, extra = {}) => ({
  h,
  n: weeks * 40,
  issue_weeks: weeks,
  right_level: 0.41,
  right_level_no_change: 0.39,
  coverage_90: 0.85,
  relative_wis: 0.95,
  relative_wis_ci90: [0.91, 0.99],
  bias: -0.1,
  bias_ci90: [-0.2, -0.05],
  ...extra,
});
const back = (h, extra = {}) => ({
  horizon_weeks: h,
  n: 2000,
  weeks: 52,
  category_accuracy: 0.6,
  category_accuracy_no_change: 0.55,
  coverage_90: 0.88,
  relative_wis: 0.9,
  bias_log: -0.05,
  rising: { n: 300, weeks: 20, bias_log: -0.2, bias_ci90: [-0.3, -0.1] },
  out_of_sample: true,
  ...extra,
});
const model = (rows = { scotland: [back(1), back(2)] }) => ({ holdout_start: "2025-12-07", by_country_horizon: rows });
const record = (byCountry, phases = {}) =>
  parseTrackRecord({ schema: 1, since: "2026-10-06T05:17:00Z", issues: 9, by_virus: { covid: { issues: 9, by_horizon: [], by_country: byCountry, by_country_phase: phases } } });

test("the rating follows the rule fixed in advance", () => {
  assert.equal(ratingFor(null), "waiting");
  assert.equal(ratingFor(cleanRow(live(2, 7))), "waiting"); // fewer than 8 weeks checked
  assert.equal(ratingFor(cleanRow(live(2, 9))), "beats");
  assert.equal(ratingFor(cleanRow(live(2, 9, { relative_wis_ci90: [0.9, 1.0] }))), "same"); // interval reaches 1
  assert.equal(ratingFor(cleanRow(live(2, 9, { relative_wis_ci90: [0.9, 1.04] }))), "same");
  assert.equal(ratingFor(cleanRow(live(2, 9, { right_level: 0.39 }))), "same"); // not more often right
  assert.equal(ratingFor(cleanRow(live(2, 9, { relative_wis_ci90: null }))), "same");
  assert.equal(ratingFor(cleanRow(live(2, 9, { right_level: null }))), "same");
  assert.equal(SHOW_RATINGS, true);
  // Everything that isn't a win is "Not clearly better": it doesn't claim the forecast was as good,
  // as it may have done worse or it may be too soon to tell.
  assert.deepEqual(Object.values(RATINGS), ["Beats 'no change'", "Not clearly better", "Not rated yet"]);
  const worse = cleanRow(live(2, 20, { right_level: 0.44, right_level_no_change: 0.79, relative_wis_ci90: [1.17, 1.26] }));
  assert.equal(RATINGS[ratingFor(worse)], "Not clearly better");
  // Each fits on one line of a week tile at 390 px, as "Beats 'no change'" does.
  for (const label of Object.values(RATINGS)) assert.ok(label.length <= 18, label);
});

test("numbers come from the live record once it has 8 weeks, else from the out-of-sample back-test", () => {
  const rec = record({ scotland: [live(1, 9), live(2, 5)] });
  const m = model();
  assert.equal(checkFor(rec, m, "scotland", "covid", 1).source, "live");
  const two = checkFor(rec, m, "scotland", "covid", 2);
  assert.deepEqual([two.source, two.rating, two.row.rightLevel, two.row.coverage90], ["back-test", "waiting", 0.6, 0.88]);
  assert.deepEqual(checkFor(rec, m, "scotland", "covid", 3), { rating: "waiting", source: null, row: null });
  // a back-test scored with settings chosen on the same weeks isn't used, nor one under 8 weeks
  assert.equal(backTestRow(model({ scotland: [back(2, { out_of_sample: false })] }), "scotland", 2), null);
  assert.equal(backTestRow(model({ scotland: [back(2, { weeks: 7 })] }), "scotland", 2), null);
  assert.equal(two.why, "few");
  // no live record at all: no rating, and the back-test says why it's used
  const flaky = parseTrackRecord({ schema: 1, by_virus: { covid: { issues: 3, available: false } } });
  for (const [r, why] of [
    [null, "unloaded"],
    [parseTrackRecord({ schema: 1, recording: false }), "off"],
    [parseTrackRecord({ schema: 1, recording: true, available: false, reason: "fetch" }), "unavailable"],
    [parseTrackRecord({ schema: 1, recording: true, available: false, reason: "score" }), "unavailable"],
    [flaky, "unavailable"], // this virus's record couldn't be updated
  ]) {
    const c = checkFor(r, m, "scotland", "covid", 1);
    assert.deepEqual([liveState(r, "covid"), c.rating, c.source, c.why], [why, null, "back-test", why]);
  }
  // another virus's trouble doesn't touch this one
  assert.equal(liveState(flaky, "flu"), "ok");
  assert.equal(checkFor(rec, m, "scotland", "covid", 1, false).rating, null); // ratings switched off
});

test("the lines read plainly, with decimals only when whole percentages would hide a difference", () => {
  const rec = record({ scotland: [live(2, 9)] });
  const c = checkFor(rec, model(), "scotland", "covid", 2);
  // the numbers pool every area in the country, and the line says so
  assert.equal(levelLine(c, 2), "2 weeks after the data, across all areas in this country, we got the level right 41% of the time vs 39% for assuming no change.");
  assert.equal(
    levelLine({ row: { rightLevel: 0.5, rightNoChange: 0.5 } }, 1),
    "1 week after the data, across all areas in this country, we got the level right 50% of the time vs 50% for assuming no change.",
  );
  assert.deepEqual(percentPair(0.4104, 0.4096), ["41.04%", "40.96%"]);
  assert.deepEqual(percentPair(0.4124, 0.4096), ["41.2%", "41.0%"]);
  assert.deepEqual(percentPair(0.41004, 0.41001), ["41.00%", "41.00%"]); // can't do better at 2 decimals
  assert.equal(rangeLine(c), "About 85 in 100 outcomes landed inside the wider forecast range; we aim for 90.");
  assert.equal(sourceLine(c), "From our live track record: 9 weeks of forecasts checked so far, so it's still settling and can move a lot.");
  const settled = checkFor(record({ scotland: [live(2, 26)] }), model(), "scotland", "covid", 2);
  assert.equal(sourceLine(settled), "From our live track record: 26 weeks of forecasts checked so far.");
  const b = checkFor(rec, model(), "scotland", "covid", 1);
  const year = `From our back-test on the year from ${formatDate("2025-12-07", true)}`;
  assert.equal(sourceLine(b), `${year}, as too few forecasts have been checked yet.`);
  // when the live record can't be used, the true reason, not "too few"
  assert.equal(sourceLine(checkFor({ state: "off" }, model(), "scotland", "covid", 1)), `${year}, as this copy of the site doesn't keep a live track record.`);
  assert.equal(
    sourceLine(checkFor({ state: "unavailable", reason: "score" }, model(), "scotland", "covid", 1)),
    `${year}, as the live track record couldn't be updated this time.`,
  );
  assert.equal(sourceLine(checkFor(null, model(), "scotland", "covid", 1)), `${year}, as the live track record couldn't be loaded.`);
  assert.deepEqual(Object.keys(BACK_TEST_WHY), ["few", "off", "unavailable", "unloaded"]);
  // a reason it doesn't know is left out, never guessed
  assert.equal(sourceLine({ ...b, why: undefined }), `${year}.`);
  assert.deepEqual(weekCheck(rec, model(), "scotland", "covid", 3), { rating: "waiting", ratingText: RATINGS.waiting, lines: [], source: null });
});

test("the rising note shows only for rising areas, only where forecasts in rises clearly came in low", () => {
  const rising = { latest: { trend: { label: "rising" } } };
  const phases = (weeks, extra = {}) => ({ scotland: { rising: [live(2, weeks, extra)] } });
  const m = model();
  const note = (rec, region = rising) => risingNote(rec, m, "scotland", "covid", region, "Scotland");
  assert.equal(
    note(record({}, phases(9, { bias: -0.1095, bias_ci90: [-0.19, -0.09] }))),
    "In rises, our forecasts for Scotland have tended to come in low (about 10% at 2 weeks after the data, in our live track record so far).",
  );
  assert.equal(note(record({}, phases(9)), { latest: { trend: { label: "rising_fast" } } }) !== null, true);
  for (const label of ["steady", "falling", "falling_fast", undefined]) assert.equal(note(record({}, phases(9)), { latest: { trend: { label } } }), null);
  // the live record has enough weeks but no clear bias: no note, and no falling back to the back-test
  assert.equal(note(record({}, phases(9, { bias_ci90: [-0.2, 0.01] }))), null);
  assert.equal(note(record({}, phases(9, { bias: 0.2, bias_ci90: [0.1, 0.3] }))), null);
  // small: under 5% low
  assert.equal(note(record({}, phases(9, { bias: -0.04, bias_ci90: [-0.06, -0.02] }))), null);
  assert.equal(LOW_NOTE_MIN_PCT, 5);
  // too few live weeks: the back-test, labelled
  assert.equal(
    note(record({}, phases(7))),
    "In rises, our forecasts for Scotland have tended to come in low (about 18% at 2 weeks after the data, in our back-test).",
  );
  assert.equal(note(null), note(record({}, phases(7))));
  assert.equal(risingNote(null, model({ scotland: [back(2, { rising: { weeks: 5, bias_log: -0.3, bias_ci90: [-0.4, -0.2] } })] }), "scotland", "covid", rising, "Scotland"), null);
});

test("the noise note shows on single treatment works of noisy countries only", () => {
  const levels = { national: { median: 0.18, series: 1 }, site: { median: 0.64, series: 112 } };
  const meta = (ratio, lv = levels) => ({ noise: { window_weeks: 104, levels: lv, site_ratio: ratio } });
  const site = { level: "site" };
  assert.equal(
    noisyNote(meta(2.07), site, "Scotland"),
    "Readings from single treatment works in Scotland are noisy: from week to week they scatter about 2.1 times as much around their trend as typical treatment works in the other countries here. Go by the trend over several weeks, or by a larger area, rather than by one week's reading.",
  );
  // larger areas only get a mention where they measured steadier
  const noisierNational = { national: { median: 0.7, series: 1 }, site: { median: 0.64, series: 9 } };
  assert.match(noisyNote(meta(2.07, noisierNational), site, "Scotland"), /Go by the trend over several weeks rather than by one week's reading\.$/);
  assert.match(noisyNote(meta(2.07, {}), site, "Scotland"), /several weeks rather than/);
  assert.equal(noisyNote(meta(1.49), site, "Scotland"), null);
  assert.notEqual(noisyNote(meta(NOISY_SITES), site, "Scotland"), null);
  assert.equal(noisyNote(meta(2.07), { level: "region" }, "Scotland"), null);
  assert.equal(noisyNote(meta(null), site, "Scotland"), null);
  assert.equal(noisyNote({}, site, "Scotland"), null);
  assert.equal(noisyNote(meta("2"), site, "Scotland"), null);
});

// ---------- S1: every number shown is worked out again from the JSON fields ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

function generated(seed) {
  const r = rng(seed);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const p = () => Math.round(10000 * r()) / 10000;
  const countries = ["scotland", "usa", "canada", "germany", "netherlands", "new-zealand"];
  const viruses = ["covid", "flu", "rsv"];
  const index = { countries: [], models: {} };
  const track = { schema: 1, since: "2026-10-06T05:17:00Z", issues: 50, by_virus: {} };
  for (const v of viruses) {
    index.models[v] = { holdout_start: "2025-12-07", by_country_horizon: {} };
    track.by_virus[v] = pick([0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2]) === 0 ? { issues: 2, available: false } : { issues: 40, by_horizon: [], by_country: {}, by_country_phase: {} };
  }
  for (const c of countries) {
    const entry = { id: c, name: c.toUpperCase(), viruses: {} };
    for (const v of viruses) {
      if (r() < 0.2) continue;
      const levels = pick([{}, { site: { median: 0.6, series: 9 }, region: { median: pick([0.3, 0.9]), series: 3 } }, { national: { median: 0.2, series: 1 } }]);
      entry.viruses[v] = { file: `${c}-${v}.json`, noise: { window_weeks: 104, levels, site_ratio: pick([null, 1.2, 1.49, 1.5, 2.07, 2.25, 0.8]) } };
      const right = p();
      const rows = [];
      const backRows = [];
      for (let h = 1; h <= 6; h += 1) {
        const weeks = pick([0, 3, 7, 8, 9, 12, 25, 26, 30]);
        const same = r() < 0.15;
        const lo = 0.7 + 0.4 * r();
        if (r() < 0.9) {
          rows.push({
            h, n: weeks * 30, issue_weeks: weeks,
            right_level: pick([right, p(), null, 1.2]),
            right_level_no_change: same ? right : pick([p(), p(), null]),
            coverage_90: pick([p(), p(), null]),
            relative_wis_ci90: weeks >= 8 ? pick([[lo, lo + 0.1 * r()], null, [lo, 1], [1.2, 1.1]]) : null,
          });
        }
        backRows.push({
          horizon_weeks: h, n: 999, weeks: pick([52, 52, 6]), out_of_sample: pick([true, true, false]),
          category_accuracy: p(), category_accuracy_no_change: pick([p(), null]), coverage_90: p(),
          rising: { n: 99, weeks: pick([20, 5]), bias_log: pick([-0.3 * r(), 0.2 * r(), -0.03, null]), bias_ci90: pick([[-0.4, -0.01], [-0.2, 0.05], null]) },
        });
      }
      index.models[v].by_country_horizon[c] = backRows;
      if (track.by_virus[v].available !== false) {
        track.by_virus[v].by_country[c] = rows;
        track.by_virus[v].by_country_phase[c] = {
          rising: [{ h: 2, n: 50, issue_weeks: pick([5, 8, 10]), bias: pick([-0.3 * r(), 0.1, -0.04]), bias_ci90: pick([[-0.4, -0.02], [-0.3, 0.1], null]) }],
        };
      }
    }
    index.countries.push(entry);
  }
  // Mostly a working record; sometimes one the page can't use, which it must say. (Drawn after the
  // numbers, so they're as they were.)
  const state = pick(["ok", "ok", "ok", "ok", "ok", "ok", "off", "fetch", "score", "missing"]);
  let shownTrack = track;
  if (state === "off") shownTrack = { schema: 1, recording: false, generated_at: "2026-12-14T06:00:00Z" };
  if (state === "fetch" || state === "score") shownTrack = { schema: 1, recording: true, available: false, reason: state };
  if (state === "missing") shownTrack = null;
  const regions = (c, v) =>
    ["site", "region", "national", "site"].map((level, i) => ({
      id: `${c}-${v}-${i}`,
      level,
      latest: { trend: { label: pick(["rising", "rising_fast", "steady", "falling", "falling_fast"]) } },
    }));
  return { index, track: shownTrack, fullTrack: track, regions };
}

test("S1: every rating and number shown next to a forecast matches its field (generated data)", () => {
  let cells = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const { index, track, regions } = generated(seed);
    const got = checkAll(index, track, regions);
    assert.deepEqual(got.bad, [], `seed ${seed}`);
    cells += got.cells;
  }
  assert.ok(cells > 1500);
  // ...and the check itself catches a page that drifts from its data
  const states = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    const t = generated(seed).track;
    states.add(t === null ? "missing" : t.recording === false ? "off" : t.available === false ? t.reason : "ok");
  }
  assert.deepEqual([...states].sort(), ["fetch", "missing", "off", "ok", "score"]); // every state was tried
  const seedOk = [...Array(40).keys()].map((i) => i + 1).find((seed) => generated(seed).track?.by_virus);
  const { index, track, regions } = generated(seedOk);
  const target = track.by_virus.covid.by_country ?? Object.values(track.by_virus).find((v) => v.by_country).by_country;
  const [country, rows] = Object.entries(target).find(([, rs]) => rs.some((x) => x.issue_weeks >= 8 && typeof x.coverage_90 === "number"));
  const row = rows.find((x) => x.issue_weeks >= 8 && typeof x.coverage_90 === "number");
  const before = checkAll(index, track, regions).bad.length;
  const shown = JSON.parse(JSON.stringify(track));
  const virus = Object.keys(track.by_virus).find((v) => track.by_virus[v].by_country === target);
  shown.by_virus[virus].by_country[country].find((x) => x.h === row.h).coverage_90 = Math.min(1, row.coverage_90 + 0.05);
  // the page renders from `shown`, but the check reads the original fields: it must complain
  assert.equal(before, 0);
  assert.ok(checkCell(index, track, parseTrackRecord(shown), country, virus, row.h).length > 0);
});

test("the daily check lists noise ratios close to the line, where a note may come and go", () => {
  const index = {
    countries: [
      { id: "scotland", viruses: { covid: { noise: { site_ratio: 2.04 } } } },
      { id: "netherlands", viruses: { covid: { noise: { site_ratio: 1.49 } } } },
      { id: "germany", viruses: { covid: { noise: { site_ratio: 1.55 } }, flu: { noise: { site_ratio: 1.46 } }, rsv: {} } },
      { id: "usa", viruses: { covid: { noise: { site_ratio: null } } } },
    ],
  };
  assert.equal(NEAR_LINE, 0.05);
  assert.deepEqual(nearLine(index), [{ country: "netherlands", virus: "covid", ratio: 1.49 }, { country: "germany", virus: "flu", ratio: 1.46 }]);
  assert.deepEqual(nearLine({}), []);
});

// Each number in a text nudged by one in its last digit, one number at a time: [up, down] (down is
// null for a 0). With `up` alone, just the nudges up.
function nudgedPairs(text) {
  const put = (m, n) => text.slice(0, m.index) + String(n).padStart(m[0].length, "0") + text.slice(m.index + m[0].length);
  return [...text.matchAll(/\d+/g)].map((m) => [put(m, Number(m[0]) + 1), Number(m[0]) > 0 ? put(m, Number(m[0]) - 1) : null]);
}
const nudged = (text) => nudgedPairs(text).map(([up]) => up);

test("S1: the check fails as soon as any number, rating or note the page shows drifts from its field", (t) => {
  const counts = { numbers: 0, ratings: 0, lines: 0, swaps: 0, reasons: 0, pooled: 0, rising: 0, noise: 0 };
  for (let seed = 1; seed <= 12; seed += 1) {
    const { index, track, regions } = generated(seed);
    const record = parseTrackRecord(track);
    for (const c of index.countries) {
      for (const virus of Object.keys(c.viruses)) {
        const model = index.models[virus];
        for (let h = 1; h <= 6; h += 1) {
          const shown = weekCheck(record, model, c.id, virus, h);
          const check = (changed) => checkCell(index, track, record, c.id, virus, h, { ...shown, ...changed });
          assert.deepEqual(check({}), [], `seed ${seed} ${c.id}/${virus}/h${h}`);
          shown.lines.forEach((line, i) => {
            const others = (t) => shown.lines.map((x, j) => (j === i ? t : x)).filter((x) => x !== null);
            // a back-test line that gives the wrong reason for using the back-test
            for (const why of [...Object.values(BACK_TEST_WHY), null]) {
              const wrong = line.replace(/, as (.+)\.$/, why === null ? "." : `, as ${why}.`);
              if (/^From our back-test/.test(line) && wrong !== line) {
                assert.ok(check({ lines: others(wrong) }).length > 0, `seed ${seed}: ${wrong}`);
                counts.reasons = (counts.reasons ?? 0) + 1;
              }
            }
            // a level line that no longer says it pools every area
            const narrow = line.replace(", across all areas in this country,", ",");
            if (narrow !== line) {
              assert.ok(check({ lines: others(narrow) }).length > 0, `seed ${seed}: ${narrow}`);
              counts.pooled = (counts.pooled ?? 0) + 1;
            }
            for (const [up, down] of nudgedPairs(line)) {
              const fails = [up, down].filter((t) => t !== null).map((t) => check({ lines: others(t) }).length > 0);
              // A field exactly half way (0.415 shown as 42%) may be shown either side, so a nudge
              // to the other side is still right; the nudge the other way must then fail.
              assert.ok(fails.some(Boolean), `seed ${seed} ${c.id}/${virus}/h${h}: ${up} / ${down}`);
              counts.numbers += 1;
              if (!fails.every(Boolean)) counts.halfway = (counts.halfway ?? 0) + 1;
            }
            assert.ok(check({ lines: others(null) }).length > 0, `seed ${seed}: dropping ${line}`);
            counts.lines += 1;
            // the forecast's and no change's percentages the wrong way round
            const swapped = line.replace(/right (\S+)% of the time vs (\S+)%/, "right $2% of the time vs $1%");
            if (swapped !== line && !/right (\S+)% of the time vs \1%/.test(line)) {
              assert.ok(check({ lines: others(swapped) }).length > 0, `seed ${seed}: ${swapped}`);
              counts.swaps += 1;
            }
          });
          for (const other of [...Object.values(RATINGS), null]) {
            if (other === (shown.ratingText ?? null)) continue;
            assert.ok(check({ ratingText: other }).length > 0, `seed ${seed} ${c.id}/${virus}/h${h}: rating ${other}`);
            counts.ratings += 1;
          }
        }
        for (const region of regions(c.id, virus)) {
          const rise = risingNote(record, model, c.id, virus, region, c.name);
          const riseCheck = (t) => checkRising(index, track, record, c.id, virus, region, c.name, t);
          assert.deepEqual(riseCheck(rise), []);
          const wrong = rise === null ? [`In rises, our forecasts for ${c.name} have tended to come in low (about 10% at 2 weeks after the data, in our back-test).`] : [null, ...nudged(rise)];
          for (const t of wrong) {
            assert.ok(riseCheck(t).length > 0, `seed ${seed}: rising note ${t}`);
            counts.rising += 1;
          }
          const noise = noisyNote(c.viruses[virus], region, c.name);
          const noiseCheck = (t) => checkNoisy(index, c.id, virus, region, c.name, t);
          assert.deepEqual(noiseCheck(noise), []);
          const fake = `Readings from single treatment works in ${c.name} are noisy: from week to week they scatter about 2.0 times as much around their trend as typical treatment works in the other countries here. Go by the trend over several weeks rather than by one week's reading.`;
          for (const t of noise === null ? [fake] : [null, ...nudged(noise)]) {
            assert.ok(noiseCheck(t).length > 0, `seed ${seed}: noise note ${t}`);
            counts.noise += 1;
          }
        }
      }
    }
  }
  // enough of each kind of change was tried for the test to mean something, and only the odd number
  // sat exactly half way
  const halfway = counts.halfway ?? 0;
  delete counts.halfway;
  for (const [kind, n] of Object.entries(counts)) assert.ok(n >= 50, `${kind}: ${n}`);
  assert.ok(halfway <= 0.02 * counts.numbers, `${halfway} of ${counts.numbers} half way`);
  t.diagnostic(`changes tried, each caught: ${JSON.stringify(counts)}; ${halfway} nudges sat half way`);
});
