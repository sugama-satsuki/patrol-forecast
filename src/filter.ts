/**
 * 過去の記録（実績）を、いくつもの条件の組み合わせで絞り込む。
 * 同じ項目の中で選んだものは「または」、項目どうしは「かつ」でつなぐ。何も選ばない項目は「すべて」。
 */
import type { HistoryRow } from './history';

export type FilterKey = 'year' | 'month' | 'dow' | 'block' | 'type' | 'weather' | 'temp' | 'place' | 'lock';
export type Filters = Record<FilterKey, number[]>;

export interface FilterContext {
  start: string;
  /** 日ごとの降水量・最高気温（観測値。欠測は null） */
  precip: Array<number | null>;
  tmax: Array<number | null>;
  years: number[];
  types: string[];
  places: string[];
  locks: string[];
}

export interface FilterDim {
  key: FilterKey;
  name: string;
  /** 日で決まる項目か（1日あたりの日数に効く） */
  byDay: boolean;
  options: (c: FilterContext) => Array<{ v: number; label: string }>;
  /** その被害の値。分からなければ null（その項目で絞ると外れる） */
  value: (r: HistoryRow, c: FilterContext) => number | null;
  dayValue?: (day: number, c: FilterContext) => number | null;
}

const DAY_MS = 86400000;
const dateAt = (c: FilterContext, day: number) => new Date(Date.parse(`${c.start}T00:00:00Z`) + day * DAY_MS);
const DOW = ['月', '火', '水', '木', '金', '土', '日'];
export const BLOCK_NAMES = ['深夜（0〜6時）', '午前（6〜12時）', '午後（12〜18時）', '夜（18〜24時）'];
export const WEATHER_NAMES = ['降らない', '雨', '大雨'];
export const TEMP_NAMES = ['20℃未満', '20〜24.9℃', '25〜29.9℃', '30℃以上'];
const orNone = (s: string) => s || '記載なし';

const weatherOf = (p: number | null | undefined) => (p == null ? null : p >= 10 ? 2 : p >= 1 ? 1 : 0);
const tempOf = (t: number | null | undefined) => (t == null ? null : t >= 30 ? 3 : t >= 25 ? 2 : t >= 20 ? 1 : 0);

const byDay = (key: FilterKey, name: string, options: FilterDim['options'], dayValue: NonNullable<FilterDim['dayValue']>): FilterDim => ({
  key, name, byDay: true, options, dayValue, value: (r, c) => dayValue(r[2], c),
});

export const FILTER_DIMS: FilterDim[] = [
  byDay('year', '年', (c) => c.years.map((y) => ({ v: y, label: `${y}年` })), (d, c) => dateAt(c, d).getUTCFullYear()),
  byDay('month', '月', () => Array.from({ length: 12 }, (_, i) => ({ v: i + 1, label: `${i + 1}月` })), (d, c) => dateAt(c, d).getUTCMonth() + 1),
  byDay('dow', '曜日', () => DOW.map((label, v) => ({ v, label })), (d, c) => (dateAt(c, d).getUTCDay() + 6) % 7),
  { key: 'block', name: '時間帯', byDay: false, options: () => BLOCK_NAMES.map((label, v) => ({ v, label })), value: (r) => (r[3] < 0 ? null : Math.floor(r[3] / 6)) },
  { key: 'type', name: '罪種', byDay: false, options: (c) => c.types.map((label, v) => ({ v, label })), value: (r) => r[4] },
  byDay('weather', '天気', () => WEATHER_NAMES.map((label, v) => ({ v, label })), (d, c) => weatherOf(c.precip[d])),
  byDay('temp', '最高気温', () => TEMP_NAMES.map((label, v) => ({ v, label })), (d, c) => tempOf(c.tmax[d])),
  { key: 'place', name: '場所', byDay: false, options: (c) => c.places.map((l, v) => ({ v, label: orNone(l) })), value: (r) => r[5] ?? null },
  { key: 'lock', name: '施錠', byDay: false, options: (c) => c.locks.map((l, v) => ({ v, label: orNone(l) })), value: (r) => r[7] ?? null },
];

export const emptyFilters = (): Filters => ({ year: [], month: [], dow: [], block: [], type: [], weather: [], temp: [], place: [], lock: [] });

const passes = (d: FilterDim, r: HistoryRow, c: FilterContext, sel: number[]) => {
  if (!sel.length) return true;
  const v = d.value(r, c);
  return v != null && sel.includes(v);
};

export function applyFilters(rows: HistoryRow[], c: FilterContext, f: Filters, skip?: FilterKey): HistoryRow[] {
  const active = FILTER_DIMS.filter((d) => d.key !== skip && f[d.key].length);
  return rows.filter((r) => active.every((d) => passes(d, r, c, f[d.key])));
}

/** 項目ごと・選択肢ごとに「ほかの項目の条件を当てたうえで、それを選んだときの件数」 */
export function facetCounts(rows: HistoryRow[], c: FilterContext, f: Filters): Record<FilterKey, number[]> {
  const out = {} as Record<FilterKey, number[]>;
  for (const d of FILTER_DIMS) {
    const opts = d.options(c);
    const pos = new Map(opts.map((o, i) => [o.v, i]));
    const counts = new Array<number>(opts.length).fill(0);
    for (const r of applyFilters(rows, c, f, d.key)) {
      const v = d.value(r, c);
      const i = v == null ? undefined : pos.get(v);
      if (i !== undefined) counts[i]! += 1;
    }
    out[d.key] = counts;
  }
  return out;
}

const labelsOf = (d: FilterDim, c: FilterContext, sel: number[]) => {
  const opts = d.options(c);
  return opts.filter((o) => sel.includes(o.v)).map((o) => o.label);
};

/** 選んだ条件を上から順に当てたときの件数（最初は「すべて」） */
export function funnel(rows: HistoryRow[], c: FilterContext, f: Filters): Array<{ key: FilterKey | 'all'; label: string; n: number }> {
  const out: Array<{ key: FilterKey | 'all'; label: string; n: number }> = [{ key: 'all', label: 'すべて', n: rows.length }];
  let cur = rows;
  for (const d of FILTER_DIMS) {
    const sel = f[d.key];
    if (!sel.length) continue;
    cur = cur.filter((r) => passes(d, r, c, sel));
    out.push({ key: d.key, label: `${d.name}：${labelsOf(d, c, sel).join('・')}`, n: cur.length });
  }
  return out;
}

/** その日が、日で決まる条件（年・月・曜日・天気・最高気温）に合うか。1日あたりの日数を数えるのに使う */
export function matchesDay(day: number, c: FilterContext, f: Filters): boolean {
  return FILTER_DIMS.every((d) => {
    if (!d.byDay || !f[d.key].length) return true;
    const v = d.dayValue!(day, c);
    return v != null && f[d.key].includes(v);
  });
}

/** 続いた数を「a〜b」にまとめる（3つ以上続くとき） */
function runs(values: number[]): string[] {
  const s = [...values].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j]! + 1) j++;
    if (j - i >= 2) out.push(`${s[i]}〜${s[j]}`);
    else for (let k = i; k <= j; k++) out.push(String(s[k]));
    i = j + 1;
  }
  return out;
}

/** 条件を、ふつうの文にする */
export function describeFilters(f: Filters, c: FilterContext, where: string): string {
  const when: string[] = [];
  if (f.year.length) when.push(`${runs(f.year).join('・')}年`);
  if (f.month.length) when.push(`${runs(f.month).join('・')}月`);
  if (f.dow.length) when.push(`${[...f.dow].sort().map((d) => DOW[d]).join('・')}曜`);
  if (f.block.length) when.push([...f.block].sort().map((b) => BLOCK_NAMES[b]).join('・'));
  if (f.weather.length) when.push(`${[...f.weather].sort().map((w) => WEATHER_NAMES[w]).join('か')}の日`);
  if (f.temp.length) when.push(`最高気温${[...f.temp].sort().map((t) => TEMP_NAMES[t]).join('か')}の日`);
  const types = labelsOf(FILTER_DIMS.find((d) => d.key === 'type')!, c, f.type);
  const extra: string[] = [];
  if (f.place.length) extra.push(`場所：${labelsOf(FILTER_DIMS.find((d) => d.key === 'place')!, c, f.place).join('・')}`);
  if (f.lock.length) extra.push(`施錠：${labelsOf(FILTER_DIMS.find((d) => d.key === 'lock')!, c, f.lock).join('・')}`);
  return `${when.length ? `${when.join('・')}に、` : ''}${where}で起きた${types.length ? types.join('・') : '、すべての被害'}${extra.length ? `（${extra.join('、')}）` : ''}`;
}

/** 選んでいる項目の名前を、FILTER_DIMS の順に並べた見出し */
export function activeFilterLabel(f: Filters): string {
  const names = FILTER_DIMS.filter((d) => f[d.key].length).map((d) => d.name);
  return names.length ? `${names.join('・')}で絞っています（${names.length}つ）` : '絞っていません';
}
