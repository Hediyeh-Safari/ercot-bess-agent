import asyncio
import json
import sys

import pytest

from bessagent import tools

SPAN = ("HB_WEST", "2026-03-01", "2026-03-21")


def test_clock_change_day_has_23_hours():
    from bessagent import data
    df = data.load("HB_WEST", "2026-03-08", "2026-03-08")
    assert len(df) == 92 and df.notna().all().all()


def test_monthly_revenue_adds_up():
    r = tools.revenue_drivers(*SPAN)
    assert sum(r["revenue_usd_by_month"].values()) == pytest.approx(r["revenue_usd"], abs=5)


def test_toll_is_prorated():
    r = tools.compare_contract(*SPAN, toll_per_kw_month=3.1, floor_per_kw_month=0,
                               owner_share_above_floor=1)
    owner = r["owner_receives"]
    assert owner["toll"]["total_usd"] == pytest.approx(3.1 * 100_000 * 21 / 31, abs=1)
    assert owner["floor_and_share"]["total_usd"] == owner["merchant"]["total_usd"]


def test_bad_inputs_are_refused():
    with pytest.raises(ValueError):
        tools.market_summary("HB_MOON", "2026-03-01", "2026-03-02")
    with pytest.raises(ValueError):
        tools.market_summary("HB_WEST", "2019-01-01", "2019-02-01")


def test_mcp_server_answers_a_client():
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client
    import os

    async def talk():
        server = StdioServerParameters(command=sys.executable, args=["-m", "bessagent.server"],
                                       env=dict(os.environ))
        async with stdio_client(server) as (r, w), ClientSession(r, w) as s:
            await s.initialize()
            names = {t.name for t in (await s.list_tools()).tools}
            args = dict(zip(("hub", "start", "end"), SPAN))
            return names, await s.call_tool("market_summary", args)

    names, result = asyncio.run(talk())
    assert names == {f.__name__ for f in tools.ALL}
    assert json.loads(result.content[0].text) == tools.market_summary(*SPAN)


def test_api_tool_schemas_build():
    anthropic = pytest.importorskip("anthropic")
    from bessagent.cli import _as_json
    schema = anthropic.beta_tool(_as_json(tools.compare_contract)).to_dict()
    assert "toll_per_kw_month" in schema["input_schema"]["required"]
