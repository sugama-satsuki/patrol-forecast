"""犯罪発生データ・住所の代表点・天気・月齢から、デモ画面用のデータと GeonicDB 用の NGSI-LD を作る。

使い方: python3 scripts/build.py
出力:
  public/data/*.json      デモ画面が読むデータ
  data/ngsi-ld/*.jsonl    GeonicDB に入れる NGSI-LD エンティティ
  data/backtest/*.json    月ごとの成績を出すための途中のデータ（scripts/backtest-months.mjs が読む）
  public/data/trial/*.json  過去データで試す画面が月ごとに読む、その前の月末までで学習した見込み・係数と、その月の日ごとの天気
"""

import csv
import html
import time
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
OUT = os.path.join(ROOT, "public", "data")
NGSI = os.path.join(ROOT, "data", "ngsi-ld")
BACKTEST = os.path.join(ROOT, "data", "backtest")
TRIAL = os.path.join(OUT, "trial")

YEARS = (2023, 2024, 2025)
DATA_START = "2023-01-01"
TYPES = [
    ("zitensyatou", "自転車盗"),
    ("ootobaitou", "オートバイ盗"),
    ("zidousyatou", "自動車盗"),
    ("syazyounerai", "車上ねらい"),
    ("buhinnerai", "部品ねらい"),
    ("zidouhanbaikinerai", "自動販売機ねらい"),
    ("hittakuri", "ひったくり"),
]
# 沖縄県警察「犯罪発生情報のオープンデータ」。年ごとにページとファイル名の付け方が違う
OKINAWA = "https://www.police.pref.okinawa.jp/docs/"


def csv_url(year, idx, key):
    if year == 2025:
        return f"{OKINAWA}2026062900070/file_contents/okinawa2025{key}.csv"
    if year == 2024:
        return f"{OKINAWA}2025062400016/file_contents/R7_0{idx}_okinawa_2024{key}.csv"
    return f"{OKINAWA}2024102200012/file_contents/R6_0{idx}_okinawa_2023{key}.csv"


# CSV の並び順（R6_01〜R6_07 などの番号）
CSV_ORDER = ["hittakuri", "syazyounerai", "buhinnerai", "zidouhanbaikinerai", "zidousyatou", "ootobaitou", "zitensyatou"]
ADDR_BASE = "https://japanese-addresses-v2.geoloniamaps.com/api/ja/"
# 気象庁の地上気象観測所（沖縄県 prec_no=91）。緯度経度は観測所の位置
WEATHER_POINTS = {
    "hontou": {"name": "那覇", "block": "47936", "lat": 26.207, "lng": 127.687},
    "miyako": {"name": "宮古島", "block": "47927", "lat": 24.793, "lng": 125.277},
    "yaeyama": {"name": "石垣島", "block": "47918", "lat": 24.337, "lng": 124.163},
}
JMA_DAILY = "https://www.data.jma.go.jp/stats/etrn/view/daily_s1.php?prec_no=91&block_no={block}&year={year}&month={month}&day=&view="
REGION_CITIES = {
    "miyako": {"宮古島市", "多良間村"},
    "yaeyama": {"石垣市", "竹富町", "与那国町"},
}
COUNTIES = {
    "国頭郡": {"国頭村", "大宜味村", "東村", "今帰仁村", "本部町", "恩納村", "宜野座村", "金武町", "伊江村"},
    "中頭郡": {"読谷村", "嘉手納町", "北谷町", "北中城村", "中城村", "西原町"},
    "島尻郡": {"伊平屋村", "伊是名村", "与那原町", "南風原町", "渡嘉敷村", "座間味村", "粟国村", "渡名喜村", "南大東村", "北大東村", "久米島町", "八重瀬町"},
    "宮古郡": {"多良間村"},
    "八重山郡": {"竹富町", "与那国町"},
}

TEST_MONTH = "2025-12"
BACKTEST_MONTHS = 6
BACKTEST_TRAIN_END = "2025-11-30"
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


def decode_csv(raw):
    for enc in ("utf-8-sig", "cp932"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            pass
    raise ValueError("文字コードを判別できません")


def region_of(city):
    for region, cities in REGION_CITIES.items():
        if city in cities:
            return region
    return "hontou"


def address_api_name(city):
    for county, towns in COUNTIES.items():
        if city in towns:
            return county + city
    return city


def backtest_months(test_month, n):
    """test_month までの n か月と、それぞれの学習の終わり（前の月の末日）"""
    y, m = map(int, test_month.split("-"))
    out = []
    for i in range(n - 1, -1, -1):
        yy, mm = y, m - i
        while mm < 1:
            yy, mm = yy - 1, mm + 12
        first = dt.date(yy, mm, 1)
        out.append((f"{yy}-{mm:02d}", (first - dt.timedelta(days=1)).isoformat()))
    return out


def month_days(month):
    y, m = map(int, month.split("-"))
    first = dt.date(y, m, 1)
    nxt = dt.date(y + (m == 12), m % 12 + 1, 1)
    return list(daterange(first.isoformat(), (nxt - dt.timedelta(days=1)).isoformat()))


def parse_hour(s):
    s = (s or "").strip()
    if not s.isdigit():
        return None
    h = int(s)
    return h if 0 <= h <= 23 else None


def hour_block(h):
    return h // 6


def split_town(name):
    name = re.sub(r"[\s\u3000]", "", (name or "").translate(ZEN2HAN))
    m = re.match(r"^(.*?)(\d+)丁目$", name)
    if m:
        return m[1], int(m[2])
    return name, None


def town_candidates(oaza):
    """住所データの大字・町の名前として試す候補（字付き・字の後ろの小字）"""
    out = [oaza, "字" + oaza]
    if "字" in oaza:
        out.append(oaza.split("字")[-1])
    return out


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
        for idx, key in enumerate(CSV_ORDER, start=1):
            p = fetch(csv_url(y, idx, key), os.path.join(RAW, f"okinawa_{y}{key}.csv"))
            with open(p, "rb") as f:
                text = decode_csv(f.read())
            for r in csv.DictReader(text.splitlines()):
                rows.append({
                    "type": key,
                    "city": r["市区町村（発生地）"].strip(),
                    "town": r["町丁目（発生地）"].strip(),
                    "date": parse_date(r["発生年月日（始期）"]),
                    "hour": parse_hour(r["発生時（始期）"]),
                    "place": r.get("発生場所", "").strip(),
                    # 罪種によって列が無いものは None、列はあるが空のものは ""
                    "placeDetail": (r.get("発生場所の詳細") or "").strip() if "発生場所の詳細" in r else None,
                    "lock": (r.get("施錠関係") or "").strip() if "施錠関係" in r else None,
                    "station": r.get("管轄警察署（発生地）", "").strip(),
                })
    return rows


def load_city_points(city):
    try:
        p = fetch(ADDR_BASE + urllib.parse.quote(f"沖縄県/{address_api_name(city)}.json"), os.path.join(RAW, "addr", f"{city}.json"))
    except subprocess.CalledProcessError:
        print("住所データなし:", city)
        return {}, {}
    with open(p, encoding="utf-8") as f:
        data = json.load(f)["data"]
    by_chome = {}
    by_oaza = {}
    for d in data:
        if "point" not in d:
            continue
        oaza = d.get("oaza_cho")
        if oaza and d.get("chome_n"):
            by_chome[(oaza, d["chome_n"])] = d["point"]
        if oaza:
            by_oaza.setdefault(oaza, []).append(d["point"])
        if d.get("koaza"):
            # 小字だけの行は、小字の名前でも引けるようにする（大字に代表点が無い町のため）
            by_oaza.setdefault(d["koaza"], []).append(d["point"])
    return by_chome, {k: [sum(p[0] for p in v) / len(v), sum(p[1] for p in v) / len(v)] for k, v in by_oaza.items()}


def jma_value(cell):
    """気象庁の表の1マス。「--」は現象なし（0）、「)」は準正常値で使う。「]」（資料不足）・「×」・「///」・空は None"""
    c = cell.strip()
    if c == "--":
        return 0.0
    if not c or "]" in c or "×" in c or "/" in c or "#" in c:
        return None
    try:
        return float(c.replace(")", "").strip())
    except ValueError:
        return None


def parse_jma_daily(text, year, month):
    """気象庁「過去の気象データ検索」日ごとの値（daily_s1）の表から、降水量の合計と最高気温を読む"""
    table = re.search(r"<table id='tablefix1'.*?</table>", text, re.S)
    if not table:
        raise ValueError(f"気象庁の表が見つかりません: {year}-{month:02d}")
    out = {}
    for row in re.findall(r"<tr class=[\"']mtx[\"'][^>]*>(.*?)</tr>", table.group(0), re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) < 8 or not cells[0].strip().isdigit():
            continue
        day = int(cells[0])
        out[f"{year}-{month:02d}-{day:02d}"] = {"precip": jma_value(cells[3]), "tmax": jma_value(cells[7])}
    return out


def load_weather(region):
    pt = WEATHER_POINTS[region]
    out = {}
    d = dt.date.fromisoformat(DATA_START).replace(day=1)
    end = dt.date.fromisoformat(DATA_END)
    while d <= end:
        path = os.path.join(RAW, "jma", f"{pt['block']}_{d.year}{d.month:02d}.html")
        if not os.path.exists(path):
            fetch(JMA_DAILY.format(block=pt["block"], year=d.year, month=d.month), path)
            time.sleep(1)
        with open(path, encoding="utf-8", errors="replace") as f:
            out.update(parse_jma_daily(f.read(), d.year, d.month))
        d = (d.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    return {k: v for k, v in out.items() if DATA_START <= k <= DATA_END}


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


def weather_complete(w):
    return w is not None and w["precip"] is not None and w["tmax"] is not None


def day_features_filled(date_str, weather, tmax_fill):
    """欠測の日も特徴量を作る。降水量の欠測は雨なし、最高気温の欠測は tmax_fill とし、欠けた項目名を返す"""
    w = weather[date_str]
    missing = [k for k in ("precip", "tmax") if w[k] is None]
    filled = {"precip": 0.0 if w["precip"] is None else w["precip"], "tmax": tmax_fill if w["tmax"] is None else w["tmax"]}
    return day_features(date_str, {date_str: filled}), missing


def daterange(start, end):
    d = dt.date.fromisoformat(start)
    e = dt.date.fromisoformat(end)
    while d <= e:
        yield d.isoformat()
        d += dt.timedelta(days=1)


def fit_context(rows, weather, start, end):
    # 天気が欠測の日は学習に使わない
    all_days = list(daterange(start, end))
    days = [d for d in all_days if weather_complete(weather.get(d))]
    idx = {d: i for i, d in enumerate(days)}
    F = np.array([[day_features(d, weather)[k] for k in FEATURES] for d in days])
    offsets = np.array([all_days.index(d) for d in days], dtype=float)
    trend = (offsets - len(all_days) / 2) / 365.0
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
    eid = f"urn:ngsi-ld:CrimeIncident:okinawa:{r['date'] or 'unknown'}:{i:06d}"
    e = {
        "id": eid,
        "type": "CrimeIncident",
        "crimeType": {"type": "Property", "value": dict(TYPES)[r["type"]]},
        "address": {"type": "Property", "value": {"addressRegion": "沖縄県", "addressLocality": r["city"], "streetAddress": r["town"]}},
        "placeCategory": {"type": "Property", "value": r["place"] or "不明"},
        "policeStation": {"type": "Property", "value": r["station"] or "不明"},
        "source": {"type": "Property", "value": "沖縄県警察 犯罪発生情報（オープンデータ）"},
    }
    # 分からない値は項目ごと出さない（NGSI-LD の Property は null を持てない）
    if r["date"]:
        e["occurredDate"] = {"type": "Property", "value": r["date"]}
    if r["hour"] is not None:
        e["occurredHour"] = {"type": "Property", "value": r["hour"]}
    # 罪種によって列が無いもの（None）は出さない。列があって空なら「不明」
    if r.get("placeDetail") is not None:
        e["placeDetail"] = {"type": "Property", "value": r["placeDetail"] or "不明"}
    if r.get("lock") is not None:
        e["lockStatus"] = {"type": "Property", "value": r["lock"] or "不明"}
    if town:
        e["location"] = {"type": "GeoProperty", "value": {"type": "Point", "coordinates": [town["lng"], town["lat"]]}}
        e["locationPrecision"] = {"type": "Property", "value": "町丁目の代表点（発生地点そのものではない）"}
    return e


def ngsi_weather(region, date_str, w):
    pt = WEATHER_POINTS[region]
    e = {
        "id": f"urn:ngsi-ld:WeatherObserved:okinawa-{region}:{date_str}",
        "type": "WeatherObserved",
        "dateObserved": {"type": "Property", "value": date_str},
        "moonIllumination": {"type": "Property", "value": round(moon_illumination(date_str), 3)},
        "source": {"type": "Property", "value": f"気象庁 過去の気象データ（{pt['name']}の観測値）・月齢は計算値"},
        "location": {"type": "GeoProperty", "value": {"type": "Point", "coordinates": [pt["lng"], pt["lat"]]}},
    }
    # 欠測（資料不足など）の値は項目ごと出さない
    if w["precip"] is not None:
        e["precipitation"] = {"type": "Property", "value": w["precip"], "unitCode": "MMT"}
    if w["tmax"] is not None:
        e["temperatureMax"] = {"type": "Property", "value": w["tmax"], "unitCode": "CEL"}
    return e


# ---------- 本体 ----------

def main():
    rows = load_incidents()
    weathers = {region: load_weather(region) for region in WEATHER_POINTS}
    # 県全体の日ごとの件数の学習には、件数の多い沖縄本島（那覇）の天気を使う
    weather = weathers["hontou"]

    cities = sorted({r["city"] for r in rows if r["city"]})
    towns = []
    town_ids = {}
    unmatched = 0
    for city in cities:
        by_chome, by_oaza = load_city_points(city)
        for name in sorted({r["town"] for r in rows if r["city"] == city and r["town"]}):
            oaza, chome = split_town(name)
            pt = by_chome.get((oaza, chome)) if chome else None
            for cand in town_candidates(oaza):
                pt = pt or by_oaza.get(cand)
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
    ctx_bt = fit_context(valid, weather, DATA_START, BACKTEST_TRAIN_END)
    base_bt = base_rates(valid, town_ids, towns, DATA_START, BACKTEST_TRAIN_END)
    # 提案用：公開されている全期間で学習
    ctx_all = fit_context(valid, weather, DATA_START, DATA_END)
    base_all = base_rates(valid, town_ids, towns, DATA_START, DATA_END)

    def month_days_out(month):
        out = {}
        for region, w in weathers.items():
            out[region] = []
            month_tmax = [w[d]["tmax"] for d in month_days(month) if w[d]["tmax"] is not None]
            for d in month_days(month):
                f, missing = day_features_filled(d, w, tmax_fill=round(sum(month_tmax) / len(month_tmax), 1))
                out[region].append({"date": d, "precip": w[d]["precip"], "tmax": w[d]["tmax"], "missing": missing, "ctx": {k: round(v, 5) for k, v in f.items()}})
        return out

    type_idx = {k: i for i, (k, _) in enumerate(TYPES)}

    def month_incidents(month):
        return [[town_ids[(r["city"], r["town"])], int(r["date"][-2:]), hour_block(r["hour"]), type_idx[r["type"]]]
                for r in valid
                if r["date"].startswith(month) and r["hour"] is not None and (r["city"], r["town"]) in town_ids]

    days_out = month_days_out(TEST_MONTH)
    test_inc = month_incidents(TEST_MONTH)

    # 月ごとの成績用：各月の前の月末までで学習した見込みと、その月の天気・被害（画面には直接出さない途中のデータ）
    os.makedirs(BACKTEST, exist_ok=True)
    os.makedirs(TRIAL, exist_ok=True)
    for month, train_end in backtest_months(TEST_MONTH, BACKTEST_MONTHS):
        if month == TEST_MONTH:
            ctx_m, base_m = ctx_bt, base_bt
        else:
            ctx_m = fit_context(valid, weather, DATA_START, train_end)
            base_m = base_rates(valid, town_ids, towns, DATA_START, train_end)
        days_m = month_days_out(month)
        with open(os.path.join(BACKTEST, f"{month}.json"), "w", encoding="utf-8") as f:
            json.dump({"month": month, "trainEnd": train_end, "context": ctx_m, "base": base_m,
                       "days": days_m, "incidents": month_incidents(month)}, f, ensure_ascii=False, separators=(",", ":"))
        # 被害は画面が GeonicDB から読むので入れない
        with open(os.path.join(TRIAL, f"{month}.json"), "w", encoding="utf-8") as f:
            json.dump({"month": month, "trainEnd": train_end, "context": ctx_m, "base": base_m, "days": days_m},
                      f, ensure_ascii=False, separators=(",", ":"))
    test_all = sum(1 for r in valid if r["date"].startswith(TEST_MONTH))

    # 実績の平均（モデルではなくデータそのもの）
    def daily_counts(pred):
        days = list(daterange(DATA_START, DATA_END))
        c = {d: 0 for d in days}
        for r in valid:
            if r["date"] in c:
                c[r["date"]] += 1
        sel = [c[d] for d in days if pred(d)]
        return {"days": len(sel), "avg": round(sum(sel) / len(sel), 1) if sel else None}

    observed = {
        "rain": daily_counts(lambda d: weather[d]["precip"] is not None and weather[d]["precip"] >= 1),
        "dry": daily_counts(lambda d: weather[d]["precip"] is not None and weather[d]["precip"] < 1),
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
        "cityRegion": {c: region_of(c) for c in cities},
        "weatherPoints": WEATHER_POINTS,
        "backtestTrainEnd": BACKTEST_TRAIN_END,
        "dataStart": DATA_START,
        "dataEnd": DATA_END,
        "incidentsTotal": len(rows),
        "incidentsUnmatchedTown": unmatched,
        "testMonthIncidentsAll": test_all,
        "testMonthIncidentsUsable": len(test_inc),
        "cityTestCounts": city_counts,
        "observed": observed,
        "weatherMissing": {r: [d for d in daterange(DATA_START, DATA_END) if not weather_complete(w.get(d))] for r, w in weathers.items()},
        "hours": hours,
        "sources": {
            "crime": "沖縄県警察 犯罪発生情報のオープンデータ 2023年・2024年・2025年",
            "address": "Geolonia 住所データ（アドレス・ベース・レジストリ由来）の町丁目代表点",
            "weather": "気象庁「過去の気象データ検索」の観測値（那覇・宮古島・石垣島の日ごとの降水量の合計と最高気温）を加工して作成",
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

    # 過去の記録：日付を読めた全件（実績）。場所の代表点が無いものは町丁目を -1 にする
    start = dt.date.fromisoformat(DATA_START)
    city_idx = {c: i for i, c in enumerate(cities)}
    history_rows = []
    labels = {"place": [], "detail": [], "lock": [], "town": []}
    label_idx = {k: {} for k in labels}

    def label(kind, value):
        # 列が無い罪種は ""（画面に出さない）、列はあるが空なら「不明」
        value = "" if value is None else (value or "不明")
        if value not in label_idx[kind]:
            label_idx[kind][value] = len(labels[kind])
            labels[kind].append(value)
        return label_idx[kind][value]
    excluded = {"noDate": len(rows) - len(valid), "outOfRange": 0, "noCity": 0}
    for r in valid:
        if r["city"] not in city_idx:
            excluded["noCity"] += 1
            continue
        offset = (dt.date.fromisoformat(r["date"]) - start).days
        if offset < 0 or r["date"] > DATA_END:
            excluded["outOfRange"] += 1
            continue
        history_rows.append([
            city_idx[r["city"]],
            town_ids.get((r["city"], r["town"]), -1),
            offset,
            r["hour"] if r["hour"] is not None else -1,
            type_idx[r["type"]],
            label("place", r["place"]),
            label("detail", r["placeDetail"]),
            label("lock", r["lock"]),
            label("town", r["town"]),
        ])
    history_rows.sort(key=lambda x: (x[2], x[3], x[0], x[1], x[4]))
    # 過去のデータの画面用：日ごとの天気（観測値。欠測は null）
    all_days = list(daterange(DATA_START, DATA_END))
    dump("weather.json", {
        "start": DATA_START,
        "end": DATA_END,
        "source": meta["sources"]["weather"],
        "regions": {
            r: {"name": WEATHER_POINTS[r]["name"], "precip": [w[d]["precip"] for d in all_days], "tmax": [w[d]["tmax"] for d in all_days]}
            for r, w in weathers.items()
        },
    })
    dump("history.json", {"start": DATA_START, "end": DATA_END, "cities": cities, "excluded": excluded, "labels": labels, "rows": history_rows})

    os.makedirs(NGSI, exist_ok=True)
    with open(os.path.join(NGSI, "crime_incidents.jsonl"), "w", encoding="utf-8") as f:
        for i, r in enumerate(rows):
            tid = town_ids.get((r["city"], r["town"]))
            f.write(json.dumps(ngsi_incident(i, r, towns[tid] if tid is not None else None), ensure_ascii=False) + "\n")
    with open(os.path.join(NGSI, "weather.jsonl"), "w", encoding="utf-8") as f:
        for region, w in weathers.items():
            for d in daterange(DATA_START, DATA_END):
                f.write(json.dumps(ngsi_weather(region, d, w[d]), ensure_ascii=False) + "\n")

    print(json.dumps({k: meta[k] for k in ("incidentsTotal", "incidentsUnmatchedTown", "testMonthIncidentsAll", "testMonthIncidentsUsable")}, ensure_ascii=False))
    print("towns", len(towns))
    # 月ごとの成績は、画面と同じ計算（src/model.ts）で出す
    subprocess.run(["node", os.path.join(ROOT, "scripts", "backtest-months.mjs")], check=True)


if __name__ == "__main__":
    main()
