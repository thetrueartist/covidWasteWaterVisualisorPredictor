// Colour contrast in both themes, worked out from the tokens in site/styles.css: every text colour
// against every background it sits on (WCAG 2.2 AA, 1.4.3: 4.5:1), and the focus ring, form-field
// borders, the switch, pressed buttons, the chart line and the status icons against theirs (1.4.11:
// 3:1). axe checks the rendered page, but it can't read the chart's SVG text and only sees the
// states a page load reaches; this checks every pair, and fails on a new text colour or a new
// background behind text until its pairs are listed here.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const CSS = readFileSync(new URL("../../site/styles.css", import.meta.url), "utf8");

// ---------- reading the stylesheet ----------

/** Every rule as { media, selector, decls: Map }, comments stripped, @media blocks flattened. */
function parseRules(css) {
  const rules = [];
  const walk = (text, media) => {
    let i = 0;
    for (;;) {
      const open = text.indexOf("{", i);
      if (open < 0) return;
      let depth = 1;
      let j = open + 1;
      for (; depth && j < text.length; j++) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") depth--;
      }
      const prelude = text.slice(i, open).trim().replace(/\s+/g, " ");
      const body = text.slice(open + 1, j - 1);
      if (prelude.startsWith("@media")) walk(body, prelude);
      else if (!prelude.startsWith("@")) rules.push({ media, selector: prelude, decls: parseDecls(body) });
      i = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), null);
  return rules;
}

function parseDecls(body) {
  const decls = new Map();
  for (const part of body.split(";")) {
    const k = part.indexOf(":");
    if (k > 0) decls.set(part.slice(0, k).trim(), part.slice(k + 1).trim());
  }
  return decls;
}

const RULES = parseRules(CSS);

function only(selector, media = null) {
  const found = RULES.filter((r) => r.selector === selector && r.media === media);
  assert.equal(found.length, 1, `expected one "${selector}" rule${media ? ` in ${media}` : ""}, found ${found.length}`);
  return found[0].decls;
}

const tokensOf = (decls) => new Map([...decls].filter(([k]) => k.startsWith("--")));
const LIGHT = tokensOf(only(":root"));
const DARK = tokensOf(only(':root[data-theme="dark"]'));
const DARK_AUTO = tokensOf(only(':root:not([data-theme="light"])', "@media (prefers-color-scheme: dark)"));
const THEMES = { light: LIGHT, dark: new Map([...LIGHT, ...DARK]) };

// ---------- colour ----------

/** A token name ("ink-2") or literal colour, resolved in a theme, as [r, g, b, a] (0-255, a 0-1). */
function colour(theme, value) {
  const tokens = THEMES[theme];
  let v = value.startsWith("#") || value.includes("(") ? value : `var(--${value})`;
  for (let n = 0; v.startsWith("var("); n++) {
    assert.ok(n < 10, `var() loop resolving ${value}`);
    const name = v.match(/^var\((--[\w-]+)\)$/)?.[1];
    assert.ok(name && tokens.has(name), `${theme}: can't resolve ${v}`);
    v = tokens.get(name);
  }
  let m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  // Anything else (color-mix, hsl, a keyword...) can't be checked here: use hex or rgb() for tokens.
  throw new Error(`${theme}: can't read colour ${value} = ${v}`);
}

/** Layers bottom to top (each a token or literal), flattened to an opaque colour. */
function flatten(theme, layers) {
  let out = [255, 255, 255];
  for (const layer of [].concat(layers)) {
    const [r, g, b, a] = colour(theme, layer);
    out = [r, g, b].map((c, i) => a * c + (1 - a) * out[i]);
  }
  return out;
}

const channel = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** WCAG contrast ratio of a foreground drawn on a background (each a token, literal or layer list). */
function ratio(theme, fg, bg) {
  const back = flatten(theme, bg);
  const front = flatten(theme, [].concat(bg, fg));
  const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5; // 1.4.3, normal-size text (the site has no text that needs only the large-text 3:1)
const UI = 3; // 1.4.11, controls, focus ring, icons and chart lines

function check(theme, fg, bgs, min, what) {
  const bad = [];
  for (const bg of [].concat(bgs)) {
    const r = ratio(theme, fg, bg);
    if (r < min) bad.push(`${theme}: ${fg} on ${[].concat(bg).join(" + ")} is ${r.toFixed(2)}:1, under ${min}:1 (${what})`);
  }
  return bad;
}

// ---------- what sits on what ----------

// Neutral text can sit on any neutral surface: the page, cards and tooltips, and the grey wells
// (notices, past weeks, hovered and current rows, segmented controls, the "no data" chip).
const NEUTRAL_TEXT = ["ink", "ink-2", "ink-3"];
const NEUTRAL_BG = ["bg", "surface", "surface-2"];

// Other text colours set without a background in the same rule, and where that text sits.
const TEXT_ON = {
  muted: { on: ["surface"], used: [".chart-wrap text"], what: "chart axis labels (SVG text, which axe can't check)" },
  "selected-ink-2": {
    on: ["selected"],
    used: ['.segmented button[aria-pressed="true"] small', ".activity input:checked + label small"],
    what: "second line of a pressed button or checked activity",
  },
};

// Colours that aren't text: icons and logos, checked at 3:1 below where they carry meaning.
const NOT_TEXT = {
  ".wordmark svg": "the logo (logotypes are exempt)",
  ".status-icon": "the go/avoid icon's glyph (checked against each status fill below)",
  '.status-icon[data-status="avoid"]': "the avoid icon's glyph (checked below)",
};

// Backgrounds that sit behind no text: bars, swatches, keys, the switch and the status icons.
const FILL_ONLY = [
  /^\.stats$/, // 1px gaps between stat cells
  /^\.lvl-fill-[a-z_]+$/, // probability and distribution bars
  /^\.tt-key(-dot)?$/, // tooltip keys
  /^\.switch-track(::after)?$/,
  /^\.switch input:checked \+ \.switch-track$/,
  /^\.status-icon\[data-status="[a-z]+"\]$/,
  /^\.status-none$/, // empty icon placeholder
];

const tokenIn = (value) => value?.match(/^var\(--([\w-]+)\)$/)?.[1] ?? null;
const textColour = (decls) => decls.get("color") ?? decls.get("fill") ?? null;
const background = (decls) => decls.get("background") ?? decls.get("background-color") ?? null;
const isClear = (v) => v == null || ["transparent", "none", "inherit", "currentColor"].includes(v);

/** Every [fg, bg, min, what] pair the stylesheet makes, and anything it can't account for. */
function pairs() {
  const out = [];
  const unknown = [];
  for (const fg of NEUTRAL_TEXT) for (const bg of NEUTRAL_BG) out.push([fg, bg, TEXT, "body text"]);
  for (const [fg, { on, what }] of Object.entries(TEXT_ON)) for (const bg of on) out.push([fg, bg, TEXT, what]);
  for (const { selector, decls, media } of RULES) {
    if (selector.startsWith(":root")) continue;
    const fgRaw = textColour(decls);
    const bgRaw = background(decls);
    const fg = isClear(fgRaw) ? null : (tokenIn(fgRaw) ?? fgRaw);
    const bg = isClear(bgRaw) ? null : (tokenIn(bgRaw) ?? bgRaw);
    if (fg && selector in NOT_TEXT) continue;
    if (fg && bg) {
      out.push([fg, bg, TEXT, selector]); // text and its own background, like a chip
      continue;
    }
    if (fg && fg in TEXT_ON && !TEXT_ON[fg].used.includes(selector)) unknown.push(`${selector}: ${fgRaw} is only checked on ${TEXT_ON[fg].on.join(", ")}`);
    if (fg && !NEUTRAL_TEXT.includes(fg) && !(fg in TEXT_ON)) unknown.push(`${selector}${media ? ` (${media})` : ""}: text colour ${fgRaw} isn't paired with a background`);
    if (bg && !NEUTRAL_BG.includes(bg) && !FILL_ONLY.some((re) => re.test(selector))) unknown.push(`${selector}: background ${bgRaw} has no text colour checked on it`);
  }
  return { out, unknown };
}

// Controls, focus and graphics (1.4.11).
const UI_PAIRS = [
  ["focus", NEUTRAL_BG, "focus ring"],
  ["control", ["bg", "surface"], "form-field border, and the switch's track when off"],
  ["surface", ["control"], "the switch's knob on its track when off"],
  ["surface", ["selected"], "the switch's knob on its track when on"],
  ["selected", ["surface", "surface-2"], "pressed buttons, checked activities, the switch when on"],
  ["series", ["surface"], "chart line"],
  ["status-glyph", ["good", "warning", "serious"], "go, precautions and postpone icons"],
];

// ---------- tests ----------

test("the two dark-theme blocks set the same tokens to the same values", () => {
  assert.deepEqual(Object.fromEntries(DARK_AUTO), Object.fromEntries(DARK));
  for (const name of DARK.keys()) assert.ok(LIGHT.has(name), `${name} is only set for the dark theme`);
});

test("every text colour is paired with the backgrounds it sits on", () => {
  const { out, unknown } = pairs();
  assert.deepEqual(unknown, []);
  assert.ok(out.length > 20, `only ${out.length} pairs found: is the stylesheet being read?`);
});

for (const theme of Object.keys(THEMES)) {
  test(`${theme}: text has at least 4.5:1 against its background`, (t) => {
    const { out } = pairs();
    const bad = out.flatMap(([fg, bg, min, what]) => check(theme, fg, bg, min, what));
    assert.deepEqual(bad, []);
    const tight = out
      .map(([fg, bg]) => [ratio(theme, fg, bg), `${fg} on ${bg}`])
      .sort((a, b) => a[0] - b[0])
      .slice(0, 4);
    t.diagnostic(`${theme} tightest: ${tight.map(([r, p]) => `${p} ${r.toFixed(2)}:1`).join(", ")}`);
  });

  test(`${theme}: controls, focus ring, chart line and icons have at least 3:1`, () => {
    const bad = UI_PAIRS.flatMap(([fg, bgs, what]) => check(theme, fg, bgs, UI, what));
    const avoid = only('.status-icon[data-status="avoid"]');
    bad.push(...check(theme, avoid.get("color"), tokenIn(avoid.get("background")), UI, "avoid icon"));
    assert.deepEqual(bad, []);
  });

  test(`${theme}: the level ramp stays in order, each step clearly apart, each chip's label readable`, () => {
    const fills = [1, 2, 3, 4, 5].map((k) => luminance(flatten(theme, `lvl-${k}`)));
    // More virus is further from the page: darker on the light page, lighter on the dark one.
    const away = luminance(flatten(theme, "bg")) > 0.5 ? -1 : 1;
    for (let k = 1; k < 5; k++) {
      assert.ok(away * (fills[k] - fills[k - 1]) > 0, `${theme}: lvl-${k + 1} isn't further from the page than lvl-${k}`);
      // The shipped ramps' closest neighbours are 1.40:1 apart; much closer and they blur in a bar.
      const step = ratio(theme, `lvl-${k + 1}`, `lvl-${k}`);
      assert.ok(step >= 1.35, `${theme}: lvl-${k} and lvl-${k + 1} are only ${step.toFixed(2)}:1 apart`);
    }
    // Each label uses whichever of the ramp's inks reads better on its fill.
    const inks = [1, 2, 3, 4, 5].map((k) => THEMES[theme].get(`--lvl-ink-${k}`));
    for (let k = 1; k <= 5; k++) {
      const ink = ratio(theme, `lvl-ink-${k}`, `lvl-${k}`);
      assert.ok(ink >= TEXT, `${theme}: lvl-ink-${k} on lvl-${k} is ${ink.toFixed(2)}:1`);
      for (const other of inks) assert.ok(ink >= ratio(theme, other, `lvl-${k}`), `${theme}: lvl-${k} reads better with ${other}`);
    }
  });
}

test("the tokens checked here are the ones the controls use", () => {
  assert.equal(only(":focus-visible").get("outline"), "2px solid var(--focus)");
  assert.equal(only(".picker select, .picker input").get("border"), "1px solid var(--control)");
  assert.equal(only(".picker input::placeholder").get("color"), "var(--ink-3)");
  assert.equal(only(".switch-track").get("background"), "var(--control)");
  assert.equal(only(".switch-track::after").get("background"), "var(--surface)");
  assert.equal(only(".switch input:checked + .switch-track").get("background"), "var(--selected)");
  // Text inside a pressed button or a checked activity sits on --selected, not on a neutral surface.
  for (const sel of TEXT_ON["selected-ink-2"].used) assert.equal(only(sel).get("color"), "var(--selected-ink-2)", sel);
});

test("text is never dimmed with opacity, so its colour is a token checked here", () => {
  // Opacity is left for hidden inputs (0), the placeholder reset (1) and disabled controls,
  // which WCAG exempts.
  const bad = RULES.filter(({ selector, decls }) => {
    const o = decls.get("opacity");
    return o !== undefined && !["0", "1"].includes(o) && !/:disabled|\[data-disabled="true"\]/.test(selector);
  }).map((r) => `${r.selector} { opacity: ${r.decls.get("opacity")} }`);
  assert.deepEqual(bad, []);
});

test("the contrast maths matches WCAG's worked values", () => {
  assert.equal(ratio("light", "#000000", "#ffffff").toFixed(2), "21.00");
  assert.equal(ratio("light", "#777777", "#ffffff").toFixed(2), "4.48");
  const oldChip = ratio("light", "#ffffff", "#2a78d6"); // the old moderate chip, which axe put at 4.41:1
  assert.ok(oldChip > 4.41 && oldChip < 4.42 && oldChip < TEXT);
  // a translucent colour is laid over what's under it: half black on white is grey 127.5
  const half = ratio("light", "rgba(0, 0, 0, 0.5)", "#ffffff");
  assert.ok(half < ratio("light", "#7f7f7f", "#ffffff") && half > ratio("light", "#808080", "#ffffff"));
});
