from dataclasses import replace

import numpy as np
import pandas as pd
import pytest
from sklearn.ensemble import HistGradientBoostingRegressor

import wastewater.model as model_module
from wastewater.model import (
    CANDIDATES,
    HORIZONS,
    MODEL_SPECS,
    QUANTILES,
    Dataset,
    Forecaster,
    _choose,
    _coverage,
    _test_rows,
    _train_mask,
    apply_calibration,
    apply_fallback,
    compare,
    evaluate,
    recency_weights,
    site_sample,
)
from wastewater.preprocess import prepare

FAST = replace(CANDIDATES["trend"], max_iter=20)


def _prepared(pathogen: str, offset: float = 0):
    from tests.conftest import wave_series
    from wastewater.sources.base import RawSeries

    out = []
    for c, country in enumerate(["north", "south"]):
        hemi = "N" if c == 0 else "S"
        nat = RawSeries("nat", "Nat", "national", "Nat", wave_series(phase=c + offset, seed=c, noise=0.05), pathogen=pathogen)
        out.append(prepare(nat, country, hemi))
        for i in range(4):
            raw = RawSeries(
                f"r{i}", f"R{i}", "region", "Regions",
                wave_series(phase=c + 0.1 * i + offset, seed=10 * c + i), pathogen=pathogen,
            )
            out.append(prepare(raw, country, hemi))
        site = RawSeries("s0", "S0", "site", "Sites", wave_series(phase=c + offset, seed=99 + c), pathogen=pathogen)
        out.append(prepare(site, country, hemi))
    return out


@pytest.fixture(scope="module")
def dataset():
    return Dataset.from_prepared(_prepared("covid"))


@pytest.fixture(scope="module")
def multi():
    return Dataset.from_prepared(_prepared("covid") + _prepared("flu", offset=1.5))


def test_dataset_has_shared_features(dataset):
    df = dataset.frame
    nat = df[(df.key == "north/covid/nat")].set_index("date")["d2"]
    reg = df[(df.key == "north/covid/r1")].set_index("date")["nat_d2"]
    common = nat.index.intersection(reg.index)
    np.testing.assert_allclose(nat.loc[common].to_numpy(), reg.loc[common].to_numpy())
    assert df["cons_d1"].notna().any()


def test_shared_features_never_mix_viruses(multi):
    df = multi.frame
    flu_nat = df[df.key == "north/flu/nat"].set_index("date")["d2"]
    covid_reg = df[df.key == "north/covid/r1"].set_index("date")["nat_d2"]
    common = flu_nat.index.intersection(covid_reg.index)
    assert not np.allclose(flu_nat.loc[common].to_numpy(), covid_reg.loc[common].to_numpy())


def test_forecaster_predicts_sorted_quantiles(dataset):
    model = Forecaster("covid", FAST).fit(dataset)
    rows = dataset.frame[dataset.usable()].tail(5)
    pred = model.predict(rows)
    assert pred.shape == (5, len(HORIZONS), len(QUANTILES))
    assert (np.diff(pred, axis=2) >= 0).all()


def test_each_virus_trains_only_on_itself_unless_pooled(multi):
    df = multi.frame
    own = _train_mask(multi, "flu", CANDIDATES["trend+season+level"], None, 2)
    assert set(df.loc[own, "pathogen"]) == {"flu"}
    pooled = _train_mask(multi, "flu", CANDIDATES["trend, all viruses"], None, 2)
    assert set(df.loc[pooled, "pathogen"]) == {"covid", "flu"}
    assert "virus_code" in CANDIDATES["trend, all viruses"].columns()
    assert "virus_code" not in CANDIDATES["trend"].columns()
    # Each virus still has its own model; COVID's also learns from the others.
    assert MODEL_SPECS["covid"].pool_viruses and not MODEL_SPECS["flu"].pool_viruses


def test_site_sample_does_not_depend_on_other_viruses(dataset, multi):
    alone = dataset.frame
    together = multi.frame[multi.frame.pathogen == "covid"]
    a = dict(zip(zip(alone.key, alone.date), site_sample(alone)))
    b = dict(zip(zip(together.key, together.date), site_sample(together)))
    assert a == b
    sites = (alone.level_name == "site").to_numpy()
    assert 0.2 < site_sample(alone)[sites].mean() < 0.5
    assert site_sample(alone)[~sites].all()


def test_regular_waves_are_forecast_better_than_no_change(dataset):
    metrics, settings = evaluate(dataset, "covid", replace(FAST, max_iter=60), holdout_weeks=40)
    by_h = {m["horizon_weeks"]: m for m in metrics["by_horizon"]}
    assert by_h[2]["skill_vs_no_change"] > 0.2
    assert set(settings.calibration) == set(HORIZONS)
    for k50, k90 in settings.calibration.values():
        assert 0.5 <= k50 <= 4 and 0.5 <= k90 <= 4


def test_training_respects_the_cutoff(dataset):
    cutoff = dataset.frame["date"].max() - np.timedelta64(30, "W")
    early = Forecaster("covid", replace(FAST, max_iter=5)).fit(dataset, until=cutoff)
    full = Forecaster("covid", replace(FAST, max_iter=5)).fit(dataset)
    # 30 weeks fewer of every non-site series are available before the cutoff
    assert full.n_train_rows - early.n_train_rows >= 30 * 10


def test_compare_scores_every_candidate_on_every_fold(multi):
    few = {name: replace(CANDIDATES[name], max_iter=10) for name in ("trend", "trend+season", "trend, all viruses")}
    rows = compare(multi, "flu", few, folds=2, fold_weeks=40)
    assert {(r["candidate"], r["fold"]) for r in rows} == {(n, k) for n in few for k in (0, 1)}
    for r in rows:
        assert all(f"h{h}" in r for h in HORIZONS)
        assert set(r["by_country"]) == {"north", "south"}
    fold0, fold1 = (next(r for r in rows if r["fold"] == k) for k in (0, 1))
    assert fold1["end"] == fold0["start"]  # consecutive, non-overlapping held-out years


def test_fallback_recentres_on_no_change():
    pred = np.tile(np.array([0.1, 0.2, 0.3, 0.4, 0.5]), (2, len(HORIZONS), 1))
    out = apply_fallback(pred, np.array(["a", "b"]), {"a": [1, 2]})
    np.testing.assert_allclose(out[0, 0], [-0.2, -0.1, 0.0, 0.1, 0.2])
    np.testing.assert_allclose(out[0, 2], pred[0, 2])  # horizon 3 untouched
    np.testing.assert_allclose(out[1], pred[1])  # other country untouched


def test_calibration_scales_spread_around_median():
    pred = np.tile(np.array([-2.0, -1.0, 0.0, 1.0, 2.0]), (1, len(HORIZONS), 1))
    out = apply_calibration(pred, {h: (1.5, 2.0) for h in HORIZONS})
    np.testing.assert_allclose(out[0, 0], [-4.0, -1.5, 0.0, 1.5, 4.0])
    # widening the 50% range past the 90% range must not leave crossed quantiles
    crossed = apply_calibration(pred, {h: (3.0, 0.5) for h in HORIZONS})
    assert (np.diff(crossed, axis=2) >= 0).all()


def test_weighted_interval_score_matches_hand_worked_values():
    from wastewater.model import _wis

    q = np.array([[-2.0, -1.0, 0.0, 1.0, 2.0]] * 2)
    # inside both ranges: 0.5*0 + 0.25*2 + 0.05*4 = 0.7, divided by 2.5
    # above both: 0.5*3 + 0.25*(2 + 4*2) + 0.05*(4 + 20*1) = 5.2, divided by 2.5
    np.testing.assert_allclose(_wis(q, np.array([0.0, 3.0])), [0.28, 2.08])


def test_back_test_reports_fairer_comparisons(dataset):
    metrics, _ = evaluate(dataset, "covid", replace(FAST, max_iter=30), holdout_weeks=40)
    for m in metrics["by_horizon"]:
        assert 0 <= m["share_starting_very_low"] <= 1
        assert m["relative_wis"] is None or m["relative_wis"] > 0
        assert np.isfinite(m["bias_log"])


# ---------- recency weighting ----------
def test_recency_weights_halve_every_half_life():
    ref = pd.Timestamp("2026-06-07")
    dates = pd.Series(pd.to_datetime(["2026-06-07", "2025-12-07", "2025-06-08", "2026-05-31"]))
    w = recency_weights(dates, ref, 26)
    np.testing.assert_allclose(w, [1.0, 0.5, 0.25, 0.5 ** (1 / 26)])


def test_no_virus_weights_recent_weeks():
    """Recency weighting was tested and not shipped (see the note above MODEL_SPECS): every virus
    keeps exactly the design it had, and only a custom spec, as in the tests below, uses it."""
    tuned = {"max_iter": 200, "learning_rate": 0.05}
    assert MODEL_SPECS == {
        "covid": replace(CANDIDATES["trend+level, all viruses"], **tuned),
        "flu": replace(CANDIDATES["trend+season+level"], **tuned),
        "rsv": replace(CANDIDATES["trend+level"], **tuned),
    }
    assert all(spec.half_life_weeks is None for spec in MODEL_SPECS.values())
    assert all(spec.half_life_weeks is None for spec in CANDIDATES.values())


@pytest.fixture
def fit_calls(monkeypatch):
    """Every call to a boosting model's fit: the training rows' index and the keyword arguments."""
    calls = []
    original = HistGradientBoostingRegressor.fit

    def recording_fit(self, X, y, **kwargs):
        calls.append({"index": X.index, "kwargs": kwargs})
        return original(self, X, y, **kwargs)

    monkeypatch.setattr(HistGradientBoostingRegressor, "fit", recording_fit)
    return calls


# Weighted fits spend about a second each finding weighted bin edges, even on tiny data,
# so these tests fit the median only.
def test_without_a_half_life_fitting_is_unweighted(dataset, fit_calls):
    Forecaster("covid", replace(FAST, max_iter=2)).fit(dataset)
    assert len(fit_calls) == len(HORIZONS) * len(QUANTILES)
    assert all(call["kwargs"] == {} for call in fit_calls)  # the same call as before weighting existed


def test_weights_decay_from_the_training_cut_off(dataset, fit_calls):
    df = dataset.frame
    cutoff = df["date"].max() - pd.Timedelta(weeks=30)
    Forecaster("covid", replace(FAST, max_iter=2, half_life_weeks=26), quantiles=(0.5,)).fit(dataset, until=cutoff)
    assert len(fit_calls) == len(HORIZONS)
    for h, call in zip(HORIZONS, fit_calls):
        dates = df.loc[call["index"], "date"]
        weight = call["kwargs"]["sample_weight"]
        np.testing.assert_allclose(weight, 0.5 ** ((cutoff - dates).dt.days.to_numpy() / 7 / 26))
        # The newest row's target is the cut-off week itself, so it is h weeks old; nothing is normalised.
        assert weight.max() == pytest.approx(0.5 ** (h / 26))
        assert weight.min() < 0.5


def test_weights_count_from_the_newest_week_without_a_cut_off(dataset, fit_calls):
    df = dataset.frame
    Forecaster("covid", replace(FAST, max_iter=2, half_life_weeks=10), quantiles=(0.5,)).fit(dataset)
    newest = df["date"].max()
    assert len(fit_calls) == len(HORIZONS)
    for call in fit_calls:
        dates = df.loc[call["index"], "date"]
        np.testing.assert_allclose(call["kwargs"]["sample_weight"], 0.5 ** ((newest - dates).dt.days.to_numpy() / 7 / 10))


def test_recency_weighting_changes_the_forecast(dataset):
    rows = dataset.frame[dataset.usable()].tail(20)
    median = {"quantiles": (0.5,)}
    plain = Forecaster("covid", replace(FAST, max_iter=30), **median).fit(dataset).predict_raw(rows)
    again = Forecaster("covid", replace(FAST, max_iter=30), **median).fit(dataset).predict_raw(rows)
    weighted = Forecaster("covid", replace(FAST, max_iter=30, half_life_weeks=26), **median).fit(dataset).predict_raw(rows)
    np.testing.assert_array_equal(plain, again)  # unweighted fits are reproducible to the bit
    assert weighted.shape == plain.shape and np.isfinite(weighted).all()
    assert not np.array_equal(weighted, plain)


# ---------- the back-test table is scored with choices made a year earlier ----------
SMALL = replace(FAST, max_iter=30)


@pytest.fixture(scope="module")
def evaluated(dataset):
    return evaluate(dataset, "covid", SMALL, holdout_weeks=40)


def test_back_test_table_is_scored_with_choices_from_the_year_before(dataset, evaluated):
    metrics, _ = evaluated
    cutoff = dataset.latest("covid") - pd.Timedelta(weeks=40)
    start = cutoff - pd.Timedelta(weeks=40)
    chosen = metrics["out_of_sample_choices"]
    assert chosen["chosen_on"] == [start.date().isoformat(), cutoff.date().isoformat()]

    # The same choices, made by hand: a model trained up to the start of the year before the
    # hold-out, scored on that year only, then production's rule.
    earlier = Forecaster("covid", SMALL).fit(dataset, until=start)
    assert chosen["train_rows"] == earlier.n_train_rows
    for i, h in enumerate(HORIZONS):
        rows = _test_rows(dataset, "covid", start, cutoff, h)
        assert (rows["date"] + pd.Timedelta(weeks=h) <= cutoff).all()  # nothing from the hold-out
        skills, k50, k90 = _choose(earlier.predict_raw(rows)[:, i, :], rows[f"target_h{h}"].to_numpy(),
                                   rows["country"].to_numpy())
        assert chosen["calibration"][str(h)] == [k50, k90]
        assert sorted(c for c, hs in chosen["fallback"].items() if h in hs) == sorted(
            c for c, skill in skills.items() if skill <= 0)

    for m in metrics["by_horizon"]:
        assert m["out_of_sample"] is True
        assert start.date().isoformat() in m["scored_with"] and cutoff.date().isoformat() in m["scored_with"]
        assert 0 <= m["coverage_50"] <= 1 and 0 <= m["coverage_90"] <= 1


def test_back_test_coverage_uses_the_earlier_range_widths(dataset, evaluated):
    metrics, _ = evaluated
    cutoff = dataset.latest("covid") - pd.Timedelta(weeks=40)
    model = Forecaster("covid", SMALL).fit(dataset, until=cutoff)
    chosen = metrics["out_of_sample_choices"]
    lo90, lo50, _, hi50, hi90 = range(len(QUANTILES))
    for i, m in enumerate(metrics["by_horizon"]):
        h = m["horizon_weeks"]
        test = _test_rows(dataset, "covid", cutoff, None, h)
        raw = model.predict_raw(test)[:, i, :]
        fallback = [c for c, hs in chosen["fallback"].items() if h in hs]
        pred = model_module._with_fallback(raw, test["country"].to_numpy(), fallback)
        k50, k90 = chosen["calibration"][str(h)]
        actual = test[f"target_h{h}"].to_numpy()
        assert m["coverage_50"] == round(_coverage(pred, actual, lo50, hi50, k50), 3)
        assert m["coverage_90"] == round(_coverage(pred, actual, lo90, hi90, k90), 3)


def test_back_test_table_applies_the_fallback_chosen_the_year_before(dataset, monkeypatch):
    """The fixture's year before never picks "no change", so force it for one country at every
    horizon: the table must be scored with that choice, not the hold-out's own and not none."""
    real = model_module._choices_before

    def forced(*args, **kwargs):
        earlier = real(*args, **kwargs)
        assert earlier is not None
        for chosen in earlier["by_horizon"].values():
            chosen["fallback"] = ["north"]
        return earlier

    monkeypatch.setattr(model_module, "_choices_before", forced)
    metrics, settings = evaluate(dataset, "covid", SMALL, holdout_weeks=40)
    assert metrics["out_of_sample_choices"]["fallback"] == {"north": list(HORIZONS)}

    cutoff = dataset.latest("covid") - pd.Timedelta(weeks=40)
    model = Forecaster("covid", SMALL).fit(dataset, until=cutoff)
    mid = model_module.MID
    for m in metrics["by_horizon"]:
        h = m["horizon_weeks"]
        assert m["out_of_sample"] is True
        test = _test_rows(dataset, "covid", cutoff, None, h)
        raw = model.predict_raw(test)[:, HORIZONS.index(h), :]
        countries, actual = test["country"].to_numpy(), test[f"target_h{h}"].to_numpy()
        own = [c for c, hs in settings.fallback.items() if h in hs]
        final = {
            name: model_module._skill(np.abs(actual - model_module._with_fallback(raw, countries, fallback)[:, mid]),
                                      np.abs(actual))
            for name, fallback in (("year before", ["north"]), ("hold-out's own", own))
        }
        assert final["year before"] != final["hold-out's own"]  # else this horizon can't tell them apart
        assert m["skill_vs_no_change_final"] == final["year before"]


def test_live_choices_do_not_depend_on_the_back_test_table(dataset, evaluated, monkeypatch):
    """Fallback, calibration and by_country are still chosen on the hold-out, as before."""
    metrics, settings = evaluated
    monkeypatch.setattr(model_module, "_choices_before", lambda *a, **k: None)
    alone, alone_settings = evaluate(dataset, "covid", SMALL, holdout_weeks=40)
    assert settings.fallback == alone_settings.fallback
    assert settings.calibration == alone_settings.calibration
    assert metrics["fallback"] == alone["fallback"]
    assert metrics["by_country"] == alone["by_country"]
    for m, m_alone in zip(metrics["by_horizon"], alone["by_horizon"]):
        h = m["horizon_weeks"]
        assert [m["calibration_50"], m["calibration_90"]] == list(settings.calibration[h])
        assert m["skill_vs_no_change"] == m_alone["skill_vs_no_change"]  # the raw model is the same
        assert m_alone["out_of_sample"] is False and "this hold-out" in m_alone["scored_with"]

    # And the live choices are production's rule applied to the hold-out itself.
    cutoff = dataset.latest("covid") - pd.Timedelta(weeks=40)
    model = Forecaster("covid", SMALL).fit(dataset, until=cutoff)
    for i, h in enumerate(HORIZONS):
        test = _test_rows(dataset, "covid", cutoff, None, h)
        skills, k50, k90 = _choose(model.predict_raw(test)[:, i, :], test[f"target_h{h}"].to_numpy(),
                                   test["country"].to_numpy())
        assert settings.calibration[h] == (k50, k90)
        assert sorted(c for c, hs in settings.fallback.items() if h in hs) == sorted(
            c for c, skill in skills.items() if skill <= 0)


def test_evaluate_trains_nothing_past_each_models_cut_off(dataset, monkeypatch):
    seen = []
    original = Forecaster.fit

    def recording_fit(self, ds, until=None):
        seen.append(until)
        return original(self, ds, until=until)

    monkeypatch.setattr(Forecaster, "fit", recording_fit)
    evaluate(dataset, "covid", replace(FAST, max_iter=5), holdout_weeks=40)
    cutoff = dataset.latest("covid") - pd.Timedelta(weeks=40)
    assert seen == [cutoff, cutoff - pd.Timedelta(weeks=40)]


def test_a_failed_earlier_choice_leaves_the_live_settings_alone(dataset, evaluated, monkeypatch, caplog):
    """The year-before fit only feeds the back-test table, so its failing mustn't cost the live forecasts."""
    _, settings = evaluated

    def boom(*args, **kwargs):
        raise ValueError("no luck")

    monkeypatch.setattr(model_module, "_choices_before", boom)
    metrics, failed = evaluate(dataset, "covid", SMALL, holdout_weeks=40)
    assert failed.fallback == settings.fallback and failed.calibration == settings.calibration
    assert metrics["out_of_sample_choices"] is None
    for m in metrics["by_horizon"]:
        assert m["out_of_sample"] is False
        assert m["scored_with"] == "no-change fallback and range widths chosen on this hold-out (the earlier choice failed)"
        assert [m["calibration_50"], m["calibration_90"]] == list(settings.calibration[m["horizon_weeks"]])
    assert "couldn't choose the back-test table's settings" in caplog.text


def test_without_an_earlier_year_the_table_says_it_is_in_sample(dataset):
    # 80 weeks held out leaves no training data before the year preceding them.
    metrics, settings = evaluate(dataset, "covid", replace(FAST, max_iter=5), holdout_weeks=80)
    assert metrics["out_of_sample_choices"] is None
    for m in metrics["by_horizon"]:
        assert m["out_of_sample"] is False
        assert m["scored_with"].endswith("(too little earlier data)")
        assert [m["calibration_50"], m["calibration_90"]] == list(settings.calibration[m["horizon_weeks"]])


def test_back_test_rows_per_country_add_up_to_the_table(dataset, evaluated):
    """Each country's back-test, horizon by horizon: the same forecasts as the table, split up,
    plus the bias of those made while the area was rising (the site's own trend rule)."""
    metrics, _ = evaluated
    rows = metrics["by_country_horizon"]
    assert set(rows) == {"north", "south"}
    cutoff = dataset.latest("covid") - pd.Timedelta(weeks=40)
    model = Forecaster("covid", SMALL).fit(dataset, until=cutoff)
    chosen = metrics["out_of_sample_choices"]
    mid = model_module.MID
    for i, m in enumerate(metrics["by_horizon"]):
        h = m["horizon_weeks"]
        parts = {c: next(r for r in rows[c] if r["horizon_weeks"] == h) for c in rows}
        assert sum(p["n"] for p in parts.values()) == m["n"]
        for key in ("category_accuracy", "category_accuracy_no_change", "coverage_90", "bias_log"):
            pooled = sum(p["n"] * p[key] for p in parts.values()) / m["n"]
            assert pooled == pytest.approx(m[key], abs=2e-3), key
        test = _test_rows(dataset, "covid", cutoff, None, h)
        raw = model.predict_raw(test)[:, i, :]
        fallback = [c for c, hs in chosen["fallback"].items() if h in hs]
        pred = model_module._with_fallback(raw, test["country"].to_numpy(), fallback)
        actual = test[f"target_h{h}"].to_numpy()
        rising = (test["d2"] / 2 >= np.log(1.10)).to_numpy()
        for c, p in parts.items():
            assert p["out_of_sample"] is True
            here = (test["country"] == c).to_numpy()
            assert p["weeks"] == test.loc[here, "date"].nunique()
            r = p["rising"]
            sel = here & rising
            assert (r["n"], r["weeks"]) == (int(sel.sum()), test.loc[sel, "date"].nunique())
            assert 0 < r["n"] < p["n"]  # the fixture's waves rise part of the time
            assert r["bias_log"] == round(float(np.mean(pred[sel, mid] - actual[sel])), 3)
            if r["weeks"] >= 8:
                lo, hi = r["bias_ci90"]
                assert lo <= r["bias_log"] <= hi
            else:
                assert r["bias_ci90"] is None
