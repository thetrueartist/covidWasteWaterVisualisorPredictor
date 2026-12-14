<div align="center">

<img src="docs/logo.svg" width="64" height="64" alt="">

# Sewer Signal

**How much COVID, flu and RSV is going round where you live, where each is heading over the next
six weeks, and whether now's a good time for that gig, flight or visit to your gran.**

Built on public wastewater surveillance data for Scotland, the United States, Canada, Germany,
the Netherlands and New Zealand.

[![CI](https://github.com/thetrueartist/covidWasteWaterVisualisorPredictor/actions/workflows/ci.yml/badge.svg)](https://github.com/thetrueartist/covidWasteWaterVisualisorPredictor/actions/workflows/ci.yml)
[![Daily data](https://github.com/thetrueartist/covidWasteWaterVisualisorPredictor/actions/workflows/pages.yml/badge.svg)](https://github.com/thetrueartist/covidWasteWaterVisualisorPredictor/actions/workflows/pages.yml)
![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-2a78d6)
![No build step](https://img.shields.io/badge/front--end-no%20build%20step-1c5cab)
[![MIT licence](https://img.shields.io/badge/licence-MIT-104281)](LICENSE)

<img src="docs/screenshots/desktop-light.png" alt="Sewer Signal showing COVID-19 in NHS Greater Glasgow and Clyde: level high and rising, a six-week outlook, and the activity planner" width="900">

</div>

## What it does

- **Tells you the level right now.** Each area's wastewater is ranked against its own last two
  years, from very low to very high, with the trend. Published data runs one to two weeks behind,
  so it also estimates this week.
- **Forecasts six weeks ahead** with honest ranges, and gives the chance of each level for every
  week, not just a single line.
- **Tracks COVID-19, flu and RSV separately.** Each virus has its own levels, its own forecast
  model and its own verdict, so a flu wave never hides a quiet COVID week, or the other way round.
- **Answers "should I go?"** Pick an activity and a week, and say whether you're at higher risk. You
  get *go for it*, *go with precautions*, *consider postponing* or *avoid if you can* for each
  virus, with practical tips and a better week if there is one. Planning a trip? Check somewhere else.
- **Covers about 800 area and virus combinations**, from whole countries down to individual
  treatment works, for example NHS health boards, Scottish council areas, US states, German Länder and Dutch
  treatment plants.
- **Runs anywhere.** It's a static site plus a daily data job. Self-host it with one script, or let
  GitHub Pages host it for free.

<table>
  <tr>
    <td width="62%"><img src="docs/screenshots/chart-dark.png" alt="Two years of wastewater levels for Greater Glasgow with the forecast fan, in dark mode"></td>
    <td width="38%"><img src="docs/screenshots/planner-dark.png" alt="The activity planner giving a separate verdict for COVID-19, flu and RSV for a gig this week"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/areas-light.png" alt="Table of Scottish health boards sorted by current level"></td>
    <td><img src="docs/screenshots/phone-light.png" alt="Flu in Greater Glasgow on a phone"></td>
  </tr>
</table>

## Quick start

On any Linux machine with internet access:

```bash
git clone --single-branch https://github.com/thetrueartist/covidWasteWaterVisualisorPredictor.git sewer-signal
cd sewer-signal
./install.sh              # install, build the data, start on http://localhost:8000
./install.sh --service    # or keep it running in the background, refreshed daily
```

The installer is careful:
- Everything goes into the folder and a Python virtualenv. Nothing is installed system-wide.
- Python packages are the exact versions CI tests, each checked against its published hash.
- It only uses `sudo` to add a missing package such as `python3-venv`, and it asks first.
- It listens on `127.0.0.1` only. Add `--lan` to open it to your home network.
- If port 8000 is busy, it takes the next free port. It never stops another program.
- It only changes files and cron lines it created, and `./install.sh uninstall` removes them again.

Other commands: `./install.sh status`, `./install.sh update`, `./install.sh --help`.

<details>
<summary>Manual install (any OS with Python 3.10+)</summary>

```bash
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
python -m wastewater build      # download data, train, write site/data (10-15 minutes)
python -m wastewater serve      # http://127.0.0.1:8000
```

`build --countries scotland,usa` builds a subset, but the forecast learns from all countries, so
subsets forecast a little worse. `build --offline` reuses cached downloads. Add `-v` for progress logs.
</details>

## Where to host it

| | |
|---|---|
| **Just for you, or your household** | Your own Linux box: `./install.sh --service`, plus `--lan` for other devices. It needs about 1 GB of disk and 0.6 GB of RAM during the daily refresh. A Raspberry Pi 4 or 5 is fine. |
| **Shareable link, zero upkeep** | GitHub Pages, free for public repos. The workflow in `.github/workflows/pages.yml` already rebuilds and publishes daily. Turn on *Settings → Pages → Source: GitHub Actions*. |
| **Your own domain** | Put Caddy or nginx in front of `site/` and keep only the daily refresh timer. |

Don't port-forward the built-in Python server to the internet. For access from outside your home, use
Tailscale or a Cloudflare Tunnel. Details and config snippets are in **[docs/hosting.md](docs/hosting.md)**.

## Data sources

| | Areas | Viruses | Publisher | Updated |
|---|---|---|---|---|
| 🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland | national · 14 health boards · 32 council areas · ~110 treatment works | COVID-19 · flu and RSV from lab tests¹ | [Public Health Scotland](https://www.opendata.nhs.scot/dataset/viral-respiratory-diseases-including-influenza-and-covid-19-data-in-scotland) (Scottish Water and SEPA sampling) | weekly |
| 🇺🇸 United States | national · 50 states, DC and territories | COVID-19 · flu (A) · RSV | [CDC NWSS](https://data.cdc.gov/Public-Health-Surveillance/CDC-Wastewater-Viral-Activity-Level-for-SARS-CoV-2/atcp-73re), Wastewater Viral Activity Level | weekly |
| 🇨🇦 Canada | national · provinces and territories · cities | COVID-19 · flu (A+B) · RSV | [Public Health Agency of Canada](https://health-infobase.canada.ca/wastewater/) | weekly |
| 🇩🇪 Germany | national · 16 Länder · ~70 treatment plants | COVID-19 · flu (A+B) · RSV² | [Robert Koch Institute, AMELAG](https://github.com/robert-koch-institut/Abwassersurveillance_AMELAG) | weekly |
| 🇳🇱 Netherlands | national · ~130 treatment plants | COVID-19 | [RIVM](https://data.rivm.nl/covid-19/) | several times a week |
| 🇳🇿 New Zealand | national · regions · treatment plants | COVID-19 | [PHF Science](https://github.com/ESR-NZ/covid_in_wastewater) (formerly ESR) | weekly |

¹ Public Health Scotland doesn't publish flu or RSV wastewater data, so these come from laboratory
surveillance (test positivity nationally, confirmed cases per 100,000 by health board). The site
labels them clearly.
² RKI switched RSV assays in 2026. The two don't line up, so they aren't spliced together and there
are no state-level RSV curves.

England has had no public wastewater data since UKHSA wound its programme down in 2022.
To suggest another source, [open an issue](../../issues/new/choose). [CONTRIBUTING.md](CONTRIBUTING.md) shows how to add one.

## How it works

```
data portals ─▶ wastewater/sources/*   one adapter per country, cached downloads
                wastewater/preprocess  weekly series, log scale, causal smoothing, 0-100 level index
                wastewater/model       one quantile gradient-boosting model per virus, back-tested
                wastewater/build       ─▶ site/data/*.json
                                                 │
                site/  HTML + CSS + JS ◀─────────┘   static; rebuilt daily
```

**Levels.** Units differ between countries and labs, so each area is compared with its own previous two
years, much like CDC's activity levels. *Very low* is below the 20th percentile of the last two years,
*low* is the 20th–40th, *moderate* the 40th–60th, *high* the 60th–80th, and *very high* is above the 80th.

**Forecast.** Each virus gets its own model, trained across every area in every country that reports
it, so it learns from far more waves than any one place has had. For each of the next six weeks it
predicts five quantiles of the change in the smoothed level. Every model sees the area's own recent
changes, its country's national trend and the median trend across that country's areas. The rest
was picked per virus by `python -m wastewater compare`, which scores candidate designs on two
separate held-out years:

| | Extra inputs | Learns from |
|---|---|---|
| COVID-19 | where the level sits in its two-year range, weeks since the last peak | COVID, flu and RSV series (it still only forecasts COVID) |
| Flu | the same, plus time of year | flu only |
| RSV | the same as COVID | RSV only |

Time of year made COVID forecasts worse in one of the two test years, so COVID doesn't use it. RSV's
season helped one year and hurt the other. Learning from the other viruses' waves helped COVID in both
years but didn't help flu or RSV.

**Keeping it honest.** The most recent year is held out and each model is scored against simply assuming
"no change". Where a model doesn't win for a country and horizon, its live forecasts fall back to
no-change. The same hold-out calibrates the live ranges so the 50% and 90% bands cover about 50% and 90%
of outcomes. Because those choices are made on the hold-out, the back-test table doesn't use them. It
makes them again the way the site would have at the time: a second model, trained only on data from
before the year preceding the hold-out, is scored on that year, and the same rules pick the fallbacks and
range widths there. The hold-out is then scored with those choices, so the table is out of sample. The
model never trained on the hold-out weeks either. But the choice of model inputs was tested on years that
include them, and the forecasts are re-made from today's (revised) data, so the table may still flatter
the model a little. It isn't a record of what the site said at the time: that's the live track record
below. The site also shows fairer comparisons: accuracy leaving out weeks that start at "very low" (about
half of COVID's, where any method does well), and the whole forecast range scored against "no change"
with the same uncertainty. Forecasts are least reliable around peaks and at the start of new waves, and
COVID's longer-range forecasts have tended to run high after a peak. Published data also runs one to two
weeks behind, so a "1 week ahead" forecast is often for a week that has already ended. Back-test results
from the 13 Dec 2026 build, scored out of sample as above (the site shows the latest ones):

| Weeks ahead | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| **COVID-19** typical miss | ±37% | ±55% | ±73% | ±87% | ±101% | ±114% |
| …assuming no change | ±41% | ±64% | ±86% | ±106% | ±127% | ±150% |
| Right level | 77% | 70% | 64% | 60% | 58% | 56% |
| In 90% range | 91% | 90% | 87% | 86% | 85% | 84% |
| **Flu** typical miss | ±25% | ±40% | ±54% | ±68% | ±80% | ±94% |
| …assuming no change | ±29% | ±48% | ±66% | ±83% | ±100% | ±116% |
| Right level | 75% | 66% | 60% | 56% | 52% | 49% |
| In 90% range | 90% | 90% | 90% | 89% | 88% | 87% |
| **RSV** typical miss | ±26% | ±37% | ±45% | ±51% | ±58% | ±63% |
| …assuming no change | ±29% | ±45% | ±60% | ±76% | ±92% | ±110% |
| Right level | 77% | 69% | 64% | 61% | 59% | 56% |
| In 90% range | 92% | 91% | 93% | 93% | 93% | 94% |

The 90% ranges came close to covering 90% of outcomes one or two weeks ahead. Further ahead COVID's fell 3
to 6 points short and flu's up to 3, while RSV's were a little wide. How much more accurate than no-change
the model was, by country (before any fallback):

| | COVID-19 | Flu | RSV |
|---|---|---|---|
| 🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland | +5 to +15% | +15 to +33% | +14 to +39% |
| 🇺🇸 United States | +13 to +20% | +1 to +24% | +9 to +22% |
| 🇨🇦 Canada | +7 to +22% | +13 to +19% | +7 to +33% |
| 🇩🇪 Germany | +11 to +20% | +7 to +11% | +10 to +37% |
| 🇳🇱 Netherlands | +8 to +26% | | |
| 🇳🇿 New Zealand | −3 to +10% | | |

Where the model loses (New Zealand one week ahead for COVID), the site uses no-change instead. Flu and RSV
follow a yearly season, so they're easier to forecast than COVID.

**Tested and not shipped.**

- **Giving recent weeks more weight** (a week counting half as much for every 26 weeks it is older). In a
  two-year back-test, with rules fixed before it was run, it lowered the weighted interval score (which
  scores the whole forecast range) by 1.6% and 3% for COVID and by 1.5% and 0.6% for RSV. It didn't help
  flu enough to keep. It was then checked on autumn 2026 (forecasts from late August to late November,
  made as the daily build would have made them), with a pass mark fixed in advance. RSV failed: 2.8%
  worse, at every horizon. COVID passed, but only because Germany fell back to "no change" less often.
  Where the model itself forecast (93% of forecasts), it was about 5% worse. Over all forecasts it was 1%
  to 6% worse one to four weeks ahead. It also pushed forecasts lower during a rise, when they already
  ran low, and made training about three times slower. So no virus uses it. It will be tested again once
  the live track record has more weeks.
- **Correcting for drift** on top of the recency weighting: it added nothing.
- **Choosing the live fallback on two years** instead of one.
- **Per-level sample weights:** no more accurate, and about 6× slower.

**Live track record.** The real test is forecasts made before anyone knew the outcome, so the site's
forecasts are saved on the day they're published and checked later. If saving fails on a day, that day's
forecasts are missing from the record, and the workflow run says why:

- **What's saved.** Each daily build saves what it published for each country and virus to the public
  [`forecast-archive`](../../tree/forecast-archive) branch, whenever it changed since the last saved copy.
  With it go the code version, the model settings and the SHA-256 of every upstream file used, plus the
  last 13 weeks of each area's level as published. The workflow only ever adds files, and any later
  change or removal would show in the branch's public history. The format is described in
  `wastewater/archive.py`. The archive job won't take forecasts made from data more than 35 days old,
  because it can't tell them apart from back-dated ones, or from data dated more than 7 days ahead. So
  the site doesn't publish a forecast for such an area (it still shows the data): it only publishes
  forecasts that can be saved. In early-October data that was a handful of areas, mostly treatment
  plants that report several weeks late.
- **Which forecast counts.** The first one published from each week of data, and only if it was published
  before the data for its target week was. The archive records what the build reported. The archive job
  stops saved files being replaced and new ones being dated before them or in the future, but it can't
  check the data itself: a build that had been tampered with could still hold back or misreport data,
  including the weeks forecasts are checked against. The public commit history and the publishers' own
  data are the check on that.
- **What it's checked against.** The target week as the site itself published it, once the following week
  has been reported too and has ended, so the week is complete. If a publisher has since rescaled its
  whole history (Germany's RKI has, several times), the change of scale is measured from the weeks both
  copies share, as the ratio of their values (leaving out the forecast's own newest week, which is often
  only partly reported), and the later copy is divided by it. Weeks that were filled in between
  measurements aren't scored. Weeks measured as zero (below detection) are, and the results are also
  given without them.
- **What's reported.** For each virus and number of weeks ahead, for everything the site showed (the model
  and the no-change fallback together): how often it was at the right level against assuming no change,
  the typical miss, how often the outcome fell in the 50% and 90% ranges, the interval and ranked
  probability scores against no change with the same spread and against a flat 20% per level, and the
  bias, also split by whether the area was rising, steady or falling when the forecast was made (the
  site's own trend rule, applied to the saved 13 weeks; the archive format is unchanged). The levels use
  the cut-offs that applied when the forecast was made, as in the back-test.
  Forecasts made in the same week share their errors, so what counts is weeks, not forecasts: the 90%
  range on the gain over no change comes from resampling runs of whole weeks.
- **Model changes.** The record scores the forecasts, not the go/avoid advice. On 13 Dec 2026 the advice
  started going on the forecast's middle level (see "Should I go?" below), but no forecast changed, so the
  record carries on as before. A change to a forecast model is noted under that virus's record. Each saved
  file records the commit that made it and a hash of the advice code, so the record can be split at a
  change.
- **When it means something.** Numbers appear once 8 weeks of data have been checked. Until 26 weeks
  (about one winter) they're marked as still settling, and only then does the site give a verdict, which
  says "not clearly different" unless the 90% range rules out no difference, and "about the same" if the
  whole range is within 1 point of it. Forecasts that couldn't be checked are counted by reason. That
  includes forecasts from areas that stopped reporting (whose data fell more than 6 weeks behind the
  rest of their country) before their target week came in, which are also counted by the level the area
  was at, because areas that drop out when levels are low could flatter the record. The site lists any
  country that has stopped saving. The ratings next to each forecast week (below) follow their own rule,
  fixed in advance, and start at 8 weeks; until 26 weeks the numbers behind them say they're still
  settling.

`python -m wastewater score --archive DIR` writes `site/data/track-record.json`; on GitHub this runs as
its own step after each build, so a scoring problem never holds up the site. A build without `--archive`
writes a short file there saying it isn't recording. If the workflow couldn't fetch or score the archive,
it writes one saying the track record couldn't be updated this time. Self-hosted installs keep
the same record in a local `forecast-archive/` folder and score it after each daily refresh. The scoring
rules are in `wastewater/scoring.py`.

**How sure each week's forecast is.** Under each week of the outlook, the site rates forecasts made that
many weeks after the data, pooling every area in that country (national, regional and local areas and
single treatment works), from the live track record (`site/js/confidence.js`). The page says it's across
all areas in the country, as one treatment works can do better or worse than the pool. The rule was fixed
before it was used:

- **"Beats 'no change'"** when the 90% interval of the relative weighted interval score (resampling runs
  of whole weeks) lies below 1 *and* the forecast got the level right more often than assuming no change;
- **"Not rated yet"** until 8 weeks of forecasts have been checked;
- **"Not clearly better"** otherwise. That covers forecasts about as good as no change, ones where it's
  too soon to tell, and ones that did worse. In the replay below, 81 of 1,792 ratings (4.5%) went to a
  cell whose interval lay wholly above 1 and that also got the level right less often than no change. No
  cell in the 13 Dec 2026 record is worse on both counts.

Opening a rating shows the numbers behind it: how often forecasts that far ahead got the level right
against assuming no change, and how many outcomes in 100 landed inside the 90% range. Until the live
record has 8 weeks for that country and horizon, those numbers come from the out-of-sample back-test
(`by_country_horizon` in `index.json`), and the page says so. It also says why when the live record can't
be used at all: this copy of the site doesn't keep one, or it couldn't be loaded or updated this time.
Then there's no rating. With 8 to 25 weeks checked, the page says the rating and its numbers are still
settling and can move a lot, as the live table does. Every number shown is a field of `index.json` or
`track-record.json`, and `tests/js/site_numbers.mjs` works each one out again from those fields. The
daily workflow also runs it on each build (`node tests/js/site_numbers.mjs site/data`) and flags a
mismatch without holding up the deploy.

Before ratings were shown, the rule was replayed over the two-year rolling back-test, refitted every 4
weeks, as if the live record had started in late August 2024 or late August 2025 and run for a year. Of
1,624 pairs of consecutive refits with a rating at both, 121 (7.5%) changed rating, against a limit of
20% fixed in advance, so the ratings ship. The first refit with ratings was the least stable (18%
changed). The live record is re-scored every day, and at weekly steps a rating changed about once in its
first year on average. By the end of each simulated year about three in four ratings were "Beats 'no
change'". Early "Beats 'no change'" ratings mostly held up: of each cell's first rating, made with 8 to
11 weeks checked, 70 of 76 "Beats 'no change'" still said so at the end of the year, while 55 of 92 "Not
clearly better" had become "Beats 'no change'". So early on, "Not clearly better" often just means it's
too soon to tell.

The interval resamples runs of h + 1 weeks without wrapping round the end. With only 8 to 10 weeks there
are few distinct resamples, so an interval can end at, or even just miss, its own estimate. On the 13 Dec
2026 record, resampling that wraps round would keep all 26 "Beats 'no change'" and add two more. It's the
candidate for the next rule fixed in advance; the rule in use stays as it was fixed.

When an area is rising, a note gives how far forecasts made during rises in that country came in low two
weeks after the data, but only if the 90% interval of that bias lies below zero and it's at least 5%. It
uses the live record once that has 8 weeks of such forecasts (`by_country_phase` in `track-record.json`),
and the back-test before then (`rising` in each `by_country_horizon` row). In the record as re-scored on
13 Dec 2026 (`by_phase`), COVID forecasts made while an area was rising came in about 12% low two weeks
after the data, but the interval includes zero. Those made while it was steady came in about 16% low, and
those made while it was falling about 33% low, both with intervals below zero, so the autumn's low
forecasts weren't only a problem of rises. In the back-test year the opposite happened in places:
Scotland's COVID forecasts made during rises came in about 15% high. The rule fixed in advance only
covers forecasts that came in low, so the site shows no note for that.

Single treatment works get a note when their country's treatment-works readings scatter around the trend
at least 1.5 times as much as the median of the other countries' (`noise` in `index.json`, measured by
each build over the last two years). In the 13 Dec 2026 build, Scotland's COVID treatment works scattered
0.64 on the log scale (the median of 112), against 0.28 to 0.46 in New Zealand, Germany and the
Netherlands: a ratio of 2.04. The Netherlands came closest to the line, at 1.49, so its note may come and
go as the two-year window moves on; the daily workflow's check lists any ratio within 0.05 of the line. A
separate check of Scotland's data found the same, and that each works is probably sampled about once a
week. Scotland's national and health-board series were much less out of line, and its national forecast
did about as well against no change as other countries' did.

**Should I go?** `site/js/advisor.js` starts from the middle of the forecast for that week: the level it's
as likely to come in above as below (its median). It adds the activity's exposure, and +1.25 if you or
someone you'll see is at higher risk. That total maps to the four verdicts, worked out separately for each
virus you tick. A gig at very low levels is a go. Visiting a care home while levels are high says
postpone. The tips follow whichever virus gives the strictest verdict, and a better week is one where even
the strictest virus gets a gentler verdict. "Lowest ahead", the general advice for this week and the areas
table's "Next week" sort use the same middle level, so they agree with the verdicts. Until 13 Dec 2026 the
advice used the level averaged over the forecast's probabilities instead. In a two-year back-test, 2 to 3
weeks ahead, the middle level's verdicts matched the ones the real level would have given 2 to 7 points
more often, and were too relaxed 2 to 5 points less often, for every virus in both years. The average had
done no better than repeating the latest level. The autumn 2026 check, with a pass mark fixed in advance,
also found a gain in agreement for every virus (6.5 to 10.6 points). There, though, RSV's verdicts were
not less often too relaxed, and for RSV simply repeating the latest level did slightly better still. A
stricter rule for people at higher risk, going on a higher point of the forecast, was tried and dropped:
it was too cautious.

## Development

```bash
pytest       # adapters, preprocessing, models, archive, scoring, server, installer, build (about two minutes)
npm test     # go/avoid logic, the track record display and the numbers next to each forecast (node --test, no dependencies)
node tests/js/site_numbers.mjs site/data   # check every number next to the forecasts against a real build's JSON
```

```
wastewater/   sources/ (one adapter per country) · preprocess · model · risk · build · archive · scoring · cli
site/         index.html · styles.css · js/{app,chart,advisor,track,confidence,notes,dates,format}.js
tests/        pytest suite · js/ node tests
install.sh    Linux installer and service manager
.github/      CI, the daily build and deploy, and the forecast archive's gatekeeper script
docs/         hosting guide, screenshots
```

## Disclaimer

Wastewater shows community trends, not your personal risk, and small treatment works give noisy
readings. Nothing here is medical advice. If you're unwell, stay home. If you're at high risk, follow
your clinician's guidance. The data belongs to the publishers above, under their own licences.

Code: [MIT](LICENSE).
