export interface MajorCrimes {
  year: number;
  measure: string;
  source: { name: string; url: string; pages: string };
  types: string[];
  cities: Array<{ city: string; counts: number[] }>;
}

export interface MajorRow {
  city: string;
  counts: number[];
  total: number;
  rank: number | null;
}

const UNKNOWN = '不明';
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function rankOf(data: MajorCrimes, city: string, total: number): number | null {
  if (city === UNKNOWN || total === 0) return null;
  return 1 + data.cities.filter((c) => c.city !== UNKNOWN && sum(c.counts) > total).length;
}

export function majorTotals(data: MajorCrimes): { byType: number[]; total: number } {
  const byType = data.types.map((_, i) => sum(data.cities.map((c) => c.counts[i] ?? 0)));
  return { byType, total: sum(byType) };
}

export function majorRanking(data: MajorCrimes): MajorRow[] {
  return data.cities
    .map((c) => ({ city: c.city, counts: c.counts, total: sum(c.counts) }))
    .filter((r) => r.total > 0)
    .sort((a, b) => Number(a.city === UNKNOWN) - Number(b.city === UNKNOWN) || b.total - a.total)
    .map((r) => ({ ...r, rank: rankOf(data, r.city, r.total) }));
}

export function majorOf(data: MajorCrimes, city: string): MajorRow | null {
  const c = data.cities.find((x) => x.city === city);
  if (!c) return null;
  const total = sum(c.counts);
  return { city: c.city, counts: c.counts, total, rank: rankOf(data, c.city, total) };
}
