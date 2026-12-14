"""End-to-end build with synthetic sources, no network."""

import json

import numpy as np
import pandas as pd
import pytest

from tests.conftest import wave_series
from wastewater.build import build, noise_by_level, series_noise, site_noise_ratios
from wastewater.model import HORIZONS
from wastewater.preprocess import prepare
from wastewater.sources.base import RawSeries, Signal, Source, SourceInfo


def make_source(sid: str, hemisphere: str, stale_region: bool = False, flu: bool = False):
    signals = {"covid": Signal("Test metric", "gc/L", "Test notes")}
    if flu:
        signals["flu"] = Signal("Flu tests", "% positive", "Lab data", kind="lab tests")

    class Fake(Source):
        info = SourceInfo(
            id=sid, name=sid.title(), flag="🏳️", hemisphere=hemisphere, publisher="Test lab",
            url="https://example.org", license="CC0", signals=signals,
        )

        def fetch(self, fetcher):
            series = [RawSeries(sid, sid.title(), "national", sid.title(), wave_series(seed=1, noise=0.05))]
            for i in range(3):
                series.append(RawSeries(f"r{i}", f"Region {i}", "region", "Regions", wave_series(seed=i + 2, phase=i / 3)))
            if stale_region:
                old = wave_series(weeks=100, seed=9)
                series.append(RawSeries("old", "Old site", "site", "Sites", old))
            if flu:
                series.append(RawSeries(sid, sid.title(), "national", sid.title(), wave_series(seed=5, phase=2), pathogen="flu", unit="% positive"))
                series.append(RawSeries("r0", "Region 0", "region", "Regions", wave_series(seed=6, phase=2.1), pathogen="flu"))
            # A virus the source doesn't declare is ignored rather than published unlabelled.
            series.append(RawSeries(sid, sid.title(), "national", sid.title(), wave_series(seed=7), pathogen="rsv"))
            return series

    return Fake()


class Broken(Source):
    info = SourceInfo(id="broken", name="Broken", flag="", hemisphere="N", publisher="", url="", license="")

    def fetch(self, fetcher):
        raise RuntimeError("portal down")


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    out = tmp_path_factory.mktemp("data")
    sources = [make_source("alpha", "N", stale_region=True, flu=True), make_source("beta", "S"), Broken()]
    index = build(out_dir=out, sources=sources, holdout_weeks=30, max_iter=15)
    return out, index


def test_index(built):
    out, index = built
    on_disk = json.loads((out / "index.json").read_text())
    assert on_disk == index
    assert [c["id"] for c in index["countries"]] == ["alpha", "beta"]
    # The public JSON names the failure type only, never the message text.
    assert index["errors"] == [{"country": "broken", "error": "couldn't load the data (RuntimeError)"}]
    assert [v["id"] for v in index["viruses"]] == ["covid", "flu"]  # rsv was never declared
    assert set(index["models"]) == {"covid", "flu"}
    for model in index["models"].values():
        assert len(model["by_horizon"]) == len(HORIZONS)
        assert model["design"] and model["features"]
        # The back-test table is scored with settings chosen on the year before the hold-out.
        assert model["out_of_sample_choices"]["chosen_on"][1] == model["holdout_start"]
        for m in model["by_horizon"]:
            assert m["out_of_sample"] is True and m["scored_with"]
            assert 0 <= m["coverage_50"] <= 1 and 0 <= m["coverage_90"] <= 1
    assert index["default_country"] == "alpha"  # scotland isn't in this build
    alpha, beta = index["countries"]
    assert set(alpha["viruses"]) == {"covid", "flu"} and set(beta["viruses"]) == {"covid"}
    assert alpha["viruses"]["flu"]["signal"]["kind"] == "lab tests"
    assert alpha["viruses"]["covid"]["file"] == "alpha-covid.json"
    # How noisy each kind of area is; with only two countries there's no "other countries" to compare with.
    for c in index["countries"]:
        for meta in c["viruses"].values():
            noise = meta["noise"]
            assert noise["window_weeks"] == 104 and noise["site_ratio"] is None
            assert set(noise["levels"]) <= {"national", "region"}  # the stale site isn't shown, so isn't measured
            assert all(v["median"] > 0 and v["series"] >= 1 for v in noise["levels"].values())


def test_country_file(built):
    out, index = built
    data = json.loads((out / "alpha-covid.json").read_text())
    assert data["virus"] == "covid"
    ids = [r["id"] for r in data["regions"]]
    assert ids[0] == "alpha"  # national first
    assert "old" not in ids  # stopped reporting long ago
    region = data["regions"][1]
    n = len(region["smooth"])
    assert len(region["raw"]) == n and len(region["index"]) == n
    expected_last = pd.Timestamp(region["start"]) + pd.Timedelta(weeks=n - 1)
    assert region["latest"]["date"] == expected_last.date().isoformat()
    assert len(region["thresholds"]) == 4
    assert region["thresholds"] == sorted(region["thresholds"])
    fc = region["forecast"]
    assert [f["h"] for f in fc] == list(HORIZONS)
    for f in fc:
        assert f["q"] == sorted(f["q"])
        assert sum(f["probs"]) == pytest.approx(1, abs=0.01)
        assert 0 <= f["p_lower"] <= 1
        assert f["method"] in ("model", "no_change")


def test_flu_file_keeps_ids_and_units(built):
    out, _ = built
    flu = json.loads((out / "alpha-flu.json").read_text())
    ids = {r["id"]: r for r in flu["regions"]}
    assert set(ids) == {"alpha", "r0"}  # same ids as the COVID areas, so the site can match them
    assert ids["alpha"]["unit"] == "% positive"
    assert ids["r0"]["unit"] is None  # falls back to the signal's unit
    assert not (out / "alpha-rsv.json").exists()


class Poisoned(Source):
    """Hostile or glitchy upstream data: none of it may leak into other countries."""

    info = SourceInfo(
        id="poisoned", name="Poisoned", flag="", hemisphere="N", publisher="", url="", license="",
        signals={"covid": Signal("Test metric", "gc/L")},
    )

    def fetch(self, fetcher):
        nat = wave_series(seed=11).astype(object)
        nat.iloc[-3] = float("inf")
        nat.iloc[-4] = "n/a"
        nat.iloc[-5] = -50
        nat[pd.Timestamp("2099-12-27")] = 1e6  # a typo'd year
        nat[pd.Timestamp("1999-01-03")] = 1e6
        region = RawSeries("r0", "Region 0", "region", "Regions", wave_series(seed=12), population="lots")
        return [RawSeries("poisoned", "Poisoned", "national", "Poisoned", nat), region]


def test_bad_upstream_values_stay_contained(tmp_path):
    index = build(out_dir=tmp_path, sources=[make_source("alpha", "N"), Poisoned()], holdout_weeks=30, max_iter=15)
    assert [c["id"] for c in index["countries"]] == ["alpha", "poisoned"]
    assert index["errors"] == []
    model = index["models"]["covid"]
    assert len(model["by_horizon"]) == len(HORIZONS)
    assert model["holdout_start"] < "2025-01-01"  # not pushed out by the 2099 row
    data = json.loads((tmp_path / "poisoned-covid.json").read_text())
    nat = data["regions"][0]
    assert nat["latest"]["date"] < "2030-01-01" and nat["start"] > "2000-01-01"
    assert all(v is None or 0 <= v < 1e5 for v in nat["raw"])


class FromPortal(Source):
    info = SourceInfo(
        id="portal", name="Portal", flag="", hemisphere="N", publisher="", url="", license="",
        signals={"covid": Signal("Test metric", "gc/L")},
    )
    URL = "https://data.rivm.nl/test.json"

    def fetch(self, fetcher):
        values = json.loads(fetcher.get_text(self.URL))  # raises on an HTML error page
        s = pd.Series(values, index=pd.date_range("2021-01-03", periods=len(values), freq="W-SUN"))
        return [RawSeries("portal", "Portal", "national", "Portal", s)]


def test_a_garbage_download_falls_back_to_the_last_good_copy(tmp_path, monkeypatch):
    from wastewater.build import collect
    from wastewater.http import Fetcher

    class Resp:
        def __init__(self, body):
            self.body, self.url, self.status_code, self.is_redirect, self.headers = body, FromPortal.URL, 200, False, {}

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def raise_for_status(self):
            pass

        def iter_content(self, chunk_size):
            yield self.body

    good = json.dumps(list(wave_series(seed=3).round(3))).encode()
    for body in (good, b"<html>Down for maintenance</html>"):
        fetcher = Fetcher(cache_dir=tmp_path / "cache", max_age_hours=0, retries=1)
        monkeypatch.setattr(fetcher._session, "get", lambda url, body=body, **kw: Resp(body))
        prepared, errors = collect([FromPortal()], fetcher)
        assert errors == [] and len(prepared) == 1  # second time round: served from the last good copy
    # and the good copy is still there for next time
    assert len(list((tmp_path / "cache").iterdir())) == 1


def test_only_one_build_at_a_time(tmp_path):
    from wastewater.cli import only_one_build

    with only_one_build(tmp_path) as first:
        with only_one_build(tmp_path) as second:
            assert first and not second
    with only_one_build(tmp_path) as again:
        assert again


class HugeDuplicates(Source):
    """Two huge readings for the same week would average to infinity if checked too early."""

    info = SourceInfo(
        id="huge", name="Huge", flag="", hemisphere="N", publisher="", url="", license="",
        signals={"covid": Signal("Test metric", "gc/L"), "rsv": Signal("RSV", "gc/L")},
    )

    def fetch(self, fetcher):
        rsv = wave_series(seed=21).astype(float)
        week = rsv.index[-10]
        bad = pd.concat([rsv, pd.Series([1e308, 1e308], index=[week, week])])
        return [
            RawSeries("huge", "Huge", "national", "Huge", wave_series(seed=20)),
            RawSeries("huge", "Huge", "national", "Huge", bad, pathogen="rsv"),
            RawSeries("tiny", "Tiny", "region", "Regions", pd.Series(1e-320, index=rsv.index), pathogen="rsv"),
        ]


def test_huge_or_tiny_values_cannot_break_models_or_json(tmp_path):
    index = build(out_dir=tmp_path, sources=[make_source("alpha", "N"), HugeDuplicates()], holdout_weeks=30, max_iter=15)
    assert set(index["models"]) == {"covid", "rsv"}  # neither model was knocked out
    assert index["errors"] == []
    for f in tmp_path.glob("*.json"):
        json.loads(f.read_text(), parse_constant=lambda c: pytest.fail(f"{f.name} contains {c}"))


class DuplicateIds(Source):
    info = SourceInfo(
        id="dupes", name="Dupes", flag="", hemisphere="N", publisher="", url="", license="",
        signals={"covid": Signal("Test metric", "gc/L")},
    )

    def fetch(self, fetcher):
        return [
            RawSeries("dupes", "Dupes", "national", "Dupes", wave_series(seed=30)),
            RawSeries("a", "A", "region", "Regions", wave_series(seed=31, scale=10)),
            RawSeries("a", "A again", "region", "Regions", wave_series(seed=32, scale=1000)),
            RawSeries("a-2", "A two", "region", "Regions", wave_series(seed=33, scale=100000)),
        ]


def test_duplicate_ids_get_unique_ids_and_their_own_forecasts(tmp_path):
    build(out_dir=tmp_path, sources=[make_source("alpha", "N"), DuplicateIds()], holdout_weeks=30, max_iter=15)
    regions = {r["id"]: r for r in json.loads((tmp_path / "dupes-covid.json").read_text())["regions"]}
    assert set(regions) == {"dupes", "a", "a-2", "a-2-2"}
    for r in regions.values():  # each forecast sits on its own series' scale
        last = [v for v in r["smooth"] if v is not None][-1]
        assert r["forecast"][0]["q"][2] == pytest.approx(last, rel=3)


class OneVirusBroken(Source):
    info = SourceInfo(
        id="split", name="Split", flag="", hemisphere="N", publisher="", url="", license="",
        signals={"covid": Signal("Test metric", "gc/L"), "flu": Signal("Flu", "%", kind="lab tests")},
    )

    def parts(self):
        def flu(fetcher):
            raise KeyError("PositivityPercentage")  # the lab file changed format

        return [(("covid",), self.fetch), (("flu",), flu)]

    def fetch(self, fetcher):
        return [RawSeries("split", "Split", "national", "Split", wave_series(seed=40))]


def test_one_broken_virus_file_leaves_the_other_viruses(tmp_path):
    index = build(out_dir=tmp_path, sources=[make_source("alpha", "N"), OneVirusBroken()], holdout_weeks=30, max_iter=15)
    split = next(c for c in index["countries"] if c["id"] == "split")
    assert set(split["viruses"]) == {"covid"}
    assert index["errors"] == [{"country": "split", "virus": "flu", "error": "couldn't load the data (KeyError)"}]


def test_a_failing_back_test_table_never_costs_the_live_forecasts(tmp_path, monkeypatch):
    """The year-before fit only scores the back-test table, so the virus is still published if it fails."""
    import wastewater.model

    sources = [make_source("alpha", "N")]
    plain = build(out_dir=tmp_path / "plain", sources=sources, holdout_weeks=30, max_iter=15)

    def boom(*args, **kwargs):
        raise ValueError("no luck")

    monkeypatch.setattr(wastewater.model, "_choices_before", boom)
    index = build(out_dir=tmp_path / "failed", sources=sources, holdout_weeks=30, max_iter=15)
    assert index["errors"] == [] and "covid" in index["models"]
    covid, before = index["models"]["covid"], plain["models"]["covid"]
    assert covid["fallback"] == before["fallback"] and covid["by_country"] == before["by_country"]
    assert covid["out_of_sample_choices"] is None
    for m, m_before in zip(covid["by_horizon"], before["by_horizon"]):
        assert m["out_of_sample"] is False
        assert (m["calibration_50"], m["calibration_90"]) == (m_before["calibration_50"], m_before["calibration_90"])
    forecasts = {name: json.loads((tmp_path / name / "alpha-covid.json").read_text())["regions"] for name in ("plain", "failed")}
    assert forecasts["failed"] == forecasts["plain"]


def test_scotland_falls_back_per_virus_when_download_links_change(tmp_path, monkeypatch):
    """PHS renames its files every week. A broken new lab file must fall back to the
    last good one, and the wastewater data must still update."""
    from wastewater.build import collect
    from wastewater.http import Fetcher
    from wastewater.sources import scotland as sc

    weeks = pd.date_range("2025-01-05", periods=30, freq="W-SUN")
    ymd = [d.strftime("%Y%m%d") for d in weeks]
    files = {
        "national": "SevenDayEnding,WastewaterRNA\n" + "".join(f"{d},{10 + i % 7}\n" for i, d in enumerate(ymd)),
        "health_board": "WeekEnding,HBName,HBcode,Average(Mgc)\n" + "".join(f"{d},Board,S08000031,{5 + i % 5}\n" for i, d in enumerate(ymd)),
        "council_area": "WeekEnding,LAName,LAcode,Average(Mgc)\n" + "".join(f"{d},Area,S12000049,{5 + i % 4}\n" for i, d in enumerate(ymd)),
        "treatment_works": "WeekEnding,WastewaterTreatmentWork,Average(Mgc)\n" + "".join(f"{d},Works,{5 + i % 3}\n" for i, d in enumerate(ymd)),
        "positivity": "WeekEnding,Pathogen,PositivityPercentage\n"
        + "".join(f"{d},{p},{2 + i % 6}\n" for i, d in enumerate(ymd) for p in ("Influenza (All)", "RSV")),
        "cases_by_board": "WeekEnding,HBcode,HBName,Pathogen,RateCasesPerWeek,Population\n"
        + "".join(f"{d},S08000031,Board,{p},{3 + i % 5},1000000\n" for i, d in enumerate(ymd) for p in ("Influenza (All)", "RSV")),
    }
    rid_to_key = {rid: key for key, rid in sc.RESOURCES.items()}
    state = {"week": 1, "broken": None}

    class Resp:
        def __init__(self, url, body):
            self.url, self.body, self.status_code, self.is_redirect, self.headers = url, body, 200, False, {}

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def raise_for_status(self):
            pass

        def iter_content(self, chunk_size):
            yield self.body

    def get(url, params=None, **kw):
        if url == sc.CKAN_API:
            resources = [{"id": rid, "url": f"https://www.opendata.nhs.scot/dl/week{state['week']}/{rid}.csv"} for rid in sc.RESOURCES.values()]
            return Resp(url, json.dumps({"result": {"resources": resources}}).encode())
        rid = url.rsplit("/", 1)[1].removesuffix(".csv")
        key = rid_to_key[rid]
        body = b"<html>Service unavailable</html>" if key == state["broken"] else files[key].encode()
        return Resp(url, body)

    def run():
        fetcher = Fetcher(cache_dir=tmp_path / "cache", max_age_hours=0, retries=1)
        monkeypatch.setattr(fetcher._session, "get", get)
        prepared, errors = collect([sc.Scotland()], fetcher)
        return {p.pathogen for p in prepared}, errors

    assert run() == ({"covid", "flu", "rsv"}, [])
    state.update(week=2, broken="positivity")  # new links, and the new lab file is junk
    assert run() == ({"covid", "flu", "rsv"}, [])
    state.update(week=3, broken="national")  # new links again, now the wastewater file is junk
    assert run() == ({"covid", "flu", "rsv"}, [])


# ---------- how noisy each kind of area's readings are ----------
def test_noise_is_the_scatter_of_measured_weeks_around_the_smoothed_level():
    values = wave_series(weeks=160, noise=0.3, seed=4)
    values = values.drop(values.index[[100, 120, 121, 140]])  # gaps, filled in between measurements
    p = prepare(RawSeries("s", "S", "site", "Sites", values), "x", "N")
    until = p.last_date
    window = slice(until - pd.Timedelta(weeks=103), until)
    measured = p.weekly.loc[window].notna()
    assert (~measured).sum() == 4 and p.y.loc[window].notna().all()
    want = np.std((p.y - p.ys).loc[window][measured].to_numpy(), ddof=1)
    assert series_noise(p, until) == pytest.approx(want)
    with_filled = np.std((p.y - p.ys).loc[window].to_numpy(), ddof=1)
    assert series_noise(p, until) != pytest.approx(with_filled)
    # too few measured weeks in the last two years
    short = prepare(RawSeries("t", "T", "site", "Sites", wave_series(weeks=25)), "x", "N")
    assert series_noise(short, short.last_date) is None
    # on slow waves (little smoothing lag), noisier readings measure as more noise
    calm, rough = (prepare(RawSeries("c", "C", "site", "Sites", wave_series(weeks=160, period=200, noise=n, seed=4)), "x", "N")
                   for n in (0.05, 0.3))
    assert series_noise(calm, calm.last_date) < series_noise(rough, rough.last_date) / 3


def test_noise_by_level_takes_the_median_of_each_kind_of_area():
    def series(level, noise, seed):
        return prepare(RawSeries(f"{level}{seed}", "A", level, "G", wave_series(weeks=160, noise=noise, seed=seed)), "x", "N")

    ps = [series("site", n, i) for i, n in enumerate((0.1, 0.2, 0.4))] + [series("national", 0.05, 9)]
    until = max(p.last_date for p in ps)
    got = noise_by_level(ps, until)
    assert set(got) == {"site", "national"}
    assert got["site"]["series"] == 3 and got["national"]["series"] == 1
    assert got["site"]["median"] == pytest.approx(series_noise(ps[1], until), rel=1e-3)


def test_site_noise_is_compared_with_the_median_of_the_other_countries():
    levels = {
        "a": {"site": {"median": 0.6, "series": 9}, "national": {"median": 0.2, "series": 1}},
        "b": {"site": {"median": 0.3, "series": 4}},
        "c": {"site": {"median": 0.2, "series": 2}},
        "d": {"region": {"median": 0.3, "series": 5}},
    }
    got = site_noise_ratios(levels)
    assert got["a"] == {"site_ratio": 2.4, "site_others_median": 0.25, "site_others_countries": 2}
    assert got["b"]["site_ratio"] == 0.75 and got["c"]["site_ratio"] == 0.444  # 3 significant figures
    assert got["d"] == {"site_ratio": None, "site_others_median": None, "site_others_countries": 0}  # no single sites
    two = site_noise_ratios({k: levels[k] for k in ("a", "b")})
    assert two["a"]["site_ratio"] is None  # needs at least two other countries
