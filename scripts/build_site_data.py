"""Precompute every answer the public page shows, so the page itself costs nothing to run.

python scripts/build_site_data.py          all backtests (about three minutes)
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


CHANGES = [{"efficiency": 0.80}, {"efficiency": 0.90}, {"wear_cost": 0}, {"wear_cost": 20}]


def run(job):
    hub, year, hours, strategy, change = job
    b = Battery(duration_h=hours, **change)
    r = backtest(data.load(hub, f"{year}-01-01", f"{year}-12-31"), b, strategy)
    s = tools._summary(b, r)
    kw = b.power_mw * 1000
    out = {"hub": hub, "year": year, "hours": hours, "strategy": strategy, **change,
           "revenue": s["revenue_per_kw_month"], "net": s["net_per_kw_month"],
           "cycles": s["cycles_per_day"], "days": s["days"]}
    if strategy == "spike_aware" and hours in (1, 2, 4) and not change:
        daily = r.groupby("date")["revenue"].sum().sort_values(ascending=False) / kw
        weekend = daily.index.dayofweek >= 5
        by_hour = r.groupby("hour")[["charge_mwh", "discharge_mwh"]].sum()
        out |= {
            "best_days_share": round(daily.head(round(len(daily) * .05)).sum() / daily.sum(), 3),
            "best_10_share": round(daily.head(10).sum() / daily.sum(), 3),
            "top_days": {str(d.date()): round(v, 3) for d, v in daily.head(3).items()},
            "worst_day": [str(daily.index[-1].date()), round(daily.iloc[-1], 3)],
            "loss_days": int((daily < 0).sum()),
            "median_day": round(daily.median(), 4), "mean_day": round(daily.mean(), 4),
            "weekday": round(daily[~weekend].mean(), 4), "weekend": round(daily[weekend].mean(), 4),
            "sold_kwh_per_kw": round(r["discharge_mwh"].sum() / b.power_mw, 1),
            "months": [round(v, 2) for v in r.groupby(r["date"].dt.month)["revenue"].sum() / kw],
            "charge_by_hour": [round(v, 4) for v in by_hour.charge_mwh / by_hour.charge_mwh.sum()],
            "sell_by_hour": [round(v, 4)
                             for v in by_hour.discharge_mwh / by_hour.discharge_mwh.sum()]}
    return out


def market(job):
    """Price facts for one hub and year. Real-time prices are per 15 minutes."""
    hub, year = job
    df = data.load(hub, f"{year}-01-01", f"{year}-12-31")
    top = df.loc[df["rt"].idxmax()]
    daily = tools.market_summary(hub, f"{year}-01-01", f"{year}-12-31")
    return {
        "hub": hub, "year": year,
        "da_mean": round(df["da"].mean(), 2), "rt_mean": round(df["rt"].mean(), 2),
        "rt_max": round(top["rt"], 2), "rt_max_date": str(top["date"].date()),
        "rt_max_hour": int(top["hour"]),
        "negative_share": round(float((df["rt"] < 0).mean()), 4),
        "hours_above_100": round(float((df["rt"] > 100).sum()) / 4, 1),
        "daily_spread": daily["real_time"]["average_daily_2h_spread"],
        "rt_by_hour": [round(v, 2) for v in df.groupby("hour")["rt"].mean()],
        "rt_by_month": [round(v, 2) for v in df.groupby(df["date"].dt.month)["rt"].mean()]}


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
    sites = [(h, y) for h in data.HUBS for y in YEARS]
    jobs = [(h, y, d, s, {}) for h, y in sites for d in (4, 2, 1) for s in STRATEGIES]
    jobs += [(h, y, d, "spike_aware", {}) for h, y in sites for d in FADED]
    jobs += [(h, y, 2, "spike_aware", c) for h, y in sites for c in CHANGES]
    with ProcessPoolExecutor() as pool:
        runs, markets = list(pool.map(run, jobs)), list(pool.map(market, sites))
    write("results.json", {
        "last_day": tools.data_status()["last_day"], "hubs": data.HUBS, "years": YEARS,
        "battery": {"power_mw": 100, "efficiency": 0.85, "wear_cost_per_mwh": 10},
        "runs": runs, "markets": markets,
        "ancillary": [ancillary(y) for y in YEARS]})


if __name__ == "__main__":
    main()
