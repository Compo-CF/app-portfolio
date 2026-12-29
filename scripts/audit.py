"""Recount AdMob and Google Play from source and compare with data/portfolio.json.

Run from the Audit workflow, where the credentials live. Reads only. Prints
figures the dashboard already publishes; never ids of accounts or ad units.
"""
import csv
import io
import json
import os
import re
import sys
import zipfile
from collections import defaultdict
from datetime import date, timedelta

import requests

sys.path.insert(0, os.path.dirname(__file__))
import admob  # noqa: E402
import play  # noqa: E402
from admob_detail import report  # noqa: E402

D = json.load(open("data/portfolio.json", encoding="utf-8"))
APPS = {a["id"]: a for a in D["apps"]}
problems = []


def check(ok, text):
    print(("OK    " if ok else "DIFF  ") + text)
    if not ok:
        problems.append(text)


def day(v):
    v = v.replace("-", "")
    return f"{v[:4]}-{v[4:6]}-{v[6:]}"


def audit_admob():
    pub, tok = os.environ["ADMOB_PUBLISHER_ID"], admob._access_token()
    start, end = date(2026, 5, 1), date.today()
    total = {day(r["DATE"]): r["ESTIMATED_EARNINGS"]
             for r in report(pub, tok, start, end, ["DATE"])}
    held = D["admob"]
    recent = (end - timedelta(days=1)).isoformat()
    off = [(d, round(total.get(d, 0), 2), held.get(d, 0)) for d in sorted(set(total) | set(held))
           if d < recent and abs(total.get(d, 0) - held.get(d, 0)) > .011]
    check(not off, f"AdMob daily totals: source {sum(total.values()):.2f}, page {sum(held.values()):.2f}, days off {off}")
    ids, names = admob._app_ids(pub, tok, play.PACKAGES)
    r = requests.get(f"{admob.API}/accounts/{pub}/apps", params={"pageSize": 200},
                     headers={"Authorization": f"Bearer {tok}"}, timeout=60).json()
    print(f"AdMob apps: {len(r.get('apps', []))}")
    for a in r.get("apps", []):
        sid = ids.get(a["appId"])
        print(f"   {names[a['appId']][:34]:34} {a.get('platform'):8} -> {(APPS.get(sid) or {}).get('name', 'NOT CREDITED')[:24]}")
    # APP's value is the AdMob app id; ask raw so the label is not returned instead.
    body = {"reportSpec": {"dateRange": {
        "startDate": {"year": start.year, "month": start.month, "day": start.day},
        "endDate": {"year": end.year, "month": end.month, "day": end.day}},
        "dimensions": ["DATE", "APP"],
        "metrics": ["ESTIMATED_EARNINGS", "AD_REQUESTS", "IMPRESSIONS"]}}
    src, req, lost, first = defaultdict(float), defaultdict(int), defaultdict(float), {}
    for c in requests.post(f"{admob.API}/accounts/{pub}/networkReport:generate", json=body,
                           headers={"Authorization": f"Bearer {tok}"}, timeout=90).json():
        row = c.get("row")
        if not row:
            continue
        aid = row["dimensionValues"]["APP"]["value"]
        d = day(row["dimensionValues"]["DATE"]["value"])
        usd = int(row["metricValues"].get("ESTIMATED_EARNINGS", {}).get("microsValue", 0)) / 1e6
        n = int(row["metricValues"].get("AD_REQUESTS", {}).get("integerValue", 0))
        sid = ids.get(aid)
        if sid:
            src[sid] += usd
            req[sid] += n
            if usd:
                first[sid] = min(first.get(sid, d), d)
        else:
            lost[names.get(aid, "?")] += usd
    for sid in sorted(set(src) | {i for i, a in APPS.items() if a["ads"]}, key=lambda s: -src[s]):
        mine = sum((APPS[sid]["ads"] or {}).values()) if sid in APPS else 0
        check(abs(src[sid] - mine) < .15 + .005 * len((APPS.get(sid) or {}).get("ads") or {}),
              f"ads {(APPS.get(sid) or {}).get('name', sid)[:24]}: source {src[sid]:.2f} since {first.get(sid)}, page {mine:.2f}")
    check(not any(v >= .01 for v in lost.values()), f"earnings on apps with no store link: {dict(lost)}")


def audit_play():
    from google.cloud import storage
    cl = storage.Client(project=play.PROJECT)
    groups = defaultdict(list)
    for b in cl.list_blobs(play.BUCKET):
        groups["/".join(b.name.split("/")[:2]) if b.name.startswith("stats/") else b.name.split("/")[0]].append(b)
    print("Play folders:", {k: len(v) for k, v in groups.items()})
    inst = defaultdict(dict)
    newest = {}
    for b in groups.get("stats/installs", []):
        m = re.search(r"installs_([\w.]+?)_(\d{6})_overview\.csv$", b.name)
        if not m:
            continue
        for r in csv.DictReader(io.StringIO(b.download_as_bytes().decode("utf-16"))):
            inst[m.group(1)][r["Date"]] = int(r["Daily User Installs"] or 0)
            newest[m.group(1)] = max(newest.get(m.group(1), ""), r["Date"])
    for pkg, s in sorted(inst.items()):
        a = APPS.get(play.PACKAGES.get(pkg)) or {}
        mine = (a.get("android") or {}).get("installs") or {}
        off = [(d, s.get(d), mine.get(d)) for d in sorted(set(s) | set(mine)) if s.get(d, 0) != mine.get(d, 0)]
        check(bool(a) and not off, f"Play installs {pkg}: source {sum(s.values())} through {newest[pkg]}, page {sum(mine.values())}, off {off[:5]}")
    print("Play packages with no install file:", sorted(set(play.PACKAGES) - set(inst)))
    for folder in ("earnings", "sales"):
        for b in sorted(groups.get(folder, []), key=lambda b: b.name):
            if not b.name.endswith(".zip"):
                continue
            z = zipfile.ZipFile(io.BytesIO(b.download_as_bytes()))
            for n in z.namelist():
                raw = z.read(n)
                try:
                    t = raw.decode("utf-8-sig")
                except UnicodeDecodeError:
                    t = raw.decode("utf-16")
                rows = list(csv.DictReader(io.StringIO(t)))
                if folder == "earnings":
                    agg = defaultdict(float)
                    for r in rows:
                        agg[r.get("Package ID"), r.get("Transaction Type"), r.get("Merchant Currency")] += float(r.get("Amount (Merchant Currency)") or 0)
                    print("earnings", re.search(r"\d{6}", b.name).group(), len(rows), {k: round(v, 2) for k, v in agg.items()})
                else:
                    print("sales", re.search(r"\d{6}", b.name).group(), "updated", b.updated.date(), len(rows), [
                        (r.get("Order Charged Date"), r.get("Financial Status"), (r.get("Product ID") or r.get("Package ID")), r.get("SKU ID"),
                         r.get("Currency of Sale"), r.get("Item Price"), r.get("Taxes Collected"), r.get("Charged Amount")) for r in rows])
    e = play.earnings()
    for sid, cur in e["apps"].items():
        mine = (APPS[sid].get("android") or {}).get("revenue") or {}
        check(all(abs(v - (mine.get(c) or {}).get(d, 0)) < .011 for c, s in cur.items() for d, v in s.items()),
              f"Play earnings {APPS[sid]['name'][:20]}: {cur}")
    rec = play.recent_net(play.sales(e["through"]))
    check(rec == D["play"]["recent"]["apps"], f"Play recent sales: source {rec}")


for f in (audit_admob, audit_play):
    print(f"\n== {f.__name__}")
    try:
        f()
    except Exception as x:  # noqa: BLE001
        check(False, f"{f.__name__} stopped: {type(x).__name__}: {str(x)[:200]}")
print(f"\n{len(problems)} difference(s)")
for p in problems:
    print(" -", p)
