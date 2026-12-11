/** 過去の記録（犯罪の発生の実績）を絞り込み、月・曜日×時刻・町丁目ごとに数える。 */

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

/** cells[曜日 0=日][時 0〜23] の件数と、時刻の分からない件数 */
export function weekHourCounts(rows: HistoryRow[], start: string): { cells: number[][]; unknownHour: number } {
  const cells = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const s = startMs(start);
  let unknownHour = 0;
  for (const [, , d, h] of rows) {
    if (h < 0) { unknownHour += 1; continue; }
    cells[new Date(s + d * DAY_MS).getUTCDay()]![h]! += 1;
  }
  return { cells, unknownHour };
}

/** 代表点のある町丁目ごとの件数（多い順、同じ件数は番号順） */
export function townCounts(rows: HistoryRow[]): Array<{ town: number; n: number }> {
  const c = new Map<number, number>();
  for (const [, t] of rows) if (t >= 0) c.set(t, (c.get(t) ?? 0) + 1);
  return [...c.entries()].map(([town, n]) => ({ town, n })).sort((a, b) => b.n - a.n || a.town - b.town);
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
