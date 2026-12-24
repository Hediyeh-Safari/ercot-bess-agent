"""Compare the stored prices with other ERCOT reports that cover the same hours.

The project uses yearly files (13060 and 13061). This check downloads the separate daily
day-ahead report (12331) and 15-minute real-time report (12301) and compares every shared price.
"""
import io
import json
import zipfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from bessagent import data


def report(number: int, last: int | None = None) -> pd.DataFrame:
    docs = json.loads(data._get(data.LIST_URL.format(number)))
    docs = [d["Document"] for d in docs["ListDocsByRptTypeRes"]["DocumentList"]
            if d["Document"]["FriendlyName"].endswith("csv")]

    def read(doc):
        with zipfile.ZipFile(io.BytesIO(data._get(data.FILE_URL.format(doc["DocID"])))) as z:
            return pd.read_csv(z.open(z.namelist()[0])).rename(columns=str.strip)

    with ThreadPoolExecutor(8) as pool:
        return pd.concat(pool.map(read, docs[-last:] if last else docs))


def compare(name: str, other: pd.DataFrame, keys: list[str], year: int) -> None:
    ours = pd.read_parquet(data.data_dir() / f"{name}_{year}.parquet")
    point = next(c for c in other if c in ("SettlementPoint", "SettlementPointName"))
    other = other.assign(hub=other[point].str.strip(), date=pd.to_datetime(other["DeliveryDate"]))
    other = other[other["hub"].isin(data.HUBS)].pivot_table(
        index=keys, columns="hub", values="SettlementPointPrice")
    both = ours[~ours["repeated"]].set_index(keys)[data.HUBS].join(
        other, rsuffix="_other", how="inner")
    gap = np.abs(both[data.HUBS].to_numpy()
                 - both[[h + "_other" for h in data.HUBS]].to_numpy())
    print(f"{name}: {gap.size} prices compared, largest difference {gap.max():.2f} $/MWh")
    if gap.size == 0 or gap.max() > 0.005:
        raise SystemExit(f"{name} prices do not match")


if __name__ == "__main__":
    latest = data.years_available()[-1]
    da = report(12331)
    compare("dam", da.assign(hour=da["HourEnding"].str[:2].astype(int)), ["date", "hour"], latest)
    rt = report(12301, last=300)
    compare("rtm", rt.assign(hour=rt["DeliveryHour"], interval=rt["DeliveryInterval"]),
            ["date", "hour", "interval"], latest)
