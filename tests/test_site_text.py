"""What the site says about itself has to match the code and the data."""

import re
from pathlib import Path

from wastewater.sources import SOURCES

ROOT = Path(__file__).resolve().parent.parent


def test_the_sites_country_names_match_the_sources():
    """The track record names a country that has dropped out of today's data from its own list."""
    text = (ROOT / "site/js/track.js").read_text()
    block = re.search(r"COUNTRY_NAMES = \{(.*?)\};", text, re.S).group(1)
    names = dict(re.findall(r'"?([a-z-]+)"?: "([^"]+)"', block))
    assert names == {cid: cls.info.name for cid, cls in SOURCES.items()}


def test_the_back_test_note_says_what_was_chosen_beforehand_and_what_wasnt():
    """The table's ranges and fallback are chosen on the year before it (model.evaluate), but the
    inputs were chosen with its weeks among others, so the notes mustn't say the model never saw them."""
    app = (ROOT / "site/js/app.js").read_text()
    html = (ROOT / "site/index.html").read_text()
    assert "never saw" not in app and "never saw" not in html
    assert "were set on the year before" in app and "were set on the year before" in html
    assert "so it may still flatter the model a little" in app and "so it may still flatter the model a little" in html
    assert "out of sample" in html
    # A build too short to choose them beforehand still says the table is a best case.
    assert "were tuned on them, so read this as a best case" in app


def test_the_page_uses_the_advice_level_and_shows_coverage_only_out_of_sample():
    """app.js has no unit tests, so pin its wiring: the general advice line and the outlook sort go on
    the level the verdicts use, and the coverage cell and note only show when the ranges were set
    beforehand."""
    app = (ROOT / "site/js/app.js").read_text()
    assert re.search(r"nowLevel = adviceLevelId\(now\.probs\);", app)
    assert re.search(r"own\(GENERAL_ADVICE, nowLevel\)", app)
    assert re.search(r'if \(key === "outlook"\) return row\.next \? outlookRank\(row\.next\.probs\) : -1;', app)
    assert not re.search(r"\bexpectedLevel\s*\(", app)
    assert 'm.out_of_sample === true ? pct(m.coverage_90) : "\u2013"' in app  # the en dash
    assert "outOfSample = model.by_horizon.length > 0 && model.by_horizon.every((m) => m.out_of_sample === true);" in app


def test_the_site_explains_the_advice_level():
    html = (ROOT / "site/index.html").read_text()
    assert "the level it's as likely to come in above as below" in html
    assert "ADVICE_QUANTILE = 0.5" in (ROOT / "site/js/advisor.js").read_text()


def test_each_forecast_week_gets_its_own_horizons_track_record():
    """app.js has no unit tests, so pin the wiring of site/js/confidence.js: each week's box is keyed by
    that forecast's own horizon, filled from the live record (or the back-test) for the country and
    virus shown, and the notes go where they belong."""
    app = (ROOT / "site/js/app.js").read_text()
    html = (ROOT / "site/index.html").read_text()
    assert 'h("div", { class: "week-check", dataset: { h: String(f.h) }, hidden: true })' in app
    assert "weekCheck(record, model, state.countryId, state.virus, Number(box.dataset.h))" in app
    assert "const model = own(state.index.models, state.virus);" in app
    assert "risingNote(record, model, state.countryId, state.virus, r, countryMeta(state.countryId)?.name" in app
    assert "const noisy = noisyNote(meta, r, countryMeta(state.countryId).name);" in app
    assert 'id="weeks-note"' in html
    conf = (ROOT / "site/js/confidence.js").read_text()
    readme = " ".join((ROOT / "README.md").read_text().split())  # as read, whatever the line breaks
    assert "export const NOISY_SITES = 1.5;" in conf and "at least 1.5 times as noisy" in html
    assert "export const LOW_NOTE_H = 2;" in conf and "two weeks after the data" in html
    assert "MIN_WEEKS" in conf and "Until 8 weeks of forecasts have been checked" in html
    track = (ROOT / "site/js/track.js").read_text()
    assert "export const ESTABLISHED_WEEKS = 26;" in track and "check.row.weeks < ESTABLISHED_WEEKS" in conf
    assert "With 8 to 25 weeks checked, the page says the rating and its numbers are" in readme
    # the near-line check in site_numbers.mjs uses the same line as the note
    assert "const NOISY_SITES = 1.5;" in (ROOT / "tests/js/site_numbers.mjs").read_text()


def test_how_this_works_and_the_readme_use_the_ratings_the_page_shows():
    """Each rating's words, as confidence.js shows them, are the ones "How this works" and the README
    explain; the old wording, which claimed "about as good" for forecasts that may have done worse,
    is gone. The ratings and lines pool every area in the country, and the page says so."""
    conf = (ROOT / "site/js/confidence.js").read_text()
    html = " ".join((ROOT / "site/index.html").read_text().split())
    readme = " ".join((ROOT / "README.md").read_text().split())
    block = re.search(r"export const RATINGS = \{(.*?)\};", conf, re.DOTALL).group(1)
    ratings = dict(re.findall(r'(\w+): "([^"]+)"', block))
    assert set(ratings) == {"beats", "same", "waiting"}
    for text in ratings.values():
        assert f'"{text}"' in html and f'"{text}"' in readme
    for text in (html, readme, conf):
        assert "About as good as 'no change'" not in text and "Not enough checked forecasts yet" not in text
        assert "with 90% confidence" not in text and "monthly refits" not in text
    assert "across all areas in the country" in html and "across the country, against assuming no change" in html
    assert "across all areas in this country" in conf


def test_the_sorted_column_and_the_wide_tables_are_announced_and_reachable():
    """axe on main: aria-sort sat on the sort buttons, where it isn't allowed (it belongs on the
    column header), and the tables that scroll sideways on a phone couldn't be reached from the
    keyboard. Every scroller is in index.html, focusable, a region named by a heading on the page."""
    html = (ROOT / "site/index.html").read_text()
    app = (ROOT / "site/js/app.js").read_text()
    css = (ROOT / "site/styles.css").read_text()
    assert not re.search(r"<button[^>]*aria-sort", html)
    assert '<th scope="col" aria-sort="descending"><button type="button" data-sort="index">Level now</button></th>' in html
    assert 'th.setAttribute("aria-sort", dir < 0 ? "descending" : "ascending");' in app
    assert 'th.removeAttribute("aria-sort");' in app
    assert not re.search(r'\bb\.(set|remove)Attribute\("aria-sort"', app)
    assert '.areas th[aria-sort] button::after' in css and '.areas th[aria-sort="ascending"] button::after' in css
    assert "button[aria-sort" not in css

    assert "table-scroll" not in app  # none made in JS, so this sees them all
    tags = re.findall(r'<div class="table-scroll"[^>]*>', html)
    assert len(tags) == len(re.findall(r"<table\b", html)) == 5
    # A scroller labelled by its card's own heading is a group: a region would be a second landmark
    # with the card's name (axe best-practice landmark-unique).
    card_labels = set(re.findall(r'<section[^>]*aria-labelledby="([^"]+)"', html))
    for tag in tags:
        label = re.search(r'aria-labelledby="([^"]+)"', tag).group(1)
        role = "group" if label in card_labels else "region"
        assert 'tabindex="0"' in tag and f'role="{role}"' in tag, tag
        assert re.search(rf'<h[1-6][^>]*\bid="{label}"', html), f"{tag}: no heading with id {label}"
    # The live table's scroller is hidden with its table, so an empty one is never a tab stop.
    assert re.search(r'<div class="table-scroll"[^>]*aria-labelledby="live-heading" hidden>', html)
    assert app.count("table.hidden = scroller.hidden = ") == 2


def test_a_level_always_comes_with_its_name():
    """The level colours carry no meaning on their own: a chip shows the level's name, the key and
    the chart's band labels put the name next to the swatch, the probability bar names every level
    to screen readers and on hover, and the areas line counts each level in words."""
    app = (ROOT / "site/js/app.js").read_text()
    chart = (ROOT / "site/js/chart.js").read_text()
    assert 'h("span", { class: "chip", dataset: { level: known ? levelId : "none" } }, text ?? known ?? "No data")' in app
    assert 'h("span", { class: "swatch", style: { background: `var(--lvl-${k + 1})` } }), own(state.labels, id))' in app
    assert '{ class: "prob-bar", role: "img", "aria-label": LEVEL_IDS.map((id, i) => `${own(state.labels, id)} ${formatPct(probs[i])}`).join(", ") }' in app
    assert 'title: `${own(state.labels, id)}: ${formatPct(probs[i])}`' in app
    assert '`${counts[i]} ${own(state.labels, id).toLowerCase()}`' in app
    assert "t.textContent = opts.labels[id];" in chart
