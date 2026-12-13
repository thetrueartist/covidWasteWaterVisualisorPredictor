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
