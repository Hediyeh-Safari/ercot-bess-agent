"""Precompute every answer the public page shows, so the page itself costs nothing to run.

python scripts/build_site_data.py          all backtests (about two minutes)
python scripts/build_site_data.py --plan   only tomorrow's schedule from the newest prices
"""
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from bessagent import data, tools
from bessagent.engine import STRATEGIES, Battery, backtest

OUT = Path(__file__).resolve().parents[1] / "site" / "data"
YEARS = [2024, 2025, 2026]
FADED = [1.8, 1.6, 1.4, 1.2]    # a 2-hour battery with 90, 80, 70 and 60% of its energy left


def run(job):
    hub, year, hours, strategy = job
    b = Battery(duration_h=hours)
    r = backtest(data.load(hub, f"{year}-01-01", f"{year}-12-31"), b, strategy)
    s = tools._summary(b, r)
    daily = r.groupby("date")["revenue"].sum().sort_values(ascending=False)
    out = {"hub": hub, "year": year, "hours": hours, "strategy": strategy,
           "revenue": s["revenue_per_kw_month"], "net": s["net_per_kw_month"],
           "cycles": s["cycles_per_day"], "days": s["days"]}
    if strategy == "spike_aware" and hours in (1, 2, 4):
        out["best_days_share"] = round(daily.head(round(len(daily) * .05)).sum() / daily.sum(), 3)
        out["top_days"] = {str(d.date()): round(v / b.power_mw / 1000, 3)
                           for d, v in daily.head(3).items()}
        m = r.groupby(r["date"].dt.month)["revenue"].sum() / b.power_mw / 1000
        out["months"] = [round(v, 2) for v in m]
    return out


def ancillary(year):
    p = data.ancillary(year)
    return {"year": year, "price": {k: round(v, 2) for k, v in p.mean().items()},
            "per_kw_month": {k: round(v * 8760 / 12 / 1000, 2) for k, v in p.mean().items()}}


def write(name, value):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(json.dumps(value, separators=(",", ":")) + "\n")


def main():
    write("plan.json", [tools.plan_next_day(h) for h in data.HUBS])
    if "--plan" in sys.argv:
        return
    jobs = [(h, y, d, s) for h in data.HUBS for y in YEARS for d in (4, 2, 1) for s in STRATEGIES]
    jobs += [(h, y, d, "spike_aware") for h in data.HUBS for y in YEARS for d in FADED]
    with ProcessPoolExecutor() as pool:
        runs = list(pool.map(run, jobs))
    write("results.json", {
        "last_day": tools.data_status()["last_day"], "hubs": data.HUBS, "years": YEARS,
        "battery": {"power_mw": 100, "efficiency": 0.85, "wear_cost_per_mwh": 10},
        "runs": runs, "ancillary": [ancillary(y) for y in YEARS]})


if __name__ == "__main__":
    main()
