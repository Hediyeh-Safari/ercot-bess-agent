import numpy as np
import pytest
from scipy.optimize import linprog

from bessagent import data
from bessagent.engine import DT, STRATEGIES, Battery, backtest, dispatch

SPAN = ("HB_WEST", "2026-03-01", "2026-03-21")


def net(r):
    return (r["revenue"] - r["wear"]).sum()


def test_ceiling_matches_linear_program():
    """An independent solver finds the same optimum on a week of real prices."""
    df, b = data.load("HB_WEST", "2026-03-01", "2026-03-07"), Battery()
    p, n = df["rt"].to_numpy(), len(df)
    d_max, c_max = b.power_mw * DT, b.max_steps()[1] * b.quantum / b.efficiency
    cost = np.r_[-(p - b.wear_cost), p]
    L = np.tril(np.ones((n, n)))
    soc = np.hstack([-L, L * b.efficiency])
    bounds = [(0, d_max if x >= 0 else 0) for x in p] + [(0, c_max)] * n
    lp = linprog(cost, A_ub=np.vstack([soc, -soc]),
                 b_ub=np.r_[np.full(n, b.power_mw * b.duration_h), np.zeros(n)], bounds=bounds)
    assert lp.success
    assert net(backtest(df, b, "ceiling")) == pytest.approx(-lp.fun, rel=1e-3)


@pytest.mark.parametrize("strategy", STRATEGIES)
def test_battery_limits_hold(strategy):
    b = Battery()
    r = backtest(data.load(*SPAN), b, strategy)
    assert r["soc_mwh"].between(-1e-6, b.power_mw * b.duration_h + 1e-6).all()
    assert (r["discharge_mwh"] <= b.power_mw * DT + 1e-6).all()
    assert (r["charge_mwh"] <= b.power_mw * DT + 1e-6).all()
    stored = r["charge_mwh"].sum() * b.efficiency - r["discharge_mwh"].sum()
    assert stored == pytest.approx(r["soc_mwh"].iloc[-1])


@pytest.mark.parametrize("strategy", ["spike_aware", "follow_day_ahead", "day_ahead"])
def test_no_look_ahead_in_real_time(strategy):
    """Changing later real-time prices must not change earlier decisions."""
    df, b, cut = data.load(*SPAN), Battery(), 900
    changed = df.copy()
    changed.loc[cut:, "rt"] = changed.loc[cut:, "rt"].to_numpy()[::-1] * 3 + 500
    assert (dispatch(df, b, strategy)[:cut] == dispatch(changed, b, strategy)[:cut]).all()


@pytest.mark.parametrize("strategy", ["spike_aware", "day_ahead"])
def test_no_look_ahead_in_day_ahead(strategy):
    """Unpublished day-ahead prices must not matter. Day-ahead bids are due the day before."""
    df, b = data.load(*SPAN), Battery()
    day = df["date"].unique()[12]
    start = int(np.flatnonzero(df["date"] == day)[0])
    # spike_aware sees day 12 from hour ending 15 of day 11; day_ahead plans day 12 without it
    cut = start - 40 if strategy == "spike_aware" else start + 96
    changed = df.copy()
    changed.loc[start:, "da"] = 1000 - changed.loc[start:, "da"]
    assert (dispatch(df, b, strategy)[:cut] == dispatch(changed, b, strategy)[:cut]).all()


def test_ceiling_is_the_upper_limit():
    df, b = data.load(*SPAN), Battery()
    top = net(backtest(df, b, "ceiling"))
    assert all(net(backtest(df, b, s)) <= top + 1 for s in ("spike_aware", "follow_day_ahead"))


def test_rejects_impossible_battery():
    with pytest.raises(ValueError):
        Battery(efficiency=1.2)
