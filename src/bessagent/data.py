"""Download public ERCOT settlement point prices and store them as Parquet.

Reports: 13060 (day-ahead, hourly) and 13061 (real-time, 15 minutes), hubs and load zones.
"""
from __future__ import annotations

import io
import json
import os
import urllib.request
import zipfile
from pathlib import Path

import pandas as pd

LIST_URL = "https://www.ercot.com/misapp/servlets/IceDocListJsonWS?reportTypeId={}"
FILE_URL = "https://www.ercot.com/misdownload/servlets/mirDownload?doclookupId={}"
REPORTS = {"dam": 13060, "rtm": 13061}
HUBS = ["HB_NORTH", "HB_SOUTH", "HB_WEST", "HB_HOUSTON", "HB_PAN"]


def data_dir() -> Path:
    default = Path(__file__).resolve().parents[2] / "data"
    return Path(os.environ.get("BESS_AGENT_DATA", default))


def _get(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=300) as r:
        return r.read()


def _documents(report: int) -> dict[int, str]:
    docs = json.loads(_get(LIST_URL.format(report)))["ListDocsByRptTypeRes"]["DocumentList"]
    return {int(d["Document"]["FriendlyName"].rsplit("_", 1)[1]): d["Document"]["DocID"]
            for d in docs}


def _read_workbook(blob: bytes) -> pd.DataFrame:
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        book = io.BytesIO(z.read(z.namelist()[0]))
    return pd.concat(pd.read_excel(book, sheet_name=None, engine="calamine").values(),
                     ignore_index=True)


def tidy(raw: pd.DataFrame, market: str) -> pd.DataFrame:
    """One row per interval, one column per hub. Rows stay in market time order."""
    raw = raw.rename(columns=lambda c: str(c).strip())
    name = next(c for c in raw if c in ("Settlement Point", "Settlement Point Name"))
    raw = raw[raw[name].isin(HUBS)]
    hour = raw["Hour Ending"].astype(str).str[:2] if market == "dam" else raw["Delivery Hour"]
    out = pd.DataFrame({
        "date": pd.to_datetime(raw["Delivery Date"], format="%m/%d/%Y"),
        "hour": hour.astype(int),
        "repeated": raw["Repeated Hour Flag"].eq("Y"),
        "interval": 1 if market == "dam" else raw["Delivery Interval"].astype(int),
        "hub": raw[name], "price": raw["Settlement Point Price"].astype(float),
    })
    keys = ["date", "hour", "repeated", "interval"]
    if out.duplicated(keys + ["hub"]).any():
        raise ValueError(f"duplicate {market} prices")
    return out.pivot(index=keys, columns="hub", values="price").sort_index().reset_index()


def download(years: list[int]) -> None:
    raw_dir = data_dir() / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    for market, report in REPORTS.items():
        docs = _documents(report)
        for year in years:
            blob = _get(FILE_URL.format(docs[year]))
            (raw_dir / f"{market}_{year}.zip").write_bytes(blob)
            tidy(_read_workbook(blob), market).to_parquet(data_dir() / f"{market}_{year}.parquet")
            print(market, year, "document", docs[year])


def years_available() -> list[int]:
    return sorted(int(p.stem[4:]) for p in data_dir().glob("rtm_*.parquet"))


def load(hub: str, start: str, end: str) -> pd.DataFrame:
    """15-minute table with the real-time price and the day-ahead price of the same hour."""
    if hub not in HUBS:
        raise ValueError(f"unknown hub {hub!r}; choose one of {HUBS}")
    a, b = pd.Timestamp(start), pd.Timestamp(end)
    if a > b:
        raise ValueError("start is after end")
    years = [y for y in years_available() if a.year <= y <= b.year]
    if not years:
        raise ValueError(f"no data for {start} to {end}; years on disk: {years_available()}")
    keys = ["date", "hour", "repeated"]
    parts = []
    for y in years:
        rt = pd.read_parquet(data_dir() / f"rtm_{y}.parquet", columns=[*keys, "interval", hub])
        da = pd.read_parquet(data_dir() / f"dam_{y}.parquet", columns=[*keys, hub])
        parts.append(rt.rename(columns={hub: "rt"}).merge(da.rename(columns={hub: "da"}),
                                                       on=keys, how="left"))
    df = pd.concat(parts, ignore_index=True)
    df = df[df["date"].between(a, b)].reset_index(drop=True)
    if df.empty:
        raise ValueError(f"no data for {start} to {end}")
    df.attrs["last_date"] = str(df["date"].max().date())
    return df


def ancillary(year: int) -> pd.DataFrame:
    """Hourly day-ahead ancillary service prices, $/MW for each hour (report 13091)."""
    with zipfile.ZipFile(io.BytesIO(_get(FILE_URL.format(_documents(13091)[year])))) as z:
        name, blob = z.namelist()[0], z.read(z.namelist()[0])
    if name.endswith("csv"):
        df = pd.read_csv(io.BytesIO(blob))
    else:
        df = pd.read_excel(io.BytesIO(blob), header=None, engine="calamine")
        top = df.index[df.eq("Delivery Date").any(axis=1)][0]
        df = df.iloc[top + 1:].set_axis(df.iloc[top].astype(str), axis=1)
    df.columns = [str(c).strip() for c in df.columns]
    return df[["REGUP", "REGDN", "RRS", "ECRS", "NSPIN"]].astype(float)
