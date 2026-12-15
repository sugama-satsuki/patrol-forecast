import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import {
  moonIllumination,
  contextMultipliers,
  blockRisks,
  pickTopK,
  orderRoute,
  distanceKm,
  totalDistanceKm,
  evaluateMonth,
  bestSlot,
  estimateSaved,
  dayFeatures,
  summarizeEffect,
  type Base,
  type Town,
} from '../src/model';

const coefs = {
  features: ['rain', 'moon'],
  types: {
    bike: { beta: { rain: Math.log(0.5), moon: 0 }, se: { rain: 0.1, moon: 0.1 }, mean: { rain: 0, moon: 0 } },
    car: { beta: { rain: 0, moon: Math.log(2) }, se: { rain: 0.1, moon: 0.1 }, mean: { rain: 0, moon: 0 } },
  },
};

const towns: Town[] = [
  { id: 0, city: 'A', name: 'a', lng: 127.70, lat: 26.21 },
  { id: 1, city: 'A', name: 'b', lng: 127.71, lat: 26.21 },
  { id: 2, city: 'A', name: 'c', lng: 127.75, lat: 26.21 },
];
const byId = new Map(towns.map((t) => [t.id, t]));
const base: Base = {
  0: { bike: [0, 0, 1, 0] },
  1: { car: [0, 0, 0.4, 0] },
  2: { bike: [0, 0, 0.2, 0], car: [0, 0, 0.1, 0] },
};

describe('状況（天気・月齢・曜日）の読み取り', () => {
  test('満月の日は明るく、新月の日は暗い', () => {
    expect(moonIllumination('2025-11-05')).toBeGreaterThan(0.95);
    expect(moonIllumination('2025-11-20')).toBeLessThan(0.05);
  });

  test('雨の日は自転車盗の見込みが半分になり、他の罪種は変わらない', () => {
    const m = contextMultipliers(coefs, { rain: 1, moon: 0 });
    expect(m.bike).toBeCloseTo(0.5);
    expect(m.car).toBeCloseTo(1);
  });

  test('金曜は dow5、雨と大雨は降水量で決まる', () => {
    const f = dayFeatures('2025-11-07', { precip: 12, tmax: 18 });
    expect(f.dow5).toBe(1);
    expect(f.dow1 + f.dow2 + f.dow3 + f.dow4 + f.dow6).toBe(0);
    expect([f.rain, f.heavy, f.tmax]).toEqual([1, 1, 18]);
    const sun = dayFeatures('2025-11-09', { precip: 0.5, tmax: 18 });
    expect(sun.dow1 + sun.dow2 + sun.dow3 + sun.dow4 + sun.dow5 + sun.dow6).toBe(0);
    expect(sun.rain).toBe(0);
  });

  test('画面の特徴量は、データ作成スクリプトが出した検証月の値と一致する', () => {
    const all = JSON.parse(fs.readFileSync(new URL('../public/data/test_days.json', import.meta.url), 'utf8')) as Record<string, Array<{ date: string; precip: number; tmax: number; ctx: Record<string, number> }>>;
    for (const days of Object.values(all)) {
      for (const d of days) {
        const f = dayFeatures(d.date, { precip: d.precip, tmax: d.tmax });
        for (const [k, v] of Object.entries(d.ctx)) expect(f[k], `${d.date} ${k}`).toBeCloseTo(v, 3);
      }
    }
  });
});

describe('巡回先の選び方', () => {
  test('危険度は、町丁目ごとに罪種の見込み×状況の倍率を足し合わせる', () => {
    const r = blockRisks(base, { bike: 0.5, car: 2 }, 2);
    expect(r.get(0)).toBeCloseTo(0.5);
    expect(r.get(1)).toBeCloseTo(0.8);
    expect(r.get(2)).toBeCloseTo(0.3);
  });

  test('危険度の高い順に K か所を選び、危険度 0 の町は選ばない', () => {
    expect(pickTopK(new Map([[0, 0.5], [1, 0.8], [2, 0.3]]), 2)).toEqual([1, 0]);
    expect(pickTopK(new Map([[0, 0], [1, 0.1]]), 2)).toEqual([1]);
  });
});

describe('巡回の順番', () => {
  test('最も危険な地点から始め、近い地点を順につなぐ', () => {
    const order = orderRoute([0, 1, 2], new Map([[0, 0.5], [1, 0.8], [2, 0.6]]), byId);
    expect(order).toEqual([1, 0, 2]);
  });

  test('遠回りの並びより移動距離が短くなる（交差をほどく）', () => {
    const pts: Town[] = [0, 1, 2, 3, 4].map((id) => ({ id, city: 'A', name: String(id), lng: [127.70, 127.72, 127.71, 127.73, 127.69][id]!, lat: 26.2 }));
    const m = new Map(pts.map((t) => [t.id, t]));
    const order = orderRoute([0, 1, 2, 3, 4], new Map([[0, 1], [1, 0.5], [2, 0.5], [3, 0.5], [4, 0.5]]), m);
    expect(order[0]).toBe(0);
    expect(new Set(order).size).toBe(5);
    expect(totalDistanceKm(order, m)).toBeLessThanOrEqual(totalDistanceKm([0, 4, 2, 1, 3], m) + 1e-9);
  });

  test('経度 0.01 度は那覇付近で約 1.0km', () => {
    expect(distanceKm(towns[0]!, towns[1]!)).toBeGreaterThan(0.95);
    expect(distanceKm(towns[0]!, towns[1]!)).toBeLessThan(1.05);
  });
});

describe('先月の振り返り', () => {
  test('提案先で起きた被害の件数を、実績の総数と分けて数える', () => {
    const days = [{ date: '2025-12-01', mult: { bike: 1, car: 1 } }];
    const incidents = [
      { t: 0, d: '2025-12-01', b: 2 },
      { t: 0, d: '2025-12-01', b: 2 },
      { t: 2, d: '2025-12-01', b: 2 },
      { t: 0, d: '2025-12-01', b: 3 },
    ];
    const res = evaluateMonth({ base, days, incidents, townIds: [0, 1, 2], k: 1, fixedTop: [2] });
    expect(res.actualTotal).toBe(4);
    expect(res.modelHits).toBe(2);
    expect(res.fixedHits).toBe(1);
    expect(res).not.toHaveProperty('randomExpected');
  });

  test('成績表の具体例：被害のあった日・時間帯ごとに、被害の数と巡回先で起きた数を出す', () => {
    const days = [{ date: '2025-12-01', mult: { bike: 1, car: 1 } }];
    const incidents = [
      { t: 0, d: '2025-12-01', b: 2 },
      { t: 0, d: '2025-12-01', b: 2 },
      { t: 2, d: '2025-12-01', b: 2 },
      { t: 0, d: '2025-12-01', b: 3 },
    ];
    const res = evaluateMonth({ base, days, incidents, townIds: [0, 1, 2], k: 1, fixedTop: [2] });
    expect(res.slots).toEqual([
      { date: '2025-12-01', block: 2, actual: 3, model: 2 },
      { date: '2025-12-01', block: 3, actual: 1, model: 0 },
    ]);
  });

  test('成績表の具体例は、巡回先で起きた被害が最も多い日・時間帯（同じなら被害の多い方、さらに同じなら早い方）', () => {
    const slots = [
      { date: '2025-12-03', block: 1, actual: 4, model: 2 },
      { date: '2025-12-02', block: 3, actual: 5, model: 2 },
      { date: '2025-12-01', block: 2, actual: 5, model: 2 },
      { date: '2025-12-04', block: 0, actual: 9, model: 1 },
    ];
    expect(bestSlot(slots)).toEqual({ date: '2025-12-01', block: 2, actual: 5, model: 2 });
    expect(bestSlot([])).toBeNull();
  });

  test('救えたかもしれない人は、提案先の被害×防げる割合（仮定）で、端数は切り捨てる', () => {
    expect(estimateSaved(37, 0.25)).toBe(9);
    expect(estimateSaved(0, 0.5)).toBe(0);
  });
});

describe('見つかったパターンの書き方', () => {
  test('95% の幅が 0 をまたがなければ「はっきりした差」とする', () => {
    const e = summarizeEffect(Math.log(1.2), 0.05, 1.0);
    expect(e.clear).toBe(true);
    expect(e.pct).toBe(20);
  });

  test('幅が 0 をまたげば「誤差の範囲」', () => {
    expect(summarizeEffect(Math.log(1.2), 0.2, 1.0).clear).toBe(false);
  });

  test('1日平均 0.1 件未満の罪種は、差が出ても「件数が少なく参考」とする', () => {
    const e = summarizeEffect(Math.log(0.3), 0.2, 0.05);
    expect(e.clear).toBe(true);
    expect(e.fewCases).toBe(true);
  });
});
