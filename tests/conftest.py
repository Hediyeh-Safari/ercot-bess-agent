from pathlib import Path

import pytest


@pytest.fixture(autouse=True)
def sample_prices(monkeypatch):
    monkeypatch.setenv("BESS_AGENT_DATA", str(Path(__file__).parent / "data"))
    from bessagent import tools
    tools._run.cache_clear()
