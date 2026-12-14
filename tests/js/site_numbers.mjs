// Gate S1 for the forecast weeks: every number and rating the page shows next
// to a forecast is worked out again here, straight from the named fields of
// index.json and track-record.json (without the site's own parsing), and
// compared with the text the site would show. Used by confidence.test.mjs on
// generated data, and on a real build (the daily workflow runs this too) with:
//   node tests/js/site_numbers.mjs path/to/site/data
// It also lists any treatment-works noise ratio close to the line where its
// note starts, as that note may come and go from one build to the next.

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { noisyNote, risingNote, weekCheck } from "../../site/js/confidence.js";
import { formatDate } from "../../site/js/format.js";
import { parseTrackRecord } from "../../site/js/track.js";

const HORIZONS = [1, 2, 3, 4, 5, 6];
const MIN_WEEKS = 8;
const ESTABLISHED_WEEKS = 26;
const NOISY_SITES = 1.5;
// A noise ratio this close to NOISY_SITES is listed by nearLine.
export const NEAR_LINE = 0.05;

const has = (o, k) => o != null && typeof o === "object" && Object.hasOwn(o, k);
const get = (o, ...keys) => keys.reduce((x, k) => (has(x, k) ? x[k] : undefined), o);
const num = (x) => typeof x === "number" && Number.isFinite(x);
const inUnit = (x) => num(x) && x >= 0 && x <= 1;
const isPair = (x) => Array.isArray(x) && x.length === 2 && x.every(num) && x[0] <= x[1];

/** Why the page can't use the live record, from the raw file: null if it can, else "off", "unavailable" or "unloaded". */
export function expectedWhy(track, virus) {
  if (track == null || typeof track !== "object" || Array.isArray(track) || track.schema !== 1) return "unloaded";
  if (track.recording === false) return "off";
  if (track.available === false) return "unavailable";
  const v = get(track, "by_virus", virus);
  if (v != null && typeof v === "object" && v.available === false) return "unavailable";
  return null;
}

/** The rating, numbers and source the rule fixed in advance gives for one cell, from the raw fields. */
export function expectedCell(index, track, country, virus, h) {
  const why = expectedWhy(track, virus);
  const rows = why === null ? get(track, "by_virus", virus, "by_country", country) : undefined;
  const live = Array.isArray(rows) ? rows.find((r) => get(r, "h") === h) : undefined;
  const weeks = Number.isSafeInteger(get(live, "issue_weeks")) && live.issue_weeks >= 0 ? live.issue_weeks : 0;
  let rating = null;
  if (why === null) {
    if (!live || weeks < MIN_WEEKS) rating = "waiting";
    else {
      const ci = get(live, "relative_wis_ci90");
      const right = get(live, "right_level");
      const none = get(live, "right_level_no_change");
      const ciOk = isPair(ci) && ci[0] >= 0;
      rating = ciOk && ci[1] < 1 && inUnit(right) && inUnit(none) && right > none ? "beats" : "same";
    }
  }
  if (live && weeks >= MIN_WEEKS) {
    return { rating, source: "live", right: live.right_level, none: live.right_level_no_change, cov: live.coverage_90, weeks };
  }
  const back = (get(index, "models", virus, "by_country_horizon", country) ?? []).find((r) => get(r, "horizon_weeks") === h);
  if (back && back.out_of_sample === true && Number.isSafeInteger(back.weeks) && back.weeks >= MIN_WEEKS) {
    return {
      rating, source: "back-test", right: back.category_accuracy, none: back.category_accuracy_no_change, cov: back.coverage_90,
      start: get(index, "models", virus, "holdout_start"), why: why ?? "few",
    };
  }
  return { rating, source: null };
}

const RATING_TEXT = { beats: "Beats 'no change'", same: "Not clearly better", waiting: "Not rated yet" };
const WHY_TEXT = {
  few: "too few forecasts have been checked yet",
  off: "this copy of the site doesn't keep a live track record",
  unavailable: "the live track record couldn't be updated this time",
  unloaded: "the live track record couldn't be loaded",
};

/**
 * Problems with one cell's text: [] if every number matches its field. `shown` is what the page shows
 * ({ratingText, lines}); by default the site's own weekCheck on the parsed record.
 */
export function checkCell(index, track, record, country, virus, h, shown = undefined) {
  const want = expectedCell(index, track, country, virus, h);
  const got = shown ?? weekCheck(record, get(index, "models", virus), country, virus, h);
  const where = `${country}/${virus}/h${h}`;
  const bad = [];
  if ((got.ratingText ?? null) !== (want.rating ? RATING_TEXT[want.rating] : null)) bad.push(`${where}: rating ${got.ratingText} != ${want.rating}`);
  const lines = [...got.lines];
  const take = (re) => {
    const i = lines.findIndex((t) => re.test(t));
    return i < 0 ? null : re.exec(lines.splice(i, 1)[0]);
  };
  // every area in the country, pooled: the line says so
  const level = take(/^(\d) weeks? after the data, across all areas in this country, we got the level right (\d+(?:\.\d+)?)% of the time vs (\d+(?:\.\d+)?)% for assuming no change\.$/);
  if (inUnit(want.right) && inUnit(want.none)) {
    if (!level) bad.push(`${where}: no right-level line`);
    else {
      const digits = (level[2].split(".")[1] ?? "").length;
      const close = (shown, x) => Math.abs(Number(shown) - 100 * x) <= 0.5 * 10 ** -digits + 1e-9;
      if (Number(level[1]) !== h) bad.push(`${where}: says ${level[1]} weeks`);
      if (!close(level[2], want.right) || !close(level[3], want.none)) bad.push(`${where}: right level ${level[2]}/${level[3]} vs ${want.right}/${want.none}`);
      // decimals only when whole percentages would hide a real difference
      if (digits > 0 && !((100 * want.right).toFixed(digits - 1) === (100 * want.none).toFixed(digits - 1) && want.right !== want.none)) {
        bad.push(`${where}: needless decimals`);
      }
    }
  } else if (level) bad.push(`${where}: right-level line without its fields`);
  const range = take(/^About (\d+) in 100 outcomes landed inside the wider forecast range; we aim for 90\.$/);
  if (inUnit(want.cov)) {
    if (!range || Number(range[1]) !== Math.round(100 * want.cov)) bad.push(`${where}: coverage ${range?.[1]} vs ${want.cov}`);
  } else if (range) bad.push(`${where}: coverage line without its field`);
  if (want.source === "live") {
    const src = take(/^From our live track record: (\d+) weeks of forecasts checked so far(, so it's still settling and can move a lot)?\.$/);
    if (!src || Number(src[1]) !== want.weeks) bad.push(`${where}: weeks ${src?.[1]} vs ${want.weeks}`);
    // "still settling" under 26 checked weeks, as the live table says, and only then
    else if (Boolean(src[2]) !== want.weeks < ESTABLISHED_WEEKS) bad.push(`${where}: settling note with ${want.weeks} weeks`);
  } else if (want.source === "back-test") {
    const src = take(/^From our back-test(?: on the year from (.+?))?(?:, as (.+))?\.$/);
    const date = typeof want.start === "string" ? formatDate(want.start, true) : undefined;
    if (!src || src[1] !== date) bad.push(`${where}: back-test label ${src?.[1]} vs ${date}`);
    // the reason given is the true one
    else if (src[2] !== WHY_TEXT[want.why]) bad.push(`${where}: back-test reason "${src[2]}" vs ${want.why}`);
  }
  if (lines.length) bad.push(`${where}: unchecked text ${JSON.stringify(lines)}`);
  return bad;
}

/** The rising note the rule fixed in advance gives for one area, from the raw fields, or null. */
export function expectedRising(index, track, country, virus, region, name) {
  const trend = get(region, "latest", "trend", "label");
  let want = null;
  if (trend === "rising" || trend === "rising_fast") {
    const rows = expectedWhy(track, virus) === null ? get(track, "by_virus", virus, "by_country_phase", country, "rising") : undefined;
    const live = Array.isArray(rows) ? rows.find((r) => get(r, "h") === 2) : undefined;
    let src = null;
    if (live && Number.isSafeInteger(live.issue_weeks) && live.issue_weeks >= MIN_WEEKS) src = { where: "in our live track record so far", bias: live.bias, ci: live.bias_ci90 };
    else {
      const back = (get(index, "models", virus, "by_country_horizon", country) ?? []).find((r) => get(r, "horizon_weeks") === 2);
      const rising = get(back, "rising");
      if (back?.out_of_sample === true && Number.isSafeInteger(get(rising, "weeks")) && rising.weeks >= MIN_WEEKS) {
        src = { where: "in our back-test", bias: rising.bias_log, ci: rising.bias_ci90 };
      }
    }
    if (src && num(src.bias) && isPair(src.ci) && src.ci[1] < 0) {
      const low = Math.round(100 * (1 - Math.exp(src.bias)));
      if (low >= 5) want = `In rises, our forecasts for ${name} have tended to come in low (about ${low}% at 2 weeks after the data, ${src.where}).`;
    }
  }
  return want;
}

/** Problems with the rising note for one area. `shown` is the note the page shows (default: the site's own). */
export function checkRising(index, track, record, country, virus, region, name, shown = undefined) {
  const got = shown === undefined ? risingNote(record, get(index, "models", virus), country, virus, region, name) : shown;
  const want = expectedRising(index, track, country, virus, region, name);
  const where = `${country}/${virus}/${region?.id}: rising note`;
  return got === want ? [] : [`${where}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`];
}

/** Problems with the noisy-treatment-works note for one area. `shown` is the note the page shows (default: the site's own). */
export function checkNoisy(index, country, virus, region, name, shown = undefined) {
  const meta = get((get(index, "countries") ?? []).find((c) => c.id === country), "viruses", virus);
  const got = shown === undefined ? noisyNote(meta, region, name) : shown;
  const ratio = get(meta, "noise", "site_ratio");
  const show = region?.level === "site" && num(ratio) && ratio >= NOISY_SITES;
  const where = `${country}/${virus}/${region?.id}: noise note`;
  if (!show) return got === null ? [] : [`${where}: shown without reason`];
  const m = /scatter about (\d+\.\d) times as much/.exec(got ?? "");
  if (!m || m[1] !== (Math.round(10 * ratio) / 10).toFixed(1)) return [`${where}: ${m?.[1]} vs ${ratio}`];
  if (/\d/.test(got.replace(m[1], ""))) return [`${where}: unchecked number`];
  // "or by a larger area" only where some larger kind of area measured steadier than single sites
  const levels = get(meta, "noise", "levels") ?? {};
  const site = get(levels, "site", "median");
  const steadier = num(site) && Object.keys(levels).some((k) => k !== "site" && num(get(levels, k, "median")) && levels[k].median < site);
  if (got.includes("or by a larger area") !== steadier) return [`${where}: larger-area advice without its fields`];
  return [];
}

/** Every check over every country, virus, horizon and area. `regions(country, virus)` gives the areas, if known. */
export function checkAll(index, track, regions = () => []) {
  const record = parseTrackRecord(track);
  const bad = [];
  let cells = 0;
  for (const c of get(index, "countries") ?? []) {
    for (const virus of Object.keys(c.viruses ?? {})) {
      for (const h of HORIZONS) {
        bad.push(...checkCell(index, track, record, c.id, virus, h));
        cells += 1;
      }
      for (const region of regions(c.id, virus)) {
        bad.push(...checkRising(index, track, record, c.id, virus, region, c.name));
        bad.push(...checkNoisy(index, c.id, virus, region, c.name));
      }
    }
  }
  return { bad, cells };
}

/** Treatment-works noise ratios within NEAR_LINE of the line where the note starts: [{country, virus, ratio}]. */
export function nearLine(index) {
  const out = [];
  for (const c of get(index, "countries") ?? []) {
    for (const [virus, meta] of Object.entries(get(c, "viruses") ?? {})) {
      const ratio = get(meta, "noise", "site_ratio");
      if (num(ratio) && Math.abs(ratio - NOISY_SITES) < NEAR_LINE) out.push({ country: c.id, virus, ratio });
    }
  }
  return out;
}

// Run as a script (paths compared after following links, so a linked checkout still runs the check).
const realpath = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};
// node tests/js/site_numbers.mjs site/data
if (process.argv[1] && realpath(process.argv[1]) === realpath(fileURLToPath(import.meta.url))) {
  const dir = process.argv[2] ?? "site/data";
  const read = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const index = read("index.json");
  const track = read("track-record.json");
  const files = new Map();
  const regions = (country, virus) => {
    const meta = get(index.countries.find((c) => c.id === country), "viruses", virus);
    if (!meta?.file) return [];
    if (!files.has(meta.file)) files.set(meta.file, read(meta.file).regions);
    return files.get(meta.file);
  };
  const { bad, cells } = checkAll(index, track, regions);
  const areas = [...files.values()].reduce((n, rs) => n + rs.length, 0);
  console.log(`${cells} cells and ${areas} areas checked; ${bad.length} problems`);
  for (const b of bad.slice(0, 50)) console.log("  " + b);
  // Not a problem, but worth watching: these notes may switch on and off as the data moves.
  for (const { country, virus, ratio } of nearLine(index)) {
    const text = `${country} ${virus}: treatment-works noise ratio ${ratio} is close to the ${NOISY_SITES} line, so its note may come and go.`;
    console.log(process.env.GITHUB_ACTIONS === "true" ? `::notice title=Noise note near its line::${text}` : `  note: ${text}`);
  }
  process.exitCode = bad.length ? 1 : 0;
}
