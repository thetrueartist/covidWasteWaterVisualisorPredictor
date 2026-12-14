// How sure each forecast is, shown where people read it. For each country,
// virus and number of weeks after the data, pooling every area in the
// country: a rating from a rule fixed in advance, how often forecasts that far
// ahead got the level right against assuming no change, and how often
// outcomes landed inside the wider range. Plus a note for rising areas and one
// for noisy single treatment works. Pure functions with no DOM, so node can
// test them.
//
// Every number comes from a named field: the live track record
// (track-record.json, parsed by track.js) or, where that hasn't checked
// enough forecasts yet or can't be used, the back-test in index.json, with
// the reason. Nothing else.

import { formatDate } from "./format.js";
import { ESTABLISHED_WEEKS, MIN_WEEKS } from "./track.js";

// Short enough for one line in a week tile on a phone. "Not clearly better"
// covers everything the rule doesn't call a win: about as good, too soon to
// tell, or worse.
export const RATINGS = {
  beats: "Beats 'no change'",
  same: "Not clearly better",
  waiting: "Not rated yet",
};
// Ratings are shown because they're stable enough: replayed over two years of
// back-tested forecasts with refits every 4 weeks, fewer changed between refits
// than the limit fixed beforehand (one in five). Set to false to show only the numbers.
export const SHOW_RATINGS = true;
// The note on noisy single treatment works shows from this ratio up (the
// line the Scotland data check used).
export const NOISY_SITES = 1.5;
// The note on rising areas: forecasts this many weeks after the data, and only
// if they came in low by at least this many percent.
export const LOW_NOTE_H = 2;
export const LOW_NOTE_MIN_PCT = 5;

const own = (obj, key) => (obj && typeof obj === "object" && Object.hasOwn(obj, key) ? obj[key] : undefined);
const finite = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const share = (x) => {
  const v = finite(x);
  return v != null && v >= 0 && v <= 1 ? v : null;
};
const count = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
const pair = (x) => (Array.isArray(x) && x.length === 2 && x.every((v) => finite(v) != null) && x[0] <= x[1] ? x : null);
const weeksText = (h) => `${h} week${h === 1 ? "" : "s"}`;

/** The rating for one live row (from track.js's cleanRow), by the rule fixed in advance. */
export function ratingFor(row) {
  if (!row || row.status === "collecting") return "waiting";
  const ci = row.relativeWisCI;
  const moreOftenRight = row.rightLevel != null && row.rightNoChange != null && row.rightLevel > row.rightNoChange;
  return ci && ci[1] < 1 && moreOftenRight ? "beats" : "same";
}

/** The live track record's row for one country, virus and horizon, or null. */
export function liveRow(record, virus, country, h) {
  if (record?.state !== "ok") return null;
  const rows = own(own(own(record.viruses, virus), "countries"), country);
  return (Array.isArray(rows) && rows.find((r) => r.h === h)) || null;
}

/** The back-test row for one country and horizon from a virus's model in index.json, or null. */
export function backTestRow(model, country, h) {
  const rows = own(own(model, "by_country_horizon"), country);
  const r = Array.isArray(rows) ? rows.find((x) => own(x, "horizon_weeks") === h) : null;
  // Only rows whose fallback and range widths were set beforehand (out of sample), from 8 weeks.
  if (!r || own(r, "out_of_sample") !== true || count(own(r, "weeks")) < MIN_WEEKS) return null;
  return {
    h,
    weeks: count(own(r, "weeks")),
    rightLevel: share(own(r, "category_accuracy")),
    rightNoChange: share(own(r, "category_accuracy_no_change")),
    coverage90: share(own(r, "coverage_90")),
  };
}

// Why the numbers come from the back-test, by the state of the live record.
export const BACK_TEST_WHY = {
  few: "too few forecasts have been checked yet",
  off: "this copy of the site doesn't keep a live track record",
  unavailable: "the live track record couldn't be updated this time",
  unloaded: "the live track record couldn't be loaded",
};

/** The live record's state for one virus: "ok", "off", "unavailable" (not updated this time) or "unloaded". */
export function liveState(record, virus) {
  if (!record) return "unloaded";
  if (record.state === "off") return "off";
  if (record.state !== "ok" || own(record.viruses, virus)?.unavailable) return "unavailable";
  return "ok";
}

/**
 * What one forecast week shows: {rating, source, row}. The rating comes from
 * the live record only (null when there isn't one, or ratings are off). The
 * numbers come from the live record once it has checked 8 weeks, else from
 * the back-test (source "back-test", with `why` from BACK_TEST_WHY), else
 * there are none (source null).
 */
export function checkFor(record, model, country, virus, h, showRatings = SHOW_RATINGS) {
  const state = liveState(record, virus);
  const live = state === "ok" ? liveRow(record, virus, country, h) : null;
  // No rating without a live record, or when this virus's record couldn't be updated this time.
  const rating = showRatings && state === "ok" ? ratingFor(live) : null;
  if (live && live.status !== "collecting") return { rating, source: "live", row: live };
  const back = backTestRow(model, country, h);
  if (back) {
    const why = state === "ok" ? "few" : state;
    return { rating, source: "back-test", row: back, holdoutStart: own(model, "holdout_start"), why };
  }
  return { rating, source: null, row: null };
}

/** Two shares as percentages, with as many decimals as it takes (up to 2) to show they differ. */
export function percentPair(a, b) {
  for (const digits of [0, 1, 2]) {
    const x = (100 * a).toFixed(digits);
    const y = (100 * b).toFixed(digits);
    if (x !== y || a === b || digits === 2) return [`${x}%`, `${y}%`];
  }
  return null; // not reached
}

/** "2 weeks after the data, across all areas in this country, we got the level right 41% of the time vs 39% …" */
export function levelLine(check, h) {
  const r = check?.row;
  if (!r || r.rightLevel == null || r.rightNoChange == null) return null;
  const [a, b] = percentPair(r.rightLevel, r.rightNoChange);
  return `${weeksText(h)} after the data, across all areas in this country, we got the level right ${a} of the time vs ${b} for assuming no change.`;
}

/** "About 85 in 100 outcomes landed inside the wider forecast range; we aim for 90." */
export function rangeLine(check) {
  const c = check?.row?.coverage90;
  if (c == null) return null;
  return `About ${Math.round(100 * c)} in 100 outcomes landed inside the wider forecast range; we aim for 90.`;
}

/**
 * Where the numbers come from: under 26 checked weeks, that they're still settling, as the live table
 * says; for the back-test, why it's used.
 */
export function sourceLine(check) {
  if (check?.source === "live") {
    const settling = check.row.weeks < ESTABLISHED_WEEKS ? ", so it's still settling and can move a lot" : "";
    return `From our live track record: ${check.row.weeks} weeks of forecasts checked so far${settling}.`;
  }
  if (check?.source === "back-test") {
    const from = typeof check.holdoutStart === "string" ? ` on the year from ${formatDate(check.holdoutStart, true)}` : "";
    const why = own(BACK_TEST_WHY, check.why);
    return `From our back-test${from}${why ? `, as ${why}` : ""}.`; // never a reason it doesn't know
  }
  return null;
}

/** All the text for one forecast week: {rating, lines}. */
export function weekCheck(record, model, country, virus, h, showRatings = SHOW_RATINGS) {
  const check = checkFor(record, model, country, virus, h, showRatings);
  const lines = check.row ? [levelLine(check, h), rangeLine(check), sourceLine(check)].filter(Boolean) : [];
  return { rating: check.rating, ratingText: check.rating ? RATINGS[check.rating] : null, lines, source: check.source };
}

/** The bias of forecasts made while the area was rising, for one country and horizon: {source, bias, ci, weeks} or null. */
export function risingBias(record, model, country, virus, h = LOW_NOTE_H) {
  if (liveState(record, virus) === "ok") {
    const rows = own(own(own(own(record.viruses, virus), "phases"), country), "rising");
    const live = Array.isArray(rows) ? rows.find((r) => r.h === h) : null;
    if (live && live.weeks >= MIN_WEEKS) return { source: "live", bias: live.bias, ci: live.biasCI, weeks: live.weeks };
  }
  const rows = own(own(model, "by_country_horizon"), country);
  const r = Array.isArray(rows) ? rows.find((x) => own(x, "horizon_weeks") === h) : null;
  const rising = own(r, "rising");
  if (r && own(r, "out_of_sample") === true && count(own(rising, "weeks")) >= MIN_WEEKS) {
    return { source: "back-test", bias: finite(own(rising, "bias_log")), ci: pair(own(rising, "bias_ci90")), weeks: count(own(rising, "weeks")) };
  }
  return null;
}

/** The note for an area that is rising, or null: only where forecasts in rises have clearly come in low. */
export function risingNote(record, model, country, virus, region, countryName) {
  const trend = region?.latest?.trend?.label;
  if (trend !== "rising" && trend !== "rising_fast") return null;
  const got = risingBias(record, model, country, virus);
  if (!got || got.bias == null || !got.ci || !(got.ci[1] < 0)) return null;
  const low = Math.round(100 * (1 - Math.exp(got.bias)));
  if (low < LOW_NOTE_MIN_PCT) return null;
  const where = got.source === "live" ? "in our live track record so far" : "in our back-test";
  return `In rises, our forecasts for ${countryName} have tended to come in low (about ${low}% at ${weeksText(LOW_NOTE_H)} after the data, ${where}).`;
}

/** The note for a single treatment works whose country's site readings are unusually noisy, or null. */
export function noisyNote(virusMeta, region, countryName) {
  if (region?.level !== "site") return null;
  const noise = own(virusMeta, "noise");
  const ratio = finite(own(noise, "site_ratio"));
  if (ratio == null || ratio < NOISY_SITES) return null;
  const times = (Math.round(10 * ratio) / 10).toFixed(1);
  // Point to larger areas only where the country's larger areas measured steadier.
  const levels = own(noise, "levels");
  const site = finite(own(own(levels, "site"), "median"));
  const steadier =
    site != null &&
    levels != null &&
    typeof levels === "object" &&
    Object.keys(levels).some((level) => level !== "site" && (finite(own(own(levels, level), "median")) ?? Infinity) < site);
  return (
    `Readings from single treatment works in ${countryName} are noisy: from week to week they scatter about ${times} times as much ` +
    "around their trend as typical treatment works in the other countries here. " +
    `Go by the trend over several weeks${steadier ? ", or by a larger area," : ""} rather than by one week's reading.`
  );
}
