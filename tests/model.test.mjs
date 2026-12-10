import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  moonIllumination,
  contextMultipliers,
  blockRisks,
  pickTopK,
  orderRoute,
  distanceKm,
  evaluateMonth,
  estimateSaved,
} from '../docs/js/model.js';

const coefs = {
  features: ['rain', 'moon'],
  types: {
    bike: { beta: { rain: Math.log(0.5), moon: 0 }, mean: { rain: 0, moon: 0 } },
    car: { beta: { rain: 0, moon: Math.log(2) }, mean: { rain: 0, moon: 0 } },
  },
};

test('月齢: 満月の日は明るく、新月の日は暗い', () => {
  assert.ok(moonIllumination('2025-11-05') > 0.95);
  assert.ok(moonIllumination('2025-11-20') < 0.05);
});

test('状況の倍率: 雨の日は自転車盗の見込みが下がり、他の罪種は変わらない', () => {
  const m = contextMultipliers(coefs, { rain: 1, moon: 0 });
  assert.ok(Math.abs(m.bike - 0.5) < 1e-9);
  assert.ok(Math.abs(m.car - 1) < 1e-9);
});

const towns = [
  { id: 0, lng: 139.70, lat: 35.69 },
  { id: 1, lng: 139.71, lat: 35.69 },
  { id: 2, lng: 139.75, lat: 35.69 },
];
// base[townId][type] = [block0..block3]
const base = {
  0: { bike: [0, 0, 1, 0] },
  1: { car: [0, 0, 0.4, 0] },
  2: { bike: [0, 0, 0.2, 0], car: [0, 0, 0.1, 0] },
};

test('危険度: 町丁目ごとに罪種の見込み×状況の倍率を足し合わせる', () => {
  const r = blockRisks(base, { bike: 0.5, car: 2 }, 2);
  assert.deepEqual(r.get(0), 0.5);
  assert.deepEqual(r.get(1), 0.8);
  assert.ok(Math.abs(r.get(2) - 0.3) < 1e-9);
});

test('上位K件: 危険度の高い順にK件を選ぶ', () => {
  const r = new Map([[0, 0.5], [1, 0.8], [2, 0.3]]);
  assert.deepEqual(pickTopK(r, 2), [1, 0]);
});

test('巡回順: 最も危険な地点から始め、近い地点を順につなぐ', () => {
  const byId = new Map(towns.map((t) => [t.id, t]));
  const risks = new Map([[0, 0.5], [1, 0.8], [2, 0.6]]);
  const order = orderRoute([0, 1, 2], risks, byId);
  assert.equal(order[0], 1);
  assert.equal(order[1], 0); // 2 より 0 のほうがずっと近い
  assert.equal(order[2], 2);
});

test('距離: 経度0.01度は東京付近で約0.9km', () => {
  const d = distanceKm(towns[0], towns[1]);
  assert.ok(d > 0.85 && d < 0.95);
});

test('振り返り: 提案先で起きた被害の件数を、実績の総数と分けて数える', () => {
  const days = [{ date: '2025-11-01', mult: { bike: 1, car: 1 } }];
  const incidents = [
    { t: 0, d: '2025-11-01', b: 2 },
    { t: 0, d: '2025-11-01', b: 2 },
    { t: 2, d: '2025-11-01', b: 2 },
    { t: 0, d: '2025-11-01', b: 3 },
  ];
  const fixedTop = [2];
  const res = evaluateMonth({ base, days, incidents, townIds: [0, 1, 2], k: 1, fixedTop });
  assert.equal(res.actualTotal, 4);
  assert.equal(res.modelHits, 2); // 午後は町0が最も危険 → 2件
  assert.equal(res.fixedHits, 1); // 固定巡回（町2）→ 1件
  assert.ok(Math.abs(res.randomExpected - 4 / 3) < 1e-9);
});

test('救える人数の推定: 提案先の被害件数×抑止率（仮定）で、端数は切り捨てる', () => {
  assert.equal(estimateSaved(37, 0.25), 9);
  assert.equal(estimateSaved(0, 0.5), 0);
});

import { dayFeatures } from '../docs/js/model.js';

test('日の特徴量: 金曜は dow5、雨と大雨は降水量で決まる（作成スクリプトと同じ定義）', () => {
  const f = dayFeatures('2025-11-07', { precip: 12, tmax: 18 });
  assert.equal(f.dow5, 1);
  assert.equal(f.dow1 + f.dow2 + f.dow3 + f.dow4 + f.dow6, 0);
  assert.equal(f.rain, 1);
  assert.equal(f.heavy, 1);
  assert.equal(f.tmax, 18);
  const sun = dayFeatures('2025-11-09', { precip: 0.5, tmax: 18 });
  assert.equal(sun.dow1 + sun.dow2 + sun.dow3 + sun.dow4 + sun.dow5 + sun.dow6, 0);
  assert.equal(sun.rain, 0);
});

test('日の特徴量: 作成スクリプトが出した検証月の値と一致する', async () => {
  const fs = await import('node:fs');
  const days = JSON.parse(fs.readFileSync(new URL('../docs/data/test_days.json', import.meta.url)));
  for (const d of days) {
    const f = dayFeatures(d.date, { precip: d.precip, tmax: d.tmax });
    for (const [k, v] of Object.entries(d.ctx)) assert.ok(Math.abs(f[k] - v) < 1e-3, `${d.date} ${k}`);
  }
});

import { totalDistanceKm } from '../docs/js/model.js';

test('巡回順: 遠回りの並びより移動距離が短くなる（交差をほどく）', () => {
  const pts = [
    { id: 0, lng: 139.70, lat: 35.70 },
    { id: 1, lng: 139.72, lat: 35.70 },
    { id: 2, lng: 139.71, lat: 35.70 },
    { id: 3, lng: 139.73, lat: 35.70 },
    { id: 4, lng: 139.69, lat: 35.70 },
  ];
  const byId = new Map(pts.map((t) => [t.id, t]));
  const risks = new Map([[0, 1], [1, 0.5], [2, 0.5], [3, 0.5], [4, 0.5]]);
  const order = orderRoute([0, 1, 2, 3, 4], risks, byId);
  assert.equal(order[0], 0);
  assert.equal(new Set(order).size, 5);
  // 西端に1か所だけ戻る並び（0→4→2→1→3）が最短
  assert.ok(totalDistanceKm(order, byId) <= totalDistanceKm([0, 4, 2, 1, 3], byId) + 1e-9);
});
