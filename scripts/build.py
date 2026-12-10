"""犯罪発生データ・住所の代表点・天気・月齢から、デモ画面用のデータと GeonicDB 用の NGSI-LD を作る。

使い方: python3 scripts/build.py
出力:
  docs/data/*.json        デモ画面が読むデータ
  data/ngsi-ld/*.jsonl    GeonicDB に入れる NGSI-LD エンティティ
"""

import csv
import datetime as dt
import json
import math
import os
import re
import urllib.parse
import subprocess

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW = os.path.join(ROOT, "data", "raw")
OUT = os.path.join(ROOT, "docs", "data")
NGSI = os.path.join(ROOT, "data", "ngsi-ld")

YEARS = (2024, 2025)
TYPES = [
    ("zitensyatou", "自転車盗"),
    ("ootobaitou", "オートバイ盗"),
    ("zidousyatou", "自動車盗"),
    ("syazyounerai", "車上ねらい"),
    ("buhinnerai", "部品ねらい"),
    ("zidouhanbaikinerai", "自動販売機ねらい"),
    ("hittakuri", "ひったくり"),
]
CSV_BASE = "https://www.keishicho.metro.tokyo.lg.jp/about_mpd/jokyo_tokei/jokyo/hanzaihasseijyouhou.files/"
ADDR_BASE = "https://japanese-addresses-v2.geoloniamaps.com/api/ja/"
WEATHER_URL = (
    "https://archive-api.open-meteo.com/v1/archive?latitude=35.69&longitude=139.69"
    "&start_date=2024-01-01&end_date=2025-12-31"
    "&daily=precipitation_sum,temperature_2m_max&timezone=Asia%2FTokyo"
)

TEST_MONTH = "2025-11"
BACKTEST_TRAIN_END = "2025-10-31"
DATA_END = "2025-12-31"
HALF_LIFE_DAYS = float(os.environ.get("HALF_LIFE_DAYS", 365))
SMOOTH_RADIUS_KM = float(os.environ.get("SMOOTH_RADIUS_KM", 0.6))
BLOCK_SHRINK = float(os.environ.get("BLOCK_SHRINK", 0.2))
SMOOTH_NEIGHBOR_WEIGHT = float(os.environ.get("SMOOTH_NEIGHBOR_WEIGHT", 0.3))

FEATURES = ["dow1", "dow2", "dow3", "dow4", "dow5", "dow6", "sin1", "cos1", "rain", "heavy", "tmax", "moon"]

ZEN2HAN = str.maketrans("０１２３４５６７８９", "0123456789")


# ---------- 小さな関数（テスト対象） ----------

def parse_date(s):
    s = (s or "").strip()
    m = re.match(r"^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$", s) or re.match(r"^(\d{4})(\d{2})(\d{2})$", s)
    if not m:
        return None
    return f"{int(m[1]):04d}-{int(m[2]):02d}-{int(m[3]):02d}"


def parse_hour(s):
    s = (s or "").strip()
    if not s.isdigit():
        return None
    h = int(s)
    return h if 0 <= h <= 23 else None


def hour_block(h):
    return h // 6


def split_town(name):
    name = (name or "").translate(ZEN2HAN)
    m = re.match(r"^(.*?)(\d+)丁目$", name)
    if m:
        return m[1], int(m[2])
    return name, None


def moon_illumination(date_str):
    t = dt.datetime.fromisoformat(date_str + "T12:00:00+00:00").timestamp()
    jd = t / 86400 + 2440587.5
    phase = ((jd - 2451550.1) / 29.530588853) % 1
    return (1 - math.cos(2 * math.pi * phase)) / 2


def fit_poisson(X, y, iters=50):
    """IRLS によるポアソン回帰。係数と標準誤差を返す"""
    beta = np.zeros(X.shape[1])
    beta[0] = math.log(max(y.mean(), 1e-6))
    for _ in range(iters):
        mu = np.exp(X @ beta)
        W = mu
        z = X @ beta + (y - mu) / mu
        XtW = X.T * W
        new = np.linalg.solve(XtW @ X, XtW @ z)
        if np.max(np.abs(new - beta)) < 1e-9:
            beta = new
            break
        beta = new
    mu = np.exp(X @ beta)
    cov = np.linalg.inv((X.T * mu) @ X)
    # 過分散を補正（quasi-Poisson）
    dispersion = max(1.0, float(((y - mu) ** 2 / mu).sum() / (len(y) - X.shape[1])))
    se = np.sqrt(np.diag(cov) * dispersion)
    return beta, se


# ---------- 取得 ----------

def fetch(url, path):
    if os.path.exists(path):
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(["curl", "-sfL", "--max-time", "120", "-A", "patrol-forecast-build", "-o", path, url], check=True)
    return path


def load_incidents():
    rows = []
    for y in YEARS:
        for key, _ in TYPES:
            p = fetch(f"{CSV_BASE}tokyo_{y}{key}.csv", os.path.join(RAW, f"tokyo_{y}{key}.csv"))
            with open(p, encoding="cp932") as f:
                for r in csv.DictReader(f):
                    rows.append({
                        "type": key,
                        "city": r["市区町村（発生地）"].strip(),
                        "town": r["町丁目（発生地）"].strip(),
                        "date": parse_date(r["発生年月日（始期）"]),
                        "hour": parse_hour(r["発生時（始期）"]),
                        "place": r.get("発生場所", "").strip(),
                        "station": r.get("管轄警察署（発生地）", "").strip(),
                    })
    return rows


NISHITAMA = {"瑞穂町", "日の出町", "檜原村", "奥多摩町"}


def load_city_points(city):
    api_name = f"西多摩郡{city}" if city in NISHITAMA else city
    try:
        p = fetch(ADDR_BASE + urllib.parse.quote(f"東京都/{api_name}.json"), os.path.join(RAW, "addr", f"{city}.json"))
    except subprocess.CalledProcessError:
        print("住所データなし:", city)
        return {}, {}
    with open(p, encoding="utf-8") as f:
        data = json.load(f)["data"]
    by_chome = {}
    by_oaza = {}
    for d in data:
        oaza = d.get("oaza_cho")
        if not oaza or "point" not in d:
            continue
        if d.get("chome_n"):
            by_chome[(oaza, d["chome_n"])] = d["point"]
        by_oaza.setdefault(oaza, []).append(d["point"])
    return by_chome, {k: [sum(p[0] for p in v) / len(v), sum(p[1] for p in v) / len(v)] for k, v in by_oaza.items()}


def load_weather():
    p = fetch(WEATHER_URL, os.path.join(RAW, "weather.json"))
    with open(p, encoding="utf-8") as f:
        d = json.load(f)["daily"]
    return {t: {"precip": pr or 0.0, "tmax": tm} for t, pr, tm in zip(d["time"], d["precipitation_sum"], d["temperature_2m_max"])}


# ---------- 特徴量 ----------

def day_features(date_str, weather):
    d = dt.date.fromisoformat(date_str)
    w = weather[date_str]
    doy = d.timetuple().tm_yday
    f = {f"dow{i}": 0.0 for i in range(1, 7)}
    # Python: 月=0..日=6 → dow1..dow6 = 月..土、日曜が基準
    if d.weekday() < 6:
        f[f"dow{d.weekday() + 1}"] = 1.0
    f["sin1"] = math.sin(2 * math.pi * doy / 365.25)
    f["cos1"] = math.cos(2 * math.pi * doy / 365.25)
    f["rain"] = 1.0 if w["precip"] >= 1 else 0.0
    f["heavy"] = 1.0 if w["precip"] >= 10 else 0.0
    f["tmax"] = float(w["tmax"])
    f["moon"] = moon_illumination(date_str)
    return f


def daterange(start, end):
    d = dt.date.fromisoformat(start)
    e = dt.date.fromisoformat(end)
    while d <= e:
        yield d.isoformat()
        d += dt.timedelta(days=1)


def fit_context(rows, weather, start, end):
    days = list(daterange(start, end))
    idx = {d: i for i, d in enumerate(days)}
    F = np.array([[day_features(d, weather)[k] for k in FEATURES] for d in days])
    trend = (np.arange(len(days)) - len(days) / 2) / 365.0
    X = np.column_stack([np.ones(len(days)), F, trend])
    mean = F.mean(axis=0)
    out = {}
    for key, label in TYPES:
        y = np.zeros(len(days))
        for r in rows:
            if r["type"] == key and r["date"] in idx:
                y[idx[r["date"]]] += 1
        beta, se = fit_poisson(X, y)
        out[key] = {
            "label": label,
            "beta": {f: round(float(beta[i + 1]), 5) for i, f in enumerate(FEATURES)},
            "se": {f: round(float(se[i + 1]), 5) for i, f in enumerate(FEATURES)},
            "mean": {f: round(float(mean[i]), 5) for i, f in enumerate(FEATURES)},
            "dailyMean": round(float(y.mean()), 3),
        }
    return out


# ---------- 町丁目×時間帯の見込み ----------

def base_rates(rows, town_ids, towns, start, end):
    end_d = dt.date.fromisoformat(end)
    days = list(daterange(start, end))
    weight_sum = sum(0.5 ** ((end_d - dt.date.fromisoformat(d)).days / HALF_LIFE_DAYS) for d in days)
    n = len(towns)
    rates = {key: np.zeros((n, 4)) for key, _ in TYPES}
    for r in rows:
        if r["date"] is None or r["hour"] is None or not (start <= r["date"] <= end):
            continue
        tid = town_ids.get((r["city"], r["town"]))
        if tid is None:
            continue
        w = 0.5 ** ((end_d - dt.date.fromisoformat(r["date"])).days / HALF_LIFE_DAYS)
        rates[r["type"]][tid, hour_block(r["hour"])] += w
    for key in rates:
        rates[key] /= weight_sum
        # 時間帯の配分は件数が少ないとぶれるので、罪種全体の時間帯配分と混ぜる
        total = rates[key].sum(axis=1, keepdims=True)
        share = rates[key].sum(axis=0) / max(rates[key].sum(), 1e-12)
        rates[key] = BLOCK_SHRINK * rates[key] + (1 - BLOCK_SHRINK) * total * share[None, :]

    # 近くの町丁目と少しならす（同じ通り・駅前の続きを拾う）
    lng = np.array([t["lng"] for t in towns])
    lat = np.array([t["lat"] for t in towns])
    kx = 111.32 * math.cos(math.radians(35.68))
    dx = (lng[:, None] - lng[None, :]) * kx
    dy = (lat[:, None] - lat[None, :]) * 110.57
    near = (np.hypot(dx, dy) <= SMOOTH_RADIUS_KM).astype(float)
    np.fill_diagonal(near, 0)
    cnt = near.sum(axis=1, keepdims=True)
    has = (cnt[:, 0] > 0)
    for key in rates:
        nb = np.divide(near @ rates[key], cnt, out=np.zeros_like(rates[key]), where=cnt > 0)
        mixed = rates[key].copy()
        mixed[has] = (1 - SMOOTH_NEIGHBOR_WEIGHT) * rates[key][has] + SMOOTH_NEIGHBOR_WEIGHT * nb[has]
        rates[key] = mixed

    out = {}
    for tid in range(n):
        entry = {}
        for key in rates:
            v = rates[key][tid]
            if v.sum() > 1e-6:
                entry[key] = [float(f"{x:.4g}") for x in v]
        if entry:
            out[str(tid)] = entry
    return out


# ---------- NGSI-LD ----------

def ngsi_incident(i, r, town):
    eid = f"urn:ngsi-ld:CrimeIncident:tokyo:{r['date'] or 'unknown'}:{i:06d}"
    e = {
        "id": eid,
        "type": "CrimeIncident",
        "crimeType": {"type": "Property", "value": dict(TYPES)[r["type"]]},
        "occurredDate": {"type": "Property", "value": r["date"]},
        "occurredHour": {"type": "Property", "value": r["hour"]},
        "address": {"type": "Property", "value": {"addressRegion": "東京都", "addressLocality": r["city"], "streetAddress": r["town"]}},
        "placeCategory": {"type": "Property", "value": r["place"]},
        "policeStation": {"type": "Property", "value": r["station"]},
        "source": {"type": "Property", "value": "警視庁 犯罪発生情報（オープンデータ）"},
    }
    if town:
        e["location"] = {"type": "GeoProperty", "value": {"type": "Point", "coordinates": [town["lng"], town["lat"]]}}
        e["locationPrecision"] = {"type": "Property", "value": "町丁目の代表点（発生地点そのものではない）"}
    return e


def ngsi_weather(date_str, w):
    return {
        "id": f"urn:ngsi-ld:WeatherObserved:tokyo:{date_str}",
        "type": "WeatherObserved",
        "dateObserved": {"type": "Property", "value": date_str},
        "precipitation": {"type": "Property", "value": w["precip"], "unitCode": "MMT"},
        "temperatureMax": {"type": "Property", "value": w["tmax"], "unitCode": "CEL"},
        "moonIllumination": {"type": "Property", "value": round(moon_illumination(date_str), 3)},
        "source": {"type": "Property", "value": "Open-Meteo 過去気象（再解析による推定値）・月齢は計算値"},
        "location": {"type": "GeoProperty", "value": {"type": "Point", "coordinates": [139.69, 35.69]}},
    }


# ---------- 本体 ----------

def main():
    rows = load_incidents()
    weather = load_weather()

    cities = sorted({r["city"] for r in rows if r["city"]})
    towns = []
    town_ids = {}
    unmatched = 0
    for city in cities:
        by_chome, by_oaza = load_city_points(city)
        for name in sorted({r["town"] for r in rows if r["city"] == city and r["town"]}):
            oaza, chome = split_town(name)
            pt = by_chome.get((oaza, chome)) if chome else None
            pt = pt or by_oaza.get(oaza)
            if not pt:
                continue
            town_ids[(city, name)] = len(towns)
            towns.append({"id": len(towns), "city": city, "name": name, "lng": round(pt[0], 6), "lat": round(pt[1], 6)})
    for r in rows:
        if (r["city"], r["town"]) not in town_ids:
            unmatched += 1

    valid = [r for r in rows if r["date"]]
    if len(valid) / len(rows) < 0.99:
        raise SystemExit(f"日付を読めない行が多すぎます: {len(rows) - len(valid)} / {len(rows)}")
    os.makedirs(OUT, exist_ok=True)

    # 振り返り用：検証月の前月末までで学習
    ctx_bt = fit_context(valid, weather, "2024-01-01", BACKTEST_TRAIN_END)
    base_bt = base_rates(valid, town_ids, towns, "2024-01-01", BACKTEST_TRAIN_END)
    # 提案用：公開されている全期間で学習
    ctx_all = fit_context(valid, weather, "2024-01-01", DATA_END)
    base_all = base_rates(valid, town_ids, towns, "2024-01-01", DATA_END)

    test_days = [d for d in daterange(f"{TEST_MONTH}-01", f"{TEST_MONTH}-30")]
    days_out = []
    for d in test_days:
        f = day_features(d, weather)
        days_out.append({"date": d, "precip": weather[d]["precip"], "tmax": weather[d]["tmax"], "ctx": {k: round(v, 5) for k, v in f.items()}})

    type_idx = {k: i for i, (k, _) in enumerate(TYPES)}
    test_inc = []
    for r in valid:
        if r["date"].startswith(TEST_MONTH) and r["hour"] is not None and (r["city"], r["town"]) in town_ids:
            test_inc.append([town_ids[(r["city"], r["town"])], int(r["date"][-2:]), hour_block(r["hour"]), type_idx[r["type"]]])
    test_all = sum(1 for r in valid if r["date"].startswith(TEST_MONTH))

    # 実績の平均（モデルではなくデータそのもの）
    def daily_counts(pred):
        days = list(daterange("2024-01-01", DATA_END))
        c = {d: 0 for d in days}
        for r in valid:
            if r["date"] in c:
                c[r["date"]] += 1
        sel = [c[d] for d in days if pred(d)]
        return {"days": len(sel), "avg": round(sum(sel) / len(sel), 1) if sel else None}

    observed = {
        "rain": daily_counts(lambda d: weather[d]["precip"] >= 1),
        "dry": daily_counts(lambda d: weather[d]["precip"] < 1),
        "fullish": daily_counts(lambda d: moon_illumination(d) >= 0.9),
        "newish": daily_counts(lambda d: moon_illumination(d) <= 0.1),
    }
    hours = [0] * 24
    for r in valid:
        if r["hour"] is not None:
            hours[r["hour"]] += 1

    city_counts = {}
    for r in valid:
        if r["date"].startswith(TEST_MONTH):
            city_counts[r["city"]] = city_counts.get(r["city"], 0) + 1

    meta = {
        "generatedAt": dt.date.today().isoformat(),
        "types": [{"key": k, "label": l} for k, l in TYPES],
        "features": FEATURES,
        "testMonth": TEST_MONTH,
        "backtestTrainEnd": BACKTEST_TRAIN_END,
        "dataEnd": DATA_END,
        "incidentsTotal": len(rows),
        "incidentsUnmatchedTown": unmatched,
        "testMonthIncidentsAll": test_all,
        "testMonthIncidentsUsable": len(test_inc),
        "cityTestCounts": city_counts,
        "observed": observed,
        "hours": hours,
        "sources": {
            "crime": "警視庁 犯罪発生情報（年計）2024年・2025年",
            "address": "Geolonia 住所データ（アドレス・ベース・レジストリ由来）の町丁目代表点",
            "weather": "Open-Meteo Historical Weather API（再解析による推定値・東京都心の1地点）",
            "moon": "計算値（朔望月 29.53 日）",
        },
    }

    def dump(name, obj):
        with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))

    dump("meta.json", meta)
    dump("towns.json", towns)
    dump("context_backtest.json", ctx_bt)
    dump("context_all.json", ctx_all)
    dump("base_backtest.json", base_bt)
    dump("base_all.json", base_all)
    dump("test_days.json", days_out)
    dump("test_incidents.json", test_inc)

    os.makedirs(NGSI, exist_ok=True)
    with open(os.path.join(NGSI, "crime_incidents.jsonl"), "w", encoding="utf-8") as f:
        for i, r in enumerate(rows):
            tid = town_ids.get((r["city"], r["town"]))
            f.write(json.dumps(ngsi_incident(i, r, towns[tid] if tid is not None else None), ensure_ascii=False) + "\n")
    with open(os.path.join(NGSI, "weather.jsonl"), "w", encoding="utf-8") as f:
        for d in daterange("2024-01-01", DATA_END):
            f.write(json.dumps(ngsi_weather(d, weather[d]), ensure_ascii=False) + "\n")

    print(json.dumps({k: meta[k] for k in ("incidentsTotal", "incidentsUnmatchedTown", "testMonthIncidentsAll", "testMonthIncidentsUsable")}, ensure_ascii=False))
    print("towns", len(towns))


if __name__ == "__main__":
    main()
