"""First-time downloads per UTC day, from Apple's Analytics Reports API.

Why not the sales report: the daily sales summary buckets by Pacific-time day
and counts download *units* by product type, so its days never line up with
App Store Connect's App Analytics pages, which use UTC days and count each
Apple ID's first download once. A spike in a US evening landed on different
days in the two (Cosmica, 11 Oct 2026: 52 here vs 28 in App Analytics), which
made the dashboard disagree with the page Anthony checks it against.

How the API works (Apple, "Downloading analytics reports"):
  1. POST an analyticsReportRequest per app. ONGOING keeps producing reports;
     ONE_TIME_SNAPSHOT returns history back to 1 Jan 2024 once. The first
     reports take 1-2 days to appear after a request is created.
  2. Each request has reports; the one wanted is "App Downloads Standard",
     category COMMERCE.
  3. Each report has instances (one per processingDate and granularity).
     An instance can restate full data for past dates, so later instances
     override earlier ones day by day.
  4. Each instance has one or more gzipped segments: delimited text with
     Date, App Apple Identifier, Download Type, ... , Counts.

Only "First-time Download" rows are counted, matching what the dashboard has
always meant by a download.

Creating requests needs an Admin key; listing and downloading also works with
Sales and Reports. An ONGOING request that goes unread for a long time becomes
stoppedDueToInactivity, and ensure_requests replaces it.
"""

import csv
import gzip
import io
from datetime import date

import requests

ASC = "https://api.appstoreconnect.apple.com/v1"
DOWNLOAD_TYPE = "first-time download"


class Client:
    def __init__(self, token_fn):
        self._token = token_fn

    def _headers(self):
        return {"Authorization": f"Bearer {self._token()}"}

    def get(self, path_or_url, params=None):
        url = path_or_url if path_or_url.startswith("http") else f"{ASC}/{path_or_url}"
        r = requests.get(url, headers=self._headers(), params=params, timeout=60)
        if r.status_code != 200:
            # Loud rather than silent: a bad filter value comes back as a 400
            # and would otherwise look exactly like "no reports yet".
            print(f"  analytics: GET {url.split('/v1/')[-1]} -> HTTP {r.status_code}")
            return None
        return r.json()

    def get_all(self, path, params=None):
        """Every item across pages (follows links.next)."""
        items, page = [], self.get(path, params)
        while page:
            items.extend(page.get("data") or [])
            nxt = (page.get("links") or {}).get("next")
            page = self.get(nxt) if nxt else None
        return items

    def post(self, path, body):
        r = requests.post(f"{ASC}/{path}", headers=self._headers(), json=body, timeout=60)
        try:
            payload = r.json() if r.content else {}
        except ValueError:
            payload = {}
        return r.status_code, payload


def ensure_requests(client, app_id):
    """The app's usable report requests, creating whatever is missing.

    Returns (ongoing_ids, snapshot_ids). Creating fails without an Admin key;
    that is reported and skipped rather than fatal, so the rest of the
    dashboard still refreshes.
    """
    existing = client.get_all(f"apps/{app_id}/analyticsReportRequests")
    ongoing, snapshot = [], []
    for item in existing:
        a = item.get("attributes") or {}
        if a.get("stoppedDueToInactivity"):
            continue
        if a.get("accessType") == "ONGOING":
            ongoing.append(item["id"])
        elif a.get("accessType") == "ONE_TIME_SNAPSHOT":
            snapshot.append(item["id"])

    for access, held in (("ONGOING", ongoing), ("ONE_TIME_SNAPSHOT", snapshot)):
        if held:
            continue
        status, body = client.post("analyticsReportRequests", {
            "data": {
                "type": "analyticsReportRequests",
                "attributes": {"accessType": access},
                "relationships": {"app": {"data": {"type": "apps", "id": app_id}}},
            }
        })
        if status in (200, 201) and (body.get("data") or {}).get("id"):
            held.append(body["data"]["id"])
            print(f"  analytics: requested {access} for {app_id} (first data in 1-2 days)")
        else:
            print(f"  analytics: could not request {access} for {app_id}: HTTP {status}")
    return ongoing, snapshot


def _downloads_report_ids(client, request_id):
    """The standard App Store Downloads report(s) under one request."""
    out = []
    # The API's category value is COMMERCE (the docs' prose calls it "App
    # Store Commerce"; APP_STORE_COMMERCE is rejected with a 400).
    for item in client.get_all(f"analyticsReportRequests/{request_id}/reports",
                               {"filter[category]": "COMMERCE"}):
        name = ((item.get("attributes") or {}).get("name") or "").lower()
        # Apple's names read like "App Downloads Standard". Matched loosely so a
        # rename to "App Store Downloads Standard" doesn't silently drop it, and
        # the detailed variant (same counts, more privacy noise) is skipped.
        if "download" in name and "standard" in name and "pre-order" not in name:
            out.append(item["id"])
    return out


def _parse_segment(raw, app_id):
    """{date: first-time downloads} from one decompressed segment."""
    text = raw.decode("utf-8-sig", "replace")
    first = text.split("\n", 1)[0]
    delim = "\t" if first.count("\t") > first.count(",") else ","
    totals = {}
    for row in csv.DictReader(io.StringIO(text), delimiter=delim):
        if (row.get("App Apple Identifier") or "").strip() not in ("", app_id):
            continue
        if (row.get("Download Type") or "").strip().lower() != DOWNLOAD_TYPE:
            continue
        day = (row.get("Date") or "").strip()[:10]
        try:
            n = int(float(row.get("Counts") or 0))
        except ValueError:
            continue
        if day:
            totals[day] = totals.get(day, 0) + n
    return totals


def _instance_totals(client, instance_id, app_id):
    totals = {}
    for seg in client.get_all(f"analyticsReportInstances/{instance_id}/segments"):
        url = (seg.get("attributes") or {}).get("url")
        if not url:
            continue
        # Presigned download link: no Authorization header, or the storage
        # host rejects the request.
        r = requests.get(url, timeout=120)
        if r.status_code != 200:
            continue
        try:
            raw = gzip.decompress(r.content)
        except OSError:
            raw = r.content
        for day, n in _parse_segment(raw, app_id).items():
            totals[day] = totals.get(day, 0) + n
    return totals


# ---------------------------------------------------------------------------
# Store funnel and engagement (2026-12-07)
#
# The same report requests carry far more than downloads. Three standard
# reports are read, each one daily and restated the same way the downloads
# report is (later instances replace the days they cover):
#
#   App Store Discovery and Engagement Standard (APP_STORE_ENGAGEMENT)
#       Event = Impression | Page view, with Counts and Unique Counts.
#       Unique Counts is what App Analytics shows as impressions/page views.
#   App Store Installation and Deletion Standard (APP_USAGE)
#       Event = Install | Delete. Installs here include redownloads, which
#       makes them the right denominator for retention below.
#   App Sessions Standard (APP_USAGE)
#       Sessions, Total Session Duration (seconds), Unique Devices, and the
#       App Download Date of the devices in each row.
#
# Retention is derived, not reported. A sessions row dated D whose download
# date is X says that many devices that installed on X were active on D. Kept
# as r1/r7/r28[D]; the page divides by installs on D - age. Unique Devices are
# summed across rows, which can count a device twice if it changed app
# version mid-day: close enough for a trend, and the page says it is an
# estimate.
#
# Apple's "App Crashes" report exists but holds no instances for any app on
# this account (checked 2026-12-07), so crashes come from Google Play only.

USAGE_REPORTS = {
    # key: (category, words that must all appear in the report name)
    "engagement": ("APP_STORE_ENGAGEMENT", ("discovery", "engagement", "standard")),
    "installs": ("APP_USAGE", ("installation", "deletion", "standard")),
    "sessions": ("APP_USAGE", ("sessions", "standard")),
}
# Purchases, read only for days the daily sales report has not reached
# (early_purchases). Kept out of USAGE_REPORTS: it is a stand-in, not history.
PURCHASES_REPORT = ("COMMERCE", ("purchases", "standard"))
RETENTION_AGES = (1, 7, 28)


def _report_ids(client, request_id, category, words):
    out = []
    for item in client.get_all(f"analyticsReportRequests/{request_id}/reports",
                               {"filter[category]": category}):
        name = ((item.get("attributes") or {}).get("name") or "").lower()
        if all(w in name for w in words):
            out.append(item["id"])
    return out


def _num(row, col):
    try:
        return float((row.get(col) or "0").strip() or 0)
    except ValueError:
        return 0.0


def _usage_rows(raw, app_id):
    text = raw.decode("utf-8-sig", "replace")
    first = text.split("\n", 1)[0]
    delim = "\t" if first.count("\t") > first.count(",") else ","
    for row in csv.DictReader(io.StringIO(text), delimiter=delim):
        if (row.get("App Apple Identifier") or "").strip() not in ("", app_id):
            continue
        day = (row.get("Date") or "").strip()[:10]
        if day:
            yield day, row


def _parse_usage(kind, raw, app_id):
    """{date: {metric: value}} for one segment of one report kind."""
    out = {}
    for day, row in _usage_rows(raw, app_id):
        d = out.setdefault(day, {})
        if kind == "engagement":
            event = (row.get("Event") or "").strip().lower()
            key = {"impression": "impressions", "page view": "pageViews"}.get(event)
            if key:
                d[key] = d.get(key, 0) + _num(row, "Unique Counts")
        elif kind == "installs":
            event = (row.get("Event") or "").strip().lower()
            key = {"install": "installs", "delete": "deletions"}.get(event)
            # "Install" events also carry Manual update and Auto-download
            # (another device of the same Apple ID). Only real new installs
            # count, or updates inflate the retention denominator: Cosmica,
            # Dec 4-6, 146 of 413 "installs" were manual updates.
            dtype = (row.get("Download Type") or "").strip().lower()
            if key == "installs" and dtype not in ("first-time download", "redownload"):
                key = None
            if key:
                d[key] = d.get(key, 0) + _num(row, "Counts")
        elif kind == "sessions":
            d["sessions"] = d.get("sessions", 0) + _num(row, "Sessions")
            d["sessionSeconds"] = d.get("sessionSeconds", 0) + _num(row, "Total Session Duration")
            devices = _num(row, "Unique Devices")
            d["activeDevices"] = d.get("activeDevices", 0) + devices
            got = (row.get("App Download Date") or "").strip()[:10]
            if got:
                try:
                    age = (date.fromisoformat(day) - date.fromisoformat(got)).days
                except ValueError:
                    age = None
                if age in RETENTION_AGES:
                    k = f"r{age}"
                    d[k] = d.get(k, 0) + devices
    return out


def usage(client, app_id, request_ids, since=None):
    """Per-day funnel and engagement figures for one app.

    Returns {metric: {date: value}} with metrics impressions, pageViews,
    installs, deletions, sessions, sessionSeconds, activeDevices, r1, r7, r28.
    A report kind that yields nothing leaves its metrics out, so the caller's
    merge keeps whatever history it already holds.
    """
    by_day = {}
    for kind, (category, words) in USAGE_REPORTS.items():
        instances = []
        for rid in request_ids:
            for report_id in _report_ids(client, rid, category, words):
                for inst in client.get_all(f"analyticsReports/{report_id}/instances",
                                           {"filter[granularity]": "DAILY"}):
                    pdate = ((inst.get("attributes") or {}).get("processingDate") or "")[:10]
                    if since and pdate and pdate < since:
                        continue
                    instances.append((pdate, inst["id"]))
        kind_days = {}
        for _, inst_id in sorted(instances):
            inst_days = {}
            for seg in client.get_all(f"analyticsReportInstances/{inst_id}/segments"):
                url = (seg.get("attributes") or {}).get("url")
                if not url:
                    continue
                r = requests.get(url, timeout=120)
                if r.status_code != 200:
                    continue
                try:
                    raw = gzip.decompress(r.content)
                except OSError:
                    raw = r.content
                for day, vals in _parse_usage(kind, raw, app_id).items():
                    tgt = inst_days.setdefault(day, {})
                    for k, v in vals.items():
                        tgt[k] = tgt.get(k, 0) + v
            # A later instance restates whole days, so it replaces them.
            kind_days.update(inst_days)
        for day, vals in kind_days.items():
            by_day.setdefault(day, {}).update(vals)

    out = {}
    for day, vals in by_day.items():
        for k, v in vals.items():
            out.setdefault(k, {})[day] = int(round(v))
    return {k: dict(sorted(v.items())) for k, v in out.items()}


def early_purchases(client, app_id, request_ids, after, since):
    """{UTC date: {"usd": proceeds, "units": purchases}} for days past `after`.

    Apple's sales report is the figure the money pages count. On 2026-12-29 it
    was still a 404 at noon Central while this report already had the day, so
    the page could say nothing about money App Store Connect was showing.

    These are UTC days, and the sales report uses Pacific ones: the first eight
    hours of a UTC day belong to the previous Pacific day. Adding one to the
    other counts those hours twice, so callers show this figure on its own and
    never add it to a total.
    """
    instances = []
    for rid in request_ids:
        for report_id in _report_ids(client, rid, *PURCHASES_REPORT):
            for inst in client.get_all(f"analyticsReports/{report_id}/instances",
                                       {"filter[granularity]": "DAILY"}):
                pdate = ((inst.get("attributes") or {}).get("processingDate") or "")[:10]
                if pdate and pdate < since:
                    continue
                instances.append((pdate, inst["id"]))
    out = {}
    for _, inst_id in sorted(instances):
        days = {}
        for seg in client.get_all(f"analyticsReportInstances/{inst_id}/segments"):
            url = (seg.get("attributes") or {}).get("url")
            if not url:
                continue
            r = requests.get(url, timeout=120)
            if r.status_code != 200:
                continue
            try:
                raw = gzip.decompress(r.content)
            except OSError:
                raw = r.content
            for day, row in _usage_rows(raw, app_id):
                if day <= after:
                    continue
                t = days.setdefault(day, {"usd": 0.0, "units": 0})
                t["usd"] += _num(row, "Proceeds in USD")
                t["units"] += int(_num(row, "Purchases"))
        out.update(days)
    return {d: {"usd": round(v["usd"], 2), "units": v["units"]}
            for d, v in sorted(out.items())}


def first_time_downloads(client, app_id, request_ids, since=None):
    """{UTC date: first-time downloads} from every daily instance of the
    downloads report under the given requests.

    Instances are applied oldest processingDate first and each one replaces
    the days it covers, because Apple restates full data for past dates in
    later instances (late-arriving events, corrections). `since` limits the
    walk to instances processed on or after that ISO date.
    """
    instances = []
    for rid in request_ids:
        for report_id in _downloads_report_ids(client, rid):
            for inst in client.get_all(f"analyticsReports/{report_id}/instances",
                                       {"filter[granularity]": "DAILY"}):
                pdate = ((inst.get("attributes") or {}).get("processingDate") or "")[:10]
                if since and pdate and pdate < since:
                    continue
                instances.append((pdate, inst["id"]))

    out = {}
    for _, inst_id in sorted(instances):
        out.update(_instance_totals(client, inst_id, app_id))
    return out
