/** 地図のポップアップに出す、罪種ごとの内訳（実績の件数と、予測の見込み）。 */
import type { Base, Multipliers } from './model';

export interface Share { label: string; n: number; share: number }

/** 罪種ごとの件数を、多い順（同じなら元の順）に並べる。0件は出さない */
export function breakdownOf(counts: number[], labels: string[]): Share[] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return [];
  return counts
    .map((n, i) => ({ label: labels[i] ?? '', n, share: n / total, i }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map(({ label, n, share }) => ({ label, n, share }));
}

/** 町丁目 id の、時間帯 block の罪種ごとの見込み（倍率を掛けたもの）。大きい順、0 は出さない */
export function expectedByType(base: Base, id: number, mult: Multipliers, block: number, labels: Record<string, string>): Array<{ label: string; v: number }> {
  return Object.entries(base[id] ?? {})
    .map(([k, v]) => ({ label: labels[k] ?? k, v: (v[block] ?? 0) * (mult[k] ?? 1) }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
}
