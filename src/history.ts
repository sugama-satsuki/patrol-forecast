/** 過去の記録（犯罪の発生の実績）を絞り込み、月・曜日×時刻・町丁目ごとに数える。 */

/** [市区町村の番号, 町丁目の番号（代表点が無ければ -1）, 開始日からの日数, 時（不明なら -1）, 罪種の番号] */
export type HistoryRow = [number, number, number, number, number];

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
