"""Battery dispatch by dynamic programming, and backtests that never see the future.

State of charge (SOC) is counted in MWh that can be delivered to the grid, so all losses sit on
the charging side. The battery is a price taker at a trading hub.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numba import njit

DT = 0.25  # hours per real-time settlement interval


@dataclass(frozen=True)
class Battery:
    power_mw: float = 100.0
    duration_h: float = 2.0
    efficiency: float = 0.85        # AC round trip
    wear_cost: float = 10.0         # $ per MWh discharged; used in decisions and reported apart
    steps_per_interval: int = 20    # SOC grid steps in 15 minutes of full discharge

    def __post_init__(self):
        if not (self.power_mw > 0 and 0.25 <= self.duration_h <= 12):
            raise ValueError("power must be positive and duration between 0.25 and 12 hours")
        if not 0.5 <= self.efficiency <= 1:
            raise ValueError("efficiency must be between 0.5 and 1")
        if self.wear_cost < 0:
            raise ValueError("wear cost cannot be negative")

    @property
    def quantum(self) -> float:
        """MWh per SOC step."""
        return self.power_mw * DT / self.steps_per_interval

    @property
    def levels(self) -> int:
        return round(self.duration_h / DT * self.steps_per_interval) + 1

    def max_steps(self) -> tuple[int, int]:
        """Largest discharge and charge in 15 minutes, in SOC steps."""
        n = self.steps_per_interval
        return n, int(np.floor(n * self.efficiency + 1e-9))


# Settings of the real-time strategy, chosen on 2024-2025 and then left alone.
BAND = 200.0        # $/MWh; smaller gaps between real-time and day-ahead prices are ignored
HORIZON = 144       # look-ahead in 15-minute intervals (36 h)
PUBLISH_HOUR = 14   # tomorrow's day-ahead prices are treated as public after this hour


@njit(cache=True)
def _targets(value, price, q, eta, wear):
    """SOC levels to charge up to and to discharge down to at this price.

    `value` is concave in SOC. Charging pays below the first level, discharging above the second.
    Discharging at a negative price is not allowed, which also keeps the value concave.
    """
    sell, buy = q * (price - wear), q * price / eta
    n = value.size
    up = 0
    while up < n - 1 and value[up + 1] - value[up] > buy + 1e-9:
        up += 1
    if price < 0:
        return up, n - 1
    down = up
    while down < n - 1 and value[down + 1] - value[down] >= sell - 1e-9:
        down += 1
    return up, down


@njit(cache=True)
def _move(s, up, down, kd, kc):
    """SOC step change at level s. Positive means charging."""
    if s < up:
        return min(kc, up - s)
    return -min(kd, s - down) if s > down else 0


@njit(cache=True)
def _backup(value, price, q, eta, wear, kd, kc, out):
    """out[s] = best of trading now at `price` plus the value of the SOC left over."""
    up, down = _targets(value, price, q, eta, wear)
    for s in range(value.size):
        k = _move(s, up, down, kd, kc)
        cash = -k * q * price / eta if k > 0 else -k * q * (price - wear)
        out[s] = value[s + k] + cash


@njit(cache=True)
def _known_path(price, s0, n, q, eta, wear, kd, kc):
    """Optimal moves when every price in `price` is known."""
    T = price.size
    values = np.zeros((T + 1, n))
    for t in range(T - 1, -1, -1):
        _backup(values[t + 1], price[t], q, eta, wear, kd, kc, values[t])
    moves = np.zeros(T, np.int64)
    s = s0
    for t in range(T):
        up, down = _targets(values[t + 1], price[t], q, eta, wear)
        moves[t] = _move(s, up, down, kd, kc)
        s += moves[t]
    return moves


@njit(cache=True)
def _offer_path(rt, da, day_end, n, q, eta, wear, kd, kc, band, horizon):
    """Day-ahead plan that breaks away only when real time moves far from it.

    Stored energy is valued on published day-ahead prices. Most gaps between real-time and
    day-ahead prices are noise, and reacting to them loses money, so gaps inside `band` are
    ignored. Larger ones (spikes) move the battery.
    """
    T = rt.size
    moves = np.zeros(T, np.int64)
    s = 0
    value, nxt = np.zeros(n), np.zeros(n)
    for t in range(T):
        value[:] = 0.0
        for h in range(horizon - 1, 0, -1):
            u = t + h
            while u >= day_end[t]:  # beyond the published prices, repeat the last known day
                u -= 96
            _backup(value, da[max(u, 0)], q, eta, wear, kd, kc, nxt)
            value, nxt = nxt, value
        price = rt[t] if abs(rt[t] - da[t]) > band else da[t]
        up, down = _targets(value, price, q, eta, wear)
        moves[t] = _move(s, up, down, kd, kc)
        s += moves[t]
    return moves


def _published_until(df) -> np.ndarray:
    """Index after the last interval whose day-ahead price is public at each interval."""
    day = df["date"].factorize()[0]
    ends = np.r_[np.flatnonzero(np.diff(day)) + 1, len(df)]
    tomorrow = df["hour"].to_numpy() > PUBLISH_HOUR
    return ends[np.minimum(day + tomorrow, len(ends) - 1)]


def _daily_schedule(df, plan: np.ndarray, b: Battery) -> np.ndarray:
    """Fixed hourly schedule, planned one day at a time on `plan`. SOC carries over."""
    kd, kc = (4 * k for k in b.max_steps())
    moves = np.zeros(len(df), np.int64)
    soc = 0
    for idx in df.groupby("date").indices.values():
        hourly = _known_path(plan[idx][::4], soc, b.levels, b.quantum, b.efficiency, b.wear_cost,
                             kd, kc)
        for h, m in enumerate(hourly):      # spread the hour evenly over its four intervals
            cum = np.round(np.arange(5) * m / 4).astype(np.int64)
            moves[idx[4 * h:4 * h + 4]] = np.diff(cum)
        soc += hourly.sum()
    return moves


STRATEGIES = {
    "ceiling": "Perfect foresight of real-time prices. Not achievable; used as the upper limit.",
    "spike_aware": "Follows the published day-ahead prices and breaks away on real-time spikes. "
                   "No future information.",
    "follow_day_ahead": "Fixed schedule from the published day-ahead prices, settled in real time.",
    "day_ahead": "Schedule sold day-ahead, planned on the average of the previous 7 days.",
}


def dispatch(df, b: Battery, strategy: str) -> np.ndarray:
    """SOC step change in every interval."""
    rt, da = df["rt"].to_numpy(), df["da"].to_numpy()
    kd, kc = b.max_steps()
    args = (b.quantum, b.efficiency, b.wear_cost, kd, kc)
    if strategy == "ceiling":
        return _known_path(rt, 0, b.levels, *args)
    if strategy == "spike_aware":
        return _offer_path(rt, da, _published_until(df), b.levels, *args, BAND, HORIZON)
    if strategy == "follow_day_ahead":
        return _daily_schedule(df, da, b)
    if strategy == "day_ahead":
        return _daily_schedule(df, week_average(df), b)
    raise ValueError(f"unknown strategy {strategy!r}; choose one of {list(STRATEGIES)}")


def week_average(df) -> np.ndarray:
    """Day-ahead outlook when bids are due: mean of the same hour in the previous 7 days."""
    table = df.pivot_table(index="date", columns="hour", values="da")
    past = table.ffill(axis=1).shift(1).rolling(7, min_periods=1).mean()
    hour = df["hour"].to_numpy() - 1
    day = df["date"].factorize()[0]
    return np.nan_to_num(past.to_numpy()[day, hour], nan=0.0)


def settle(df, moves: np.ndarray, b: Battery, strategy: str):
    """Add grid energy, SOC and cash flow to the price table."""
    price = df["da" if strategy == "day_ahead" else "rt"]
    out = df.copy()
    out["discharge_mwh"] = np.maximum(-moves, 0) * b.quantum
    out["charge_mwh"] = np.maximum(moves, 0) * b.quantum / b.efficiency
    out["soc_mwh"] = np.cumsum(moves) * b.quantum
    out["revenue"] = price * (out["discharge_mwh"] - out["charge_mwh"])
    out["wear"] = out["discharge_mwh"] * b.wear_cost
    return out


def backtest(df, b: Battery, strategy: str):
    return settle(df, dispatch(df, b, strategy), b, strategy)
