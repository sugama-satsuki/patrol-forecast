import { describe, expect, test } from 'vitest';
import { incidentsToHistory, weatherToSeries, testMonthIncidents, leadingZeroBits } from '../src/geonicdb';

const towns = [
  { id: 0, city: '那覇市', name: '牧志１丁目', lng: 127.69, lat: 26.21 },
  { id: 1, city: '石垣市', name: '字登野城', lng: 124.16, lat: 24.34 },
];
const types = [{ key: 'zitensyatou', label: '自転車盗' }, { key: 'hittakuri', label: 'ひったくり' }];
const cities = ['石垣市', '那覇市'];
const inc = (o: Record<string, unknown>) => ({
  id: `urn:x:${Math.random()}`,
  type: 'CrimeIncident',
  crimeType: '自転車盗',
  address: { addressRegion: '沖縄県', addressLocality: '那覇市', streetAddress: '牧志１丁目' },
  placeCategory: '道路上',
  occurredDate: '2023-01-02',
  occurredHour: 19,
  ...o,
});

describe('GeonicDB の犯罪の発生（CrimeIncident）を画面の形にする', () => {
  const ents = [
    inc({}),
    inc({ occurredDate: '2023-01-01', occurredHour: undefined, crimeType: 'ひったくり', placeDetail: '駐車（輪）場', lockStatus: '施錠せず' }),
    inc({ address: { addressLocality: '石垣市', streetAddress: '字新川' } }),
    inc({ occurredDate: '2022-12-30' }),
    inc({ occurredDate: undefined }),
  ];
  const h = incidentsToHistory(ents, { towns, types, cities, start: '2023-01-01', end: '2025-12-31' });

  test('日付・時刻・罪種・地域・町丁目の番号に直し、日付と時刻の順に並べる', () => {
    // 並びは（日, 時, 地域, 町丁目, 罪種）。cities は ['石垣市', '那覇市']
    expect(h.rows.map((r) => r.slice(0, 5))).toEqual([
      [1, 0, 0, -1, 1],
      [0, -1, 1, 19, 0],
      [1, 0, 1, 19, 0],
    ]);
  });
  test('期間より前と、日付の無い被害は外し、その件数を返す', () => {
    expect(h.excluded).toEqual({ noDate: 1, outOfRange: 1, noCity: 0 });
    expect(h.rows).toHaveLength(3);
  });
  test('場所の詳細・施錠は、項目が無ければ空の名前、あればその名前にする', () => {
    const r = h.rows.find((x) => x[4] === 1)!;
    expect([h.labels.detail[r[6]!], h.labels.lock[r[7]!]]).toEqual(['駐車（輪）場', '施錠せず']);
    const s = h.rows.find((x) => x[4] === 0)!;
    expect([h.labels.detail[s[6]!], h.labels.lock[s[7]!], h.labels.place[s[5]!]]).toEqual(['', '', '道路上']);
  });
  test('町丁目の名前が空なら「不明」にする（history.json と同じ）', () => {
    const g = incidentsToHistory([inc({ address: { addressLocality: '那覇市', streetAddress: '' } })], { towns, types, cities, start: '2023-01-01', end: '2025-12-31' });
    expect(g.labels.town[g.rows[0]![8]!]).toBe('不明');
  });
  test('振り返りの月の被害は、町丁目の代表点と時刻のあるものだけを [町丁目, 日, 時間帯, 罪種] で返す', () => {
    const t = testMonthIncidents(h.rows, '2023-01-01', '2023-01');
    expect(t).toEqual([[0, 2, 3, 0]]);
  });
});

describe('GeonicDB の天気（WeatherObserved）を画面の形にする', () => {
  test('地点ごと・日ごとに並べ、欠測（項目なし）は null にする', () => {
    const w = weatherToSeries(
      [
        { id: 'urn:ngsi-ld:WeatherObserved:okinawa-hontou:2023-01-02', type: 'WeatherObserved', dateObserved: '2023-01-02', precipitation: 3.5, temperatureMax: 20.1 },
        { id: 'urn:ngsi-ld:WeatherObserved:okinawa-hontou:2023-01-01', type: 'WeatherObserved', dateObserved: '2023-01-01', temperatureMax: 19 },
      ],
      { start: '2023-01-01', end: '2023-01-03', names: { hontou: '那覇' } },
    );
    expect(w.regions.hontou).toEqual({ name: '那覇', precip: [null, 3.5, null], tmax: [19, 20.1, null] });
  });
});

describe('トークンをもらうための計算（PoW）', () => {
  test('先頭から何ビット 0 が続くかを数える', () => {
    expect(leadingZeroBits(new Uint8Array([0, 0, 0x0f, 0xff]))).toBe(20);
    expect(leadingZeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(leadingZeroBits(new Uint8Array([0, 1]))).toBe(15);
  });
});

describe('トークンをもらうための計算（SHA-256）', () => {
  test('よく知られた値と同じ結果になる', async () => {
    const { sha256 } = await import('../src/geonicdb');
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    expect(hex(sha256('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hex(sha256(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(sha256('a'.repeat(200)))).toBe('c2a908d98f5df987ade41b5fce213067efbcc21ef2240212a41e54b5e7c28ae5');
    expect(hex(sha256('沖縄12551'))).toBe(hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('沖縄12551')))));
  });
});
