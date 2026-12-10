// 予測・巡回順・振り返りの計算（画面から独立した純粋関数）

const SYNODIC_MONTH = 29.530588853;
const KNOWN_NEW_MOON_JD = 2451550.1; // 2000-01-06

function julianDay(dateStr) {
  const t = Date.parse(`${dateStr}T12:00:00Z`);
  return t / 86400000 + 2440587.5;
}

/** 月の輝面比（0=新月, 1=満月） */
export function moonIllumination(dateStr) {
  const phase = (((julianDay(dateStr) - KNOWN_NEW_MOON_JD) / SYNODIC_MONTH) % 1 + 1) % 1;
  return (1 - Math.cos(2 * Math.PI * phase)) / 2;
}

/** 状況（曜日・天気・月齢など）から罪種ごとの倍率を出す。平均的な日 = 1 */
export function contextMultipliers(coefs, ctx) {
  const out = {};
  for (const [type, { beta, mean }] of Object.entries(coefs.types)) {
    let s = 0;
    for (const f of coefs.features) {
      if (beta[f] === undefined) continue;
      s += beta[f] * ((ctx[f] ?? 0) - (mean[f] ?? 0));
    }
    out[type] = Math.exp(s);
  }
  return out;
}

/** 時間帯 block の町丁目ごとの危険度（1日あたりの見込み件数） */
export function blockRisks(base, mult, block, townIds = null) {
  const ids = townIds ?? Object.keys(base).map(Number);
  const risks = new Map();
  for (const id of ids) {
    const byType = base[id];
    if (!byType) continue;
    let r = 0;
    for (const [type, blocks] of Object.entries(byType)) {
      r += (blocks[block] ?? 0) * (mult[type] ?? 1);
    }
    if (r > 0) risks.set(id, r);
  }
  return risks;
}

/** 危険度の高い順に k 件（危険度 0 は選ばない） */
export function pickTopK(risks, k) {
  return [...risks.entries()]
    .filter(([, r]) => r > 0)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, k)
    .map(([id]) => id);
}

export function distanceKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * 巡回順：最も危険な地点から始め、
 * 「危険度 ÷ (距離 + 0.3km)」が最大の地点を次に選ぶ
 */
export function orderRoute(ids, risks, townsById) {
  if (ids.length === 0) return [];
  const rest = new Set(ids);
  let cur = ids.reduce((a, b) => ((risks.get(b) ?? 0) > (risks.get(a) ?? 0) ? b : a));
  const order = [cur];
  rest.delete(cur);
  while (rest.size) {
    let best = null;
    let bestScore = -Infinity;
    for (const id of rest) {
      const score = (risks.get(id) ?? 0) / (distanceKm(townsById.get(cur), townsById.get(id)) + 0.3);
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    order.push(best);
    rest.delete(best);
    cur = best;
  }
  return order;
}

export function totalDistanceKm(order, townsById) {
  let d = 0;
  for (let i = 1; i < order.length; i++) d += distanceKm(townsById.get(order[i - 1]), townsById.get(order[i]));
  return d;
}

/**
 * 1か月の振り返り。毎日・時間帯ごとに提案先 k か所を選び、
 * 実際にその時間帯・その町丁目で起きた被害を数える。
 * - actualTotal: 実績の被害件数（データそのもの）
 * - modelHits: 予測の提案先で起きた件数
 * - fixedHits: 過去の多発地点を毎回まわる場合に、その地点で起きた件数
 * - randomExpected: ランダムに k か所を選んだ場合の期待値
 */
export function evaluateMonth({ base, days, incidents, townIds, k, fixedTop }) {
  const idSet = new Set(townIds);
  const fixedSet = new Set(fixedTop.slice(0, k));
  const inArea = incidents.filter((x) => idSet.has(x.t));
  const key = (d, b) => `${d}|${b}`;
  const byDayBlock = new Map();
  for (const x of inArea) {
    const kk = key(x.d, x.b);
    if (!byDayBlock.has(kk)) byDayBlock.set(kk, []);
    byDayBlock.get(kk).push(x);
  }
  let modelHits = 0;
  let fixedHits = 0;
  const daily = [];
  for (const day of days) {
    let dm = 0;
    let df = 0;
    let da = 0;
    for (let b = 0; b < 4; b++) {
      const list = byDayBlock.get(key(day.date, b)) ?? [];
      da += list.length;
      if (list.length === 0) continue;
      const chosen = new Set(pickTopK(blockRisks(base, day.mult, b, townIds), k));
      for (const x of list) {
        if (chosen.has(x.t)) dm++;
        if (fixedSet.has(x.t)) df++;
      }
    }
    modelHits += dm;
    fixedHits += df;
    daily.push({ date: day.date, actual: da, model: dm, fixed: df });
  }
  const n = idSet.size;
  return {
    actualTotal: inArea.length,
    modelHits,
    fixedHits,
    randomExpected: n ? (inArea.length * Math.min(k, n)) / n : 0,
    daily,
  };
}

/** 救える人数の推定（提案先の被害件数 × 抑止率の仮定） */
export function estimateSaved(hits, deterrenceRate) {
  return Math.floor(hits * deterrenceRate);
}
