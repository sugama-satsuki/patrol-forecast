// data/backtest/*.json（月ごとの見込み・天気・被害）から、地域・か所数ごとの月ごとの成績を出す。
// 計算は画面と同じ src/model.ts を使う。
// 出力: public/data/backtest_months.json
//   cities[地域][か所数] = 月の順に [地域の被害, 提案の巡回先で起きた被害, 多発地点を毎回まわった場合, くじ引きの期待値]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { module: model } = await runnerImport(path.join(ROOT, 'src/model.ts'));
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const meta = read('public/data/meta.json');
const towns = read('public/data/towns.json');
const types = meta.types.map((t) => t.key);
const dir = path.join(ROOT, 'data/backtest');
const months = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => read(path.join('data/backtest', f)));
const cities = [...new Set(towns.map((t) => t.city))].sort();
const KS = [5, 10, 15, 20];

const out = { months: months.map((m) => ({ month: m.month, trainEnd: m.trainEnd })), cities: {} };
for (const city of cities) {
  const ids = towns.filter((t) => t.city === city).map((t) => t.id);
  const region = meta.cityRegion[city] ?? 'hontou';
  out.cities[city] = Object.fromEntries(KS.map((k) => [k, []]));
  for (const m of months) {
    const fixedTop = ids
      .map((id) => [id, Object.values(m.base[id] ?? {}).flat().reduce((a, b) => a + b, 0)])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map(([id]) => id);
    const coefs = { features: meta.features, types: m.context };
    const days = (m.days[region] ?? m.days.hontou).map((d) => ({ date: d.date, mult: model.contextMultipliers(coefs, d.ctx) }));
    const incidents = m.incidents.map(([t, d, b, ti]) => ({ t, d: `${m.month}-${String(d).padStart(2, '0')}`, b, type: types[ti] }));
    for (const k of KS) {
      const ev = model.evaluateMonth({ base: m.base, days, incidents, townIds: ids, k, fixedTop });
      out.cities[city][k].push([ev.actualTotal, ev.modelHits, ev.fixedHits, Math.round(ev.randomExpected * 100) / 100]);
    }
  }
}
fs.writeFileSync(path.join(ROOT, 'public/data/backtest_months.json'), JSON.stringify(out));
console.log('backtest_months', out.months.map((m) => m.month).join(','), cities.length, 'cities');
