import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { FEW_INCIDENTS, isFewIncidents, summarizeMonths, type MonthScore } from '../src/months';
import { contextMultipliers, evaluateMonth, type Base } from '../src/model';
import { testMonthIncidents } from '../src/geonicdb';
import type { HistoryRow } from '../src/history';

const m = (month: string, actual: number, model: number, fixed: number): MonthScore => ({ month, actual, model, fixed });

describe('6か月の成績のまとめ', () => {
  test('6か月合計の被害・提案・多発地点の人数を出し、くじ引きとの比べは持たない', () => {
    const s = summarizeMonths([m('2025-11', 100, 20, 21), m('2025-12', 112, 30, 31)]);
    expect(s.total).toEqual({ actual: 212, model: 50, fixed: 52 });
    expect(s).not.toHaveProperty('times');
  });

  test('多発地点を毎回まわる方が多かった月と、提案の方が多かった月を数える', () => {
    const s = summarizeMonths([m('a', 10, 5, 6), m('b', 10, 6, 5), m('c', 10, 5, 5)]);
    expect(s.modelMore).toBe(1);
    expect(s.fixedMore).toBe(1);
    expect(s.same).toBe(1);
  });

  test('月が無ければ人数はすべて 0', () => {
    expect(summarizeMonths([]).total).toEqual({ actual: 0, model: 0, fixed: 0 });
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
  const bm = read('backtest_months.json') as { months: Array<{ month: string; trainEnd: string }>; cities: Record<string, Record<string, Array<[number, number, number]>>> };
  const meta = read('meta.json');

  test('2025年7月〜12月の6か月で、各月はその前の月末までで学習している', () => {
    expect(bm.months.map((x) => x.month)).toEqual(['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']);
    expect(bm.months.at(-1)!.trainEnd).toBe(meta.backtestTrainEnd);
  });

  test('各月の行は [地域の被害, 提案, 多発地点を毎回] の3つで、くじ引きの期待値は持たない', () => {
    for (const byK of Object.values(bm.cities)) for (const rows of Object.values(byK)) for (const row of rows) expect(row).toHaveLength(3);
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
        expect(row).toEqual([ev.actualTotal, ev.modelHits, ev.fixedHits]);
      }
    }
  });
});

describe('過去データで試す：月ごとのファイル（7〜12月のどの日でも予測と実データを比べる）', () => {
  const read = (f: string) => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
  const bm = read('backtest_months.json') as { months: Array<{ month: string; trainEnd: string }>; cities: Record<string, Record<string, number[][]>> };
  const meta = read('meta.json');
  const towns = read('towns.json') as Array<{ id: number; city: string }>;
  const history = read('history.json') as { start: string; rows: HistoryRow[] };
  const types = meta.types.map((t: { key: string }) => t.key);

  test('月の成績の6か月それぞれに、その前の月末までで学習した見込み・係数と、その月の日ごとの天気のファイルがある', () => {
    for (const { month, trainEnd } of bm.months) {
      const t = read(`trial/${month}.json`);
      expect(t.month).toBe(month);
      expect(t.trainEnd).toBe(trainEnd);
      expect(Object.keys(t.days).sort()).toEqual(Object.keys(meta.weatherPoints).sort());
      expect(t.days.hontou.every((d: { date: string }) => d.date.startsWith(month))).toBe(true);
      expect(t).not.toHaveProperty('incidents');
    }
  });

  test('12月のファイルは、今までの12月の見込み・係数・天気と同じ', () => {
    const t = read(`trial/${meta.testMonth}.json`);
    expect(t.base).toEqual(read('base_backtest.json'));
    expect(t.context).toEqual(read('context_backtest.json'));
    expect(t.days).toEqual(read('test_days.json'));
  });

  test('どの月も、ファイルと過去の被害（GeonicDB と同じ内容）から計算した成績が、月ごとの成績の表と一致する', () => {
    for (const [i, { month }] of bm.months.entries()) {
      const t = read(`trial/${month}.json`);
      const incidents = testMonthIncidents(history.rows, history.start, month)
        .map(([tt, d, b, ti]) => ({ t: tt, d: `${month}-${String(d).padStart(2, '0')}`, b, type: types[ti] }));
      for (const city of ['那覇市', '沖縄市', '宮古島市']) {
        const ids = towns.filter((x) => x.city === city).map((x) => x.id);
        const fixedTop = ids
          .map((id) => [id, Object.values((t.base as Base)[id] ?? {}).flat().reduce((a, b) => a + b, 0)] as const)
          .sort((a, b) => b[1] - a[1] || a[0] - b[0])
          .map(([id]) => id);
        const region = meta.cityRegion[city] ?? 'hontou';
        const ds = t.days[region].map((d: { date: string; ctx: Record<string, number> }) => ({ date: d.date, mult: contextMultipliers({ features: meta.features, types: t.context }, d.ctx) }));
        for (const k of [5, 10, 15, 20]) {
          const ev = evaluateMonth({ base: t.base, days: ds, incidents, townIds: ids, k, fixedTop });
          expect([ev.actualTotal, ev.modelHits, ev.fixedHits], `${city} ${month} ${k}か所`).toEqual(bm.cities[city]![String(k)]![i]);
        }
      }
    }
  });
});
