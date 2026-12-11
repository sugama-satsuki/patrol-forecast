/**
 * GeonicDB（NGSI-LD）から犯罪の発生と天気を読み、画面で使う形に直す。
 *
 * 読み方：API キーで /auth/nonce から課題をもらい、計算（PoW）を解いて /oauth/token で
 * 1 時間有効のトークンに換え、Authorization: Bearer で /ngsi-ld/v1/entities を読む。
 * API キーは「読み取りだけ・CrimeIncident と WeatherObserved だけ・決めたサイトからだけ」に絞ってある。
 */
import type { HistoryRow } from './history';
import type { Town } from './model';

export interface Labels { place: string[]; detail: string[]; lock: string[]; town: string[] }
export interface HistoryData {
  start: string;
  end: string;
  cities: string[];
  excluded: { noDate: number; outOfRange: number; noCity: number };
  labels: Labels;
  rows: HistoryRow[];
}
export interface WeatherSeries { name: string; precip: Array<number | null>; tmax: Array<number | null> }

type Entity = Record<string, unknown> & { id: string; type: string };

const DAY_MS = 86400000;
const offsetOf = (start: string, date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);

/** CrimeIncident（keyValues）を、過去のデータの画面の行にする。並びと外し方は scripts/build.py の history.json と同じ */
export function incidentsToHistory(
  entities: Entity[],
  opts: { towns: Town[]; types: Array<{ key: string; label: string }>; cities: string[]; start: string; end: string },
): HistoryData {
  const townId = new Map(opts.towns.map((t) => [`${t.city}\t${t.name}`, t.id]));
  const cityIdx = new Map(opts.cities.map((c, i) => [c, i]));
  const typeIdx = new Map(opts.types.map((t, i) => [t.label, i]));
  const labels: Labels = { place: [], detail: [], lock: [], town: [] };
  const index: Record<keyof Labels, Map<string, number>> = { place: new Map(), detail: new Map(), lock: new Map(), town: new Map() };
  const label = (kind: keyof Labels, value: unknown) => {
    const v = typeof value === 'string' ? value : '';
    let i = index[kind].get(v);
    if (i === undefined) {
      i = labels[kind].length;
      labels[kind].push(v);
      index[kind].set(v, i);
    }
    return i;
  };
  const excluded = { noDate: 0, outOfRange: 0, noCity: 0 };
  const rows: HistoryRow[] = [];
  for (const e of entities) {
    const date = e.occurredDate as string | undefined;
    if (!date) { excluded.noDate += 1; continue; }
    const addr = (e.address ?? {}) as { addressLocality?: string; streetAddress?: string };
    const city = addr.addressLocality ?? '';
    const town = addr.streetAddress ?? '';
    const c = cityIdx.get(city);
    if (c === undefined) { excluded.noCity += 1; continue; }
    if (date < opts.start || date > opts.end) { excluded.outOfRange += 1; continue; }
    const t = typeIdx.get(e.crimeType as string);
    if (t === undefined) throw new Error(`知らない罪種です: ${String(e.crimeType)}`);
    const hour = typeof e.occurredHour === 'number' ? e.occurredHour : -1;
    rows.push([
      c,
      townId.get(`${city}\t${town}`) ?? -1,
      offsetOf(opts.start, date),
      hour,
      t,
      label('place', e.placeCategory),
      label('detail', e.placeDetail),
      label('lock', e.lockStatus),
      label('town', town || '不明'),
    ]);
  }
  rows.sort((a, b) => a[2] - b[2] || a[3] - b[3] || a[0] - b[0] || a[1] - b[1] || a[4] - b[4]);
  return { start: opts.start, end: opts.end, cities: opts.cities, excluded, labels, rows };
}

/** 振り返りの月（YYYY-MM）の被害を [町丁目, 日, 時間帯, 罪種] にする（代表点と時刻のあるものだけ） */
export function testMonthIncidents(rows: HistoryRow[], start: string, month: string): Array<[number, number, number, number]> {
  const s = Date.parse(`${start}T00:00:00Z`);
  const out: Array<[number, number, number, number]> = [];
  for (const r of rows) {
    if (r[1] < 0 || r[3] < 0) continue;
    const date = new Date(s + r[2] * DAY_MS).toISOString().slice(0, 10);
    if (!date.startsWith(month)) continue;
    out.push([r[1], Number(date.slice(8)), Math.floor(r[3] / 6), r[4]]);
  }
  return out;
}

/** WeatherObserved（keyValues）を、地点ごと・日ごとの並びにする。項目の無い日は null */
export function weatherToSeries(
  entities: Entity[],
  opts: { start: string; end: string; names: Record<string, string> },
): { start: string; end: string; regions: Record<string, WeatherSeries> } {
  const days = offsetOf(opts.start, opts.end) + 1;
  const regions: Record<string, WeatherSeries> = {};
  for (const [r, name] of Object.entries(opts.names)) regions[r] = { name, precip: new Array(days).fill(null), tmax: new Array(days).fill(null) };
  for (const e of entities) {
    const region = /WeatherObserved:okinawa-([a-z]+):/.exec(e.id)?.[1];
    const date = e.dateObserved as string | undefined;
    if (!region || !regions[region] || !date) continue;
    const d = offsetOf(opts.start, date);
    if (d < 0 || d >= days) continue;
    regions[region].precip[d] = typeof e.precipitation === 'number' ? e.precipitation : null;
    regions[region].tmax[d] = typeof e.temperatureMax === 'number' ? e.temperatureMax : null;
  }
  return { start: opts.start, end: opts.end, regions };
}

export function leadingZeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const b of hash) {
    if (b === 0) { bits += 8; continue; }
    return bits + Math.clz32(b) - 24;
  }
  return bits;
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const utf8 = new TextEncoder();

/** SHA-256（同期）。トークンをもらうための計算で何万回も呼ぶので、非同期の crypto.subtle を使わない */
export function sha256(text: string): Uint8Array {
  const msg = utf8.encode(text);
  const len = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(len);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(len - 8, Math.floor((msg.length * 8) / 2 ** 32));
  view.setUint32(len - 4, (msg.length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh! + (rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25)) + ((e! & f!) ^ (~e! & g!)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22)) + ((a! & b!) ^ (a! & c!) ^ (b! & c!))) >>> 0;
      hh = g; g = f; f = e; e = (d! + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a!; h[1] += b!; h[2] += c!; h[3] += d!; h[4] += e!; h[5] += f!; h[6] += g!; h[7] += hh!;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  h.forEach((v, i) => ov.setUint32(i * 4, v));
  return out;
}

export function solvePoW(challenge: string, difficulty: number): number {
  for (let n = 0; n < 10_000_000; n++) {
    if (leadingZeroBits(sha256(`${challenge}${n}`)) >= difficulty) return n;
  }
  throw new Error('トークンをもらうための計算が終わりませんでした');
}

export async function getToken(baseUrl: string, apiKey: string): Promise<string> {
  const post = async (path: string, body: object) => {
    const r = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${path} ${r.status}`);
    return r.json() as Promise<Record<string, string | number>>;
  };
  const n = await post('/auth/nonce', { api_key: apiKey });
  const proof = solvePoW(String(n.challenge), Number(n.difficulty));
  const t = await post('/oauth/token', { grant_type: 'api_key', api_key: apiKey, nonce: n.nonce, proof: String(proof) });
  return String(t.access_token);
}

/** type の全件を keyValues で読む（attrs を渡すとその項目だけ）。1回 1000 件ずつ、件数を見て残りを並べて取る */
export async function fetchAllEntities(baseUrl: string, token: string, type: string, attrs: string[] = []): Promise<Entity[]> {
  const page = 1000;
  const get = async (offset: number) => {
    const r = await fetch(`${baseUrl}/ngsi-ld/v1/entities?type=${encodeURIComponent(type)}&limit=${page}&offset=${offset}&options=keyValues&count=true${attrs.length ? `&attrs=${attrs.join(',')}` : ''}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!r.ok) throw new Error(`${type} ${r.status}`);
    return { total: Number(r.headers.get('NGSILD-Results-Count') ?? 0), list: (await r.json()) as Entity[] };
  };
  const first = await get(0);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, Math.ceil(first.total / page) - 1) }, (_, i) => get((i + 1) * page)),
  );
  const all = [first.list, ...rest.map((x) => x.list)].flat();
  if (all.length !== first.total) throw new Error(`${type} の件数が合いません（${all.length} / ${first.total}）`);
  return all;
}

export const INCIDENT_ATTRS = ['crimeType', 'address', 'placeCategory', 'placeDetail', 'lockStatus', 'occurredDate', 'occurredHour'];
export const WEATHER_ATTRS = ['dateObserved', 'precipitation', 'temperatureMax'];
