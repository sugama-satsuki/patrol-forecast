import {
  moonIllumination,
  contextMultipliers,
  blockRisks,
  pickTopK,
  orderRoute,
  totalDistanceKm,
  evaluateMonth,
  estimateSaved,
  dayFeatures,
} from './model.js';

const BLOCKS = ['0〜6時（深夜）', '6〜12時（午前）', '12〜18時（午後）', '18〜24時（夜）'];
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const fmt = new Intl.NumberFormat('ja-JP');

const load = (f) => fetch(`data/${f}`).then((r) => r.json());
const [meta, towns, ctxBt, ctxAll, baseBt, baseAll, testDays, testInc] = await Promise.all([
  load('meta.json'),
  load('towns.json'),
  load('context_backtest.json'),
  load('context_all.json'),
  load('base_backtest.json'),
  load('base_all.json'),
  load('test_days.json'),
  load('test_incidents.json'),
]);

const typeKeys = meta.types.map((t) => t.key);
const typeLabel = Object.fromEntries(meta.types.map((t) => [t.key, t.label]));
const townsById = new Map(towns.map((t) => [t.id, t]));
const coefsBt = { features: meta.features, types: ctxBt };
const coefsAll = { features: meta.features, types: ctxAll };
const [ty, tm] = meta.testMonth.split('-');
const monthLabel = `${ty}年${Number(tm)}月`;

const days = testDays.map((d) => ({ ...d, mult: contextMultipliers(coefsBt, d.ctx) }));
const incidents = testInc.map(([t, day, b, typeIdx]) => ({
  t,
  d: `${meta.testMonth}-${String(day).padStart(2, '0')}`,
  b,
  type: typeKeys[typeIdx],
}));

const $ = (id) => document.getElementById(id);
const state = { city: null, k: 10, deter: 0.25 };

// ---------- 地域 ----------
const cities = Object.entries(meta.cityTestCounts)
  .filter(([c]) => towns.some((t) => t.city === c))
  .sort((a, b) => b[1] - a[1]);
$('city').innerHTML = cities.map(([c, n]) => `<option value="${c}">${c}（${Number(tm)}月 ${n}件）</option>`).join('');
state.city = cities[0][0];

const cityTownIds = () => towns.filter((t) => t.city === state.city).map((t) => t.id);
const fixedTopFor = (ids) =>
  ids
    .map((id) => [id, Object.values(baseBt[id] ?? {}).flat().reduce((a, b) => a + b, 0)])
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([id]) => id);

// ---------- タブ ----------
const maps = {};
document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
    document.querySelectorAll('.tab-panel').forEach((p) => (p.hidden = p.id !== `tab-${btn.dataset.tab}`));
    if (btn.dataset.tab === 'plan') ensureMap('plan').then(renderPlan);
    if (btn.dataset.tab === 'review') ensureMap('review').then(renderReviewMap);
  });
});

// ---------- 地図 ----------
function ensureMap(name) {
  if (maps[name]) {
    maps[name].map.resize();
    return maps[name].ready;
  }
  const map = new maplibregl.Map({ container: `map-${name}`, style: MAP_STYLE, center: [139.75, 35.68], zoom: 11 });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  const ready = new Promise((resolve) => {
    map.on('load', () => {
      const css = getComputedStyle(document.documentElement);
      const blue = css.getPropertyValue('--series-1').trim();
      const red = css.getPropertyValue('--incident').trim();
      const empty = { type: 'FeatureCollection', features: [] };
      map.addSource('risk', { type: 'geojson', data: empty });
      map.addSource('route', { type: 'geojson', data: empty });
      map.addSource('spots', { type: 'geojson', data: empty });
      map.addSource('inc', { type: 'geojson', data: empty });
      map.addLayer({
        id: 'risk', type: 'circle', source: 'risk',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'r'], 0, 2, 1, 14],
          'circle-color': blue, 'circle-opacity': 0.18,
        },
      });
      map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': blue, 'line-width': 2, 'line-dasharray': [2, 1] } });
      map.addLayer({
        id: 'inc', type: 'circle', source: 'inc',
        paint: { 'circle-radius': 6, 'circle-color': red, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
      });
      map.addLayer({
        id: 'spots', type: 'circle', source: 'spots',
        paint: { 'circle-radius': 11, 'circle-color': blue, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
      });
      map.addLayer({
        id: 'spots-label', type: 'symbol', source: 'spots',
        layout: { 'text-field': ['to-string', ['get', 'no']], 'text-size': 12, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true },
        paint: { 'text-color': '#ffffff' },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
      for (const layer of ['spots', 'inc']) {
        map.on('mouseenter', layer, (e) => {
          map.getCanvas().style.cursor = 'pointer';
          popup.setLngLat(e.features[0].geometry.coordinates).setHTML(e.features[0].properties.html).addTo(map);
        });
        map.on('mouseleave', layer, () => {
          map.getCanvas().style.cursor = '';
          popup.remove();
        });
      }
      resolve(map);
    });
  });
  maps[name] = { map, ready, fittedCity: null };
  return ready;
}

function fitCity(name) {
  const m = maps[name];
  if (m.fittedCity === state.city) return;
  const ids = cityTownIds();
  const b = new maplibregl.LngLatBounds();
  ids.forEach((id) => b.extend([townsById.get(id).lng, townsById.get(id).lat]));
  m.map.fitBounds(b, { padding: 30, duration: 0 });
  m.fittedCity = state.city;
}

function setRouteLayers(map, ids, order, risks, mult, block, base) {
  const maxR = Math.max(...risks.values(), 1e-9);
  const pt = (id) => [townsById.get(id).lng, townsById.get(id).lat];
  map.getSource('risk').setData({
    type: 'FeatureCollection',
    features: ids.filter((id) => risks.has(id)).map((id) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: pt(id) }, properties: { r: risks.get(id) / maxR },
    })),
  });
  map.getSource('route').setData({
    type: 'Feature', geometry: { type: 'LineString', coordinates: order.map(pt) }, properties: {},
  });
  map.getSource('spots').setData({
    type: 'FeatureCollection',
    features: order.map((id, i) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: pt(id) },
      properties: {
        no: i + 1,
        html: `<b>${i + 1}. ${townsById.get(id).name}</b><br>見込み ${risks.get(id).toFixed(3)} 件（予測）<br>主な罪種：${mainType(base, id, mult, block)}`,
      },
    })),
  });
}

function mainType(base, id, mult, block) {
  const e = Object.entries(base[id] ?? {}).map(([k, v]) => [k, (v[block] ?? 0) * (mult[k] ?? 1)]).sort((a, b) => b[1] - a[1]);
  return e.length ? typeLabel[e[0][0]] : '-';
}

// ---------- 振り返り ----------
let lastEval = null;

function renderReview() {
  const ids = cityTownIds();
  const fixedTop = fixedTopFor(ids);
  const res = evaluateMonth({ base: baseBt, days, incidents, townIds: ids, k: state.k, fixedTop });
  lastEval = res;

  $('review-note').innerHTML =
    `警視庁が公開している最新のデータは ${meta.dataEnd.slice(0, 4)} 年分までです。そこで「先月」を <b>${monthLabel}</b> に置き換え、` +
    `${meta.backtestTrainEnd.replaceAll('-', '/')} までのデータだけで学習したモデルが毎日・時間帯ごとに巡回先を ${state.k} か所選んでいたら、` +
    `実際の被害のうち何人分が巡回先で起きていたかを数えています。`;
  $('kpi-actual').textContent = fmt.format(res.actualTotal);
  $('kpi-model').textContent = fmt.format(res.modelHits);
  $('kpi-model-sub').textContent = `町丁目 ${ids.length} か所のうち、毎日・時間帯ごとに ${state.k} か所を巡回した場合`;
  $('kpi-saved').textContent = fmt.format(estimateSaved(res.modelHits, state.deter));
  $('deter-out').textContent = `${Math.round(state.deter * 100)}%`;

  const rows = [
    ['状況に合わせた提案（このデモ）', res.modelHits],
    ['過去の多発地点を毎回まわる', res.fixedHits],
    ['データを使わずに回る（くじ引きの期待値）', res.randomExpected],
  ];
  const best = Math.max(res.modelHits, res.fixedHits);
  $('compare-body').innerHTML = rows
    .map(([name, v], i) => {
      const shown = i === 2 ? v.toFixed(1) : fmt.format(v);
      return `<tr class="${i < 2 && v === best ? 'best' : ''}"><td>${name}</td><td class="num">${shown} 人</td><td class="num">約 ${fmt.format(estimateSaved(v, state.deter))} 人 <span class="tag tag-est">推定</span></td></tr>`;
    })
    .join('');

  renderDailyChart(res.daily);
  fillReviewDays();
  if (maps.review) renderReviewMap();
}

function fillReviewDays() {
  const sel = $('review-day');
  const prev = sel.value;
  sel.innerHTML = days
    .map((d) => {
      const n = lastEval.daily.find((x) => x.date === d.date)?.actual ?? 0;
      return `<option value="${d.date}">${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8))}（被害 ${n}件）</option>`;
    })
    .join('');
  if (prev) sel.value = prev;
  else {
    const busiest = [...lastEval.daily].sort((a, b) => b.actual - a.actual)[0];
    sel.value = busiest?.date ?? days[0].date;
  }
}

function renderReviewMap() {
  const m = maps.review?.map;
  if (!m || !m.getSource('risk')) return;
  fitCity('review');
  const ids = cityTownIds();
  const date = $('review-day').value;
  const block = Number($('review-block').value);
  const day = days.find((d) => d.date === date);
  const risks = blockRisks(baseBt, day.mult, block, ids);
  const chosen = pickTopK(risks, state.k);
  const order = orderRoute(chosen, risks, townsById);
  setRouteLayers(m, ids, order, risks, day.mult, block, baseBt);
  const idSet = new Set(ids);
  const chosenSet = new Set(chosen);
  const list = incidents.filter((x) => x.d === date && x.b === block && idSet.has(x.t));
  m.getSource('inc').setData({
    type: 'FeatureCollection',
    features: list.map((x) => {
      const t = townsById.get(x.t);
      return {
        type: 'Feature', geometry: { type: 'Point', coordinates: [t.lng, t.lat] },
        properties: { html: `<b>${typeLabel[x.type]}</b>（実績）<br>${t.name}${chosenSet.has(x.t) ? '<br>提案した巡回先で発生' : ''}` },
      };
    }),
  });
  const hit = list.filter((x) => chosenSet.has(x.t)).length;
  $('review-day-info').textContent = `降水 ${day.precip}mm・最高 ${day.tmax}℃・月の明るさ ${Math.round(day.ctx.moon * 100)}%｜この時間帯の被害 ${list.length} 件のうち、巡回先で ${hit} 件`;
}

// ---------- 日ごとのグラフ ----------
const tip = $('tooltip');
function showTip(e, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  tip.style.left = `${Math.min(e.clientX + 12, window.innerWidth - 220)}px`;
  tip.style.top = `${e.clientY + 12}px`;
}
const hideTip = () => (tip.hidden = true);

function renderDailyChart(daily) {
  const W = 1000, H = 220, pl = 32, pr = 8, pt = 10, pb = 26;
  const max = Math.max(...daily.map((d) => d.actual), 1);
  const step = Math.max(1, Math.ceil(max / 4));
  const nice = step * 4;
  const bw = (W - pl - pr) / daily.length;
  const y = (v) => H - pb - ((H - pb - pt) * v) / nice;
  const r = (x, yy, w, h) => {
    if (h <= 0) return '';
    const rad = Math.min(4, w / 2, h);
    return `M${x},${yy + h}V${yy + rad}Q${x},${yy} ${x + rad},${yy}H${x + w - rad}Q${x + w},${yy} ${x + w},${yy + rad}V${yy + h}Z`;
  };
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="日ごとの被害件数と提案先で起きた件数">`;
  for (let i = 0; i <= 4; i++) {
    const v = step * i;
    s += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)" stroke-width="1"/>`;
    s += `<text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  daily.forEach((d, i) => {
    const x = pl + i * bw + 2;
    const w = bw - 4;
    s += `<path d="${r(x, y(d.actual), w, y(0) - y(d.actual))}" fill="var(--neutral-bar)"/>`;
    s += `<path d="${r(x, y(d.model), w, y(0) - y(d.model))}" fill="var(--series-1)"/>`;
    if (i % 5 === 0 || i === daily.length - 1) s += `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${Number(d.date.slice(8))}日</text>`;
    s += `<rect x="${pl + i * bw}" y="${pt}" width="${bw}" height="${H - pb - pt}" fill="transparent" data-i="${i}"/>`;
  });
  s += '</svg>';
  const el = $('daily-chart');
  el.innerHTML = s;
  el.querySelectorAll('rect[data-i]').forEach((rect) => {
    const d = daily[Number(rect.dataset.i)];
    rect.addEventListener('mousemove', (e) =>
      showTip(e, `<b>${Number(d.date.slice(5, 7))}月${Number(d.date.slice(8))}日</b><br>被害の総数（実績）：${d.actual}件<br>うち提案先で発生：${d.model}件<br>多発地点を毎回まわる場合：${d.fixed}件`),
    );
    rect.addEventListener('mouseleave', hideTip);
    rect.addEventListener('click', () => {
      $('review-day').value = d.date;
      renderReviewMap();
    });
  });
}

// ---------- 提案 ----------
function moonText(dateStr) {
  const illum = moonIllumination(dateStr);
  const next = moonIllumination(addDays(dateStr, 1));
  const waxing = next > illum;
  const name = illum > 0.95 ? '満月' : illum < 0.05 ? '新月' : waxing ? '満ちていく月' : '欠けていく月';
  return `月の明るさ ${Math.round(illum * 100)}%（${name}・計算値）`;
}
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function renderPlan() {
  const m = maps.plan?.map;
  const date = $('plan-date').value;
  const block = Number($('plan-block').value);
  const weather = $('plan-weather').value;
  const tmax = Number($('plan-tmax').value);
  $('plan-tmax-out').textContent = `${tmax}℃`;
  $('plan-moon').textContent = moonText(date);
  const precip = weather === 'heavy' ? 15 : weather === 'rain' ? 3 : 0;
  const mult = contextMultipliers(coefsAll, dayFeatures(date, { precip, tmax }));
  const ids = cityTownIds();
  const risks = blockRisks(baseAll, mult, block, ids);
  const chosen = pickTopK(risks, state.k);
  const order = orderRoute(chosen, risks, townsById);
  const total = order.reduce((a, id) => a + risks.get(id), 0);
  const all = [...risks.values()].reduce((a, b) => a + b, 0);
  $('plan-summary').innerHTML =
    `${state.city}・${BLOCKS[block]}：この時間帯の見込みは地域全体で <b>${all.toFixed(1)} 件</b>、` +
    `うち巡回先 ${order.length} か所で <b>${total.toFixed(1)} 件</b>（${all ? Math.round((total / all) * 100) : 0}%）。` +
    `移動距離 約 ${totalDistanceKm(order, townsById).toFixed(1)} km（直線）。`;
  $('route-list').innerHTML = order
    .map((id, i) => `<li><span class="no">${i + 1}</span><div>${townsById.get(id).name}<div class="meta">見込み ${risks.get(id).toFixed(2)} 件（30日続くと約 ${(risks.get(id) * 30).toFixed(1)} 件）・主な罪種：${mainType(baseAll, id, mult, block)}</div></div></li>`)
    .join('');
  if (m && m.getSource('risk')) {
    fitCity('plan');
    setRouteLayers(m, ids, order, risks, mult, block, baseAll);
    m.getSource('inc').setData({ type: 'FeatureCollection', features: [] });
  }
}

// ---------- パターン ----------
function renderPatterns() {
  const rows = [
    ['rain', '雨の日（1mm以上）', 1],
    ['heavy', '大雨の日（10mm以上・雨の日に加えて）', 1],
    ['tmax', '最高気温が 1℃ 高い', 1],
    ['moon', '満月の日（新月の日と比べて）', 1],
    ['dow5', '金曜日（日曜日と比べて）', 1],
    ['dow6', '土曜日（日曜日と比べて）', 1],
  ];
  const head = `<thead><tr><th>状況</th>${typeKeys.map((k) => `<th class="num">${typeLabel[k]}<br><span class="small">1日平均 ${ctxAll[k].dailyMean}件</span></th>`).join('')}</tr></thead>`;
  const pct = (x) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`;
  const body = rows
    .map(([f, label]) => {
      const cells = typeKeys.map((k) => {
        const b = ctxAll[k].beta[f];
        const se = ctxAll[k].se[f];
        const lo = Math.exp(b - 1.96 * se) - 1;
        const hi = Math.exp(b + 1.96 * se) - 1;
        const clear = lo > 0 || hi < 0;
        return `<td class="num ${clear ? '' : 'muted'}">${clear ? `<b>${pct(Math.exp(b) - 1)}</b>` : '誤差の範囲'}<br><span class="small">(${pct(lo)}〜${pct(hi)})</span></td>`;
      });
      return `<tr><td>${label}</td>${cells.join('')}</tr>`;
    })
    .join('');
  $('effect-table').innerHTML = head + `<tbody>${body}</tbody>`;
  const o = meta.observed;
  $('obs-rain').innerHTML = `雨の日 ${o.rain.avg}件（${o.rain.days}日）／降らない日 ${o.dry.avg}件（${o.dry.days}日）`;
  $('obs-moon').innerHTML = `満月前後 ${o.fullish.avg}件（${o.fullish.days}日）／新月前後 ${o.newish.avg}件（${o.newish.days}日）`;
  renderHourChart(meta.hours);
}

function renderHourChart(hours) {
  const W = 1000, H = 200, pl = 44, pr = 8, pt = 10, pb = 26;
  const max = Math.max(...hours);
  const nice = Math.ceil(max / 1000) * 1000;
  const bw = (W - pl - pr) / 24;
  const y = (v) => H - pb - ((H - pb - pt) * v) / nice;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="発生時刻ごとの件数">`;
  for (let i = 0; i <= 4; i++) {
    const v = (nice / 4) * i;
    s += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${fmt.format(v)}</text>`;
  }
  hours.forEach((v, h) => {
    const x = pl + h * bw + 2, w = bw - 4, top = y(v), hh = y(0) - top, rad = Math.min(4, hh);
    s += `<path d="M${x},${top + hh}V${top + rad}Q${x},${top} ${x + rad},${top}H${x + w - rad}Q${x + w},${top} ${x + w},${top + rad}V${top + hh}Z" fill="var(--series-1)"/>`;
    if (h % 3 === 0) s += `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${h}時</text>`;
    s += `<rect x="${pl + h * bw}" y="${pt}" width="${bw}" height="${H - pb - pt}" fill="transparent" data-h="${h}"/>`;
  });
  s += '</svg>';
  const el = $('hour-chart');
  el.innerHTML = s;
  el.querySelectorAll('rect[data-h]').forEach((r) => {
    const h = Number(r.dataset.h);
    r.addEventListener('mousemove', (e) => showTip(e, `<b>${h}時台</b><br>${fmt.format(hours[h])}件（実績）`));
    r.addEventListener('mouseleave', hideTip);
  });
}

// ---------- しくみ ----------
function renderAbout() {
  const s = meta.sources;
  const sample = {
    id: 'urn:ngsi-ld:CrimeIncident:tokyo:2025-11-07:061234',
    type: 'CrimeIncident',
    crimeType: { type: 'Property', value: '自転車盗' },
    occurredDate: { type: 'Property', value: '2025-11-07' },
    occurredHour: { type: 'Property', value: 18 },
    address: { type: 'Property', value: { addressRegion: '東京都', addressLocality: '江戸川区', streetAddress: '西葛西６丁目' } },
    location: { type: 'GeoProperty', value: { type: 'Point', coordinates: [139.86, 35.66] } },
    locationPrecision: { type: 'Property', value: '町丁目の代表点（発生地点そのものではない）' },
    source: { type: 'Property', value: '警視庁 犯罪発生情報（オープンデータ）' },
  };
  $('about').innerHTML = `
  <h2>使っているデータ</h2>
  <ul>
    <li><b>犯罪の発生</b>：${s.crime}（全 ${fmt.format(meta.incidentsTotal)} 件。ひったくり・車上ねらい・部品ねらい・自動販売機ねらい・自動車盗・オートバイ盗・自転車盗の7罪種）</li>
    <li><b>場所</b>：${s.address}。発生した地点そのものではなく、町丁目の代表点に置いています。町丁目が特定できなかった ${fmt.format(meta.incidentsUnmatchedTown)} 件は地図と検証から外しています。</li>
    <li><b>天気</b>：${s.weather}</li>
    <li><b>月の満ち欠け</b>：${s.moon}</li>
  </ul>
  <h2>しくみ</h2>
  <ol>
    <li>町丁目ごと・罪種ごと・時間帯（6時間ごと）ごとに、過去の件数から「1日あたりの見込み」を出します。新しいデータほど重く数え（半減期1年）、近くの町丁目と少しならします。</li>
    <li>曜日・季節・天気・気温・月の明るさで、東京都全体の日ごとの件数がどれだけ増減するかを罪種ごとに学習します（ポアソン回帰）。</li>
    <li>1 と 2 を掛け合わせて、指定した日・時間帯の見込みを町丁目ごとに出し、高い順に巡回先を選びます。</li>
    <li>巡回の順番は、最も見込みの高い地点から始め、近い地点を順につなぎ、遠回りになる並びを入れ替えて移動距離を短くします。</li>
  </ol>
  <h2>検証のやり方</h2>
  <p>${meta.backtestTrainEnd.replaceAll('-', '/')} までのデータだけで学習し、${monthLabel}の実際の被害と照らし合わせました。「救えたかもしれない人」は、巡回先で起きていた被害の人数に「巡回で防げる割合（仮定）」を掛けた推定です。巡回で防げる割合は地域ややり方で大きく変わるため、画面で 10〜50% の間を動かせるようにしています。見込みを細かく調整するパラメータ（ならし方など）は、${monthLabel}の結果を見ながら選んでいます。</p>
  <h2>GeonicDB との連携</h2>
  <p>犯罪の発生と日ごとの天気は、NGSI-LD のエンティティ（<code>CrimeIncident</code>・<code>WeatherObserved</code>）として GeonicDB に入れられる形で作っています。出どころ（source）と位置の確かさ（locationPrecision）を必ず持たせ、実績のデータと推定のデータを同じ項目に混ぜないようにしています。このデモ画面は、そこから書き出した JSON を読んで動いています。</p>
  <pre>${JSON.stringify(sample, null, 2).replace(/</g, '&lt;')}</pre>
  <h2>限界と注意</h2>
  <ul>
    <li>公開されている最新のデータが ${meta.dataEnd.slice(0, 4)} 年分のため、「先月」は ${monthLabel} で代用しています。毎月のデータが手に入れば、同じしくみで本当の先月を振り返れます。</li>
    <li>警察に届けられた被害だけが対象です。届けが多い地域が「危ない」と出やすく、巡回が増えるとさらに届けが増える、という偏りが起こりえます。</li>
    <li>天気は東京都心の1地点の推定値です。多摩地域や島しょ部の天気とは違う場合があります。</li>
    <li>「過去の多発地点を毎回まわる」やり方とくらべた差は小さく、天気や月齢を加えた効果は限定的です。大きな差は「データを使うかどうか」から生まれています。</li>
  </ul>`;
}

// ---------- 初期化 ----------
$('review-block').innerHTML = BLOCKS.map((b, i) => `<option value="${i}">${b}</option>`).join('');
$('review-block').value = '3';
$('plan-block').innerHTML = BLOCKS.map((b, i) => `<option value="${i}">${b}</option>`).join('');
$('plan-block').value = '3';
$('plan-date').value = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

$('city').addEventListener('change', (e) => {
  state.city = e.target.value;
  $('review-day').value = '';
  $('review-day').innerHTML = '';
  renderReview();
  renderPlan();
});
$('k').addEventListener('change', (e) => {
  state.k = Number(e.target.value);
  renderReview();
  renderPlan();
});
$('deter').addEventListener('input', (e) => {
  state.deter = Number(e.target.value);
  renderReview();
});
$('review-day').addEventListener('change', renderReviewMap);
$('review-block').addEventListener('change', renderReviewMap);
['plan-date', 'plan-block', 'plan-weather', 'plan-tmax'].forEach((id) => $(id).addEventListener('input', renderPlan));

renderReview();
renderPlan();
renderPatterns();
renderAbout();
ensureMap('review').then(renderReviewMap);
