"""Per-unit setup audit: every AdMob app and unit with its IDs, last 7 and 28 days.

Read-only. Prints JSON lines so a local script can join them to the IDs in each app's code.
"""

import json
import os
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(__file__))
from admob import _access_token  # noqa: E402
from admob_apps import _list  # noqa: E402
from admob_detail import API, _d, _error_message  # noqa: E402
import requests  # noqa: E402

METRICS = ["ESTIMATED_EARNINGS", "IMPRESSIONS", "AD_REQUESTS", "MATCHED_REQUESTS", "CLICKS"]


def report(pub, token, start, end, dims):
    body = {"reportSpec": {"dateRange": {"startDate": _d(start), "endDate": _d(end)},
                           "dimensions": dims, "metrics": METRICS}}
    r = requests.post(f"{API}/accounts/{pub}/networkReport:generate", json=body, timeout=60,
                      headers={"Authorization": f"Bearer {token}"})
    if r.status_code != 200:
        print("REFUSED", dims, r.status_code, _error_message(r)[:200])
        return
    for chunk in r.json():
        row = chunk.get("row")
        if row:
            m = row.get("metricValues", {})
            yield {**{k: v.get("value") for k, v in row["dimensionValues"].items()},
                   **{k: float(v.get("microsValue") or 0) / 1e6 if "microsValue" in v
                      else float(v.get("integerValue") or v.get("doubleValue") or 0)
                      for k, v in m.items()}}


def main():
    pub, token = os.environ.get("ADMOB_PUBLISHER_ID"), _access_token()
    if not (pub and token):
        sys.exit("AdMob credentials missing")
    for kind in ("apps", "adUnits"):
        for x in _list(pub, token, kind):
            print("JSON", json.dumps({"kind": kind, **x}))
    end = date.today() - timedelta(days=1)
    for days in (7, 28):
        start = end - timedelta(days=days - 1)
        for dims in (["APP", "PLATFORM", "AD_UNIT"], ["APP", "PLATFORM", "SERVING_RESTRICTION"],
                     ["APP", "PLATFORM", "GMA_SDK_VERSION"],
                     ["APP", "PLATFORM", "COUNTRY"],
                     ["APP", "PLATFORM", "COUNTRY", "SERVING_RESTRICTION"]):
            for row in report(pub, token, start, end, dims):
                print("JSON", json.dumps({"kind": "+".join(dims), "days": days,
                                          "from": str(start), "to": str(end), **row}))
    for row in report(pub, token, end - timedelta(days=27), end, ["APP", "PLATFORM", "DATE"]):
        print("JSON", json.dumps({"kind": "daily", **row}))


if __name__ == "__main__":
    main()
