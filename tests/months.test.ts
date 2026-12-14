import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { FEW_INCIDENTS, isFewIncidents, summarizeMonths, type MonthScore } from '../src/months';
import { contextMultipliers, evaluateMonth, type Base } from '../src/model';

const m = (month: string, actual: number, model: number, fixed: number, random: number): MonthScore => ({ month, actual, model, fixed, random });

describe('6か月の成績のまとめ', () => {
  test('月ごとの倍率の幅と、6か月合計の倍率を出す', () => {
    const s = summarizeMonths([m('2025-11', 100, 20, 21, 5), m('2025-12', 112, 30, 31, 5.4)]);
    expect(s.total).toEqual({ actual: 212, model: 50, fixed: 52, random: 10.4 });
    expect(s.times).toBe(4.8);
    expect(s.timesMin).toBe(4);
    expect(s.timesMax).toBe(5.6);
  });

  test('多発地点を毎回まわる方が多かった月と、提案の方が多かった月を数える', () => {
    const s = summarizeMonths([m('a', 10, 5, 6, 1), m('b', 10, 6, 5, 1), m('c', 10, 5, 5, 1)]);
    expect(s.modelMore).toBe(1);
    expect(s.fixedMore).toBe(1);
    expect(s.same).toBe(1);
  });

  test('くじ引きの期待値が 0 の月は倍率の幅に入れない', () => {
    const s = summarizeMonths([m('a', 0, 0, 0, 0), m('b', 10, 4, 4, 2)]);
    expect(s.timesMin).toBe(2);
    expect(s.timesMax).toBe(2);
  });

  test('月が無ければ倍率は出さない', () => {
    const s = summarizeMonths([]);
    expect(s.times).toBeNull();
    expect(s.timesMin).toBeNull();
  });
});

describe('被害が少ない地域の見分け', () => {
  test(`1か月の被害が ${FEW_INCIDENTS}件未満なら少ないとみなす`, () => {
    expect(isFewIncidents(FEW_INCIDENTS - 1)).toBe(true);
    expect(isFewIncidents(FEW_INCIDENTS)).toBe(false);
  });
});

describe('6か月分のデータ', () => {
  const read = (f: string) => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
  const bm = read('backtest_months.json') as { months: Array<{ month: string; trainEnd: string }>; cities: Record<string, Record<string, Array<[number, number, number, number]>>> };
  const meta = read('meta.json');

  test('2025年7月〜12月の6か月で、各月はその前の月末までで学習している', () => {
    expect(bm.months.map((x) => x.month)).toEqual(['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']);
    expect(bm.months.at(-1)!.trainEnd).toBe(meta.backtestTrainEnd);
  });

  test('12月の行は、画面の「予測の成績」と同じ計算の結果になっている', () => {
    const base = read('base_backtest.json') as Base;
    const ctx = read('context_backtest.json');
    const towns = read('towns.json') as Array<{ id: number; city: string }>;
    const days = read('test_days.json') as Record<string, Array<{ date: string; ctx: Record<string, number> }>>;
    const inc = read('test_incidents.json') as Array<[number, number, number, number]>;
    const types = meta.types.map((t: { key: string }) => t.key);
    const incidents = inc.map(([t, d, b, ti]) => ({ t, d: `${meta.testMonth}-${String(d).padStart(2, '0')}`, b, type: types[ti] }));
    for (const city of ['那覇市', '沖縄市', '宮古島市']) {
      const ids = towns.filter((t) => t.city === city).map((t) => t.id);
      const fixedTop = ids
        .map((id) => [id, Object.values(base[id] ?? {}).flat().reduce((a, b) => a + b, 0)] as const)
        .sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .map(([id]) => id);
      const region = meta.cityRegion[city] ?? 'hontou';
      const ds = days[region]!.map((d) => ({ date: d.date, mult: contextMultipliers({ features: meta.features, types: ctx }, d.ctx) }));
      for (const k of [5, 10, 15, 20]) {
        const ev = evaluateMonth({ base, days: ds, incidents, townIds: ids, k, fixedTop });
        const row = bm.cities[city]![String(k)]!.at(-1)!;
        expect(row).toEqual([ev.actualTotal, ev.modelHits, ev.fixedHits, Math.round(ev.randomExpected * 100) / 100]);
      }
    }
  });
});
