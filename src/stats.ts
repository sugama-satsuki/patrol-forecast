/**
 * 県警の犯罪統計書（年間の実績）：刑法犯の罪種別・市町村別、交番・駐在所別の認知件数と、本文の検索。
 * 地図の点や予測とは別に扱う。
 */

export interface StatType { key: string; label: string; group: string | null; subtotal: boolean }
export interface StatsSource { name: string; url: string; pages: string; pdf?: string; pdf_pages?: string; note?: string }
export interface PenalByCity {
  year: number;
  measure: string;
  source: StatsSource;
  types: StatType[];
  total: { name: string; counts: number[] };
  cities: Array<{ city: string; counts: number[] }>;
}
export interface KobanCounts {
  year: number;
  measure: string;
  source: StatsSource;
  types: StatType[];
  stations: Array<{ station: string; total: number[]; koban: Array<{ name: string; counts: number[] }> }>;
}
export interface StatsText {
  year: number;
  measure: string;
  source: StatsSource;
  pages: Array<{ page: number | null; pdf_page: number; heading: string | null; text: string }>;
}

const UNKNOWN = '不明';
const list = (xs: string[]) => xs.join('、');

/** 罪種を、表の名前・「計」を省いた名前・英字のキーで探す。省くと刑法犯総数 */
export function findStatType(data: { types: StatType[] }, q: unknown): StatType {
  if (q === undefined || q === null || q === '') return data.types[0]!;
  const s = String(q).trim();
  const hit = data.types.find((t) => t.key === s || t.label === s || t.label === `${s}計`);
  if (!hit) throw new Error(`罪種は次から選んでください：${list(data.types.map((t) => t.label))}`);
  return hit;
}

const rankIn = (rows: Array<{ city: string; n: number }>, n: number) => 1 + rows.filter((r) => r.city !== UNKNOWN && r.n > n).length;

/** 市町村のすべての罪種の件数と、刑法犯総数の県内順位（不明・0件は順位なし） */
export function cityStats(data: PenalByCity, city: string): { city: string; counts: Record<string, number>; rank: number | null; shareOfOkinawa: number } | null {
  const c = data.cities.find((x) => x.city === city);
  if (!c) return null;
  const totals = data.cities.map((x) => ({ city: x.city, n: x.counts[0] ?? 0 }));
  const n = c.counts[0] ?? 0;
  return {
    city: c.city,
    counts: Object.fromEntries(data.types.map((t, i) => [t.label, c.counts[i] ?? 0])),
    rank: c.city === UNKNOWN || n === 0 ? null : rankIn(totals, n),
    shareOfOkinawa: data.total.counts[0] ? n / data.total.counts[0] : 0,
  };
}

/** 罪種ごとに、市町村を多い順に並べる（0件と不明は外す） */
export function rankCities(data: PenalByCity, typeKey: string): Array<{ city: string; n: number; rank: number }> {
  const i = data.types.findIndex((t) => t.key === typeKey);
  const rows = data.cities.map((c) => ({ city: c.city, n: c.counts[i] ?? 0 }));
  return rows
    .filter((r) => r.city !== UNKNOWN && r.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((r) => ({ ...r, rank: rankIn(rows, r.n) }));
}

/** 警察署の交番・駐在所を、罪種の件数の多い順に並べる。署の名前は「警察署」「署」を省いてもよい */
export function kobanStats(data: KobanCounts, station: string, typeKey: string): { station: string; total: number; koban: Array<{ name: string; n: number }> } {
  const s = station.trim().replace(/(警察署|署)$/, '');
  const st = data.stations.find((x) => x.station === `${s}警察署`);
  if (!st) throw new Error(`警察署は次から選んでください：${list(data.stations.map((x) => x.station))}`);
  const i = Math.max(0, data.types.findIndex((t) => t.key === typeKey));
  return {
    station: st.station,
    total: st.total[i] ?? 0,
    koban: st.koban.map((k) => ({ name: k.name, n: k.counts[i] ?? 0 })).sort((a, b) => b.n - a.n),
  };
}

/** 空白を除き、全角の英数字を半角にそろえた文字と、元の文字の位置 */
function normalize(text: string): { s: string; at: number[] } {
  let s = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (/\s/.test(c)) continue;
    const n = c.normalize('NFKC');
    for (const ch of n) { s += ch; at.push(i); }
  }
  return { s, at };
}

/** 本文から、空白で区切った言葉をすべて含むページを探す。見出しと、最初に見つかった言葉の前後の文を返す */
export function searchBook(book: StatsText, query: string, limit: number): {
  total: number;
  hits: Array<{ page: number | null; pdf_page: number; heading: string | null; snippet: string }>;
} {
  const terms = query.trim().split(/\s+/).filter(Boolean).map((t) => normalize(t).s);
  if (!terms.length) throw new Error('探す言葉を指定してください。');
  const found: Array<{ page: number | null; pdf_page: number; heading: string | null; snippet: string }> = [];
  for (const p of book.pages) {
    const body = `${p.heading ?? ''}\n${p.text}`;
    const n = normalize(body);
    if (!terms.every((t) => n.s.includes(t))) continue;
    const k = n.s.indexOf(terms[0]!);
    const from = n.at[k]!;
    const to = n.at[Math.min(k + terms[0]!.length, n.at.length - 1)]!;
    const snippet = body.slice(Math.max(0, from - 40), to + 80).replace(/\s+/g, ' ').trim();
    found.push({ page: p.page, pdf_page: p.pdf_page, heading: p.heading, snippet });
  }
  return { total: found.length, hits: found.slice(0, limit) };
}
