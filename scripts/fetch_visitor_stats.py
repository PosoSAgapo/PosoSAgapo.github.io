#!/usr/bin/env python3
"""Fetch visitor totals from GoatCounter and write the JSON the footer map reads.

Runs in the Pages deploy workflow, before the Jekyll build, so the numbers ship
as a static same-origin file and the API token never reaches the browser.

  GOATCOUNTER_TOKEN   API token with the "Read statistics" permission (required)

The site code and the start date come from analytics.goatcounter in _config.yml.

Visits counted before GoatCounter was set up live in _data/visitor_baseline.json
and are added on top, so the map keeps the history from the previous counter.

Usage:
  python scripts/fetch_visitor_stats.py assets/data/visitors.json

Exits non-zero without touching the output file if anything fails, so the
caller can fall back to the previously deployed copy.
"""
import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
CONFIG = os.path.join(ROOT, "_config.yml")
BASELINE = os.path.join(ROOT, "_data", "visitor_baseline.json")


def read_config():
    """Pull code/since out of the goatcounter block without needing PyYAML."""
    text = open(CONFIG, encoding="utf-8").read()
    block = re.search(r"^\s+goatcounter:\s*\n((?:[ \t]+\S.*\n?)+)", text, re.M)
    values = {}
    if block:
        for key, value in re.findall(r"^\s+(\w+)\s*:\s*\"?([^\"#\n]*?)\"?\s*(?:#.*)?$", block.group(1), re.M):
            values[key] = value.strip()
    return values.get("code", ""), values.get("since", "")


def get(base, token, path, **params):
    url = f"{base}{path}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "User-Agent": "visitor-stats-fetch/1.0",
    })
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code != 429 or attempt == 3:
                raise
            time.sleep(2 + attempt * 2)     # the API allows 4 requests a second


def main():
    output = sys.argv[1]
    code, since = read_config()
    token = os.environ.get("GOATCOUNTER_TOKEN", "")
    if not code:
        sys.exit("analytics.goatcounter.code is empty in _config.yml; nothing to fetch")
    if not token:
        sys.exit("GOATCOUNTER_TOKEN is not set; nothing to fetch")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", since):
        sys.exit("analytics.goatcounter.since must be a YYYY-MM-DD date")

    base = f"https://{code}.goatcounter.com/api/v0"
    now = datetime.datetime.now(datetime.timezone.utc).replace(minute=0, second=0, microsecond=0)
    window = {"start": f"{since}T00:00:00Z", "end": now.strftime("%Y-%m-%dT%H:%M:%SZ")}

    total = get(base, token, "/stats/total", **window)["total"]

    countries, unknown, offset = [], 0, 0
    while True:
        time.sleep(0.3)
        page = get(base, token, "/stats/locations", limit=100, offset=offset, **window)
        rows = page.get("stats") or []
        for row in rows:
            country = (row.get("id") or "").upper()
            if re.fullmatch(r"[A-Z]{2}", country):
                countries.append({"code": country, "name": row.get("name") or country,
                                  "count": row["count"]})
            else:
                unknown += row["count"]
        offset += len(rows)
        if not page.get("more") or not rows:
            break

    # Fold in the totals carried over from the previous counter.
    if os.path.exists(BASELINE):
        baseline = json.load(open(BASELINE, encoding="utf-8"))
        merged = {c["code"]: c for c in countries}
        for old in baseline.get("countries", []):
            if old["code"] in merged:
                merged[old["code"]]["count"] += old["count"]
            else:
                merged[old["code"]] = dict(old)
        countries = list(merged.values())
        carried = sum(c["count"] for c in baseline.get("countries", [])) + baseline.get("unknown", 0)
        total += carried
        unknown += baseline.get("unknown", 0)
        since = min(since, baseline.get("since", since))

    countries.sort(key=lambda c: (-c["count"], c["name"]))
    result = {
        "updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "since": since,
        "total": total,
        "unknown": unknown,
        "countries": countries,
    }
    os.makedirs(os.path.dirname(os.path.abspath(output)), exist_ok=True)
    with open(output, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, separators=(",", ":"))
    print(f"{total} visits, {len(countries)} countries, {unknown} unlocated -> {output}")


if __name__ == "__main__":
    main()
