"""The functions the agent can call. Each returns plain data plus the assumptions behind it."""
from __future__ import annotations

import io
import json
import zipfile
from dataclasses import asdict
from functools import lru_cache

import numpy as np
import pandas as pd

from . import data
from .engine import STRATEGIES, Battery, backtest, dispatch

DAILY_DAM_REPORT = 12331
SCOPE = ("Energy only at a trading hub, price taker, always available. Excludes ancillary "
         "services, nodal basis, fees, taxes, charging tariffs and outages.")


@lru_cache(maxsize=64)
def _run(hub, start, end, power_mw, duration_h, efficiency, wear_cost, strategy):
    b = Battery(power_mw, duration_h, efficiency, wear_cost)
    return b, backtest(data.load(hub, start, end), b, strategy)


def _per_kw_month(dollars: float, b: Battery, days: int) -> float:
    return dollars / (b.power_mw * 1000) / (days / 365 * 12)


def _summary(b: Battery, r: pd.DataFrame) -> dict:
    days = r["date"].nunique()
    revenue, wear = r["revenue"].sum(), r["wear"].sum()
    return {
        "first_day": str(r["date"].min().date()), "last_day": str(r["date"].max().date()),
        "days": days,
        "revenue_usd": round(revenue), "wear_cost_usd": round(wear),
        "revenue_per_kw_month": round(_per_kw_month(revenue, b, days), 2),
        "net_per_kw_month": round(_per_kw_month(revenue - wear, b, days), 2),
        "cycles_per_day": round(r["discharge_mwh"].sum() / (b.power_mw * b.duration_h) / days, 2),
    }


def data_status() -> dict:
    """List the hubs, the years on disk and the last day with prices. Call this first."""
    years = data.years_available()
    if not years:
        return {"years": [], "message": "No prices on disk. Run: bess-agent download"}
    last = data.load("HB_NORTH", f"{years[-1]}-01-01", f"{years[-1]}-12-31").attrs["last_date"]
    return {"hubs": data.HUBS, "years": years, "last_day": last, "strategies": STRATEGIES,
            "source": "ERCOT reports 13060 (day-ahead) and 13061 (real-time)"}


def market_summary(hub: str, start: str, end: str) -> dict:
    """Describe hub prices between two dates (YYYY-MM-DD): averages, extremes and the average daily
    spread between the 2 dearest and 2 cheapest hours."""
    df = data.load(hub, start, end)
    hourly = df.groupby(["date", "hour"])[["da", "rt"]].mean()

    def spread(p):
        s = np.sort(p.to_numpy())
        return s[-2:].mean() - s[:2].mean()

    return {
        "hub": hub, "first_day": str(df["date"].min().date()), "last_day": df.attrs["last_date"],
        **{m: {"average": round(df[c].mean(), 2), "max": round(df[c].max(), 2),
               "min": round(df[c].min(), 2),
               "share_negative": round(float((df[c] < 0).mean()), 3),
               "average_daily_2h_spread": round(hourly[c].groupby("date").apply(spread).mean(), 2)}
           for m, c in (("day_ahead", "da"), ("real_time", "rt"))},
        "unit": "$/MWh",
    }


def compare_strategies(hub: str, start: str, end: str, power_mw: float = 100,
                       duration_h: float = 2, efficiency: float = 0.85,
                       wear_cost: float = 10) -> dict:
    """Backtest a battery under every strategy, including the perfect-foresight ceiling, and give
    the share of the ceiling each one captures after wear. efficiency is AC round trip (0-1);
    wear_cost is $ per MWh discharged."""
    out = {}
    for s in STRATEGIES:
        b, r = _run(hub, start, end, power_mw, duration_h, efficiency, wear_cost, s)
        out[s] = {"meaning": STRATEGIES[s], **_summary(b, r), "_net": (r.revenue - r.wear).sum()}
    top = out["ceiling"]["_net"]
    for v in out.values():
        v["share_of_ceiling"] = round(v.pop("_net") / top, 3) if top > 0 else None
    return {"hub": hub, "battery": asdict(b), "strategies": out, "scope": SCOPE}


def revenue_drivers(hub: str, start: str, end: str, strategy: str = "spike_aware",
                    power_mw: float = 100, duration_h: float = 2, efficiency: float = 0.85,
                    wear_cost: float = 10) -> dict:
    """Show where revenue came from: each month, the best days, and how concentrated it was."""
    b, r = _run(hub, start, end, power_mw, duration_h, efficiency, wear_cost, strategy)
    daily = r.groupby("date")["revenue"].sum()
    total = daily.sum()
    best = daily.sort_values(ascending=False)
    top_n = max(1, round(len(daily) * 0.05))
    monthly = daily.groupby(daily.index.strftime("%Y-%m")).sum()
    return {
        "hub": hub, "strategy": strategy, **_summary(b, r),
        "share_from_best_5pct_of_days": round(best.head(top_n).sum() / total, 3) if total > 0
        else None,
        "days_with_a_loss": int((daily < 0).sum()),
        "best_days": {str(d.date()): round(v) for d, v in best.head(5).items()},
        "revenue_usd_by_month": {m: round(v) for m, v in monthly.items()},
        "scope": SCOPE,
    }


def compare_contract(hub: str, start: str, end: str, toll_per_kw_month: float,
                     floor_per_kw_month: float, owner_share_above_floor: float,
                     strategy: str = "spike_aware", power_mw: float = 100, duration_h: float = 2,
                     efficiency: float = 0.85, wear_cost: float = 10) -> dict:
    """Compare what an owner receives fully merchant, under a fixed toll, and under a monthly floor
    with a share of the revenue above it. The user must supply the contract terms; never invent
    them. owner_share_above_floor is between 0 and 1."""
    if not 0 <= owner_share_above_floor <= 1:
        raise ValueError("owner_share_above_floor must be between 0 and 1")
    if min(toll_per_kw_month, floor_per_kw_month) < 0:
        raise ValueError("contract prices cannot be negative")
    b, r = _run(hub, start, end, power_mw, duration_h, efficiency, wear_cost, strategy)
    by_month = r.groupby(r["date"].dt.strftime("%Y-%m"))
    kw = b.power_mw * 1000
    fraction = by_month["date"].agg(lambda d: d.nunique() / d.iloc[0].days_in_month)
    merchant = by_month["revenue"].sum()
    toll = toll_per_kw_month * kw * fraction
    floor = floor_per_kw_month * kw * fraction
    shared = floor + owner_share_above_floor * (merchant - floor).clip(lower=0)
    return {
        "hub": hub, "strategy": strategy, **_summary(b, r),
        "owner_receives": {
            k: {"total_usd": round(v.sum()), "worst_month_usd": round(v.min()),
                "best_month_usd": round(v.max())}
            for k, v in (("merchant", merchant), ("toll", toll), ("floor_and_share", shared))},
        "months_merchant_beats_toll": int((merchant > toll).sum()), "months": len(merchant),
        "note": "Before wear, which the owner bears in all three cases. Terms are the user's.",
        "scope": SCOPE,
    }


def _hourly_plan(prices: pd.DataFrame, b: Battery) -> dict:
    """prices: hour, price. One day, starting and ending with whatever is best from empty."""
    day = prices.loc[prices.index.repeat(4)].reset_index(drop=True)
    day = day.assign(date=pd.Timestamp("2000-01-01"), da=day["price"], rt=day["price"])
    r = day.assign(move=dispatch(day, b, "follow_day_ahead") * b.quantum)
    r["mwh"] = np.where(r["move"] < 0, -r["move"], -r["move"] / b.efficiency)
    h = r.groupby(np.arange(len(r)) // 4).agg(hour=("hour", "first"), price=("price", "first"),
                                             mwh=("mwh", "sum"), move=("move", "sum"))
    soc = h["move"].cumsum()
    rows = [{"hour_ending": int(x.hour), "price": round(x.price, 2),
             "action": "discharge" if x.mwh > 0 else "charge", "mw": round(abs(x.mwh), 1),
             "stored_mwh_after": round(soc[i], 1)}
            for i, x in h.iterrows() if abs(x.mwh) > 1e-9]
    return {"schedule": rows, "expected_revenue_usd": round((h["price"] * h["mwh"]).sum()),
            "wear_cost_usd": round(-h["move"].clip(upper=0).sum() * b.wear_cost)}


def _latest_day_ahead(hub: str) -> tuple[str, pd.DataFrame]:
    docs = json.loads(data._get(data.LIST_URL.format(DAILY_DAM_REPORT)))
    newest = next(d["Document"] for d in docs["ListDocsByRptTypeRes"]["DocumentList"]
                  if d["Document"]["FriendlyName"].endswith("_csv"))
    with zipfile.ZipFile(io.BytesIO(data._get(data.FILE_URL.format(newest["DocID"])))) as z:
        df = pd.read_csv(z.open(z.namelist()[0]))
    df = df[df["SettlementPoint"].str.strip() == hub]
    return df["DeliveryDate"].iloc[0], pd.DataFrame({
        "hour": df["HourEnding"].str[:2].astype(int).to_numpy(),
        "price": df["SettlementPointPrice"].astype(float).to_numpy()})


def plan_next_day(hub: str, power_mw: float = 100, duration_h: float = 2,
                  efficiency: float = 0.85, wear_cost: float = 10) -> dict:
    """Fetch the newest published ERCOT day-ahead prices and give the best hourly charge and
    discharge schedule for that day. This is a plan for a person to review, not an order."""
    if hub not in data.HUBS:
        raise ValueError(f"unknown hub {hub!r}; choose one of {data.HUBS}")
    b = Battery(power_mw, duration_h, efficiency, wear_cost)
    day, prices = _latest_day_ahead(hub)
    return {"hub": hub, "delivery_day": day, "battery": asdict(b), **_hourly_plan(prices, b),
            "assumes": "Battery is empty at midnight and settles at these prices.", "scope": SCOPE}


ALL = [data_status, market_summary, compare_strategies, revenue_drivers, compare_contract,
       plan_next_day]

INSTRUCTIONS = """You analyse battery storage revenue in ERCOT for owners, developers and engineers.

- Take every number from a tool result. If no tool gives it, say you do not have it.
- Start with data_status when dates matter, and state the hub, period and battery you used.
- "ceiling" is perfect foresight. Never present it as achievable revenue.
- State the scope limits that matter for the question, above all that results are energy only.
- Contract terms come from the user. Ask for them; do not guess.
- Past revenue is not a forecast. You do not place orders or give investment advice.
- Answer in the user's language, lead with the answer, and keep it short."""
