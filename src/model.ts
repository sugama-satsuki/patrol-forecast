/** 予測・巡回順・振り返りの計算（画面から独立した関数） */

export interface Town {
  id: number;
  city: string;
  name: string;
  lng: number;
  lat: number;
}

/** base[町丁目id][罪種] = 時間帯 4 つの 1 日あたりの見込み件数 */
export type Base = Record<string, Record<string, number[]>>;
export type Multipliers = Record<string, number>;

export interface TypeCoef {
  beta: Record<string, number>;
  se: Record<string, number>;
  mean: Record<string, number>;
  label?: string;
  dailyMean?: number;
}

export interface Coefs {
  features: string[];
  types: Record<string, TypeCoef>;
}

const SYNODIC_MONTH = 29.530588853;
const KNOWN_NEW_MOON_JD = 2451550.1;

function julianDay(dateStr: string): number {
  return Date.parse(`${dateStr}T12:00:00Z`) / 86400000 + 2440587.5;
}

/** 月の輝面比（0=新月, 1=満月） */
export function moonIllumination(dateStr: string): number {
  const phase = ((((julianDay(dateStr) - KNOWN_NEW_MOON_JD) / SYNODIC_MONTH) % 1) + 1) % 1;
  return (1 - Math.cos(2 * Math.PI * phase)) / 2;
}

/** 日の特徴量（データ作成スクリプトの day_features と同じ定義） */
export function dayFeatures(dateStr: string, w: { precip: number; tmax: number }): Record<string, number> {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const f: Record<string, number> = { dow1: 0, dow2: 0, dow3: 0, dow4: 0, dow5: 0, dow6: 0 };
  const wd = d.getUTCDay();
  if (wd >= 1) f[`dow${wd}`] = 1;
  const doy = Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  f.sin1 = Math.sin((2 * Math.PI * doy) / 365.25);
  f.cos1 = Math.cos((2 * Math.PI * doy) / 365.25);
  f.rain = w.precip >= 1 ? 1 : 0;
  f.heavy = w.precip >= 10 ? 1 : 0;
  f.tmax = w.tmax;
  f.moon = moonIllumination(dateStr);
  return f;
}

/** 状況から罪種ごとの倍率を出す。平均的な日 = 1 */
export function contextMultipliers(coefs: Coefs, ctx: Record<string, number>): Multipliers {
  const out: Multipliers = {};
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

/** 時間帯 block の町丁目ごとの危険度（1 日あたりの見込み件数） */
export function blockRisks(base: Base, mult: Multipliers, block: number, townIds: number[] | null = null): Map<number, number> {
  const ids = townIds ?? Object.keys(base).map(Number);
  const risks = new Map<number, number>();
  for (const id of ids) {
    const byType = base[id];
    if (!byType) continue;
    let r = 0;
    for (const [type, blocks] of Object.entries(byType)) r += (blocks[block] ?? 0) * (mult[type] ?? 1);
    if (r > 0) risks.set(id, r);
  }
  return risks;
}

/** 危険度の高い順に k か所（危険度 0 は選ばない） */
export function pickTopK(risks: Map<number, number>, k: number): number[] {
  return [...risks.entries()]
    .filter(([, r]) => r > 0)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, k)
    .map(([id]) => id);
}

export function distanceKm(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * 巡回順：最も危険な地点から始め、いちばん近い地点を順につなぎ、
 * 遠回りになる並びを入れ替え（2-opt）、1 か所ずつ別の位置へ移して（or-opt）移動距離を短くする
 */
export function orderRoute(ids: number[], risks: Map<number, number>, townsById: Map<number, Town>): number[] {
  if (ids.length === 0) return [];
  const d = (a: number, b: number) => distanceKm(townsById.get(a)!, townsById.get(b)!);
  const rest = new Set(ids);
  let cur = ids.reduce((a, b) => ((risks.get(b) ?? 0) > (risks.get(a) ?? 0) ? b : a));
  const order = [cur];
  rest.delete(cur);
  while (rest.size) {
    let best = -1;
    let bestD = Infinity;
    for (const id of rest) {
      const dd = d(cur, id);
      if (dd < bestD) {
        bestD = dd;
        best = id;
      }
    }
    order.push(best);
    rest.delete(best);
    cur = best;
  }
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const a = order[i - 1]!, b = order[i]!, c = order[j]!, e = order[j + 1];
        const before = d(a, b) + (e !== undefined ? d(c, e) : 0);
        const after = d(a, c) + (e !== undefined ? d(b, e) : 0);
        if (after < before - 1e-9) {
          order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
    for (let i = 1; i < order.length; i++) {
      const cur = totalDistanceKm(order, townsById);
      const [node] = order.splice(i, 1);
      let bestPos = i;
      let bestLen = cur;
      for (let p = 1; p <= order.length; p++) {
        order.splice(p, 0, node!);
        const len = totalDistanceKm(order, townsById);
        order.splice(p, 1);
        if (len < bestLen - 1e-9) {
          bestLen = len;
          bestPos = p;
        }
      }
      order.splice(bestPos, 0, node!);
      if (bestPos !== i) improved = true;
    }
  }
  return order;
}

export function totalDistanceKm(order: number[], townsById: Map<number, Town>): number {
  let d = 0;
  for (let i = 1; i < order.length; i++) d += distanceKm(townsById.get(order[i - 1]!)!, townsById.get(order[i]!)!);
  return d;
}

export interface Incident {
  t: number;
  d: string;
  b: number;
  type?: string;
}

export interface DayEval {
  date: string;
  actual: number;
  model: number;
  fixed: number;
}

/**
 * 1 か月の振り返り。毎日・時間帯ごとに提案先 k か所を選び、
 * 実際にその時間帯・その町丁目で起きた被害を数える。
 */
export function evaluateMonth(args: {
  base: Base;
  days: Array<{ date: string; mult: Multipliers }>;
  incidents: Incident[];
  townIds: number[];
  k: number;
  fixedTop: number[];
}): { actualTotal: number; modelHits: number; fixedHits: number; randomExpected: number; daily: DayEval[]; slots: SlotEval[] } {
  const { base, days, incidents, townIds, k, fixedTop } = args;
  const idSet = new Set(townIds);
  const fixedSet = new Set(fixedTop.slice(0, k));
  const inArea = incidents.filter((x) => idSet.has(x.t));
  const byDayBlock = new Map<string, Incident[]>();
  for (const x of inArea) {
    const key = `${x.d}|${x.b}`;
    if (!byDayBlock.has(key)) byDayBlock.set(key, []);
    byDayBlock.get(key)!.push(x);
  }
  let modelHits = 0;
  let fixedHits = 0;
  const daily: DayEval[] = [];
  const slots: SlotEval[] = [];
  for (const day of days) {
    let dm = 0, df = 0, da = 0;
    for (let b = 0; b < 4; b++) {
      const list = byDayBlock.get(`${day.date}|${b}`) ?? [];
      da += list.length;
      if (list.length === 0) continue;
      const chosen = new Set(pickTopK(blockRisks(base, day.mult, b, townIds), k));
      let sm = 0;
      for (const x of list) {
        if (chosen.has(x.t)) sm++;
        if (fixedSet.has(x.t)) df++;
      }
      dm += sm;
      slots.push({ date: day.date, block: b, actual: list.length, model: sm });
    }
    modelHits += dm;
    fixedHits += df;
    daily.push({ date: day.date, actual: da, model: dm, fixed: df });
  }
  const n = idSet.size;
  return { actualTotal: inArea.length, modelHits, fixedHits, randomExpected: n ? (inArea.length * Math.min(k, n)) / n : 0, daily, slots };
}

/** 被害のあった日・時間帯ひとつの成績 */
export interface SlotEval { date: string; block: number; actual: number; model: number }

/** 巡回先で起きた被害が最も多い日・時間帯（同じなら被害の多い方、さらに同じなら早い方） */
export function bestSlot(slots: SlotEval[]): SlotEval | null {
  const sorted = [...slots].sort((a, b) => b.model - a.model || b.actual - a.actual || a.date.localeCompare(b.date) || a.block - b.block);
  return sorted[0] ?? null;
}

/** 救えたかもしれない人（提案先の被害件数 × 防げる割合の仮定） */
export function estimateSaved(hits: number, deterrenceRate: number): number {
  return Math.floor(hits * deterrenceRate + 1e-9);
}

/** 係数を「何%増える・減るか」と、はっきりした差かどうかにする */
export function summarizeEffect(beta: number, se: number, dailyMean: number): { pct: number; lo: number; hi: number; clear: boolean; fewCases: boolean } {
  const lo = Math.round((Math.exp(beta - 1.96 * se) - 1) * 100);
  const hi = Math.round((Math.exp(beta + 1.96 * se) - 1) * 100);
  return {
    pct: Math.round((Math.exp(beta) - 1) * 100),
    lo,
    hi,
    clear: beta - 1.96 * se > 0 || beta + 1.96 * se < 0,
    fewCases: dailyMean < 0.1,
  };
}
