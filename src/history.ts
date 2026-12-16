/** 過去の記録（犯罪の発生の実績）を絞り込み、月・掛け合わせ・町丁目ごとに数える。 */

/**
 * [市区町村の番号, 町丁目の番号（代表点が無ければ -1）, 開始日からの日数, 時（不明なら -1）, 罪種の番号,
 *  発生場所の番号, 場所の詳細の番号, 施錠の番号, 町丁目の名前の番号]（後ろの4つは labels の添字）
 */
export type HistoryRow = [number, number, number, number, number, number?, number?, number?, number?];

export interface HistoryFilter {
  city?: number | null;
  year?: number | null;
  type?: number | null;
  /** 0:深夜 0〜6時 1:午前 2:午後 3:夜 18〜24時 */
  block?: number | null;
}

const DAY_MS = 86400000;
const startMs = (start: string) => Date.parse(`${start}T00:00:00Z`);

export function dateOf(start: string, offset: number): string {
  return new Date(startMs(start) + offset * DAY_MS).toISOString().slice(0, 10);
}

export function filterHistory(rows: HistoryRow[], start: string, f: HistoryFilter): HistoryRow[] {
  const s = startMs(start);
  return rows.filter(([c, , d, h, t]) => {
    if (f.city != null && c !== f.city) return false;
    if (f.type != null && t !== f.type) return false;
    if (f.block != null && (h < 0 || Math.floor(h / 6) !== f.block)) return false;
    if (f.year != null && new Date(s + d * DAY_MS).getUTCFullYear() !== f.year) return false;
    return true;
  });
}

/** from〜to（YYYY-MM）の各月の件数。被害の無い月も 0 件で入る */
export function monthlyCounts(rows: HistoryRow[], start: string, from: string, to: string): Array<{ month: string; n: number }> {
  const out: Array<{ month: string; n: number }> = [];
  const index = new Map<string, number>();
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    index.set(key, out.length);
    out.push({ month: key, n: 0 });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  for (const r of rows) {
    const i = index.get(dateOf(start, r[2]).slice(0, 7));
    if (i !== undefined) out[i]!.n += 1;
  }
  return out;
}

/** 代表点のある町丁目ごとの件数（多い順、同じ件数は番号順） */
export function townCounts(rows: HistoryRow[]): Array<{ town: number; n: number }> {
  const c = new Map<number, number>();
  for (const [, t] of rows) if (t >= 0) c.set(t, (c.get(t) ?? 0) + 1);
  return [...c.entries()].map(([town, n]) => ({ town, n })).sort((a, b) => b.n - a.n || a.town - b.town);
}

/** 被害の多い町丁目を上から n か所選ぶ（代表点の無い被害は除く）。同じ件数には同じ順位。tiedOut は境目で同じ件数なのに外れた数 */
export function highlightTowns(counts: Array<{ town: number; n: number }>, n: number): { towns: Array<{ town: number; n: number; rank: number }>; tiedOut: number } {
  const all = counts.filter((c) => c.town >= 0).sort((a, b) => b.n - a.n || a.town - b.town);
  const towns = all.slice(0, n).map((c) => ({ ...c, rank: 1 + all.filter((x) => x.n > c.n).length }));
  const last = towns.at(-1);
  return { towns, tiedOut: last ? all.slice(n).filter((x) => x.n === last.n).length : 0 };
}

export type DayKind = 'rain' | 'dry';

/** 1日の降水量から、雨の日（1mm以上）・降らない日（1mm未満）を決める。欠測は null */
export function dayKind(precip: number | null | undefined): DayKind | null {
  if (precip == null) return null;
  return precip >= 1 ? 'rain' : 'dry';
}

/** precip[開始日からの日数] の天気が kind の日に起きた被害だけを残す（欠測の日は外れる） */
export function filterByWeather(rows: HistoryRow[], precip: Array<number | null>, kind: DayKind): HistoryRow[] {
  return rows.filter((r) => dayKind(precip[r[2]]) === kind);
}

/** from〜to（開始日からの日数、両端を含む）の雨の日・降らない日・欠測の日の数 */
export function countDays(precip: Array<number | null>, from: number, to: number): { rain: number; dry: number; missing: number } {
  const c = { rain: 0, dry: 0, missing: 0 };
  for (let d = from; d <= to; d++) {
    const k = dayKind(precip[d]);
    if (k) c[k] += 1;
    else c.missing += 1;
  }
  return c;
}

/** from〜to（YYYY-MM）の月ごとの降水量の合計と、欠測の日数 */
export function monthlyRain(precip: Array<number | null>, start: string, from: string, to: string): Array<{ month: string; mm: number; missing: number }> {
  const out = monthlyCounts([], start, from, to).map((m) => ({ month: m.month, mm: 0, missing: 0 }));
  const index = new Map(out.map((m, i) => [m.month, i]));
  precip.forEach((v, d) => {
    const i = index.get(dateOf(start, d).slice(0, 7));
    if (i === undefined) return;
    if (v == null) out[i]!.missing += 1;
    else out[i]!.mm = Math.round((out[i]!.mm + v) * 10) / 10;
  });
  return out;
}

/** 被害の多かった日を n 日。同じ件数なら古い日が先。その日の被害は時刻の順（不明は最後） */
export function topDays(rows: HistoryRow[], n: number): Array<{ day: number; rows: HistoryRow[] }> {
  const byDay = new Map<number, HistoryRow[]>();
  for (const r of rows) {
    const list = byDay.get(r[2]);
    if (list) list.push(r);
    else byDay.set(r[2], [r]);
  }
  const hourKey = (h: number) => (h < 0 ? 99 : h);
  return [...byDay.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .slice(0, n)
    .map(([day, list]) => ({ day, rows: [...list].sort((a, b) => hourKey(a[3]) - hourKey(b[3])) }));
}

export type DimKey = 'dow' | 'hour' | 'block' | 'month' | 'year' | 'weather' | 'temp' | 'type';
export interface CrossContext {
  start: string;
  /** 期間（開始日からの日数、両端を含む） */
  from: number;
  to: number;
  precip: Array<number | null>;
  tmax: Array<number | null>;
  types: string[];
  years: number[];
  /** 日数に入れる日（天気の絞り込みと同じ条件）。無ければ期間のすべての日 */
  useDay?: (day: number) => boolean;
}
interface Dim {
  key: DimKey;
  name: string;
  /** 日で決まる項目か（1日あたりの日数の数え方に使う） */
  perDay: boolean;
  /** 縦に置くときは大きい値を上にする */
  highOnTop?: boolean;
  labels: (c: CrossContext) => string[];
  /** その日の値（日で決まる項目）。分からなければ null */
  ofDay?: (day: number, c: CrossContext) => number | null;
  /** その被害の値（日で決まらない項目）。分からなければ null */
  ofRow?: (r: HistoryRow) => number | null;
}

const utcOf = (c: CrossContext, day: number) => new Date(Date.parse(`${c.start}T00:00:00Z`) + day * 86400000);

export const DIMENSIONS: Dim[] = [
  { key: 'dow', name: '曜日', perDay: true, labels: () => ['月', '火', '水', '木', '金', '土', '日'], ofDay: (d, c) => (utcOf(c, d).getUTCDay() + 6) % 7 },
  { key: 'hour', name: '時刻', perDay: false, labels: () => Array.from({ length: 24 }, (_, h) => `${h}時`), ofRow: (r) => (r[3] < 0 ? null : r[3]) },
  { key: 'block', name: '時間帯', perDay: false, labels: () => ['深夜', '午前', '午後', '夜'], ofRow: (r) => (r[3] < 0 ? null : Math.floor(r[3] / 6)) },
  { key: 'month', name: '月', perDay: true, labels: () => Array.from({ length: 12 }, (_, m) => `${m + 1}月`), ofDay: (d, c) => utcOf(c, d).getUTCMonth() },
  { key: 'year', name: '年', perDay: true, labels: (c) => c.years.map((y) => `${y}年`), ofDay: (d, c) => { const i = c.years.indexOf(utcOf(c, d).getUTCFullYear()); return i < 0 ? null : i; } },
  {
    key: 'weather', name: '天気', perDay: true, labels: () => ['降らない', '雨', '大雨'],
    ofDay: (d, c) => { const p = c.precip[d]; return p == null ? null : p >= 10 ? 2 : p >= 1 ? 1 : 0; },
  },
  {
    key: 'temp', name: '最高気温', perDay: true, highOnTop: true, labels: () => ['20℃未満', '20〜24.9℃', '25〜29.9℃', '30℃以上'],
    ofDay: (d, c) => { const t = c.tmax[d]; return t == null ? null : t >= 30 ? 3 : t >= 25 ? 2 : t >= 20 ? 1 : 0; },
  },
  { key: 'type', name: '罪種', perDay: false, labels: (c) => c.types, ofRow: (r) => r[4] },
];

export interface CrossTable {
  rowLabels: string[];
  colLabels: string[];
  /** count なら件数、perDay なら 1日あたりの件数 */
  cells: number[][];
  /** その升の日数（perDay の分母） */
  days: number[][];
  excluded: { unknownHour: number; missingWeather: number };
}

/** rows を縦 rowKey × 横 colKey で数える。時刻の分からない被害・天気（気温）の欠測の日の被害は外して数を返す */
export function crossTab(rows: HistoryRow[], c: CrossContext, rowKey: DimKey, colKey: DimKey, mode: 'count' | 'perDay'): CrossTable {
  const R = DIMENSIONS.find((d) => d.key === rowKey)!;
  const C = DIMENSIONS.find((d) => d.key === colKey)!;
  const rowLabels = R.labels(c), colLabels = C.labels(c);
  const counts = rowLabels.map(() => new Array<number>(colLabels.length).fill(0));
  const days = rowLabels.map(() => new Array<number>(colLabels.length).fill(0));
  const excluded = { unknownHour: 0, missingWeather: 0 };
  const usesWeather = (d: Dim) => d.key === 'weather' || d.key === 'temp';
  const valueOf = (d: Dim, r: HistoryRow) => (d.perDay ? d.ofDay!(r[2], c) : d.ofRow!(r));
  for (const r of rows) {
    const a = valueOf(R, r), b = valueOf(C, r);
    if (a == null || b == null) {
      if ((!R.perDay && R.key !== 'type' && a == null) || (!C.perDay && C.key !== 'type' && b == null)) excluded.unknownHour += 1;
      else if ((usesWeather(R) && a == null) || (usesWeather(C) && b == null)) excluded.missingWeather += 1;
      continue;
    }
    counts[a]![b]! += 1;
  }
  // 日数：日で決まる項目の値ごとに数える。日で決まらない項目の升には同じ日数が入る
  for (let d = c.from; d <= c.to; d++) {
    if (c.useDay && !c.useDay(d)) continue;
    const a = R.perDay ? R.ofDay!(d, c) : null;
    const b = C.perDay ? C.ofDay!(d, c) : null;
    if ((R.perDay && a == null) || (C.perDay && b == null)) continue;
    for (let i = 0; i < rowLabels.length; i++) {
      if (R.perDay && i !== a) continue;
      for (let j = 0; j < colLabels.length; j++) {
        if (C.perDay && j !== b) continue;
        days[i]![j]! += 1;
      }
    }
  }
  const cells = mode === 'count' ? counts : counts.map((row, i) => row.map((n, j) => (days[i]![j]! ? n / days[i]![j]! : 0)));
  if (R.highOnTop) {
    rowLabels.reverse();
    cells.reverse();
    days.reverse();
  }
  return { rowLabels, colLabels, cells, days, excluded };
}

export const HEAT_BINS = 4;

/** マスの色の段（0〜3）。0件は -1。段 k は最大値を 4 つに分けた (k/4, (k+1)/4] の範囲 */
export function heatBin(v: number, max: number): number {
  if (v <= 0 || max <= 0) return -1;
  return Math.min(HEAT_BINS - 1, Math.ceil((v / max) * HEAT_BINS) - 1);
}

/** 凡例に出す、色の段ごとの範囲。件数は整数の範囲、1日あたりは段の上の値。入る値の無い段は出さない */
export function heatBins(max: number, mode: 'count' | 'perDay'): Array<{ bin: number; label: string }> {
  const out: Array<{ bin: number; label: string }> = [];
  const n = (v: number) => v.toLocaleString('ja-JP');
  for (let k = 0; k < HEAT_BINS; k++) {
    if (mode === 'perDay') {
      out.push({ bin: k, label: `〜${(((k + 1) * max) / HEAT_BINS).toFixed(2)}件` });
      continue;
    }
    const lo = Math.floor((k * max) / HEAT_BINS) + 1;
    const hi = k === HEAT_BINS - 1 ? max : Math.floor(((k + 1) * max) / HEAT_BINS);
    if (lo > hi) continue;
    out.push({ bin: k, label: lo === hi ? `${n(lo)}件` : `${n(lo)}〜${n(hi)}件` });
  }
  return out;
}

export interface TownProfile {
  total: number;
  /** 罪種の番号ごとの件数 */
  byType: number[];
  /** 時間帯（0:深夜 1:午前 2:午後 3:夜）ごとの件数。時刻不明は入れない */
  byBlock: [number, number, number, number];
  unknownHour: number;
  byYear: Array<{ year: number; n: number }>;
  /** 新しい順 */
  recent: HistoryRow[];
}

/** 町丁目ひとつの過去の被害。untilDay を渡すと、その日（開始日からの日数）までの被害だけを数える */
export function townProfile(
  rows: HistoryRow[],
  town: number,
  o: { start: string; types: number; untilDay?: number; recent?: number },
): TownProfile {
  const list = rows.filter((r) => r[1] === town && (o.untilDay == null || r[2] <= o.untilDay));
  const byType = Array.from({ length: o.types }, () => 0);
  const byBlock: [number, number, number, number] = [0, 0, 0, 0];
  const years = new Map<number, number>();
  let unknownHour = 0;
  for (const r of list) {
    byType[r[4]] = (byType[r[4]] ?? 0) + 1;
    if (r[3] < 0) unknownHour += 1;
    else byBlock[Math.floor(r[3] / 6)] += 1;
    const y = Number(dateOf(o.start, r[2]).slice(0, 4));
    years.set(y, (years.get(y) ?? 0) + 1);
  }
  return {
    total: list.length,
    byType,
    byBlock,
    unknownHour,
    byYear: [...years.entries()].sort((a, b) => a[0] - b[0]).map(([year, n]) => ({ year, n })),
    recent: [...list].sort((a, b) => b[2] - a[2] || b[3] - a[3]).slice(0, o.recent ?? 5),
  };
}
