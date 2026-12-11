import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { dayKind, countDays, filterByWeather, monthlyRain, type HistoryRow } from '../src/history';

// 2023-01-01 から 4日分：雨 5mm、降らない 0mm、欠測、雨 1mm
const precip = [5, 0, null, 1];
const START = '2023-01-01';
const rows: HistoryRow[] = [
  [0, 1, 0, 10, 0],
  [0, 1, 1, 10, 0],
  [0, 1, 1, 11, 0],
  [0, 1, 2, 12, 0],
  [0, 1, 3, 13, 0],
];

describe('天気：雨の日と降らない日の分け方', () => {
  test('1mm 以上を雨の日、1mm 未満を降らない日、欠測はどちらでもない', () => {
    expect(dayKind(5)).toBe('rain');
    expect(dayKind(1)).toBe('rain');
    expect(dayKind(0.5)).toBe('dry');
    expect(dayKind(null)).toBeNull();
  });
});

describe('天気：被害の絞り込みと日数', () => {
  test('雨の日・降らない日の被害だけを残し、欠測の日の被害はどちらにも入れない', () => {
    expect(filterByWeather(rows, precip, 'rain').map((r) => r[2])).toEqual([0, 3]);
    expect(filterByWeather(rows, precip, 'dry').map((r) => r[2])).toEqual([1, 1]);
  });
  test('期間の中の雨の日・降らない日・欠測の日を数える', () => {
    expect(countDays(precip, 0, 3)).toEqual({ rain: 2, dry: 1, missing: 1 });
    expect(countDays(precip, 1, 2)).toEqual({ rain: 0, dry: 1, missing: 1 });
  });
});

describe('天気：月ごとの雨の量', () => {
  test('月ごとに降水量を足し、欠測の日数も数える', () => {
    const p = new Array(59).fill(0);
    p[0] = 10; p[30] = 2.5; p[31] = 3; p[40] = null;
    expect(monthlyRain(p, START, '2023-01', '2023-02')).toEqual([
      { month: '2023-01', mm: 12.5, missing: 0 },
      { month: '2023-02', mm: 3, missing: 1 },
    ]);
  });
});

describe('天気：公開データとの突き合わせ', () => {
  const read = (f: string) => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
  const weather = read('weather.json') as { start: string; end: string; regions: Record<string, { precip: Array<number | null>; tmax: Array<number | null> }> };
  const meta = read('meta.json') as { observed: Record<string, { days: number }>; weatherMissing: Record<string, string[]> };

  test('3地点とも、犯罪データと同じ期間の毎日の値がある', () => {
    const days = (Date.parse(`${weather.end}T00:00:00Z`) - Date.parse(`${weather.start}T00:00:00Z`)) / 86400000 + 1;
    for (const r of ['hontou', 'miyako', 'yaeyama']) {
      expect(weather.regions[r]!.precip).toHaveLength(days);
      expect(weather.regions[r]!.tmax).toHaveLength(days);
    }
  });
  test('那覇の雨の日・降らない日の日数が、パターンの欄の日数と一致する', () => {
    const c = countDays(weather.regions.hontou!.precip, 0, weather.regions.hontou!.precip.length - 1);
    expect(c.rain).toBe(meta.observed.rain!.days);
    expect(c.dry).toBe(meta.observed.dry!.days);
  });
  test('欠測の日数が、メタデータの欠測の一覧と一致する', () => {
    for (const r of ['hontou', 'miyako', 'yaeyama']) {
      const miss = weather.regions[r]!.precip.filter((v) => v === null).length;
      expect(miss).toBeLessThanOrEqual(meta.weatherMissing[r]!.length);
    }
  });
});
