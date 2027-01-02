"""Economic series for the G20 (BIS, IMF, OECD). Python 3.12+, standard library only. Run from the repository root.
Every country gets the same series and the same treatment. OECD monthly series back up BIS when it is unreachable."""
import csv
import http.client
import io
import json
import math
import os
import re
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

# ISO3, BIS area, currency, monetary area, OECD area, IMF area
ROWS = """ARG AR ARS AR ARG ARG
AUS AU AUD AU AUS AUS
BRA BR BRL BR BRA BRA
CAN CA CAD CA CAN CAN
CHN CN CNY CN CHN CHN
DEU DE EUR XM EA17 DEU
FRA FR EUR XM EA17 FRA
GBR GB GBP GB GBR GBR
IDN ID IDR ID IDN IDN
IND IN INR IN IND IND
ITA IT EUR XM EA17 ITA
JPN JP JPY JP JPN JPN
KOR KR KRW KR KOR KOR
MEX MX MXN MX MEX MEX
RUS RU RUB RU RUS RUS
SAU SA SAR SA SAU SAU
TUR TR TRY TR TUR TUR
USA US USD US USA USA
ZAF ZA ZAR ZA ZAF ZAF
EUR XM EUR XM EA17 EURO"""
AREAS = {k: v for k, *v in (line.split() for line in ROWS.splitlines())}
BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS/"
IMF = "https://www.imf.org/external/datamapper/api/v1/"
OECD = "https://sdmx.oecd.org/public/rest/"
FLOW = "DSD_EO@DF_EO"
FILES = {
    "cpi": ("WS_LONG_CPI", "M", ".628", 0),
    "fx": ("WS_XRU", "M", ".{currencies}.A", 2),
    "policy": ("WS_CBPOL", "M", "", 2),
    "daily": ("WS_CBPOL", "D", "", 2),
    "housing": ("WS_SPP", "Q", ".N.628", 0),
}
# Monthly OECD back-ups: flow, key after the areas, measure, allowed extra area codes
BACKUP = {
    "cpi2": ("OECD.SDD.TPS,DSD_G20_PRICES@DF_G20_PRICES,1.0", ".M..CPI.IX._T.N._Z", "CPI"),
    "fx2": ("OECD.SDD.STES,DSD_STES@DF_FINMARK,4.0", ".M.CC.......", "CC"),
    "rate2": ("OECD.SDD.STES,DSD_STES@DF_FINMARK,4.0", ".M.IRSTCI.......", "IRSTCI"),
}
UNITS = dict(cpi2="2015=100 or 2020=100", fx2="local/USD", rate2="% pa, overnight market",cpi="2010=100", fx="local/USD", policy="% pa", daily="% pa",
             housing="2010=100", PCPIPCH="% annual average change",
             NGDPD="billion current USD", IRCB_A="% pa", IRCB_Q="% pa")
CREDITS = {
    "BIS": ["https://data.bis.org/", "https://data.bis.org/help/legal",
            "Source: BIS. Credit required. Translations unofficial."],
    "IMF": ["https://www.imf.org/external/datamapper/datasets/WEO",
            "https://www.imf.org/en/About/copyright-and-terms",
            "Source: IMF, WEO, DataMapper. Credit and disclose transformations."],
    "OECD": ["https://data-explorer.oecd.org/", "https://www.oecd.org/en/about/terms-conditions.html",
             "OECD, Economic Outlook, OECD Data Explorer. Retain attribution; third-party terms may apply."],
}
TARGET = Path("veri/dunya.json")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def fetch(url, accept="application/json"):
    require(url.startswith("https://"), "HTTPS required")
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "EconomicSeries/1.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=40, context=ssl.create_default_context()) as reply:
                require(reply.geturl().startswith("https://"), "unsafe redirect")
                data = reply.read(32_000_001)
                require(0 < len(data) <= 32_000_000, "empty or oversized response")
                return data.decode("utf-8-sig")
        except (OSError, http.client.HTTPException) as exc:
            if isinstance(exc, urllib.error.HTTPError) and exc.code not in (408, 429, 500, 502, 503, 504):
                raise
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def number(raw):
    require(type(raw) in (int, float, str) and str(raw).strip(), "missing number")
    value = float(raw)
    require(math.isfinite(value), "nonfinite value")
    return value


def period(s, freq):
    pattern = {"A": r"\d{4}", "Q": r"\d{4}-Q[1-4]",
               "M": r"\d{4}-(0[1-9]|1[0-2])", "D": r"\d{4}-\d\d-\d\d"}[freq]
    require(re.fullmatch(pattern, s), "bad period")
    if freq == "D":
        date.fromisoformat(s)
    return s


def records(body):
    reader = csv.DictReader(io.StringIO(body.lstrip("\ufeff"), newline=""), strict=True)
    names = reader.fieldnames or []
    require(names and len(names) == len(set(names)), "invalid CSV header")
    for row in reader:
        require(None not in row and None not in row.values(), "ragged CSV")
        yield {k.strip(): v.strip() for k, v in row.items()}


def put(data, area, stamp, value):
    seq = data.setdefault(area, {})
    require(stamp not in seq, "duplicate observation")
    seq[stamp] = value


def expand(data, index):
    require(data, "no usable data")
    return {k: data[v[index]] for k, v in AREAS.items() if v[index] in data}


def bis(name, today, get):
    flow, freq, suffix, index = FILES[name]
    codes = sorted({v[index] for v in AREAS.values()})
    currencies = {v[2]: v[1] for v in AREAS.values()}
    suffix = suffix.format(currencies="+".join(sorted(set(currencies.values()))))
    key = freq + "." + "+".join(codes) + suffix
    query = {"daily": "?lastNObservations=1", "housing": ""}.get(name, "?startPeriod=2005-01")
    url = BIS + flow + "/1.0/" + key + query
    data = {}
    for row in records(get(url, "application/vnd.sdmx.data+csv;version=1.0.0")):
        area = row["REF_AREA"]
        require(area in codes and row["FREQ"] == freq, "unexpected BIS area/frequency")
        require(row.get("UNIT_MULT", "0") in ("0", ""), "wrong multiplier")
        unit = row.get("UNIT_MEASURE", row.get("UNIT", ""))
        if "UNIT_MEASURE" in row or "UNIT" in row:
            require(unit, "empty unit")
        dims = list(row.values())
        start = list(row).index("REF_AREA") + 1
        if name == "fx":
            require(row["COLLECTION"] == "A" and row["CURRENCY"] == currencies[area],
                    "wrong currency or aggregation")
            require(unit in ("", currencies[area], "LCU_PER_USD"), "wrong FX unit")
        elif name in ("policy", "daily"):
            require(unit in ("368", "PC", "PERCENT", "PCT", "%", "PC_PA"), "wrong rate unit")
        else:
            expected = ["N", "628"] if name == "housing" else ["628"]
            require(dims[start:start+len(expected)] == expected and unit in ("", "628"),
                    "wrong index or valuation")
        stamp = period(row["TIME_PERIOD"], freq)
        require(stamp <= (today.isoformat() if freq == "D" else
                          f"{today.year}-Q{(today.month-1)//3+1}" if freq == "Q"
                          else today.isoformat()[:7]), "future actual")
        if name != "housing":
            require(stamp >= "2005", "out of range")
        if row["OBS_VALUE"].lower() in ("", "nan"):
            continue  # BIS marks gaps (holidays, suspended rates) this way
        value = number(row["OBS_VALUE"])
        if name in ("cpi", "fx", "housing"):
            require(value > 0, "nonpositive price")
        put(data, area, stamp, value)
    if name == "daily":
        data = {k: [max(seq), seq[max(seq)]] for k, seq in data.items()}
    return expand(data, index)


def imf(name, today, get):
    codes = sorted(v[4] for v in AREAS.values())
    doc = json.loads(get(IMF + name + "/" + "/".join(codes)))
    require(name in doc["values"], "wrong IMF indicator")
    for field in ("unit", "units", "UNIT_MEASURE"):
        if field in doc:
            require(doc[field] == UNITS[name], "wrong IMF unit")
    series = doc["values"][name]
    require(isinstance(series, dict), "unexpected IMF area")
    series = {k: v for k, v in series.items() if k in codes}
    data = {}
    for area, seq in series.items():
        require(isinstance(seq, dict) and seq, "empty IMF series")
        for stamp, raw in seq.items():
            year = int(period(stamp, "A"))
            value = number(raw)
            if name == "NGDPD":
                require(value > 0, "nonpositive GDP")
                if year >= today.year:
                    continue
            elif year < today.year:
                continue
            put(data, area, stamp, value)
    if name == "NGDPD":
        data = {k: [max(seq), seq[max(seq)]] for k, seq in data.items()}
    return expand(data, 4)


def latest(get):
    xml = get(OECD + "dataflow/OECD.ECO.MAD/" + FLOW + "/latest?references=none",
              "application/vnd.sdmx.structure+xml;version=2.1")
    versions = [e.get("version", "") for e in ET.fromstring(xml).iter()
                if e.tag.split("}")[-1] == "Dataflow" and e.get("id") == FLOW
                and e.get("agencyID") == "OECD.ECO.MAD"]
    require(versions and all(re.fullmatch(r"\d+(?:\.\d+)*", s) for s in versions),
            "invalid OECD version")
    return max(versions, key=lambda s: tuple(map(int, s.split("."))))


def oecd(freq, today, version, get):
    codes = sorted({v[3] for v in AREAS.values()})
    url = (OECD + "data/OECD.ECO.MAD," + FLOW + "," + version + "/" +
           "+".join(codes) + ".IRCB." + freq +
           f"?startPeriod={today.year-1}&format=csvfile")
    data = {}
    for row in records(get(url, "text/csv")):
        area = row["REF_AREA"]
        require(area in codes and row["MEASURE"] == "IRCB" and row["FREQ"] == freq,
                "unexpected OECD series")
        require(row.get("UNIT_MEASURE", row.get("UNIT", "PC")) in ("PO", "PC", "PC_PA", "PCT", "PERCENT", "%")
                and row.get("UNIT_MULT", "0") in ("0", ""), "wrong OECD unit")
        stamp = period(row["TIME_PERIOD"], freq)
        require(int(stamp[:4]) >= today.year - 1, "past OECD period")
        value = number(row["OBS_VALUE"])
        put(data, area, stamp, value)
    return expand(data, 3)


def backup(name, today, get):
    """Longest run per area; the euro area is published as EA or EA20 depending on the flow."""
    flow, key, measure = BACKUP[name]
    codes = {v[4]: k for k, v in AREAS.items()} | {"EA": "EUR", "EA20": "EUR"}
    codes.pop("EURO")
    url = OECD + "data/" + flow + "/" + "+".join(sorted(codes)) + key + "?startPeriod=2005-01&format=csvfile"
    data = {}
    for row in records(get(url, "text/csv")):
        require(row["REF_AREA"] in codes and row["MEASURE"] == measure and row["FREQ"] == "M", "unexpected OECD series")
        require(row["UNIT_MEASURE"] == {"cpi2": "IX", "fx2": "XDC_USD", "rate2": "PA"}[name]
                and row.get("UNIT_MULT", "0") in ("0", ""), "wrong OECD unit")
        stamp = period(row["TIME_PERIOD"], "M")
        require(stamp <= today.isoformat()[:7], "future actual")
        if row["OBS_VALUE"].lower() in ("", "nan"):
            continue
        value = number(row["OBS_VALUE"])
        require(name == "rate2" or value > 0, "nonpositive price")
        # National CPI and HICP can both be present; they never mix within one series
        series = data.setdefault(codes[row["REF_AREA"]], {}).setdefault((row["REF_AREA"], row.get("METHODOLOGY", "")), {})
        require(stamp not in series, "duplicate observation")
        series[stamp] = value
    require(data, "no usable data")
    best = {k: max(v.values(), key=lambda s: (max(s), len(s))) for k, v in data.items()}
    if name == "rate2" and "EUR" in best:  # one central bank, one rate
        for k, v in AREAS.items():
            if v[2] == "XM":
                best[k] = best["EUR"]
    if name == "fx2" and "EUR" in best:
        for k, v in AREAS.items():
            if v[2] == "XM":
                best[k] = best["EUR"]
    return best


def rounded(value):
    return float(f"{value:.6g}")


def write_atomic(path, obj):
    payload = json.dumps(obj, ensure_ascii=False, allow_nan=False, sort_keys=True,
                         separators=(",", ":")).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            tmp = Path(f.name)
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if tmp:
            tmp.unlink(missing_ok=True)
    return len(payload)


def run(path=TARGET, get=fetch, now=None):
    now = now or datetime.now(timezone.utc)
    stamp = now.isoformat(timespec="seconds")
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"schema": 1}
    require(old.get("schema") == 1, "unknown previous schema")
    result = {"schema": 1, "checked": stamp, "credits": CREDITS,
              "currencies": {k: v[1] for k, v in AREAS.items()},
              "observed": {}, "outlook": {}, "ranking": {}, "status": {}}
    version = None
    version_error = None
    for name, unit in UNITS.items():
        section = "observed" if name in FILES or name in BACKUP else "ranking" if name == "NGDPD" else "outlook"
        previous = old.get(section, {}).get(name, {})
        status = dict(old.get("status", {}).get(name, {}))
        source = FILES[name][0] if name in FILES else BACKUP[name][0] if name in BACKUP else FLOW if name.startswith("IRCB") else name
        status.update(source=source, unit=unit, checked=stamp)
        try:
            if name in FILES:
                values = bis(name, now.date(), get)
            elif name in BACKUP:
                values = backup(name, now.date(), get)
            elif name.startswith("IRCB"):
                if version_error:
                    raise ValueError(version_error)
                if version is None:
                    try:
                        version = latest(get)
                    except Exception as exc:
                        version_error = str(exc) or "OECD version failure"
                        raise
                values = oecd(name[-1], now.date(), version, get)
            else:
                values = imf(name, now.date(), get)
            require(values, "empty result")
            # A country the source dropped keeps its last known series
            values = {**previous, **values}
            if name == "NGDPD":
                require(all(values[k][0] >= v[0] for k, v in previous.items()), "older GDP")
            if section == "observed":
                for area, seq in previous.items():
                    if name == "daily":
                        require(values[area][0] >= seq[0], "older daily rate")
                    else:
                        require(max(values[area]) >= max(seq) and len(values[area]) >= 0.9 * len(seq),
                                "incomplete history")
                values = {a: seq if name == "daily" else {k: rounded(x) for k, x in seq.items()}
                          for a, seq in values.items()}
            if name.startswith("IRCB"):
                status["version"] = version
            status.update(ok=True, date=stamp, error=None)
        except Exception as exc:
            values = previous
            status.update(ok=False, date=status.get("date"),
                          error=f"{type(exc).__name__}: {exc}"[:240])
        result[section][name] = values
        result["status"][name] = status
    size = write_atomic(path, result)
    print(f"{size} bytes; failed:", [k for k, v in result["status"].items() if not v["ok"]])
    return result


if __name__ == "__main__":
    doc = run()
    sys.exit(0 if any(s["ok"] for s in doc["status"].values()) else 1)
