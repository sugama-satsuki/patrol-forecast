import './style.css';
import {
  blockRisks,
  contextMultipliers,
  dayFeatures,
  estimateSaved,
  bestSlot,
  evaluateMonth,
  moonIllumination,
  orderRoute,
  pickTopK,
  summarizeEffect,
  totalDistanceKm,
  type Base,
  type Coefs,
  type Incident,
  type Multipliers,
  type Town,
  type TypeCoef,
  type SlotEval,
} from './model';
import { FEW_INCIDENTS, isFewIncidents, summarizeMonths, type MonthScore } from './months';
import { compareWithFixed, formatExpected, rankOf } from './format';
import { breakdownOf, expectedByType } from './breakdown';
import { fetchAllEntities, getToken, incidentsToHistory, INCIDENT_ATTRS, testMonthIncidents, WEATHER_ATTRS, weatherToSeries, type HistoryData } from './geonicdb';
import { firstSlot, hitSpotIds } from './trial';
import { majorOf, majorRanking, majorTotals, type MajorCrimes } from './major';
import { cityStats, findMethods, findStatType, kobanMethods, methodName, theftByKoban, topKoban, kobanStats, rankCities, searchBook, type KobanCounts, type PenalByCity, type StatsText, type TheftMethods } from './stats';
import { activeSection, isOpen, sectionHtml } from './sections';
import { hashOf, MODES, modeFromHash, tabOf, trialToggle, type Mode } from './view';
import { dateOf, highlightTowns, monthlyCounts, monthlyRain, topDays, townCounts, townProfile, crossTab, dayKind, DIMENSIONS, heatBin, heatBins, type CrossTable, type DimKey, type HistoryRow } from './history';
import { activeFilterLabel, applyFilters, BLOCK_NAMES, describeFilters, emptyFilters, facetCounts, FILTER_DIMS, funnel, matchesDay, type FilterContext, type FilterKey, type Filters } from './filter';
import { boundsOf, columnPolygon, isNightBlock, type LngLat } from './geo';
import { findTown, parseSpots, planWithSpots, SPOT_ACTIONS, spotsFor, type SpotPlan, type UserSpot } from './spots';
import { BLOCK_KEYS, DATA_KIND, filterChoices, filtersFromLabels, modelContextOf, parseBlock, parseCity, parseDate, parseOption, parseWeather, registerTools, type WebMcpTool } from './webmcp';
import { addPatrolLayers, BASEMAPS, createMap, loadMachGl, pushPatrolData, styleUrl, type BasemapKind, type MachMap, type MapMouseEvent } from './map';

interface Meta {
  types: Array<{ key: string; label: string }>;
  features: string[];
  testMonth: string;
  backtestTrainEnd: string;
  dataEnd: string;
  cityRegion: Record<string, string>;
  weatherPoints: Record<string, { name: string }>;
  incidentsTotal: number;
  incidentsUnmatchedTown: number;
  cityTestCounts: Record<string, number>;
  observed: Record<string, { days: number; avg: number }>;
  sources: Record<string, string>;
  weatherMissing: Record<string, string[]>;
  dataStart?: string;
}
type History = HistoryData;
/** 月ごとの成績。cities[地域][か所数] = 月の順に [地域の被害, 提案, 多発地点を毎回] */
interface BacktestMonths { months: Array<{ month: string; trainEnd: string }>; cities: Record<string, Record<string, Array<[number, number, number, number]>>> }
interface TestDay { date: string; precip: number | null; tmax: number | null; missing?: string[]; ctx: Record<string, number> }
interface WeatherData {
  start: string;
  end: string;
  source: string;
  regions: Record<string, { name: string; precip: Array<number | null>; tmax: Array<number | null> }>;
}

const BLOCKS = ['深夜 0〜6時', '午前 6〜12時', '午後 12〜18時', '夜 18〜24時'];
const BLOCK_SHORT = ['深夜', '午前', '午後', '夜'];
const K_OPTIONS = [5, 10, 15, 20];
const WEATHERS = [
  { key: 'dry', name: '晴れ', precip: 0 },
  { key: 'rain', name: '雨', precip: 3 },
  { key: 'heavy', name: '大雨', precip: 15 },
] as const;
const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const fmt = new Intl.NumberFormat('ja-JP');
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---------- データ ----------
const load = <T>(f: string): Promise<T> => fetch(`${import.meta.env.BASE_URL}data/${f}`).then((r) => {
  if (!r.ok) throw new Error(`${f} を読めませんでした`);
  return r.json() as Promise<T>;
});
const GEONICDB_URL = ((import.meta.env.VITE_GEONICDB_URL as string | undefined) || 'https://playground.geonicdb.geolonia.com').replace(/\/$/, '');
const GEONICDB_KEY = import.meta.env.VITE_GEONICDB_API_KEY as string | undefined;
const TOKEN_STORE = 'patrol:geonicdb-token';

async function geonicToken(fresh = false): Promise<string> {
  try {
    const c = JSON.parse(sessionStorage.getItem(TOKEN_STORE) ?? 'null') as { token: string; exp: number } | null;
    if (!fresh && c && c.exp > Date.now()) return c.token;
  } catch { /* 保存できない環境では毎回もらう */ }
  const token = await getToken(GEONICDB_URL, GEONICDB_KEY!);
  try { sessionStorage.setItem(TOKEN_STORE, JSON.stringify({ token, exp: Date.now() + 50 * 60000 })); } catch { /* 同上 */ }
  return token;
}

const tokenPromise = GEONICDB_KEY ? geonicToken().catch((e: Error) => e) : null;

const [meta, towns, ctxBt, ctxAll, baseBt, baseAll, testDays, backtestMonths] = await Promise.all([
  load<Meta>('meta.json'),
  load<Town[]>('towns.json'),
  load<Record<string, TypeCoef>>('context_backtest.json'),
  load<Record<string, TypeCoef>>('context_all.json'),
  load<Base>('base_backtest.json'),
  load<Base>('base_all.json'),
  load<Record<string, TestDay[]>>('test_days.json'),
  load<BacktestMonths>('backtest_months.json'),
]);

interface DataSource { kind: 'geonicdb' | 'file'; crime: number; weather: number; reason?: string }

/** 実績（犯罪の発生と天気）を GeonicDB から読む。読めなければ同じ内容の控えのファイルを読み、そのことを画面に出す */
async function loadFacts(): Promise<{ history: History; weather: WeatherData; testInc: Array<[number, number, number, number]>; source: DataSource }> {
  let reason = 'GeonicDB の鍵が設定されていません';
  if (GEONICDB_KEY && tokenPromise) {
    try {
      const first = await tokenPromise;
      if (first instanceof Error) throw first;
      const read = (token: string) =>
        Promise.all([
          fetchAllEntities(GEONICDB_URL, token, 'CrimeIncident', INCIDENT_ATTRS),
          fetchAllEntities(GEONICDB_URL, token, 'WeatherObserved', WEATHER_ATTRS),
        ]);
      const [ci, wo] = await read(first).catch(async () => read(await geonicToken(true)));
      const start = meta.dataStart ?? '2023-01-01';
      const h = incidentsToHistory(ci, { towns, types: meta.types, cities: Object.keys(meta.cityRegion), start, end: meta.dataEnd });
      const w = weatherToSeries(wo, { start, end: meta.dataEnd, names: Object.fromEntries(Object.entries(meta.weatherPoints).map(([k, v]) => [k, v.name])) });
      return {
        history: h,
        weather: { ...w, source: meta.sources.weather! },
        testInc: testMonthIncidents(h.rows, start, meta.testMonth),
        source: { kind: 'geonicdb', crime: ci.length, weather: wo.length },
      };
    } catch (e) {
      reason = (e as Error).message;
    }
  }
  const [history, weather, testInc] = await Promise.all([
    load<History>('history.json'),
    load<WeatherData>('weather.json'),
    load<Array<[number, number, number, number]>>('test_incidents.json'),
  ]);
  return { history, weather, testInc, source: { kind: 'file', crime: meta.incidentsTotal, weather: Object.values(weather.regions)[0]!.precip.length * Object.keys(weather.regions).length, reason } };
}
const { history, weather, testInc, source: dataSource } = await loadFacts();

const typeKeys = meta.types.map((t) => t.key);
const monthsLabel = (() => {
  const ms = backtestMonths.months.map((m) => m.month);
  const [y0, m0] = ms[0]!.split('-');
  const [y1, m1] = ms.at(-1)!.split('-');
  return y0 === y1 ? `${y0}年${Number(m0)}〜${Number(m1)}月` : `${y0}年${Number(m0)}月〜${y1}年${Number(m1)}月`;
})();
const monthScores = (): MonthScore[] =>
  backtestMonths.months.map((m, i) => {
    const [actual, model, fixed] = backtestMonths.cities[state.city]?.[String(state.k)]?.[i] ?? [0, 0, 0];
    return { month: m.month, actual, model, fixed };
  });
const typeLabel = Object.fromEntries(meta.types.map((t) => [t.key, t.label]));
const townsById = new Map(towns.map((t) => [t.id, t]));
const coefsBt: Coefs = { features: meta.features, types: ctxBt };
const coefsAll: Coefs = { features: meta.features, types: ctxAll };
const [ty, tm] = meta.testMonth.split('-');
const monthLabel = `${ty}年${Number(tm)}月`;
const incidents: Incident[] = testInc.map(([t, day, b, ti]) => ({ t, d: `${meta.testMonth}-${String(day).padStart(2, '0')}`, b, type: typeKeys[ti] }));
const monthLabelOf = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5))}月`;

/** 過去データで試す月のデータ：その前の月末までで学習した見込み・係数、その月の日ごとの天気と被害（実績） */
interface TrialMonth { month: string; trainEnd: string; base: Base; coefs: Coefs; days: Record<string, TestDay[]>; incidents: Incident[] }
const trialMonths = new Map<string, TrialMonth>([[meta.testMonth, { month: meta.testMonth, trainEnd: meta.backtestTrainEnd, base: baseBt, coefs: coefsBt, days: testDays, incidents }]]);
const trialLoading = new Map<string, Promise<TrialMonth>>();
/** 月のデータを読む。読み終わったら描き直す */
function loadTrialMonth(month: string): Promise<TrialMonth> {
  const hit = trialMonths.get(month);
  if (hit) return Promise.resolve(hit);
  const loading = trialLoading.get(month);
  if (loading) return loading;
  const p = load<{ month: string; trainEnd: string; base: Base; context: Record<string, TypeCoef>; days: Record<string, TestDay[]> }>(`trial/${month}.json`)
    .then((t) => {
      const inc = testMonthIncidents(history.rows, history.start, month).map(([tt, day, b, ti]) => ({ t: tt, d: `${month}-${String(day).padStart(2, '0')}`, b, type: typeKeys[ti] }));
      const td: TrialMonth = { month, trainEnd: t.trainEnd, base: t.base, coefs: { features: meta.features, types: t.context }, days: t.days, incidents: inc };
      trialMonths.set(month, td);
      return td;
    })
    .catch((e: Error) => {
      trialError = `${monthLabelOf(month)}のデータを読めませんでした（${e.message}）`;
      throw new Error(trialError);
    })
    .finally(() => { trialLoading.delete(month); render(); });
  trialLoading.set(month, p);
  return p;
}
/** 月のデータ。まだ読んでいなければ読み始めて null を返す */
function trialMonth(month: string): TrialMonth | null {
  const hit = trialMonths.get(month);
  if (!hit) loadTrialMonth(month).catch(() => undefined);
  return hit ?? null;
}
let trialError = '';

/** 重要犯罪の市町村別の年間件数（県警の統計書）。まだ読んでいなければ読み始めて null を返し、読み終わったら描き直す */
/** 統計書のデータ。初めて使うときに読み、読み終わったら、過去の被害の画面なら描き直す */
function lazyData<T>(file: string) {
  let data: T | null = null;
  let loading: Promise<T> | null = null;
  let failed = false;
  const fetchIt = (): Promise<T> => {
    if (data) return Promise.resolve(data);
    if (!loading) {
      loading = load<T>(file)
        .then((d) => { data = d; failed = false; return d; })
        .catch((e: Error) => { failed = true; throw e; })
        .finally(() => { loading = null; if (state.mode === 'history') render(); });
    }
    return loading;
  };
  return {
    load: fetchIt,
    get: (): T | null => { if (!data && !loading && !failed) fetchIt().catch(() => undefined); return data; },
    failed: () => failed,
  };
}
const penalData = lazyData<PenalByCity>('penal_by_city.json');
const kobanData = lazyData<KobanCounts>('koban_counts.json');
const theftData = lazyData<TheftMethods>('theft_methods_koban.json');
const bookData = lazyData<StatsText>('stats_text.json');
let majorData: MajorCrimes | null = null;
let majorState: 'idle' | 'loading' | 'error' = 'idle';
let majorLoading: Promise<MajorCrimes> | null = null;
/** 重要犯罪のデータを読む。読み終わったら、過去の被害の画面なら描き直す */
function loadMajorCrimes(): Promise<MajorCrimes> {
  if (majorData) return Promise.resolve(majorData);
  if (majorLoading) return majorLoading;
  majorState = 'loading';
  majorLoading = load<MajorCrimes>('major_crimes.json')
    .then((d) => { majorData = d; majorState = 'idle'; return d; })
    .catch((e: Error) => { majorState = 'error'; throw e; })
    .finally(() => { majorLoading = null; if (state.mode === 'history') render(); });
  return majorLoading;
}
function majorCrimes(): MajorCrimes | null {
  if (!majorData && majorState === 'idle') loadMajorCrimes().catch(() => undefined);
  return majorData;
}
/** いま地図・結果に出している過去データの月（今日の提案では12月） */
const shownTrial = (): TrialMonth => (state.mode === 'trial' ? trialMonths.get(state.trialMonth) : undefined) ?? trialMonths.get(meta.testMonth)!;

const cities = Object.entries(meta.cityTestCounts)
  .filter(([c]) => towns.some((t) => t.city === c))
  .sort((a, b) => b[1] - a[1]);

const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

// ---------- 状態 ----------
const SPOTS_KEY = 'patrol:spots';
const histYears = Array.from(
  { length: Number(history.end.slice(0, 4)) - Number(history.start.slice(0, 4)) + 1 },
  (_, i) => Number(history.start.slice(0, 4)) + i,
);

const state = {
  mode: modeFromHash(location.hash, 'plan'),
  focusTown: null as number | null,
  city: cities[0]?.[0] ?? '那覇市',
  k: 10,
  block: 3,
  deter: 0.25,
  trialMonth: meta.testMonth,
  trialDate: '',
  trialPinned: false,
  planBlock: 3,
  estOpen: false,
  planDate: today,
  weather: 'dry' as (typeof WEATHERS)[number]['key'],
  tmax: 22,
  basemap: (localStorage.getItem('patrol:basemap') as BasemapKind | null) ?? 'plain',
  spots: parseSpots(localStorage.getItem(SPOTS_KEY)),
  spotAddOpen: false,
  hist: { city: '' as string, f: emptyFilters() as Filters, open: new Set<FilterKey>(['year', 'type', 'block', 'weather']), focusDay: null as number | null, crossRow: 'dow' as DimKey, crossCol: 'hour' as DimKey, crossMode: 'count' as 'count' | 'perDay', hlTop: 0, station: '那覇警察署', kobanType: 'total', bookQ: '' },
};

const cityTownIds = () => towns.filter((t) => t.city === state.city).map((t) => t.id);
const regionDays = (days: Record<string, TestDay[]>) => days[meta.cityRegion[state.city] ?? 'hontou'] ?? days.hontou!;
const fixedTopFor = (ids: number[], base: Base) =>
  ids
    .map((id) => [id, Object.values(base[id] ?? {}).flat().reduce((a, b) => a + b, 0)] as const)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([id]) => id);
const dateLabel = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}（${DOW[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`;

function mainType(base: Base, id: number, mult: Multipliers, block: number): string {
  const e = Object.entries(base[id] ?? {}).map(([k, v]) => [k, (v[block] ?? 0) * (mult[k] ?? 1)] as const).sort((a, b) => b[1] - a[1]);
  return e[0] ? typeLabel[e[0][0]]! : '-';
}

// ---------- 条件の欄 ----------
function seg(name: string, items: Array<{ v: string; label: string }>, cur: string, cls = ''): string {
  return `<div class="segmented ${cls}" role="group" data-seg="${name}">${items
    .map((i) => `<button type="button" data-v="${esc(i.v)}" aria-pressed="${i.v === cur}">${esc(i.label)}</button>`)
    .join('')}</div>`;
}

const modeHint: Record<Mode, string> = {
  plan: '日付・時間帯を選ぶと、今日の巡回先と回る順番を提案します。',
  trial: `今日の提案と同じ選び方を、過去のデータで試しています。${monthsLabel}のうち選んだ月について、その前の月末までのデータだけで巡回先を選び、実際に起きた被害と比べます。天気はその日の観測値を使います。`,
  history: `巡回先がなぜ選ばれたかを、${history.start.slice(0, 4)}〜${history.end.slice(0, 4)}年の実際の被害で確かめます。予測は入っていません。`,
};
const modeField = () => `<p class="field-hint lead">${modeHint[state.mode]}</p>`;

function setMode(mode: Mode): void {
  if (mode === state.mode) return;
  if (state.mode === 'plan') state.planBlock = state.block;
  const scroll = (state.mode === 'trial') !== (mode === 'trial');
  state.mode = mode;
  state.focusTown = null;
  if (mode === 'plan') state.block = state.planBlock;
  if (location.hash !== hashOf(mode)) window.history.replaceState(null, '', hashOf(mode));
  renderViews();
  $('patterns').hidden = mode === 'history';
  render();
  fitCity();
  if (scroll) $('results').scrollTop = 0;
}

function renderViews(): void {
  $('views').innerHTML = MODES.map((x) => `<button type="button" data-view="${x.v}" aria-pressed="${tabOf(state.mode) === x.v}">${x.label}</button>`).join('');
  const t = trialToggle(state.mode);
  const btn = $('trial-toggle') as HTMLButtonElement;
  btn.hidden = !t;
  if (t) {
    btn.textContent = t.label;
    btn.dataset.go = t.go;
    btn.setAttribute('aria-pressed', String(t.pressed));
  }
}
$('trial-toggle').addEventListener('click', (e) => setMode((e.currentTarget as HTMLElement).dataset.go as Mode));
$('views').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('[data-view]') as HTMLElement | null;
  if (b) setMode(b.dataset.view as Mode);
});
window.addEventListener('hashchange', () => setMode(modeFromHash(location.hash, state.mode)));

function filterContext(): FilterContext {
  const station = histStation();
  return {
    start: history.start, precip: station.precip, tmax: station.tmax, years: histYears,
    types: meta.types.map((t) => t.label), places: history.labels.place, locks: history.labels.lock,
  };
}
const cityRows = () => {
  const c = state.hist.city ? history.cities.indexOf(state.hist.city) : -1;
  return c < 0 ? history.rows : history.rows.filter((r) => r[0] === c);
};
const FILTER_HINT: Partial<Record<FilterKey, () => string>> = {
  block: () => '時間帯で絞ると、発生時刻の分からない被害は外れます。',
  weather: () => `${histStation().name}の1日の雨の量（気象庁の観測値）で、降らない＝1mm未満・雨＝1mm以上10mm未満・大雨＝10mm以上の日です${state.hist.city ? '' : '（県全体は那覇の値）'}。観測値の欠けた日は外れます。`,
  temp: () => `${histStation().name}のその日の最高気温（気象庁の観測値）です。観測値の欠けた日は外れます。`,
  place: () => '元のデータの「発生場所」です。',
  lock: () => '元のデータの「施錠関係」です。罪種によっては記載がありません（記載なし）。',
};

function renderHistoryForm(): void {
  const h = state.hist;
  const histCities = history.cities
    .map((c, i) => [c, history.rows.filter((r) => r[0] === i).length] as const)
    .sort((a, b) => b[1] - a[1]);
  const ctx = filterContext();
  const counts = facetCounts(cityRows(), ctx, h.f);
  const anyActive = FILTER_DIMS.some((d) => h.f[d.key].length);
  const groups = FILTER_DIMS.map((d) => {
    const sel = h.f[d.key];
    const opts = d.options(ctx);
    const chosen = opts.filter((o) => sel.includes(o.v)).map((o) => o.label);
    const hint = FILTER_HINT[d.key]?.();
    return `<details class="fgroup" data-fgroup="${d.key}" ${h.open.has(d.key) || sel.length ? 'open' : ''}>
      <summary><span class="fname">${d.name}</span><span class="fsel ${sel.length ? 'on' : ''}">${sel.length ? esc(chosen.join('・')) : 'すべて'}</span></summary>
      <div class="chips" role="group" aria-label="${d.name}">
        <button type="button" class="chip all" data-fclear="${d.key}" aria-pressed="${!sel.length}">すべて</button>
        ${opts.map((o, i) => {
          const n = counts[d.key][i]!;
          return `<button type="button" class="chip ${n ? '' : 'zero'}" data-fdim="${d.key}" data-v="${o.v}" aria-pressed="${sel.includes(o.v)}">${esc(o.label)}<small>${fmt.format(n)}</small></button>`;
        }).join('')}
      </div>
      ${hint ? `<p class="field-hint">${esc(hint)}</p>` : ''}
    </details>`;
  }).join('');
  $('form').innerHTML = `
    ${modeField()}
    <h3 class="lgroup">どこを見るか</h3>
    <div class="field">
      <label class="field-label" for="hist-city">地域</label>
      <select id="hist-city"><option value="">沖縄県全体（${fmt.format(history.rows.length)}件）</option>${histCities
        .map(([c, n]) => `<option value="${esc(c)}" ${c === h.city ? 'selected' : ''}>${esc(c)}（${fmt.format(n)}件）</option>`)
        .join('')}</select>
    </div>
    <h3 class="lgroup">条件で絞る</h3>
    <div class="fstatus ${anyActive ? 'on' : ''}">
      <span>${esc(activeFilterLabel(h.f))}</span>
      ${anyActive ? '<button type="button" class="link" data-fclear-all>すべて外す</button>' : ''}
    </div>
    <div class="fgroups">${groups}</div>
    <details class="explain"><summary>条件の選び方</summary><p>項目を開いて、押すたびに選ぶ・外すが切り替わります。同じ項目の中は「または」、項目どうしは「かつ」でつなぎます。数字は、ほかの条件のままそれを選んだときの件数です。</p></details>`;
}

function renderForm(): void {
  const illum = moonIllumination(state.planDate);
  $('form').innerHTML = `
    ${modeField()}
    <h3 class="lgroup">どこを回るか</h3>
    <div class="field">
      <label class="field-label" for="city">地域</label>
      <select id="city">${cities.map(([c, n]) => `<option value="${esc(c)}" ${c === state.city ? 'selected' : ''}>${esc(c)}${state.mode === 'trial' ? '' : `（${Number(tm)}月 ${n}件）`}</option>`).join('')}</select>
    </div>
    <div class="field">
      <div class="field-label">巡回するか所数</div>
      ${seg('k', K_OPTIONS.map((k) => ({ v: String(k), label: `${k}か所` })), String(state.k))}
    </div>
    ${state.mode === 'trial' ? '' : `
    <h3 class="lgroup">いつ回るか</h3>
    <div class="field"><label class="field-label" for="plan-date">日付</label><input type="date" id="plan-date" value="${state.planDate}"></div>
    <div class="field">
      <div class="field-label">時間帯</div>
      ${seg('block', BLOCKS.map((b, i) => ({ v: String(i), label: b })), String(state.block), 'wrap')}
      <p class="field-hint">月の明るさ ${Math.round(illum * 100)}%（日付から計算）。夜と深夜は地図も夜にします。</p>
    </div>
    <h3 class="lgroup">その日の天気</h3>
    <div class="field"><div class="field-label">天気</div>${seg('weather', WEATHERS.map((w) => ({ v: w.key, label: w.name })), state.weather)}</div>
    <div class="field"><div class="field-label"><span>最高気温</span><output>${state.tmax}℃</output></div><input type="range" id="tmax" min="10" max="35" step="1" value="${state.tmax}"></div>
    ${spotForm()}`}`;
}

$('form').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const chip = t.closest('button[data-fdim]') as HTMLButtonElement | null;
  const clear = t.closest('button[data-fclear]') as HTMLButtonElement | null;
  if (chip || clear || t.closest('button[data-fclear-all]')) {
    const f = state.hist.f;
    if (chip) {
      const k = chip.dataset.fdim as FilterKey;
      const v = Number(chip.dataset.v);
      f[k] = f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v].sort((a, b) => a - b);
    } else if (clear) f[clear.dataset.fclear as FilterKey] = [];
    else state.hist.f = emptyFilters();
    state.hist.focusDay = null;
    render();
    return;
  }
  const del = t.closest('button[data-spot-del]') as HTMLButtonElement | null;
  if (del) { removeSpot(del.dataset.spotDel!); render(); return; }
  if (t.closest('button[data-spot-add]')) { submitSpotForm(); return; }
  const btn = (e.target as HTMLElement).closest('button[data-v]') as HTMLButtonElement | null;
  const group = btn?.closest('[data-seg]') as HTMLElement | null;
  if (!btn || !group) return;
  if (group.dataset.seg === 'sp-action') {
    group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    return;
  }
  const v = btn.dataset.v!;
  switch (group.dataset.seg) {
    case 'k': state.k = Number(v); state.trialPinned = false; break;
    case 'block': state.block = Number(v); break;
    case 'weather': state.weather = v as typeof state.weather; break;
  }
  render();
});
$('form').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id.startsWith('sp-')) return;
  if (el.id === 'city') { state.city = el.value; state.trialPinned = false; state.focusTown = null; fitCity(); }
  if (el.id === 'hist-city') { state.hist.city = el.value; state.focusTown = null; render(); fitCity(); return; }
  if (el.id === 'plan-date' && el.value) state.planDate = el.value;
  render();
});
$('form').addEventListener('toggle', (e) => {
  const d = e.target as HTMLDetailsElement;
  if (d.id === 'spot-add') { state.spotAddOpen = d.open; return; }
  const k = d.dataset?.fgroup as FilterKey | undefined;
  if (!k) return;
  if (d.open) state.hist.open.add(k);
  else state.hist.open.delete(k);
}, true);
function submitSpotForm(): void {
  const name = ($('sp-name') as HTMLInputElement).value.trim();
  const date = ($('sp-date') as HTMLInputElement).value;
  const err = $('sp-error');
  if (!name) { err.textContent = '名前を入れてください。'; ($('sp-name') as HTMLInputElement).focus(); return; }
  if (!date) { err.textContent = '日付を選んでください。'; return; }
  const blockV = ($('sp-block') as HTMLSelectElement).value;
  const action = ($('form').querySelector('[data-seg="sp-action"] [aria-pressed="true"]') as HTMLElement | null)?.dataset.v === 'visit' ? 'visit' : 'avoid';
  addSpot({ name, city: state.city, town: Number(($('sp-town') as HTMLSelectElement).value), date, block: blockV === '' ? null : Number(blockV), action });
  render();
}
$('form').addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'tmax') state.tmax = Number(el.value);
  else return;
  render();
});

// ---------- 登録したスポット（イベントなどの予定） ----------
function saveSpots(): void {
  localStorage.setItem(SPOTS_KEY, JSON.stringify(state.spots));
}
const spotWhen = (sp: UserSpot) => `${dateLabel(sp.date)} ${sp.block === null ? '終日' : BLOCK_SHORT[sp.block]}`;
const actionLabel = (a: UserSpot['action']) => SPOT_ACTIONS.find((x) => x.v === a)!.label;
function addSpot(sp: Omit<UserSpot, 'id'>): UserSpot {
  const spot = { ...sp, id: crypto.randomUUID() };
  state.spots = [...state.spots, spot].sort((a, b) => a.date.localeCompare(b.date) || (a.block ?? -1) - (b.block ?? -1));
  saveSpots();
  return spot;
}
function removeSpot(id: string): boolean {
  const n = state.spots.length;
  state.spots = state.spots.filter((x) => x.id !== id);
  saveSpots();
  return state.spots.length < n;
}

/** 左の欄：この地域に登録したスポットの一覧と、登録の欄 */
function spotForm(): string {
  const mine = state.spots.filter((x) => x.city === state.city);
  const cityTowns = towns.filter((t) => t.city === state.city).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  const list = mine.length
    ? `<ul class="uspots">${mine.map((x) => {
      const on = x.date === state.planDate && (x.block === null || x.block === state.block);
      return `<li class="${x.action}${on ? ' on' : ''}"><span class="mk" aria-hidden="true">${x.action === 'avoid' ? '×' : '★'}</span><span class="nm"><b>${esc(x.name)}</b><span class="sub">${esc(townsById.get(x.town)?.name ?? '')}・${spotWhen(x)}・${actionLabel(x.action)}${on ? '・<em>この提案に反映</em>' : ''}</span></span><button type="button" class="del" data-spot-del="${esc(x.id)}" aria-label="${esc(x.name)}を削除">削除</button></li>`;
    }).join('')}</ul>`
    : '<p class="field-hint">まだ登録していません。</p>';
  return `
    <h3 class="lgroup">予定・スポット</h3>
    <p class="field-hint">イベントなどの予定を登録すると、その日・時間帯の巡回先から外す（避ける）か、必ず入れます。予測ではなく、このブラウザの中にだけ保存します。</p>
    ${list}
    <details class="spot-add" id="spot-add" ${state.spotAddOpen ? 'open' : ''}>
      <summary>スポットを登録する</summary>
      <div class="field"><label class="field-label" for="sp-name">名前</label><input id="sp-name" type="text" maxlength="40" placeholder="例：夏祭り"></div>
      <div class="field"><label class="field-label" for="sp-town">町丁目（${esc(state.city)}）</label><select id="sp-town">${cityTowns.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
      <div class="field"><label class="field-label" for="sp-date">日付</label><input id="sp-date" type="date" value="${state.planDate}"></div>
      <div class="field"><label class="field-label" for="sp-block">時間帯</label><select id="sp-block"><option value="">終日</option>${BLOCKS.map((b, i) => `<option value="${i}" ${i === state.block ? 'selected' : ''}>${b}</option>`).join('')}</select></div>
      <div class="field"><div class="field-label">巡回での扱い</div>${seg('sp-action', SPOT_ACTIONS, 'avoid')}</div>
      <p class="field-hint" id="sp-error" role="alert"></p>
      <button type="button" class="primary" data-spot-add>登録する</button>
    </details>`;
}

/** 右の欄：この日・時間帯に当てはまるスポットと、巡回先への反映 */
function userSpotsResult(active: UserSpot[], sp: SpotPlan): string {
  const avoided = new Map(sp.avoided.map((a) => [a.town, a.wouldPick]));
  const rows = active.map((x) => {
    const town = esc(townsById.get(x.town)?.name ?? '');
    const effect = sp.conflicts.includes(x.town)
      ? '同じ町丁目に「避ける」と「必ず回る」があるため、必ず回るを使いました'
      : x.action === 'visit'
        ? '巡回先に入れました（見込みで選んだ場所ではありません）'
        : avoided.get(x.town) ? '巡回先から外し、次に見込みの高い町丁目で埋めました' : 'もともと巡回先に入っていません';
    return `<li class="${x.action}"><span class="mk" aria-hidden="true">${x.action === 'avoid' ? '×' : '★'}</span><span class="nm"><b>${esc(x.name)}</b><span class="sub">${town}・${spotWhen(x)}・${actionLabel(x.action)}</span><span class="eff">${effect}</span></span></li>`;
  }).join('');
  return `<ul class="uspots result">${rows}</ul>
    ${sp.overflow ? `<p class="note">必ず回る町丁目が ${sp.forced.length}か所あり、選んだか所数より多いため、その町丁目だけを回ります。</p>` : ''}
    <p class="note">登録した予定は、予測でも実績でもありません。見込み件数は、ここにある予定を考えに入れていません。</p>`;
}

// ---------- 被害の多い町丁目を地図で強調 ----------
const HL_OPTIONS = [3, 5, 10];
function hlControl(hl: ReturnType<typeof highlightTowns> | null, what: string): string {
  if (!hl) return `<div class="hl-bar"><span>地図で強調：</span>${HL_OPTIONS.map((n) => `<button type="button" data-hl="${n}">上位${n}</button>`).join('')}</div>`;
  return `<div class="hl-bar on" role="status"><p><b>地図で強調しています</b>${esc(what)}のうち、多かった町丁目 上位${hl.towns.length}か所${TAG.fact}${hl.tiedOut ? `（同じ件数でほかに ${hl.tiedOut}か所あります）` : ''}</p><button type="button" data-hl="0">強調をやめる</button></div>`;
}
/** 町丁目に地図を合わせる */
function fitTowns(ids: number[]): void {
  if (!map || !ids.length) return;
  const pts = ids.map((id): LngLat => [townsById.get(id)!.lng, townsById.get(id)!.lat]);
  const compact = window.matchMedia('(max-width: 1023px)').matches;
  map.fitBounds(boundsOf(pts), { padding: compact ? { top: 160, bottom: 110, left: 48, right: 48 } : { top: 140, bottom: 110, left: 420, right: 500 }, maxZoom: 15, pitch: 40, bearing: -15, duration: 600 });
}

// ---------- 結果 ----------
function kpi(label: string, value: string, unit: string, sub: string, cls: string, tag: string): string {
  return `<div class="kpi ${cls}"><div class="kpi-label">${label}${tag}</div><div class="kpi-value">${value}<small>${unit}</small></div><div class="kpi-sub">${sub}</div></div>`;
}
const TAG = { fact: '<span class="tag fact">実績</span>', calc: '<span class="tag calc">実データで検証</span>', est: '<span class="tag est">推定</span>', pred: '<span class="tag est">予測</span>' };

function routeList(order: number[], risks: Map<number, number>, base: Base, mult: Multipliers, hitTowns: Set<number> | null, forced: Set<number> = new Set()): string {
  if (order.length === 0) return '<p class="muted small">この時間帯に見込みのある町丁目がありません。</p>';
  return `<div class="spots-head"><span>順番・町丁目・主な罪種</span><span>見込み${TAG.pred}</span></div><ol class="spots">${order
    .map((id, i) => {
      const t = townsById.get(id)!;
      const hit = hitTowns?.has(id) ? '<span class="hit">被害あり</span>' : forced.has(id) ? '<span class="ubadge">登録で必ず回る</span>' : '';
      return `<li><button type="button" data-town="${id}" aria-pressed="${state.focusTown === id}"><span class="no">${i + 1}</span><span class="nm"><b>${esc(t.name)}</b>${hit}<span class="sub">${mainType(base, id, mult, state.block)}</span></span><span class="ex">${formatExpected(risks.get(id)!)}</span></button></li>`;
    })
    .join('')}</ol>`;
}

function routeChips(order: number[], hitTowns: Set<number>): string {
  if (order.length === 0) return '<p class="muted small">この時間帯に見込みのある町丁目がありません。</p>';
  return `<ol class="chips-route">${order
    .map((id, i) => `<li><button type="button" data-town="${id}" aria-pressed="${state.focusTown === id}" class="${hitTowns.has(id) ? 'hit' : ''}"><span class="no">${i + 1}</span><span class="nm">${esc(townsById.get(id)!.name)}</span>${hitTowns.has(id) ? '<span class="tagh" aria-label="被害あり"></span>' : ''}</button></li>`)
    .join('')}</ol>`;
}

function weatherText(d: TestDay): string {
  const p = d.precip == null ? '降水 欠測（雨なしとして計算）' : `降水 ${d.precip}mm`;
  const t = d.tmax == null ? '最高気温 欠測（月の平均で計算）' : `最高 ${d.tmax}℃`;
  return `${p}・${t}（気象庁の観測値）`;
}

const trainEndDay = () => offsetOf(shownTrial().trainEnd);

/** 町丁目ひとつの過去の被害。過去データで試すときは、予測に使った日までの被害だけを見せる */
function townDetail(id: number): string {
  const t = townsById.get(id);
  if (!t) return '';
  const untilDay = state.mode === 'trial' ? trainEndDay() : undefined;
  const p = townProfile(history.rows, id, { start: history.start, types: meta.types.length, untilDay, recent: 5 });
  const period = `${history.start.slice(0, 4)}年1月〜${untilDay == null ? history.end.replaceAll('-', '/') : shownTrial().trainEnd.replaceAll('-', '/')}`;
  const maxB = Math.max(...p.byBlock, 1);
  const types = p.byType.map((n, i) => [meta.types[i]!.label, n] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const blockBars = p.byBlock.map((n, b) =>
    `<li class="${b === state.block && state.mode !== 'history' ? 'now' : ''}"><span>${BLOCKS[b]}${b === state.block && state.mode !== 'history' ? '（選んだ時間帯）' : ''}</span><span class="bar"><span style="width:${(n / maxB) * 100}%"></span></span><span class="n">${n}件</span></li>`).join('');
  const recent = p.recent.map((r) => {
    const d = dateOf(history.start, r[2]);
    return `<li><span>${d.slice(0, 4)}/${dateLabel(d)} ${r[3] < 0 ? '時刻不明' : `${r[3]}時台`}</span><b>${esc(meta.types[r[4]]!.label)}</b></li>`;
  }).join('');
  return `<div class="block town-detail" id="town-detail">
    <h3>なぜここか：${esc(t.name)}の過去の被害 <span class="tag fact">実績</span></h3>
    <p class="small muted">${period}に、この町丁目で届けられた被害です${untilDay == null ? '' : `（${monthLabelOf(shownTrial().month)}の照らし合わせに使う被害は入れていません）`}${state.mode === 'history' ? '（左の条件では絞っていません）' : ''}。巡回先は、こうした過去の件数をもとに選んでいます。位置は町丁目の代表点です。</p>
    ${p.total ? `
    <div class="kpis"><div class="kpi"><div class="kpi-label">被害</div><div class="kpi-value">${fmt.format(p.total)}<small>件</small></div><div class="kpi-sub">${p.byYear.map((y) => `${y.year}年 ${y.n}件`).join('・')}</div></div>
      <div class="kpi"><div class="kpi-label">多い罪種</div><div class="kpi-value small-value">${types.slice(0, 2).map(([l, n]) => `${esc(l)} ${n}件`).join('<br>')}</div></div></div>
    <h4>時間帯ごと</h4>
    <ul class="bars">${blockBars}</ul>
    ${p.unknownHour ? `<p class="small muted">時刻の分からない ${p.unknownHour}件は時間帯に入れていません。</p>` : ''}
    <h4>最近の被害</h4>
    <ol class="recent">${recent}</ol>` : '<p class="muted small">この期間に、この町丁目で届けられた被害はありません。近くの町丁目の被害をならして見込みを出しているため、巡回先に入ることがあります。</p>'}
  </div>`;
}

interface MapView { risks: Map<number, number>; order: number[]; incidents: Incident[]; ids: number[]; mult: Multipliers; base: Base; history?: Array<{ town: number; n: number }>; highlight?: Array<{ town: number; n: number; rank: number }>; spots?: UserSpot[]; spotPlan?: SpotPlan }
let lastView: MapView | null = null;
/** 過去データで試す月の、被害のあった日・時間帯ごとの成績 */
let lastSlots: SlotEval[] = [];
let lastHistRows: HistoryRow[] = [];
let lastHistSentence = '';

/** 選んでいる町丁目が巡回先に入っていれば、その過去の被害を出す */
function focusIn(order: number[]): string {
  if (state.focusTown == null || !order.includes(state.focusTown)) return '';
  return townDetail(state.focusTown);
}

function render(): void {
  closePopup();
  if (state.mode === 'history') {
    renderHistory();
    return;
  }
  const ids = cityTownIds();
  const td = state.mode === 'trial' ? trialMonth(state.trialMonth) : shownTrial();
  if (!td) {
    renderForm();
    $('results-body').innerHTML = `<p class="loading-note">${trialError ? esc(trialError) : `${monthLabelOf(state.trialMonth)}のデータを読みこんでいます。`}</p>`;
    renderSectNav();
    return;
  }
  const tdLabel = monthLabelOf(td.month);
  const days = regionDays(td.days).map((d) => ({ ...d, mult: contextMultipliers(td.coefs, d.ctx) }));
  const ev = evaluateMonth({ base: td.base, days, incidents: td.incidents, townIds: ids, k: state.k, fixedTop: fixedTopFor(ids, td.base) });
  const best = bestSlot(ev.slots);
  lastSlots = ev.slots;
  if (state.mode === 'trial' && (!state.trialPinned || !ev.slots.some((x) => x.date === state.trialDate && x.block === state.block))) {
    const first = firstSlot(ev.slots, state.planBlock);
    state.trialPinned = false;
    state.trialDate = first?.date ?? days[0]!.date;
    state.block = first?.block ?? state.planBlock;
  }
  renderForm();

  $('place').textContent = state.city;
  $('facts').innerHTML = `<div><dt>${Number(td.month.slice(5))}月の被害</dt><dd>${fmt.format(ev.actualTotal)}件</dd></div><div><dt>町丁目</dt><dd>${ids.length}</dd></div><div><dt>巡回先</dt><dd>${state.k}か所</dd></div>`;

  let html = '';
  let view: MapView;
  if (state.mode === 'trial') {
    const day = days.find((d) => d.date === state.trialDate)!;
    const risks = blockRisks(td.base, day.mult, state.block, ids);
    const order = orderRoute(pickTopK(risks, state.k), risks, townsById);
    const idSet = new Set(ids);
    const list = td.incidents.filter((x) => x.d === day.date && x.b === state.block && idSet.has(x.t));
    const chosen = new Set(order);
    const hitTowns = new Set(list.filter((x) => chosen.has(x.t)).map((x) => x.t));
    view = { risks, order, incidents: list, ids, mult: day.mult, base: td.base };
    $('results-for').textContent = `${state.city}・過去データで試す（${dateLabel(day.date)} ${BLOCK_SHORT[state.block]}）・${state.k}か所`;
    const num = (v: number) => (v % 1 ? v.toFixed(1) : fmt.format(v));
    const rows = monthScores();
    const sm = summarizeMonths(rows);
    const tot = sm.total;
    const perMonth = rows.length ? tot.actual / rows.length : 0;
    const few = isFewIncidents(perMonth);
    const cmp = compareWithFixed(tot.model, tot.fixed);
    const near = cmp.startsWith('ほぼ同じ');
    const max = Math.max(tot.model, tot.fixed, 1);
    const row = (name: string, v: number, cls: string) =>
      `<li class="${cls}"><span class="nm">${name}</span><span class="bar"><span style="width:${(v / max) * 100}%"></span></span><span class="n">${num(v)}<small>人</small></span></li>`;
    const hits = list.filter((x) => chosen.has(x.t));
    const isBest = best != null && best.date === day.date && best.block === state.block;
    const slotOptions = [...ev.slots]
      .sort((a, b) => a.date.localeCompare(b.date) || a.block - b.block)
      .map((x) => `<option value="${x.date}|${x.block}" ${x.date === day.date && x.block === state.block ? 'selected' : ''}>${dateLabel(x.date)} ${BLOCK_SHORT[x.block]}：被害 ${x.actual}件・巡回先で ${x.model}件${best && x.date === best.date && x.block === best.block ? '（いちばん良かった例）' : ''}</option>`)
      .join('');
    const avg = ev.slots.length ? `${tdLabel}の平均は、被害のあった時間帯ひとつあたり ${(ev.actualTotal / ev.slots.length).toFixed(1)}件中 ${(ev.modelHits / ev.slots.length).toFixed(1)}件です。` : '';
    const monthRows = rows.map((r) => `<tr class="${r.month === td.month ? 'now' : ''}${isFewIncidents(r.actual) ? ' few' : ''}"><th>${Number(r.month.slice(5))}月</th><td>${fmt.format(r.actual)}</td><td class="model">${fmt.format(r.model)}</td><td>${fmt.format(r.fixed)}</td></tr>`).join('');
    html = `
      <div class="trial-bar">
        <p><b>過去データで試しています</b>巡回先${TAG.pred}は ${td.trainEnd.replaceAll('-', '/')} までのデータだけで選び、被害${TAG.fact}は${tdLabel}に実際に起きたものです。</p>
      </div>
      ${sect('answer', '予測と実データの比較', '予測と実データの比較', `被害 ${list.length}件のうち、巡回先で ${hits.length}件`, `<div class="example answer">
        <label class="field-label" for="trial-month">試す月</label>
        <select id="trial-month">${backtestMonths.months.map((m) => `<option value="${m.month}" ${m.month === td.month ? 'selected' : ''}>${monthLabelOf(m.month)}（${m.trainEnd.replaceAll('-', '/')} までのデータで予測）</option>`).join('')}</select>
        <label class="field-label" for="trial-slot">試す日・時間帯（被害のあった時間帯から選ぶ）</label>
        <select id="trial-slot">${slotOptions}</select>
        <div class="example-card">
          <p class="example-when">${dateLabel(day.date)} ${BLOCKS[state.block]}${isBest ? '<span class="best">いちばん良かった例</span>' : ''}</p>
          <p class="example-frac"><span>被害</span><b>${list.length}</b><span>件のうち、巡回先で</span><b class="hit">${hits.length}</b><span>件</span>${TAG.fact}</p>
          ${hits.length ? `<ul class="example-hits">${hits.map((x) => `<li><span class="dot"></span><b>${esc(townsById.get(x.t)!.name)}</b>${esc(typeLabel[x.type!] ?? '')}</li>`).join('')}</ul>` : ''}
          <p class="note">${avg}${weatherText(day)}。</p>
        </div>
        <h4 class="route-h">この時間帯の巡回先 ${order.length}か所 <span class="small muted"><span class="tagh"></span>＝被害あり・押すと、なぜ選ばれたかが出ます</span></h4>
        ${routeChips(order, hitTowns)}
        <p class="note">地図の赤い点が実際の被害、番号が巡回先です。被害のあった巡回先は、番号の丸を赤い輪で囲んでいます。</p>
      </div>`, true)}
      ${sect('score', '6か月の成績', '6か月で試した成績 <span class="tag calc">実データで検証</span>', `この提案 ${num(tot.model)}人・多発地点 ${num(tot.fixed)}人`, `<div class="score${few ? ' few' : ''}">
        ${few
          ? `<p class="few-note"><b>この地域は被害が少なく、確かな比べになりません</b>1か月の被害が平均 ${perMonth.toFixed(1)}件（${FEW_INCIDENTS}件未満）のため、1件当たるかどうかで成績が大きく変わります。</p>`
          : ''}
        <p class="score-q">${monthsLabel}の6か月に${esc(state.city)}で起きた被害 <b>${fmt.format(tot.actual)}人</b>${TAG.fact} のうち、巡回先で起きていたのは</p>
        <ul class="compare">
          ${row('この提案（データで選ぶ）', tot.model, 'model')}
          ${row('過去の多発地点を毎回まわる', tot.fixed, 'fixed')}
        </ul>
        <p class="finding"><b>多発地点を毎回まわるのと${near ? `${cmp}` : `比べて ${cmp}`}</b>${near
          ? `月ごとでも、提案の方が多い月が${sm.modelMore}、多発地点の方が多い月が${sm.fixedMore}、同じ月が${sm.same}でした。天気・曜日・月の満ち欠けに合わせても成績はほとんど変わらず、効いているのは過去の被害のデータです。`
          : `月ごとでは、提案の方が多い月が${sm.modelMore}、多発地点の方が多い月が${sm.fixedMore}、同じ月が${sm.same}でした。`}</p>
        <table class="months">
          <thead><tr><th>月</th><th>被害</th><th>この提案</th><th>多発地点</th></tr></thead>
          <tbody>${monthRows}</tbody>
        </table>
        <p class="score-note">各月とも、その前の月末までのデータだけで巡回先を選び、その月の実際の被害と照らし合わせました。人数は巡回先で起きていた被害で、1件＝被害に遭った1人です。${rows.some((r) => isFewIncidents(r.actual)) ? `薄い字の月は被害が${FEW_INCIDENTS}件未満で、成績が大きくぶれます。` : ''}</p>
      </div>`, true)}
      ${focusIn(order)}
      <details class="more est-more" id="est-more" ${state.estOpen ? 'open' : ''}>
        <summary>参考：救えたかもしれない人（推定）</summary>
        <div class="kpi est">
          <div class="kpi-label">救えたかもしれない人${TAG.est}</div>
          <div class="kpi-value">約${fmt.format(estimateSaved(tot.model, state.deter))}<small>人</small></div>
          <div class="kpi-sub">${monthsLabel}に巡回先で起きた被害 ${fmt.format(tot.model)}人 × 巡回で防げる割合 ${Math.round(state.deter * 100)}%（仮の値）</div>
        </div>
        <div class="field">
          <div class="field-label"><span>巡回で防げる割合<span class="provisional">仮</span></span><output>${Math.round(state.deter * 100)}%</output></div>
          <input type="range" id="deter" min="0.1" max="0.5" step="0.05" value="${state.deter}">
          <p class="field-hint">巡回先で起きていた被害のうち、巡回があれば防げたとみなす割合です。研究で決まった値は無く、地域ややり方で大きく変わります。</p>
        </div>
      </details>`;
  } else {
    const w = WEATHERS.find((x) => x.key === state.weather)!;
    const mult = contextMultipliers(coefsAll, dayFeatures(state.planDate, { precip: w.precip, tmax: state.tmax }));
    const risks = blockRisks(baseAll, mult, state.block, ids);
    const active = spotsFor(state.spots, state.city, state.planDate, state.block);
    const sp = planWithSpots(risks, state.k, active);
    const order = orderRoute(sp.picked, risks, townsById);
    view = { risks, order, incidents: [], ids, mult, base: baseAll, spots: active, spotPlan: sp };
    const forced = new Set(sp.forced);
    const all = [...risks.values()].reduce((a, b) => a + b, 0);
    const covered = order.reduce((a, id) => a + risks.get(id)!, 0);
    $('results-for').textContent = `${state.city}・${dateLabel(state.planDate)} ${BLOCK_SHORT[state.block]}・${w.name}・${state.tmax}℃`;
    html = `
      <div class="kpis">
        ${kpi('巡回先で見込まれる被害（この時間帯）', covered.toFixed(1), '件', `地域全体の見込み ${all.toFixed(1)}件のうち ${all ? Math.round((covered / all) * 100) : 0}%。30日続くと約 ${(covered * 30).toFixed(0)}件分です。`, 'main', TAG.pred)}
        ${kpi('回る距離（直線）', totalDistanceKm(order, townsById).toFixed(1), 'km', `${order.length}か所`, '', '')}
        ${kpi('月の明るさ', String(Math.round(moonIllumination(state.planDate) * 100)), '%', '日付から計算', '', '')}
      </div>
      ${sect('route', '巡回の順番', '巡回の順番', `${order.length}か所・1番目は ${order.length ? esc(townsById.get(order[0]!)!.name) : '-'}`, `
        <p class="note">${forced.size ? '登録で必ず回る町丁目を入れ、残りを見込みの高い順に選んでいます。' : ''}見込みの高い町丁目から始め、近い順につないでいます。押すと、その町丁目の過去の被害（なぜ選ばれたか）が下に出ます。</p>
        ${routeList(order, risks, baseAll, mult, null, forced)}`, true)}
      ${active.length ? sect('uspots', '登録した予定', '登録した予定 <span class="tag user">登録</span>', `この日・時間帯に ${active.length}件`, userSpotsResult(active, sp), true) : ''}
      ${focusIn(order)}`;
  }
  $('results-body').innerHTML = html;
  renderSectNav();
  lastView = view;
  setNight(isNightBlock(state.block));
  pushMap();
}

// ---------- 右のパネルの目次 ----------
/** 右のパネルの開け閉めできる項目から目次を作り直す */
function renderSectNav(): void {
  const items = [...$('results').querySelectorAll<HTMLDetailsElement>('details.sect')].filter((d) => !d.hidden);
  $('sect-nav').innerHTML = items
    .map((d) => `<button type="button" data-goto="${d.id}" aria-current="false">${esc(d.dataset.nav ?? '')}</button>`)
    .join('');
  markSectNav();
}

/** スクロールに合わせて、いま見ている項目の目次に印を付ける */
function markSectNav(): void {
  const panel = $('results');
  const head = panel.querySelector<HTMLElement>('.results-head')!;
  panel.style.setProperty('--head-h', `${head.offsetHeight}px`);
  const line = head.getBoundingClientRect().bottom + 24;
  const items = [...panel.querySelectorAll<HTMLDetailsElement>('details.sect')].filter((d) => !d.hidden).map((d) => ({ id: d.id, top: d.getBoundingClientRect().top }));
  const cur = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 4 ? items.at(-1)?.id ?? null : activeSection(items, line);
  const nav = $('sect-nav');
  for (const b of nav.querySelectorAll<HTMLButtonElement>('button')) {
    const on = b.dataset.goto === cur;
    if (on && b.getAttribute('aria-current') !== 'true' && nav.scrollWidth > nav.clientWidth) {
      nav.scrollTo({ left: b.offsetLeft - nav.offsetLeft - 16, behavior: 'smooth' });
    }
    b.setAttribute('aria-current', String(on));
  }
}

$('sect-nav').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-goto]');
  if (!b) return;
  const d = document.getElementById(b.dataset.goto!) as HTMLDetailsElement | null;
  if (!d) return;
  d.open = true;
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
  d.querySelector('summary')?.focus({ preventScroll: true });
});
$('results').addEventListener('toggle', (e) => {
  const d = e.target as HTMLElement;
  if (d instanceof HTMLDetailsElement && d.classList.contains('sect') && d.id.startsWith('sec-')) sectOpen.set(d.id.slice(4), d.open);
  markSectNav();
}, true);
$('results').addEventListener('scroll', () => markSectNav(), { passive: true });

// ---------- 過去の記録 ----------
const sectOpen = new Map<string, boolean>();
const sect = (id: string, nav: string, title: string, lead: string, body: string, initial: boolean) =>
  sectionHtml({ id, nav, title, lead, body, open: isOpen(sectOpen, id, initial) });
const dimName = (k: DimKey) => DIMENSIONS.find((d) => d.key === k)?.name ?? k;
const explain = (html: string) => html && `<details class="explain"><summary>この数字について</summary><p>${html}</p></details>`;
const HEAT = ['#cce3fd', '#6aabf1', '#2370cd', '#0e3d7e'];
const heatColor = (v: number, max: number) => { const k = heatBin(v, max); return k < 0 ? 'var(--bg-sub-strong)' : HEAT[k]!; };

const histStation = () => {
  const region = state.hist.city ? meta.cityRegion[state.hist.city] ?? 'hontou' : 'hontou';
  return weather.regions[region]!;
};
const offsetOf = (date: string) => (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${history.start}T00:00:00Z`)) / 86400000;

function monthChart(months: Array<{ month: string; n: number; tip?: string }>, color = 'var(--accent)', label = '月ごとの被害の件数', H = 130): string {
  const W = 330, pl = 26, pr = 6, pt = 8, pb = 18;
  const step = Math.max(1, Math.ceil(Math.max(...months.map((m) => m.n), 1) / 3));
  const top = step * 3;
  const bw = (W - pl - pr) / months.length;
  const y = (v: number) => H - pb - ((H - pb - pt) * v) / top;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">`;
  for (let i = 0; i <= 3; i++) s += `<line x1="${pl}" x2="${W - pr}" y1="${y(step * i)}" y2="${y(step * i)}" stroke="var(--bg-sub-strong)"/><text x="${pl - 4}" y="${y(step * i) + 3}" text-anchor="end">${step * i}</text>`;
  months.forEach((m, i) => {
    const x = pl + i * bw + 1, w = Math.max(1, bw - 2);
    if (m.n > 0) s += `<rect x="${x}" y="${y(m.n)}" width="${w}" height="${y(0) - y(m.n)}" rx="2" fill="${color}"/>`;
    if (m.month.endsWith('-01')) s += `<text x="${x}" y="${H - 5}">${m.month.slice(0, 4)}年</text>`;
    s += `<rect x="${pl + i * bw}" y="0" width="${bw}" height="${H}" fill="transparent" data-tip="${m.tip ?? `${m.month.slice(0, 4)}年${Number(m.month.slice(5))}月：${m.n}件（実績）`}"/>`;
  });
  return `${s}</svg>`;
}

const fmtCell = (v: number, mode: 'count' | 'perDay') => (mode === 'count' ? fmt.format(v) : v === 0 ? '0' : v < 0.01 ? v.toPrecision(1) : v.toFixed(2));

function crossChart(t: CrossTable, counts: CrossTable, mode: 'count' | 'perDay'): string {
  const W = 330, pr = 4, pt = 4;
  const nr = t.rowLabels.length, nc = t.colLabels.length;
  const pl = Math.max(20, Math.max(...t.rowLabels.map((l) => l.length)) * 11 + 6);
  const ch = nr > 12 ? 12 : 16;
  const cw = (W - pl - pr) / nc;
  const rotate = nc <= 12 && t.colLabels.some((l) => l.length * 10 > cw);
  const pb = rotate ? Math.max(...t.colLabels.map((l) => l.length)) * 9 + 8 : 16;
  const H = pt + ch * nr + pb;
  const max = Math.max(...t.cells.flat(), 0) || 1;
  const step = nc > 12 ? 6 : 1;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="被害の掛け合わせの表">`;
  t.rowLabels.forEach((rl, i) => {
    const yy = pt + i * ch;
    s += `<text x="${pl - 5}" y="${yy + ch - 4}" text-anchor="end">${esc(rl)}</text>`;
    t.colLabels.forEach((cl, j) => {
      const v = t.cells[i]![j]!;
      const n = counts.cells[i]![j]!;
      const d = t.days[i]![j]!;
      const tip = mode === 'count' ? `${rl}・${cl}：${fmt.format(n)}件（実績）` : `${rl}・${cl}：1日あたり ${fmtCell(v, mode)}件（${fmt.format(n)}件 ÷ ${fmt.format(d)}日・実績から計算）`;
      s += `<rect x="${pl + j * cw + 0.5}" y="${yy + 0.5}" width="${Math.max(1, cw - 1)}" height="${ch - 1}" rx="2" fill="${heatColor(v, max)}" data-tip="${esc(tip)}"/>`;
    });
  });
  t.colLabels.forEach((cl, j) => {
    if (j % step) return;
    const x = pl + j * cw + (step === 1 ? cw / 2 : 0);
    const y = pt + ch * nr + 12;
    s += rotate
      ? `<text x="${x}" y="${y - 4}" text-anchor="end" transform="rotate(-45 ${x} ${y - 4})">${esc(cl)}</text>`
      : `<text x="${x}" y="${y}" ${step === 1 ? 'text-anchor="middle"' : ''}>${esc(cl)}</text>`;
  });
  return `${s}</svg>`;
}

const dimOptions = (id: string, value: DimKey, label: string) =>
  `<label class="cross-pick">${label}<select id="${id}">${DIMENSIONS.map((d) => `<option value="${d.key}" ${d.key === value ? 'selected' : ''}>${d.name}</option>`).join('')}</select></label>`;

function weatherOfDay(station: WeatherData['regions'][string], day: number): string {
  const p = station.precip[day], t = station.tmax[day];
  const rain = p == null ? '降水 欠測' : p >= 1 ? `雨 ${p}mm` : `降らない（${p}mm）`;
  return `${rain}・${t == null ? '最高気温 欠測' : `最高 ${t}℃`}`;
}

function dayItem(day: number, list: HistoryRow[], station: WeatherData['regions'][string], showCity: boolean): string {
  const date = dateOf(history.start, day);
  const L = history.labels;
  const items = list
    .map((r) => {
      const town = L.town[r[8] ?? -1] ?? '';
      const where = `${showCity ? `${esc(history.cities[r[0]]!)} ` : ''}${esc(town)}`;
      const place = [...new Set([L.place[r[5] ?? -1], L.detail[r[6] ?? -1]])].filter((x) => x && x !== 'その他').join('・') || 'その他';
      const lock = L.lock[r[7] ?? -1];
      return `<li><span class="hr">${r[3] < 0 ? '時刻不明' : `${r[3]}時台`}</span><b>${esc(meta.types[r[4]]!.label)}</b><span>${where}</span><span class="muted">${esc(place)}${lock ? `・${esc(lock)}` : ''}</span></li>`;
    })
    .join('');
  const open = state.hist.focusDay === day;
  return `<details class="day" ${open ? 'open' : ''}>
    <summary><span class="d">${date.slice(0, 4)}/${dateLabel(date)}</span><span class="n">${list.length}件</span><span class="w">${weatherOfDay(station, day)}</span></summary>
    <button type="button" class="focus" data-focus-day="${day}" aria-pressed="${open}">${open ? '地図に表示中' : '地図で見る'}</button>
    <ol class="incidents">${items}</ol>
  </details>`;
}

/** 統計書の欄：刑法犯の罪種別（市町村）、交番・駐在所別、本文の検索。どれも年間の実績 */
function statsBlock(city: string): string {
  const penal = penalData.get();
  const koban = kobanData.get();
  const title = `県警の統計書（${penal ? `${penal.year}年・` : ''}刑法犯）<span class="tag fact">実績</span>`;
  if (!penal || !koban) return sect('stats', '統計書', title, '', `<p class="muted small">${penalData.failed() || kobanData.failed() ? '統計書のデータを読めませんでした。' : '読みこんでいます。'}</p>`, false);
  const h = state.hist;
  const groups = penal.types.map((t, i) => ({ t, i })).filter(({ t }) => t.subtotal && t.key !== 'total');
  const bars = (counts: number[], items: Array<{ t: { label: string }; i: number }>) => {
    const max = Math.max(...items.map(({ i }) => counts[i] ?? 0), 1);
    return `<ul class="bars">${items.map(({ t, i }) => `<li><span>${esc(t.label)}</span><span class="bar"><span style="width:${((counts[i] ?? 0) / max) * 100}%"></span></span><span class="n">${fmt.format(counts[i] ?? 0)}件</span></li>`).join('')}</ul>`;
  };
  const row = city ? penal.cities.find((c) => c.city === city) : null;
  const counts = row?.counts ?? penal.total.counts;
  const cs = row ? cityStats(penal, city) : null;
  const leafs = (g: string | null) => penal.types.map((t, i) => ({ t, i })).filter(({ t }) => !t.subtotal && t.group === g);
  const detail = groups.map(({ t }) => `<h4 class="sub">${esc(t.group ?? '')}</h4>${bars(counts, leafs(t.group))}`).join('');
  const lead = `${esc(city || '沖縄県全体')} ${fmt.format(counts[0] ?? 0)}件`;
  const theft = theftData.get();
  const method = h.kobanType.startsWith('m:') && theft ? theft.methods.find((m) => m.key === h.kobanType.slice(2)) : undefined;
  const kt = findStatType(koban, method ? 'total' : h.kobanType.replace(/^m:.*/, 'total'));
  const ks: { station: string; total: number | null; koban: Array<{ name: string; n: number | null }> } = method && theft ? theftByKoban(theft, h.station, [method]) : kobanStats(koban, h.station, kt.key);
  const kLabel = method ? `窃盗（${methodName(method)}）` : kt.label;
  const kmax = Math.max(ks.koban[0]?.n ?? 1, 1);
  const methodOptions = theft
    ? [...new Set(theft.methods.map((m) => m.group))].map((g) => `<optgroup label="窃盗の手口：${esc(g)}">${theft.methods.filter((m) => m.group === g).map((m) => `<option value="m:${m.key}" ${method === m ? 'selected' : ''}>${esc(methodName(m))}</option>`).join('')}</optgroup>`).join('')
    : '';
  const kn = (n: number | null) => (n === null ? '表に無い' : `${fmt.format(n)}件`);
  const book = h.bookQ ? bookData.get() : null;
  let found = '';
  if (h.bookQ) {
    if (!book) found = `<p class="muted small">${bookData.failed() ? '本文のデータを読めませんでした。' : '読みこんでいます。'}</p>`;
    else {
      const r = searchBook(book, h.bookQ, 20);
      found = r.total
        ? `<p class="small muted">「${esc(h.bookQ)}」を含むページ：${r.total}ページ${r.total > 20 ? '（上の20ページを表示）' : ''}</p><ol class="book-hits">${r.hits.map((x) => `<li><a href="${esc(book.source.pdf ?? book.source.url)}#page=${x.pdf_page}" target="_blank" rel="noopener noreferrer"><b>${x.page != null ? `${x.page}ページ` : `PDF ${x.pdf_page}枚目`}</b>${x.heading ? `・${esc(x.heading)}` : ''}</a><span>${esc(x.snippet)}</span></li>`).join('')}</ol>`
        : `<p class="small muted">「${esc(h.bookQ)}」を含むページはありません。</p>`;
    }
  }
  return sect('stats', '統計書', title, lead, `
    <p class="note">県警の犯罪統計書から読み取った、${penal.year}年の1年間に認知した刑法犯の件数です。上の被害（街頭の盗みなど7罪種）とは別のデータで、左の条件では絞っていません。日付や地点が無いため、地図と巡回先の提案には入っていません。</p>
    <h3 class="sub">${esc(city || '沖縄県全体')}の刑法犯 ${fmt.format(counts[0] ?? 0)}件${cs?.rank ? `<span class="muted small">（41市町村の中で多いほうから${cs.rank}番目・県全体の${Math.round(cs.shareOfOkinawa * 100)}%）</span>` : ''}</h3>
    ${bars(counts, groups)}
    <details class="more"><summary>罪種の内訳</summary>${detail}</details>
    <h3 class="sub">交番・駐在所ごと</h3>
    <div class="stats-pick">
      <label><span>警察署</span><select id="stats-station">${koban.stations.map((x) => `<option ${x.station === ks.station ? 'selected' : ''}>${esc(x.station)}</option>`).join('')}</select></label>
      <label><span>罪種</span><select id="stats-ktype"><optgroup label="罪種">${koban.types.filter((t) => t.subtotal).map((t) => `<option value="${t.key}" ${!method && t.key === kt.key ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</optgroup>${methodOptions}</select></label>
    </div>
    <p class="small muted">${esc(ks.station)}の${esc(kLabel)}：${kn(ks.total)}</p>
    ${ks.total === null ? `<p class="small muted">${esc(ks.station)}の表には、この手口の列がありません（0件という意味ではありません）。</p>` : ''}
    <ul class="bars">${ks.koban.map((k) => `<li><span>${esc(k.name)}</span><span class="bar"><span style="width:${((k.n ?? 0) / kmax) * 100}%"></span></span><span class="n">${kn(k.n)}</span></li>`).join('')}</ul>
    <h3 class="sub">統計書の本文を探す</h3>
    <div class="book-search"><input id="book-q" type="search" aria-label="統計書の本文から探す言葉" value="${esc(h.bookQ)}" placeholder="例：ひったくり"><button type="button" data-book-search>探す</button></div>
    ${found}
    ${explain(`出どころは<a href="${esc(penal.source.url)}" target="_blank" rel="noopener noreferrer">沖縄県警察「令和６年犯罪統計書」</a>の「刑法犯 罪種別 市町村別 認知件数」（${esc(penal.source.pages)}ページ）と「刑法犯 罪種別 交番・駐在所別 認知件数（警察署別）」（${esc(koban.source.pages)}ページ）、「窃盗 手口別 交番・駐在所別 認知件数（警察署別）」（214〜233ページ）です。PDF の表から読み取り、市町村・交番ごとの件数を足した数が表の合計と罪種ごとに合うこと、小計が内訳の合計と合うことを確かめています。空欄は 0件です。交番・駐在所の「不明」は、ほかの署の管内で起きたものや、起きた場所が分からないものです。窃盗の手口で「表に無い」と出るのは、その警察署の表にその手口の列が無いもので、0件ではありません（名護警察署の買物盗、ほかの警察署の途中ねらい）。交番・駐在所の位置は統計書に無いため、地図には出していません。本文の検索は PDF の文字をそのまま探すもので、表の数字は列がずれて見えることがあります。数字は元の PDF で確かめてください。`)}`, false);
}

function majorBlock(city: string): string {
  const data = majorCrimes();
  const title = `重要犯罪（${data ? `${data.year}年・` : ''}市町村別）<span class="tag fact">実績</span>`;
  if (!data) return sect('major', '重要犯罪', title, '', `<p class="muted small">${majorState === 'error' ? '重要犯罪のデータを読めませんでした。' : '読みこんでいます。'}</p>`, false);
  const totals = majorTotals(data);
  const typeBars = (counts: number[]) => {
    const max = Math.max(...counts, 1);
    return `<ul class="bars">${data.types.map((t, i) => `<li><span>${esc(t)}</span><span class="bar"><span style="width:${(counts[i]! / max) * 100}%"></span></span><span class="n">${counts[i]}件</span></li>`).join('')}</ul>`;
  };
  let body: string;
  const row = city ? majorOf(data, city) : null;
  if (row) {
    body = `<p class="major-sum"><strong>${esc(city)}：${row.total}件</strong><span class="muted small">（沖縄県全体は ${totals.total}件${row.rank ? `。41市町村の中で多いほうから${row.rank}番目` : ''}）</span></p>
      ${row.total ? typeBars(row.counts) : `<p class="muted small">${data.year}年に${esc(city)}で認知された重要犯罪はありません（0件）。</p>`}`;
  } else {
    const ranking = majorRanking(data);
    const max = Math.max(ranking[0]?.total ?? 1, 1);
    const li = (r: (typeof ranking)[number]) => `<li><span>${esc(r.city)}</span><span class="bar"><span style="width:${(r.total / max) * 100}%"></span></span><span class="n">${r.total}件</span></li>`;
    const zero = data.cities.filter((c) => c.city !== '不明' && c.counts.every((n) => n === 0)).length;
    body = `<p class="major-sum"><strong>沖縄県全体：${totals.total}件</strong></p>
      ${typeBars(totals.byType)}
      <h3 class="sub">市町村ごと（多い順）</h3>
      <ul class="bars">${ranking.slice(0, 10).map(li).join('')}</ul>
      ${ranking.length > 10 ? `<details class="more"><summary>ほかの市町村（${ranking.length - 10}）</summary><ul class="bars">${ranking.slice(10).map(li).join('')}</ul></details>` : ''}
      ${zero ? `<p class="muted small">ほかの ${zero}市町村は 0件です。</p>` : ''}`;
  }
  const lead = row ? `${esc(city)} ${row.total}件` : `沖縄県全体 ${totals.total}件`;
  return sect('major', '重要犯罪', title, lead, `
    <p class="note">殺人・強盗・放火・不同意性交等・略取誘拐・人身売買・不同意わいせつを、警察が${data.year}年の1年間に認知した件数です。上の被害（街頭の盗みなど7罪種）とは別のデータで、左の条件（年・月・時間帯など）では絞っていません。日付や場所の点が無いため、地図と巡回先の提案には入っていません。</p>
    ${body}
    ${explain(`出どころは<a href="${esc(data.source.url)}" target="_blank" rel="noopener noreferrer">${esc(data.source.name)}</a>（${esc(data.source.pages)}ページ）です。PDF の表から読み取り、市町村ごとの件数を足した数が、表の県全体の数と罪種ごとに合うことを確かめています。「不明」は、起きた市町村が分からないものです。`)}`, false);
}

function renderHistory(): void {
  const h = state.hist;
  renderHistoryForm();
  const station = histStation();
  const ctx = filterContext();
  const all = cityRows();
  const rows = applyFilters(all, ctx, h.f);
  lastHistRows = rows;
  lastHistSentence = '';
  const steps = funnel(all, ctx, h.f);
  const years = h.f.year.length ? h.f.year : histYears;
  const yFrom = Math.min(...years), yTo = Math.max(...years);
  const from = h.f.year.length ? `${yFrom}-01` : history.start.slice(0, 7);
  const to = h.f.year.length ? `${yTo}-12` : history.end.slice(0, 7);
  const fromOff = Math.max(0, offsetOf(`${from}-01`));
  const toOff = Math.min(offsetOf(history.end), h.f.year.length ? offsetOf(`${yTo}-12-31`) : offsetOf(history.end));
  const dayList: number[] = [];
  for (let d = fromOff; d <= toOff; d++) if (matchesDay(d, ctx, h.f)) dayList.push(d);
  const noWeather = { ...h.f, weather: [] };
  const cmpRows = applyFilters(all, ctx, noWeather);
  const cmpDays = { rain: 0, dry: 0, missing: 0 };
  for (let d = fromOff; d <= toOff; d++) {
    if (!matchesDay(d, ctx, noWeather)) continue;
    const k = dayKind(station.precip[d]);
    if (k) cmpDays[k] += 1;
    else cmpDays.missing += 1;
  }
  const rainMonths = monthlyRain(station.precip, history.start, from, to);
  const top = topDays(rows, 10);
  if (h.focusDay != null && !top.some((d) => d.day === h.focusDay)) h.focusDay = null;
  const months = monthlyCounts(rows, history.start, from, to);
  const crossCtx = {
    start: history.start, from: fromOff, to: toOff, precip: station.precip, tmax: station.tmax,
    types: meta.types.map((t) => t.label), years,
    useDay: (d: number) => matchesDay(d, ctx, h.f),
  };
  const crossCounts = crossTab(rows, crossCtx, h.crossRow, h.crossCol, 'count');
  const cross = h.crossMode === 'count' ? crossCounts : crossTab(rows, crossCtx, h.crossRow, h.crossCol, 'perDay');
  const crossMax = Math.max(...cross.cells.flat(), 0);
  const uses = (k: DimKey) => h.crossRow === k || h.crossCol === k;
  const usesWeather = uses('weather') || uses('temp');
  const tc = townCounts(rows);
  const hl = h.hlTop ? highlightTowns(tc, h.hlTop) : null;
  const noPoint = rows.filter((r) => r[1] < 0).length;
  const peak = [...months].sort((a, b) => b.n - a.n)[0];
  const place = h.city || '沖縄県全体';
  const period = h.f.year.length ? (h.f.year.length === 1 ? `${yFrom}年` : h.f.year.map((y) => `${y}`).join('・') + '年') : `${history.start.slice(0, 4)}〜${history.end.slice(0, 4)}年`;
  const sentence = describeFilters(h.f, ctx, place);
  /** 年で絞ったときは文の中に年があるので、期間を重ねて書かない */
  const withPeriod = (sep: string) => (h.f.year.length ? sentence : `${period}${sep}${sentence}`);
  lastHistSentence = `${period}・左の条件で絞った被害`;

  $('place').textContent = place;
  $('facts').innerHTML = `<div><dt>期間</dt><dd>${period}</dd></div><div><dt>被害</dt><dd>${fmt.format(rows.length)}件</dd></div><div><dt>町丁目</dt><dd>${tc.length}</dd></div>`;
  $('results-for').textContent = withPeriod('・');
  const rainRows = cmpRows.filter((r) => dayKind(station.precip[r[2]]) === 'rain').length;
  const dryRows = cmpRows.filter((r) => dayKind(station.precip[r[2]]) === 'dry').length;
  const perDay = (n: number, d: number) => (d ? n / d : 0);
  const cmpMax = Math.max(perDay(rainRows, cmpDays.rain), perDay(dryRows, cmpDays.dry), 1e-9);
  const cmpBar = (name: string, n: number, d: number) =>
    `<li><span>${name}（${fmt.format(d)}日）</span><span class="bar"><span style="width:${(perDay(n, d) / cmpMax) * 100}%"></span></span><span class="n">${perDay(n, d).toFixed(1)}件</span></li>`;
  const perDayKpi = kpi('1日あたり', perDay(rows.length, dayList.length).toFixed(1), '件', `条件に合う ${fmt.format(dayList.length)}日で割った平均`, '', TAG.fact);
  const stepMax = Math.max(steps[0]!.n, 1);
  const funnelHtml = steps.length > 1
    ? sect('funnel', '絞り込み', '絞り込みの流れ', `${fmt.format(steps[0]!.n)}件 → ${fmt.format(steps.at(-1)!.n)}件`, `
      <ol class="funnel">${steps.map((st, i) => `<li><span class="fl">${i ? '＋ ' : ''}${esc(st.label)}</span><span class="bar"><span style="width:${(st.n / stepMax) * 100}%"></span></span><span class="n">${fmt.format(st.n)}件</span></li>`).join('')}</ol>
      <p class="small muted">${esc(place)}の被害に、選んだ条件を上から順に重ねたときの件数です。<span class="tag fact">実績</span></p>`, true)
    : '';

  const topN = tc.slice(0, 10);
  const maxN = Math.max(topN[0]?.n ?? 1, 1);
  const ex = history.excluded;
  $('results-body').innerHTML = `
    <div class="kpis">
      ${kpi('この条件の被害', fmt.format(rows.length), '件', `${esc(withPeriod('、'))}。1件＝被害に遭った1人です。`, 'main', TAG.fact)}
      ${perDayKpi}
      ${kpi('いちばん多い月', peak && peak.n ? `${Number(peak.month.slice(5))}月` : '-', peak && peak.n ? `${peak.month.slice(0, 4)}年` : '', peak && peak.n ? `${peak.n}件` : '被害なし', '', TAG.fact)}
    </div>
    ${sect('towns', '町丁目', '被害の多い町丁目<span class="tag fact">実績</span><span class="tag est">代表点</span>', topN[0] ? `1位 ${esc(townsById.get(topN[0].town)!.name)} ${topN[0].n}件` : '被害なし', `
      <p class="note">巡回先の候補になる場所です。巡回先は、こうした過去の件数をもとに選んでいます。押すと、その町丁目の時間帯ごとの被害と最近の被害が出ます。</p>
      ${topN.length ? hlControl(hl, withPeriod('・')) : ''}
      ${topN.length
        ? `<ul class="bars towns">${topN
            .map((t) => {
              const town = townsById.get(t.town)!;
              return `<li><button type="button" data-town="${t.town}" aria-pressed="${state.focusTown === t.town}"><span>${esc(town.name)}${h.city ? '' : `<span class="muted small">（${esc(town.city)}）</span>`}</span><span class="bar"><span style="width:${(t.n / maxN) * 100}%"></span></span><span class="n">${t.n}件</span></button></li>`;
            })
            .join('')}</ul>`
        : '<p class="muted small">この条件の被害はありません。</p>'}
      ${explain(`地図の円は町丁目ごとの件数です。円の位置は町丁目の代表点で、被害の起きた地点そのものではありません。${noPoint ? `町丁目の代表点が無い ${noPoint}件は地図と町丁目の順位に入れていません（件数とグラフには入っています）。` : ''}元のデータのうち、始まりの日が ${history.start.slice(0, 4)}年より前の ${ex.outOfRange}件と、日付の無い ${ex.noDate}件は外しています。`)}
      ${state.focusTown != null && topN.some((t) => t.town === state.focusTown) ? townDetail(state.focusTown) : ''}`, true)}
    ${funnelHtml}
    ${sect('months', '月ごと', '月ごとの被害<span class="tag fact">実績</span>', peak && peak.n ? `いちばん多い ${peak.month.slice(0, 4)}年${Number(peak.month.slice(5))}月 ${peak.n}件` : '被害なし', `
      <div class="chart">${monthChart(months)}</div>
      <h3 class="sub">月ごとの雨の量（mm・${esc(station.name)}）<span class="tag fact">観測値</span></h3>
      <div class="chart">${monthChart(
        rainMonths.map((m) => ({ month: m.month, n: m.mm, tip: `${m.month.slice(0, 4)}年${Number(m.month.slice(5))}月：降水量 ${m.mm}mm（${station.name}・観測値）${m.missing ? `・欠測 ${m.missing}日` : ''}` })),
        'var(--rain)',
        `月ごとの降水量（${station.name}）`,
        90,
      )}</div>`, true)}
    ${sect('days', '多い日', `被害の多かった日（上位${top.length}日）<span class="tag fact">実績</span><span class="tag fact">観測値</span>`, top[0] ? `1位 ${dateOf(history.start, top[0].day).replaceAll('-', '/')} ${top[0].rows.length}件` : '被害なし', `
      <p class="note">日付を押すと、その日の被害の一覧が開きます。「地図で見る」で、その日の被害を地図に赤い点で出します。</p>
      ${top.length ? `<div class="days">${top.map((d) => dayItem(d.day, d.rows, station, !h.city)).join('')}</div>` : '<p class="muted small">この条件の被害はありません。</p>'}
      ${explain(`天気は${esc(station.name)}の日ごとの観測値（気象庁）です。地図の点の位置は町丁目の代表点です。`)}`, false)}
    ${sect('rain', '雨の日', '雨の日と降らない日<span class="tag fact">実績</span>', `1日あたり 雨 ${perDay(rainRows, cmpDays.rain).toFixed(1)}件・降らない日 ${perDay(dryRows, cmpDays.dry).toFixed(1)}件`, `
      <ul class="bars">
        ${cmpBar('雨の日', rainRows, cmpDays.rain)}
        ${cmpBar('降らない日', dryRows, cmpDays.dry)}
      </ul>
      ${explain(`天気より前の条件（地域・年・月・曜日・時間帯・罪種・最高気温・場所・施錠）をそのままにして、${esc(station.name)}の観測値で雨の日（1mm以上）と降らない日に分けた実際の件数です${cmpDays.missing ? `（観測値の欠けた ${cmpDays.missing}日は外しています）` : ''}。ほかの条件（曜日や季節）をそろえた比べ方ではありません。そろえた結果は、今日の提案の「参考：天気・月の満ち欠け・曜日」にあります。`)}`, false)}
    ${sect('cross', '掛け合わせ', `掛け合わせで見る被害<span class="tag fact">実績</span>${usesWeather ? '<span class="tag fact">観測値</span>' : ''}`, `${dimName(h.crossRow)} × ${dimName(h.crossCol)}`, `
      <div class="cross-picks">${dimOptions('cross-row', h.crossRow, '縦')}<button type="button" class="swap" id="cross-swap" aria-label="縦と横を入れ替える">⇄</button>${dimOptions('cross-col', h.crossCol, '横')}</div>
      <div class="segmented cross-mode" role="group" data-cross-mode>${(['count', 'perDay'] as const).map((m) => `<button type="button" data-v="${m}" aria-pressed="${h.crossMode === m}">${m === 'count' ? '件数' : '1日あたり'}</button>`).join('')}</div>
      <p class="legend-title">マスの色＝${h.crossMode === 'perDay' ? '1日あたりの被害の件数' : '被害の件数'}（濃いほど多い）</p>
      <div class="legend heat-legend"><span><i class="sw" style="background:var(--bg-sub-strong)"></i>0件</span>${heatBins(crossMax, h.crossMode).map((b) => `<span><i class="sw" style="background:${HEAT[b.bin]}"></i>${b.label}</span>`).join('')}</div>
      <div class="chart">${crossChart(cross, crossCounts, h.crossMode)}</div>
      <p class="note">${h.crossMode === 'perDay'
        ? '1日あたりは、マスの件数を、その条件に当たる日数で割った値です。'
        : `件数は、条件ごとの日数の違い${usesWeather ? `（${uses('weather') ? '雨の日は降らない日より少ない' : '30℃以上の日は夏だけ'}など）` : ''}をそろえていません。比べるときは「1日あたり」にしてください。`}</p>
      ${explain([
        uses('weather') ? `天気は、${esc(station.name)}の1日の雨の量（気象庁の観測値）で、降らない＝1mm未満・雨＝1mm以上10mm未満・大雨＝10mm以上の日です。` : '',
        uses('temp') ? `最高気温は、その日の${esc(station.name)}の観測値（気象庁）です。` : '',
        cross.excluded.unknownHour ? `発生時刻の分からない ${fmt.format(cross.excluded.unknownHour)}件は入れていません。` : '',
        cross.excluded.missingWeather ? `観測値の欠けた日の ${fmt.format(cross.excluded.missingWeather)}件は入れていません。` : '',
      ].join(''))}`, false)}
    ${majorBlock(h.city)}
    ${statsBlock(h.city)}`;

  const focus = top.find((d) => d.day === h.focusDay);
  const focusIncidents: Incident[] = (focus?.rows ?? [])
    .filter((r) => r[1] >= 0)
    .map((r) => ({ t: r[1], d: dateOf(history.start, r[2]), b: r[3] < 0 ? -1 : Math.floor(r[3] / 6), type: typeKeys[r[4]] }));
  lastView = { risks: new Map(), order: [], incidents: focusIncidents, ids: [], mult: {}, base: {}, history: tc, highlight: hl?.towns };
  renderSectNav();
  setNight(h.f.block.length > 0 && h.f.block.every((b) => isNightBlock(b)));
  pushMap();
}

function searchFromInput(): void {
  state.hist.bookQ = (($('book-q') as HTMLInputElement | null)?.value ?? '').trim();
  render();
  document.getElementById('book-q')?.focus();
}
$('results').addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).id === 'book-q' && e.key === 'Enter') { e.preventDefault(); searchFromInput(); }
});
$('results').addEventListener('change', (e) => {
  const el = e.target as HTMLSelectElement;
  if (el.id === 'stats-station' || el.id === 'stats-ktype') {
    if (el.id === 'stats-station') state.hist.station = el.value;
    else state.hist.kobanType = el.value;
    render();
    return;
  }
  if (el.id === 'trial-month') {
    state.trialMonth = el.value;
    state.trialPinned = false;
    state.focusTown = null;
    trialError = '';
    render();
    return;
  }
  if (el.id === 'trial-slot') {
    const [d, b] = el.value.split('|');
    state.trialDate = d!;
    state.block = Number(b);
    state.trialPinned = true;
    state.focusTown = null;
    render();
    return;
  }
  if (el.id !== 'cross-row' && el.id !== 'cross-col') return;
  const h = state.hist;
  const v = el.value as DimKey;
  if (el.id === 'cross-row') { if (v === h.crossCol) h.crossCol = h.crossRow; h.crossRow = v; }
  else { if (v === h.crossRow) h.crossRow = h.crossCol; h.crossCol = v; }
  render();
});
$('results').addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target.closest('button[data-book-search]')) { searchFromInput(); return; }
  if (target.closest('#cross-swap')) {
    [state.hist.crossRow, state.hist.crossCol] = [state.hist.crossCol, state.hist.crossRow];
    render();
    return;
  }
  const modeBtn = target.closest('[data-cross-mode] button[data-v]') as HTMLButtonElement | null;
  if (modeBtn) {
    state.hist.crossMode = modeBtn.dataset.v as 'count' | 'perDay';
    render();
    return;
  }
  const hlBtn = target.closest('button[data-hl]') as HTMLButtonElement | null;
  if (hlBtn) {
    state.hist.hlTop = Number(hlBtn.dataset.hl);
    render();
    if (state.hist.hlTop) fitTowns((lastView?.highlight ?? []).map((t) => t.town));
    else fitCity();
    return;
  }
  const el = e.target as HTMLElement;
  const focusBtn = el.closest('[data-focus-day]') as HTMLElement | null;
  if (focusBtn) {
    const day = Number(focusBtn.dataset.focusDay);
    state.hist.focusDay = state.hist.focusDay === day ? null : day;
    render();
    if (map && lastView?.incidents.length) {
      const pts = lastView.incidents.map((x): LngLat => [townsById.get(x.t)!.lng, townsById.get(x.t)!.lat]);
      map.fitBounds(boundsOf(pts), { padding: { top: 120, bottom: 80, left: 360, right: 420 }, maxZoom: 14, duration: 600 });
      if (window.matchMedia('(max-width: 1023px)').matches) setTab('map');
    }
    return;
  }
  const btn = el.closest('[data-town]') as HTMLElement | null;
  if (btn) selectTown(Number(btn.dataset.town), true);
});

/** 町丁目を選び、その過去の被害を結果の欄に出す。fly なら地図もそこへ動かす */
function selectTown(id: number, fly: boolean): void {
  state.focusTown = state.focusTown === id && fly ? null : id;
  render();
  if (state.focusTown == null) return;
  document.getElementById('town-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const t = townsById.get(id)!;
  if (fly && map) map.flyTo({ center: [t.lng, t.lat], zoom: 15.5, pitch: 55 });
}
$('results').addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id !== 'deter') return;
  state.deter = Number(el.value);
  render();
});
$('results').addEventListener('toggle', (e) => {
  if ((e.target as HTMLElement).id === 'est-more') state.estOpen = (e.target as HTMLDetailsElement).open;
}, true);
$('results').addEventListener('mousemove', (e) => {
  const el = (e.target as HTMLElement).closest('[data-tip]') as HTMLElement | null;
  if (el) showTip(e.clientX, e.clientY, esc(el.dataset.tip!));
  else hideTip();
});
$('results').addEventListener('mouseleave', hideTip);

// ---------- パターン・出典 ----------
function renderPatterns(): void {
  const rows: Array<[string, string]> = [
    ['rain', '雨の日（1mm以上）'],
    ['heavy', '大雨の日（10mm以上。雨の日に加えて）'],
    ['tmax', '最高気温が 1℃ 高い日'],
    ['moon', '満月の日（新月の日と比べて）'],
    ['dow5', '金曜日（日曜日と比べて）'],
    ['dow6', '土曜日（日曜日と比べて）'],
  ];
  const items = rows.map(([f, label]) => {
    const clear: string[] = [];
    const few: string[] = [];
    for (const k of typeKeys) {
      const c = ctxAll[k]!;
      const e = summarizeEffect(c.beta[f]!, c.se[f]!, c.dailyMean ?? 0);
      if (!e.clear) continue;
      const txt = `${typeLabel[k]} ${e.pct > 0 ? '+' : ''}${e.pct}%（${e.lo}〜${e.hi}%）`;
      (e.fewCases ? few : clear).push(txt);
    }
    return `<li><b>${label}</b>${clear.length ? clear.join('、') : '<span class="muted">はっきりした差は見られない（誤差の範囲）</span>'}${few.length ? `<br><span class="muted small">件数が少なく参考：${few.join('、')}</span>` : ''}</li>`;
  });
  const o = meta.observed;
  $('patterns-body').innerHTML = `
    <p class="small">ここに出る差は県全体の件数の増え減りです。巡回先の選び方に足したときの効き目は小さく、過去データで試すと「過去の多発地点を毎回まわる」とほぼ同じでした。</p>
    <p class="small muted">${meta.sources.crime.replace('沖縄県警察 ', '')}の県全体の日ごとの件数を、曜日・季節・天気・気温・月の明るさ・長い傾向で同時に説明したときの、罪種ごとの増え方・減り方です（ポアソン回帰）。かっこ内は 95% の幅で、0 をまたぐものは「誤差の範囲」としました。<span class="tag est">モデルの推定</span></p>
    <ul class="effects">${items.join('')}</ul>
    <p class="small" style="margin-top:8px"><b>実際の平均</b><span class="tag fact">実績</span><br>
    1日あたりの件数：雨の日 ${o.rain!.avg}件（${o.rain!.days}日）／降らない日 ${o.dry!.avg}件（${o.dry!.days}日）。満月前後 ${o.fullish!.avg}件（${o.fullish!.days}日）／新月前後 ${o.newish!.avg}件（${o.newish!.days}日）。天気は那覇の値で分けています。</p>`;
}

function renderAbout(): void {
  const s = meta.sources;
  const sample = {
    id: 'urn:ngsi-ld:CrimeIncident:okinawa:2025-12-05:007123',
    type: 'CrimeIncident',
    crimeType: { type: 'Property', value: '自転車盗' },
    occurredDate: { type: 'Property', value: '2025-12-05' },
    occurredHour: { type: 'Property', value: 19 },
    address: { type: 'Property', value: { addressRegion: '沖縄県', addressLocality: '那覇市', streetAddress: '牧志１丁目' } },
    location: { type: 'GeoProperty', value: { type: 'Point', coordinates: [127.69, 26.216] } },
    locationPrecision: { type: 'Property', value: '町丁目の代表点（発生地点そのものではない）' },
  };
  $('about-body').innerHTML = `
    <h3>使っているデータ</h3>
    <ul>
      <li><b>犯罪の発生</b>：${esc(s.crime!)}（${fmt.format(meta.incidentsTotal)}件。ひったくり・車上ねらい・部品ねらい・自動販売機ねらい・自動車盗・オートバイ盗・自転車盗）<span class="tag fact">実績</span></li>
      <li><b>場所</b>：${esc(s.address!)}。発生した地点そのものではありません。町丁目が分からない ${meta.incidentsUnmatchedTown}件は外しています。<span class="tag est">代表点</span></li>
      <li><b>天気</b>：${esc(s.weather!)}。観測値の欠けた日は ${Object.entries(meta.weatherMissing).map(([r, v]) => `${esc(weather.regions[r]!.name)} ${v.length}日`).join('・')}です。学習には那覇の値を使い、欠けた日は外しています。振り返りの日に欠けがあれば、雨なし（気温は月の平均）として計算し、その日に「欠測」と書きます。<span class="tag fact">観測値</span></li>
      <li><b>月の満ち欠け</b>：${esc(s.moon!)}</li>
    </ul>
    <h3>しくみ</h3>
    <ul>
      <li>町丁目・罪種・時間帯（6時間ごと）ごとに、過去の件数から1日あたりの見込みを出します（新しいデータほど重く、近くの町丁目と少しならす）。</li>
      <li>曜日・季節・天気・気温・月の明るさで、県全体の件数がどれだけ増減するかを罪種ごとに学び、見込みに掛けます。</li>
      <li>見込みの高い順に巡回先を選び、近い順につないで遠回りを減らします。地図の柱の高さが見込みの大きさです。</li>
    </ul>
    <h3>過去データで試す、の出し方</h3>
    <p>${monthsLabel}の各月について、その前の月末までのデータだけで学び直して巡回先を選び、その月の実際の被害と照らし合わせました（${monthLabel}なら ${meta.backtestTrainEnd.replaceAll('-', '/')} まで）。予測と実データを比べる日・時間帯は、${monthsLabel}のどの月からも選べます。被害が1か月に平均${FEW_INCIDENTS}件未満の地域は、成績が大きくぶれるため、確かな比べにならないと表示します。「救えたかもしれない人」は、巡回先で起きていた被害に、巡回で防げる割合（仮の値）を掛けた推定です。</p>
    <h3>GeonicDB</h3>
    <p>犯罪の発生（CrimeIncident ${fmt.format(meta.incidentsTotal)}件）と日ごとの天気（WeatherObserved 3地点）を NGSI-LD のエンティティとして GeonicDB に入れ、画面を開くたびにそこから読んでいます。どのエンティティにも出どころ（source）を持たせ、位置には「町丁目の代表点」であること（locationPrecision）を付けています。</p>
    <p>読み取りには、読み取りだけ・この2種類だけ・このサイトからだけに絞った API キーを使っています。予測のための計算結果（見込みや係数）は、GeonicDB ではなく、このサイトのファイルから読んでいます。</p>
    <p>${dataSource.kind === 'geonicdb' ? `今回は GeonicDB から犯罪 ${fmt.format(dataSource.crime)}件・天気 ${fmt.format(dataSource.weather)}件を読みました。` : `今回は GeonicDB から読めなかったため（${esc(dataSource.reason ?? '')}）、同じ内容の控えのファイルを表示しています。`}</p>
    <pre>${esc(JSON.stringify(sample, null, 2))}</pre>
    <h3>限界</h3>
    <ul>
      <li>公開されている最新のデータが ${meta.dataEnd.slice(0, 4)}年分のため、過去データで試すのは ${monthsLabel}の被害です。毎月のデータがあれば、同じしくみで直近の月の成績を出せます。</li>
      <li>警察に届けられた被害だけが対象です。届けが多い地域が「危ない」と出やすく、巡回が増えると届けも増える、という偏りが起こりえます。</li>
      <li>対象は街頭の盗みなど 7 罪種だけです。殺人・強盗・放火・不同意性交等などの重要犯罪は、事件ごとのデータが公開されていないため、予測には入っていません。市町村ごとの年間件数（2024年）は、<a href="https://www.police.pref.okinawa.jp/docs/2025103000014/" target="_blank" rel="noopener noreferrer">沖縄県警察「令和６年犯罪統計書」</a>から読み取り、「過去の被害」の下のほうに別に出しています。</li>
      <li>「過去の多発地点を毎回まわる」とくらべた差は小さく、天気や月の満ち欠けを加えた効果は限られます。</li>
    </ul>`;
}

// ---------- 地図のポップアップ ----------
const popupEl = $('popup');
let popupAt: LngLat | null = null;

function bdList(items: Array<{ label: string; n: number; text: string }>, cls = ''): string {
  const max = Math.max(...items.map((x) => x.n), 1e-12);
  return `<ul class="bd ${cls}">${items.map((x) => `<li><span>${esc(x.label)}</span><span class="bar"><span style="width:${(x.n / max) * 100}%"></span></span><span class="n">${x.text}</span></li>`).join('')}</ul>`;
}
const typeCounts = (list: Array<{ type: number }>) => {
  const c = Array.from({ length: typeKeys.length }, () => 0);
  for (const x of list) c[x.type] = (c[x.type] ?? 0) + 1;
  return c;
};
const factList = (counts: number[]) => {
  const b = breakdownOf(counts, meta.types.map((t) => t.label));
  return b.length ? bdList(b.map((x) => ({ label: x.label, n: x.n, text: `${fmt.format(x.n)}件` }))) : '<p class="empty">被害はありません。</p>';
};

/** 巡回先・柱：この時間帯の罪種ごとの見込み（予測）と、過去の被害の罪種ごとの件数（実績）を分けて出す */
function popupTown(id: number): string {
  const v = lastView!;
  const t = townsById.get(id)!;
  const no = v.order.indexOf(id);
  const rank = rankOf(v.risks).get(id);
  const predAll = expectedByType(v.base, id, v.mult, state.block, typeLabel);
  const pred = predAll.filter((x, i) => i === 0 || x.v >= 0.001).slice(0, 4);
  const untilDay = state.mode === 'trial' ? trainEndDay() : undefined;
  const p = townProfile(history.rows, id, { start: history.start, types: meta.types.length, untilDay });
  const end = untilDay == null ? history.end : shownTrial().trainEnd;
  return `<h4>${no >= 0 ? `${no + 1}. ` : ''}${esc(t.name)}</h4>
    <p class="meta">${esc(t.city)}・見込み ${formatExpected(v.risks.get(id) ?? 0)}（${v.risks.size}か所中 ${rank}位）</p>
    <h5>${BLOCK_SHORT[state.block]}の罪種ごとの見込み${TAG.pred}</h5>
    ${pred.length ? bdList(pred.map((x) => ({ label: x.label, n: x.v, text: formatExpected(x.v) })), 'pred') : '<p class="empty">見込みはありません。</p>'}
    ${predAll.length > pred.length ? `<p class="meta">ほかの${predAll.length - pred.length}罪種は 0.001件未満です。</p>` : ''}
    <h5>過去の被害 ${fmt.format(p.total)}件${TAG.fact}</h5>
    <p class="meta">${history.start.slice(0, 4)}/1/1〜${end.replaceAll('-', '/')}・全部の時間帯</p>
    ${factList(p.byType)}`;
}

/** 赤い点：その町丁目で、いま地図に出している被害の罪種ごとの件数（実績） */
function popupIncidents(id: number): string {
  const t = townsById.get(id)!;
  const list = (lastView?.incidents ?? []).filter((x) => x.t === id).map((x) => ({ type: typeKeys.indexOf(x.type!) }));
  const when = state.mode === 'history'
    ? (state.hist.focusDay != null ? `${dateOf(history.start, state.hist.focusDay).replaceAll('-', '/')} の被害` : '被害')
    : `${dateLabel(state.trialDate)} ${BLOCKS[state.block]}の被害`;
  return `<h4>${esc(t.name)}</h4>
    <p class="meta">${esc(t.city)}・位置は町丁目の代表点</p>
    <h5>${when} ${list.length}件${TAG.fact}</h5>
    ${factList(typeCounts(list))}`;
}

/** 過去の被害の円：左の条件で絞った被害の、罪種ごとの件数（実績） */
function popupHistory(id: number): string {
  const t = townsById.get(id)!;
  const list = lastHistRows.filter((r) => r[1] === id).map((r) => ({ type: r[4] }));
  return `<h4>${esc(t.name)}</h4>
    <p class="meta">${esc(t.city)}・${esc(lastHistSentence)}</p>
    <h5>被害 ${fmt.format(list.length)}件${TAG.fact}</h5>
    ${factList(typeCounts(list))}`;
}

function placePopup(): void {
  if (!map || !popupAt || popupEl.hidden) return;
  const rect = map.getCanvas().getBoundingClientRect();
  const p = map.project(popupAt);
  const x = rect.left + p.x, y = rect.top + p.y;
  const off = x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
  popupEl.style.visibility = off ? 'hidden' : 'visible';
  const below = y - popupEl.offsetHeight - 20 < 0;
  popupEl.classList.toggle('below', below);
  popupEl.style.left = `${Math.min(Math.max(x, 150), window.innerWidth - 150)}px`;
  popupEl.style.top = `${y}px`;
}
function openPopup(at: LngLat, html: string): void {
  popupAt = at;
  popupEl.innerHTML = `<button type="button" class="close" aria-label="閉じる">×</button>${html}`;
  popupEl.hidden = false;
  hideTip();
  placePopup();
}
function closePopup(): void {
  popupEl.hidden = true;
  popupAt = null;
}
popupEl.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('.close')) closePopup(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopup(); });

// ---------- 地図 ----------
let map: MachMap | null = null;
let dark = false;
let layersReady = false;

function setNight(night: boolean): void {
  document.body.classList.toggle('dark', night);
  if (night === dark) return;
  dark = night;
  if (map) {
    layersReady = false;
    map.setStyle(styleUrl(state.basemap, dark));
  }
}

function pushMap(): void {
  if (!map || !layersReady || !lastView) return;
  const v = lastView;
  const maxR = Math.max(...v.ids.map((id) => v.risks.get(id) ?? 0), 1e-9);
  const pt = (id: number): LngLat => [townsById.get(id)!.lng, townsById.get(id)!.lat];
  const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });
  const rank = rankOf(v.risks);
  const hist = v.history ?? [];
  const hits = hitSpotIds(v.order, v.incidents);
  const maxH = Math.max(hist[0]?.n ?? 1, 1);
  pushPatrolData(map, {
    history: fc(
      hist.map((t) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: pt(t.town) },
        properties: { id: t.town, r: 4 + 26 * Math.sqrt(t.n / maxH), v: Math.sqrt(t.n / maxH), tip: `${townsById.get(t.town)!.name}：${t.n}件（実績・位置は町丁目の代表点）` },
      })),
    ),
    columns: fc(
      v.ids
        .filter((id) => v.risks.has(id))
        .map((id) => {
          const r = v.risks.get(id)! / maxR;
          return {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [columnPolygon(pt(id), 90, 10)] },
            properties: { id, r, h: 20 + r * 700, kind: 'column', tip: `${townsById.get(id)!.name}：見込み ${formatExpected(v.risks.get(id)!)}（予測）・${v.risks.size}か所中 ${rank.get(id)}位` },
          };
        }),
    ),
    route: { type: 'Feature', geometry: { type: 'LineString', coordinates: v.order.map(pt) }, properties: {} },
    spots: fc(
      v.order.map((id, i) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: pt(id) },
        properties: { id, no: i + 1, tip: `${i + 1}. ${townsById.get(id)!.name}（見込み ${formatExpected(v.risks.get(id)!)}・${mainType(v.base, id, v.mult, state.block)}）` },
      })),
    ),
    spotHits: fc(
      v.order.filter((id) => hits.has(id)).map((id) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: pt(id) }, properties: { id } })),
    ),
    highlight: fc(
      (v.highlight ?? []).map((t) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: pt(t.town) },
        properties: { id: t.town, rank: t.rank, r: 4 + 26 * Math.sqrt(t.n / maxH), tip: `${t.rank}位 ${townsById.get(t.town)!.name}：${t.n}件（実績・位置は町丁目の代表点）` },
      })),
    ),
    userSpots: fc(
      (v.spots ?? []).filter((s) => townsById.has(s.town)).map((s) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: pt(s.town) },
        properties: { id: s.town, action: (v.spotPlan?.conflicts.includes(s.town) ? 'visit' : s.action), tip: `${s.name}（登録した予定・${s.action === 'visit' ? '必ず回る' : '避ける'}）：${townsById.get(s.town)!.name}` },
      })),
    ),
    incidents: fc(
      v.incidents.map((x) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: pt(x.t) },
        properties: { id: x.t, tip: `${typeLabel[x.type!]}（実績）：${townsById.get(x.t)!.name}` },
      })),
    ),
  });
}

function fitCity(): void {
  if (!map) return;
  // 県全体のときは、被害の大半がある沖縄本島に合わせる（離島へは地図を動かして見る）
  const ids = state.mode === 'history'
    ? (lastView?.history ?? []).map((t) => t.town).filter((id) => state.hist.city || meta.cityRegion[townsById.get(id)!.city] === 'hontou')
    : cityTownIds();
  const pts = ids.map((id): LngLat => [townsById.get(id)!.lng, townsById.get(id)!.lat]);
  if (!pts.length) return;
  const compact = window.matchMedia('(max-width: 1023px)').matches;
  map.fitBounds(boundsOf(pts), { padding: compact ? { top: 140, bottom: 90, left: 24, right: 24 } : { top: 80, bottom: 60, left: 340, right: 400 }, pitch: 50, bearing: -15, duration: 600 });
}

const tip = $('tooltip');
function showTip(x: number, y: number, html: string): void {
  tip.innerHTML = html;
  tip.hidden = false;
  tip.style.left = `${Math.min(x + 12, window.innerWidth - 250)}px`;
  tip.style.top = `${y + 12}px`;
}
function hideTip(): void { tip.hidden = true; }

function renderBasemapNav(): void {
  $('basemap').innerHTML = BASEMAPS.map((b) => `<button type="button" data-kind="${b.kind}" aria-pressed="${b.kind === state.basemap}">${b.name}</button>`).join('');
}
$('basemap').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('[data-kind]') as HTMLElement | null;
  if (!b || b.dataset.kind === state.basemap) return;
  state.basemap = b.dataset.kind as BasemapKind;
  try { localStorage.setItem('patrol:basemap', state.basemap); } catch { /* 保存できなくても切りかえは効く */ }
  renderBasemapNav();
  if (map) {
    layersReady = false;
    map.setStyle(styleUrl(state.basemap, dark));
  }
});

function setTab(tab: string): void {
  document.body.dataset.tab = tab;
  map?.resize();
}
document.querySelector('.tabbar')!.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('[data-tab]') as HTMLElement | null;
  if (b) setTab(b.dataset.tab!);
});

// ---------- WebMCP（AI エージェントに渡すツール） ----------
const TMAX_OPTIONS = Array.from({ length: 26 }, (_, i) => 10 + i);
const cityNames = () => cities.map(([c]) => c);
const round = (v: number, d = 2) => Number(v.toFixed(d));
const spotOf = (id: number, i: number, risks: Map<number, number>, base: Base, mult: Multipliers) => {
  const t = townsById.get(id)!;
  return { order: i + 1, town: t.name, city: t.city, expected_incidents: round(risks.get(id) ?? 0, 3), main_type: mainType(base, id, mult, state.block), lng: round(t.lng, 5), lat: round(t.lat, 5) };
};
const LOCATION_NOTE = '巡回先の位置（lng・lat）は町丁目の代表点です。';

const toolOptions: WebMcpTool = {
  name: 'get_patrol_options',
  description: '沖縄県の犯罪予測パトロールデモで選べる条件を返します（巡回の提案で選べる地域・時間帯・天気・最高気温・か所数、過去データで試せる月、過去の被害の期間と絞り込みの条件）。ほかのツールを呼ぶ前に使ってください。',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true },
  execute: async () => ({
    current_screen: { plan: '今日の提案', trial: '過去データで試す', history: '過去の被害' }[state.mode],
    plan: {
      cities: cityNames(),
      time_blocks: BLOCKS,
      weathers: WEATHERS.map((w) => w.name),
      max_temp_c: { min: TMAX_OPTIONS[0], max: TMAX_OPTIONS.at(-1) },
      spots: K_OPTIONS,
      current: { city: state.city, date: state.planDate, time_block: BLOCKS[state.mode === 'plan' ? state.block : state.planBlock], weather: WEATHERS.find((w) => w.key === state.weather)!.name, max_temp_c: state.tmax, spots: state.k },
    },
    trial: { months: backtestMonths.months.map((m) => ({ month: m.month, trained_until: m.trainEnd })) },
    history: {
      period: { from: history.start, to: history.end },
      cities: ['沖縄県全体', ...history.cities],
      filters: filterChoices(filterContext()),
    },
    major_crimes: { year: 2024, note: 'get_major_crimes で、市町村別の重要犯罪の年間件数（県警の統計書）を返します。' },
  }),
};

const toolPlan: WebMcpTool = {
  name: 'make_patrol_plan',
  description: '地域・日付・時間帯・天気・最高気温・か所数から、巡回先と回る順番を出し、画面の「今日の提案」もその条件に切り替えます。見込み件数は過去の被害から計算した予測で、実際に起きた件数ではありません。省いた条件は画面でいま選ばれている値を使います。',
  inputSchema: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '地域（例：那覇市）。get_patrol_options の plan.cities から選ぶ' },
      date: { type: 'string', description: '日付（YYYY-MM-DD）' },
      time_block: { type: 'string', enum: [...BLOCK_KEYS], description: '時間帯：深夜（0〜6時）・午前（6〜12時）・午後（12〜18時）・夜（18〜24時）' },
      weather: { type: 'string', enum: WEATHERS.map((w) => w.name), description: 'その日の天気' },
      max_temp_c: { type: 'integer', minimum: TMAX_OPTIONS[0], maximum: TMAX_OPTIONS.at(-1), description: 'その日の最高気温（℃）' },
      spots: { type: 'integer', enum: K_OPTIONS, description: '巡回するか所数' },
    },
  },
  execute: async (input) => {
    const city = parseCity(input.city, cityNames(), state.city);
    const date = parseDate(input.date, state.planDate);
    const block = parseBlock(input.time_block, state.mode === 'plan' ? state.block : state.planBlock);
    const weather = parseWeather(input.weather, state.weather);
    const tmax = parseOption(input.max_temp_c, TMAX_OPTIONS, '最高気温', state.tmax);
    const k = parseOption(input.spots, K_OPTIONS, 'か所数', state.k);
    setMode('plan');
    Object.assign(state, { city, planDate: date, block, weather, tmax, k, focusTown: null, trialPinned: false });
    render();
    fitCity();
    const v = lastView!;
    const all = [...v.risks.values()].reduce((a, b) => a + b, 0);
    const covered = v.order.reduce((a, id) => a + (v.risks.get(id) ?? 0), 0);
    return {
      screen: '今日の提案',
      conditions: { city, date, time_block: BLOCKS[block], weather: WEATHERS.find((w) => w.key === weather)!.name, max_temp_c: tmax, spots: k },
      predicted: {
        data_kind: DATA_KIND.predicted,
        unit: 'この時間帯の見込み件数',
        expected_incidents_at_spots: round(covered),
        expected_incidents_in_city: round(all),
        share_percent: all ? Math.round((covered / all) * 100) : 0,
        route: v.order.map((id, i) => ({ ...spotOf(id, i, v.risks, v.base, v.mult), chosen_by: v.spotPlan?.forced.includes(id) ? '登録（必ず回る）' : '予測（見込みの上位）' })),
        how_chosen: '見込みの高い町丁目から始め、近い順につないでいます。登録で必ず回る町丁目は、見込みに関係なく入れています。',
      },
      user_spots: spotsReport(v.spots ?? [], v.spotPlan),
      calculated: {
        data_kind: DATA_KIND.calculated,
        straight_distance_km: round(totalDistanceKm(v.order, townsById), 1),
        moon_illumination_percent: Math.round(moonIllumination(date) * 100),
      },
      notes: [LOCATION_NOTE],
    };
  },
};

const toolTrial: WebMcpTool = {
  name: 'check_with_past_data',
  description: '巡回の提案と同じ選び方を過去のデータで試し、画面の「過去データで試す」もその条件に切り替えます。選んだ月の前の月末までのデータだけで巡回先を選び（予測）、その月に実際に起きた被害（実績）と比べます。6か月の成績（巡回先で起きていた被害の件数と、過去の多発地点を毎回まわった場合の件数）も返します。',
  inputSchema: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '地域（例：那覇市）' },
      month: { type: 'string', description: '試す月（YYYY-MM）。get_patrol_options の trial.months から選ぶ' },
      spots: { type: 'integer', enum: K_OPTIONS, description: '巡回するか所数' },
      date: { type: 'string', description: '見る日（YYYY-MM-DD）。time_block と一緒に指定する。被害のあった日・時間帯だけ選べる。省くと最初の被害のあった時間帯' },
      time_block: { type: 'string', enum: [...BLOCK_KEYS], description: '見る時間帯' },
    },
  },
  execute: async (input) => {
    const city = parseCity(input.city, cityNames(), state.city);
    const months = backtestMonths.months.map((m) => m.month);
    const month = input.month == null || input.month === '' ? state.trialMonth : String(input.month);
    if (!months.includes(month)) throw new Error(`試す月は次から選んでください：${months.join('、')}`);
    const k = parseOption(input.spots, K_OPTIONS, 'か所数', state.k);
    const want = input.date != null && input.date !== '' ? { date: parseDate(input.date), block: parseBlock(input.time_block, state.block) } : null;
    setMode('trial');
    Object.assign(state, { city, trialMonth: month, k, focusTown: null, trialPinned: false });
    await loadTrialMonth(month);
    if (want) Object.assign(state, { trialDate: want.date, block: want.block, trialPinned: true });
    render();
    fitCity();
    const td = trialMonths.get(month)!;
    const v = lastView!;
    const chosen = new Set(v.order);
    const rows = monthScores();
    const tot = summarizeMonths(rows).total;
    const notes = [LOCATION_NOTE];
    if (want && (state.trialDate !== want.date || state.block !== want.block)) notes.push(`${want.date} ${BLOCKS[want.block]}は被害が無かったため、${state.trialDate} ${BLOCKS[state.block]}を出しています。`);
    if (isFewIncidents(rows.length ? tot.actual / rows.length : 0)) notes.push(`この地域は1か月の被害が平均${FEW_INCIDENTS}件未満のため、1件当たるかどうかで成績が大きく変わります。`);
    return {
      screen: '過去データで試す',
      conditions: { city, month, trained_until: td.trainEnd, date: state.trialDate, time_block: BLOCKS[state.block], spots: k },
      predicted: {
        data_kind: DATA_KIND.predicted,
        note: `${td.trainEnd} までのデータだけで選んだ巡回先です。`,
        unit: 'expected_incidents はこの時間帯の見込み件数',
        route: v.order.map((id, i) => spotOf(id, i, v.risks, v.base, v.mult)),
      },
      actual: {
        data_kind: DATA_KIND.actual,
        incidents_in_city: v.incidents.length,
        incidents_at_spots: v.incidents.filter((x) => chosen.has(x.t)).length,
        incidents: v.incidents.map((x) => ({ town: townsById.get(x.t)!.name, type: typeLabel[x.type!] ?? '', at_spot: chosen.has(x.t) })),
      },
      slots_with_incidents: [...lastSlots]
        .sort((a, b) => a.date.localeCompare(b.date) || a.block - b.block)
        .map((x) => ({ date: x.date, time_block: BLOCKS[x.block], incidents_in_city: x.actual, incidents_at_spots: x.model })),
      six_month_score: {
        data_kind: DATA_KIND.verified,
        unit: '件（1件＝被害に遭った1人）',
        months: rows.map((r) => ({ month: r.month, incidents_in_city: r.actual, at_suggested_spots: r.model, at_fixed_hotspots: r.fixed })),
        total: { incidents_in_city: tot.actual, at_suggested_spots: tot.model, at_fixed_hotspots: tot.fixed },
        comparison: `過去の多発地点を毎回まわるのと比べて ${compareWithFixed(tot.model, tot.fixed)}`,
      },
      notes,
    };
  },
};

/** 過去の被害の画面を、ツールに渡された地域と条件に切り替える */
function showHistory(input: Record<string, unknown>, hlTop: number): { city: string; f: Filters } {
  const raw = input.city == null ? '' : String(input.city).trim();
  const city = raw === '' || raw === '沖縄県全体' || raw === '県全体' ? '' : parseCity(raw, history.cities);
  const f = filtersFromLabels(input.filters, filterContext());
  setMode('history');
  Object.assign(state.hist, { city, f, focusDay: null, hlTop });
  state.focusTown = null;
  render();
  return { city, f };
}
const HISTORY_INPUT = {
  city: { type: 'string', description: '地域（例：那覇市）。沖縄県全体なら「沖縄県全体」か省く' },
  filters: {
    type: 'object',
    description: '絞る条件。{ 項目: [選択肢の名前, …] }。同じ項目の中は「または」、項目どうしは「かつ」。例：2025年9月の自転車盗なら { "year": ["2025年"], "month": ["9月"], "type": ["自転車盗"] }',
    properties: Object.fromEntries(FILTER_DIMS.map((d) => [d.key, { type: 'array', items: { type: 'string' }, description: d.name }])),
  },
};

const toolHighlight: WebMcpTool = {
  name: 'highlight_places',
  description: `「この月に〇〇の被害が多かった場所は？」に答えます。${history.start}〜${history.end}に実際に起きた被害（実績）を地域と条件で絞り、被害の多かった町丁目を上から選んで、地図で強調し、そこへ地図を動かします。画面は「過去の被害」に切り替わります。予測は入っていません。`,
  inputSchema: {
    type: 'object',
    properties: {
      ...HISTORY_INPUT,
      top: { type: 'integer', enum: HL_OPTIONS, description: '強調する町丁目の数（省くと5）' },
    },
  },
  execute: async (input) => {
    const top = parseOption(input.top, HL_OPTIONS, '強調する数', 5);
    const { city, f } = showHistory(input, top);
    const hl = lastView?.highlight ?? [];
    fitTowns(hl.map((t) => t.town));
    const tied = highlightTowns(townCounts(lastHistRows), top).tiedOut;
    return {
      screen: '過去の被害（地図で強調）',
      conditions: { city: city || '沖縄県全体', filters: describeFilters(f, filterContext(), city || '沖縄県全体') },
      actual: {
        data_kind: DATA_KIND.actual,
        incidents: lastHistRows.length,
        highlighted: hl.map((t) => ({ rank: t.rank, town: townsById.get(t.town)!.name, city: townsById.get(t.town)!.city, incidents: t.n, lng: round(townsById.get(t.town)!.lng, 5), lat: round(townsById.get(t.town)!.lat, 5) })),
        tied_but_not_shown: tied,
        incidents_without_town: lastHistRows.filter((r) => r[1] < 0).length,
      },
      notes: ['位置（lng・lat）は町丁目の代表点で、被害の起きた地点そのものではありません。', ...(hl.length ? [] : ['この条件の被害はありません。'])],
    };
  },
};

const toolHistory: WebMcpTool = {
  name: 'get_past_incidents',
  description: `${history.start}〜${history.end}に実際に起きた被害（警察が公開した記録）を、地域と条件で絞って数え、画面の「過去の被害」もその条件に切り替えます。予測は入っていません。条件の項目と選択肢の名前は get_patrol_options の history.filters にあります。`,
  inputSchema: { type: 'object', properties: HISTORY_INPUT },
  execute: async (input) => {
    const { city, f } = showHistory(input, 0);
    fitCity();
    const rows = lastHistRows;
    const count = (key: (r: HistoryRow) => string) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
      return Object.fromEntries([...m].sort((a, b) => b[1] - a[1]));
    };
    const tc = townCounts(rows);
    return {
      screen: '過去の被害',
      conditions: { city: city || '沖縄県全体', filters: describeFilters(f, filterContext(), city || '沖縄県全体') },
      actual: {
        data_kind: DATA_KIND.actual,
        period: { from: history.start, to: history.end },
        incidents: rows.length,
        steps: funnel(cityRows(), filterContext(), f).map((s) => ({ condition: s.label, incidents: s.n })),
        by_year: count((r) => dateOf(history.start, r[2]).slice(0, 4)),
        by_time_block: count((r) => (r[3] < 0 ? '時刻不明' : BLOCK_NAMES[Math.floor(r[3] / 6)]!)),
        by_type: count((r) => meta.types[r[4]]?.label ?? '不明'),
        top_towns: tc.filter((x) => x.town >= 0).slice(0, 10).map((x) => ({ town: townsById.get(x.town)?.name ?? '', city: townsById.get(x.town)?.city ?? '', incidents: x.n })),
        incidents_without_town: rows.filter((r) => r[1] < 0).length,
      },
      notes: ['町丁目は、記録の住所の町丁目です。町丁目の分からない被害は incidents_without_town に数えています。'],
    };
  },
};

const toolMajor: WebMcpTool = {
  name: 'get_major_crimes',
  description: '沖縄県の市町村別の重要犯罪（殺人・強盗・放火・不同意性交等・略取誘拐・人身売買・不同意わいせつ）の年間の認知件数（2024年、沖縄県警察の統計書）を返します。地図や予測とは別の、年間の実績です。画面は切り替えません。',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string', description: '市町村（例：那覇市）。省くと県全体と上位10の市町村' } },
  },
  annotations: { readOnlyHint: true },
  execute: async (input) => {
    const d = await loadMajorCrimes();
    const names = d.cities.map((c) => c.city);
    const city = input.city == null || input.city === '' ? null : parseCity(input.city, names);
    const byType = (counts: number[]) => Object.fromEntries(d.types.map((t, i) => [t, counts[i] ?? 0]));
    const t = majorTotals(d);
    const one = city ? majorOf(d, city) : null;
    return {
      actual: {
        data_kind: DATA_KIND.actual,
        year: d.year,
        measure: d.measure,
        okinawa: { by_type: byType(t.byType), total: t.total },
        ...(one ? { city: { city: one.city, by_type: byType(one.counts), total: one.total, rank_in_okinawa: one.rank } } : {}),
        top_cities: majorRanking(d).filter((r) => r.rank != null).slice(0, 10).map((r) => ({ city: r.city, total: r.total, rank: r.rank })),
      },
      source: d.source,
      notes: ['市町村ごとの年間の件数で、場所（緯度経度）や日時は含みません。'],
    };
  },
};

function spotJson(x: UserSpot) {
  return { id: x.id, name: x.name, city: x.city, town: townsById.get(x.town)?.name ?? '', date: x.date, time_block: x.block === null ? '終日' : BLOCKS[x.block], action: x.action === 'visit' ? '必ず回る' : '避ける' };
}
function spotsReport(active: UserSpot[], sp: SpotPlan | undefined) {
  const avoided = new Map((sp?.avoided ?? []).map((a) => [a.town, a.wouldPick]));
  return {
    data_kind: DATA_KIND.user,
    applied: active.map((x) => ({
      ...spotJson(x),
      effect: sp?.conflicts.includes(x.town) ? '避けると必ず回るの両方があり、必ず回るを使った'
        : x.action === 'visit' ? '巡回先に入れた'
          : avoided.get(x.town) ? '巡回先から外し、次に見込みの高い町丁目で埋めた' : 'もともと巡回先に入っていない',
    })),
    note: '見込み件数は、登録した予定を考えに入れていません。',
  };
}
const ACTION_NAMES: Record<string, UserSpot['action']> = { 避ける: 'avoid', avoid: 'avoid', 必ず回る: 'visit', visit: 'visit' };

const toolAddSpot: WebMcpTool = {
  name: 'add_spot',
  description: 'イベントなどの予定（スポット）を登録します。巡回の提案で、その日・時間帯に、その町丁目を「避ける」（混雑するため巡回先から外す）か「必ず回る」（巡回先に必ず入れる）に使います。登録はこのブラウザの中にだけ保存します。登録したあと make_patrol_plan を同じ地域・日付・時間帯で呼ぶと、反映した巡回先が出ます。',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '予定の名前（例：夏祭り）' },
      city: { type: 'string', description: '地域（例：那覇市）。get_patrol_options の plan.cities から選ぶ' },
      town: { type: 'string', description: '町丁目の名前（例：牧志１丁目）。当てはまる町丁目がいくつもあれば、候補を返して断る' },
      date: { type: 'string', description: '日付（YYYY-MM-DD）' },
      time_block: { type: 'string', enum: ['終日', ...BLOCK_KEYS], description: '時間帯。省くと終日' },
      action: { type: 'string', enum: ['避ける', '必ず回る'], description: '巡回での扱い' },
    },
    required: ['name', 'town', 'date', 'action'],
  },
  execute: async (input) => {
    const name = String(input.name ?? '').trim();
    if (!name) throw new Error('予定の名前を指定してください。');
    const city = parseCity(input.city, cityNames(), state.city);
    const town = findTown(String(input.town ?? ''), towns, city);
    const date = parseDate(input.date);
    const block = input.time_block == null || input.time_block === '' || input.time_block === '終日' ? null : parseBlock(input.time_block);
    const action = ACTION_NAMES[String(input.action ?? '')];
    if (!action) throw new Error('巡回での扱いは「避ける」か「必ず回る」を選んでください。');
    const spot = addSpot({ name: name.slice(0, 40), city, town: town.id, date, block, action });
    if (state.mode !== 'plan') setMode('plan');
    if (state.city !== city) { state.city = city; fitCity(); }
    render();
    return { data_kind: DATA_KIND.user, added: spotJson(spot), next: 'make_patrol_plan を同じ地域・日付・時間帯で呼ぶと、反映した巡回先が出ます。' };
  },
};

const toolListSpots: WebMcpTool = {
  name: 'list_spots',
  description: '登録したスポット（イベントなどの予定）の一覧を返します。',
  inputSchema: { type: 'object', properties: { city: { type: 'string', description: '地域で絞る。省くとすべて' } } },
  annotations: { readOnlyHint: true },
  execute: async (input) => {
    const city = input.city == null || input.city === '' ? null : parseCity(input.city, cityNames());
    return { data_kind: DATA_KIND.user, spots: state.spots.filter((x) => !city || x.city === city).map(spotJson) };
  },
};

const toolRemoveSpot: WebMcpTool = {
  name: 'remove_spot',
  description: '登録したスポットを、list_spots の id で削除します。',
  inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'スポットの id' } }, required: ['id'] },
  execute: async (input) => {
    const id = String(input.id ?? '');
    const hit = state.spots.find((x) => x.id === id);
    if (!hit || !removeSpot(id)) throw new Error('その id のスポットはありません。list_spots で確かめてください。');
    render();
    return { removed: spotJson(hit) };
  },
};

const statsSource = (src: { name: string; url: string; pdf?: string; pages: string }) => ({ name: src.name, url: src.url, pdf: src.pdf, pages: src.pages });

const toolCrimeStats: WebMcpTool = {
  name: 'get_crime_stats',
  description: '沖縄県警察の犯罪統計書（2024年）から、刑法犯の罪種別・市町村別の年間の認知件数（実績）を返します。市町村を指定すると、その市町村のすべての罪種の件数と県内順位を返します。罪種を指定すると、その罪種の多い市町村の順位を返します。地図や予測とは別の、年間の実績です。画面は切り替えません。',
  inputSchema: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '市町村（例：那覇市）。省くと沖縄県全体' },
      type: { type: 'string', description: '罪種（例：窃盗犯、侵入盗、暴行、詐欺）。省くと刑法犯総数' },
    },
  },
  annotations: { readOnlyHint: true },
  execute: async (input) => {
    const d = await penalData.load();
    const type = findStatType(d, input.type);
    const city = input.city == null || input.city === '' ? null : parseCity(input.city, d.cities.map((c) => c.city));
    const one = city ? cityStats(d, city) : null;
    const ranking = rankCities(d, type.key);
    return {
      actual: {
        data_kind: DATA_KIND.actual,
        year: d.year,
        measure: d.measure,
        type: type.label,
        okinawa_total: d.total.counts[d.types.indexOf(type)] ?? 0,
        ...(one ? { city: { city: one.city, counts: one.counts, rank_by_total_in_okinawa: one.rank, rank_by_type: ranking.find((r) => r.city === one.city)?.rank ?? null } } : {}),
        top_cities: ranking.slice(0, 10),
        types: d.types.map((t) => t.label),
      },
      source: statsSource(d.source),
      notes: ['市町村ごとの年間の件数で、日付や地点は含みません。「不明」は起きた市町村が分からないものです。'],
    };
  },
};

const toolKobanStats: WebMcpTool = {
  name: 'get_koban_stats',
  description: '沖縄県警察の犯罪統計書（2024年）から、警察署ごとの交番・駐在所別の刑法犯の年間の認知件数（実績）を返します。交番・駐在所の位置は統計書に無いため返しません。画面は切り替えません。',
  inputSchema: {
    type: 'object',
    properties: {
      station: { type: 'string', description: '警察署（例：那覇警察署、沖縄）。省くと警察署の一覧と署ごとの件数' },
      type: { type: 'string', description: '罪種（例：窃盗犯、侵入盗）。省くと刑法犯総数' },
    },
  },
  annotations: { readOnlyHint: true },
  execute: async (input) => {
    const d = await kobanData.load();
    const type = findStatType(d, input.type);
    const i = d.types.indexOf(type);
    const base = { data_kind: DATA_KIND.actual, year: d.year, measure: d.measure, type: type.label };
    if (input.station == null || input.station === '') {
      return { actual: { ...base, stations: d.stations.map((s) => ({ station: s.station, incidents: s.total[i] ?? 0 })) }, source: statsSource(d.source) };
    }
    const k = kobanStats(d, String(input.station), type.key);
    return {
      actual: { ...base, station: k.station, incidents: k.total, koban: k.koban.map((x) => ({ name: x.name, incidents: x.n })) },
      source: statsSource(d.source),
      notes: ['「不明」は、ほかの署の管内で起きたものや、起きた場所が分からないものです。'],
    };
  },
};

const toolSearchBook: WebMcpTool = {
  name: 'search_crime_stats_book',
  description: '沖縄県警察の犯罪統計書（令和６年＝2024年の統計）の本文を言葉で探し、当てはまるページの番号・見出し・前後の文と、PDF のページへのリンクを返します。空白で区切った言葉は、すべて含むページを返します。本文の文字をそのまま返すため、表の数字は列がずれて見えることがあります。数字は元の PDF で確かめてください。',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '探す言葉（例：ひったくり、侵入盗 那覇）' },
      limit: { type: 'integer', minimum: 1, maximum: 20, description: '返すページの数（省くと5）' },
    },
    required: ['query'],
  },
  annotations: { readOnlyHint: true },
  execute: async (input) => {
    const d = await bookData.load();
    const limit = Math.min(20, Math.max(1, Number(input.limit) || 5));
    const r = searchBook(d, String(input.query ?? ''), limit);
    return {
      data_kind: '統計書の本文（県警が公開した PDF の文字をそのまま取り出したもの）',
      query: input.query,
      pages_found: r.total,
      hits: r.hits.map((x) => ({ ...x, link: `${d.source.pdf ?? d.source.url}#page=${x.pdf_page}` })),
      source: statsSource(d.source),
      notes: ['page は統計書に印刷されたページ番号（読めなかったページは null）、pdf_page は PDF の何枚目かです。'],
    };
  },
};

const toolTheftMethods: WebMcpTool = {
  name: 'get_theft_methods',
  description: '沖縄県警察の犯罪統計書（2024年）から、窃盗の手口別（空き巣・自転車盗・車上ねらい・ひったくり・万引きなど 49 の手口）・交番・駐在所別の年間の認知件数（実績）を返します。手口だけを指定すると、その手口の多い交番・駐在所を県内で並べます。警察署も指定すると、その署の交番・駐在所を並べます。交番・駐在所の名前を指定すると、そこのすべての手口の件数を返します。件数が null のものは、その警察署の表にその手口の列が無いもので、0件ではありません。交番・駐在所の位置は返しません。画面は切り替えません。',
  inputSchema: {
    type: 'object',
    properties: {
      method: { type: 'string', description: '手口（例：ひったくり、自転車盗、空き巣、非侵入盗の総数）。「自転車盗」のように施錠あり・なしに分かれた手口は足して返す' },
      station: { type: 'string', description: '警察署（例：那覇警察署、沖縄）' },
      koban: { type: 'string', description: '交番・駐在所の名前（例：県庁前、泡瀬）' },
      limit: { type: 'integer', minimum: 1, maximum: 30, description: '県内で並べるときの数（省くと10）' },
    },
  },
  annotations: { readOnlyHint: true },
  execute: async (input) => {
    const d = await theftData.load();
    const base = { data_kind: DATA_KIND.actual, year: d.year, measure: d.measure };
    const notes = ['null は、その警察署の表にその手口の列が無いもので、0件ではありません。', '「不明」は、ほかの署の管内で起きたものや、起きた場所が分からないものです。'];
    if (input.koban != null && input.koban !== '') {
      const hits = kobanMethods(d, String(input.koban));
      if (!hits.length) throw new Error('その名前の交番・駐在所はありません。get_koban_stats で警察署ごとの交番・駐在所の名前を確かめてください。');
      return { actual: { ...base, koban: hits }, source: statsSource(d.source), notes };
    }
    if (input.method == null || input.method === '') throw new Error('method（手口）か koban（交番・駐在所の名前）を指定してください。');
    const ms = findMethods(d, input.method);
    const method = ms.map(methodName).join('＋');
    if (input.station != null && input.station !== '') {
      const r = theftByKoban(d, String(input.station), ms);
      return { actual: { ...base, method, station: r.station, incidents: r.total, koban: r.koban.map((k) => ({ name: k.name, incidents: k.n })) }, source: statsSource(d.source), notes };
    }
    const limit = Math.min(30, Math.max(1, Number(input.limit) || 10));
    const sumSt = (st: TheftMethods['stations'][number]) => {
      const vs = ms.map((m) => st.total[d.methods.indexOf(m)] ?? null);
      return vs.some((v) => v === null) ? null : vs.reduce<number>((a, v) => a + (v ?? 0), 0);
    };
    return {
      actual: {
        ...base,
        method,
        top_koban: topKoban(d, ms, limit).map((k) => ({ station: k.station, koban: k.name, incidents: k.n })),
        stations: d.stations.map((st) => ({ station: st.station, incidents: sumSt(st) })),
      },
      source: statsSource(d.source),
      notes,
    };
  },
};

const PATROL_TOOLS = [toolOptions, toolPlan, toolTrial, toolHistory, toolHighlight, toolMajor, toolCrimeStats, toolKobanStats, toolTheftMethods, toolSearchBook, toolAddSpot, toolListSpots, toolRemoveSpot];

// ---------- はじめ ----------
renderViews();
$('data-source').className = `source ${dataSource.kind}`;
$('data-source').textContent = dataSource.kind === 'geonicdb'
  ? `実データ：GeonicDB から読み込み（犯罪 ${fmt.format(dataSource.crime)}件・天気 ${fmt.format(dataSource.weather)}件）`
  : '実データ：控えのファイル（GeonicDB から読めませんでした）';
// 左右のパネルを、題のカードの実際の高さのすぐ下から始める
const titleCard = document.querySelector('.card.title') as HTMLElement;
new ResizeObserver(() => document.body.style.setProperty('--title-h', `${titleCard.offsetHeight}px`)).observe(titleCard);
$('patterns').hidden = state.mode === 'history';
renderBasemapNav();
renderPatterns();
renderAbout();
render();
const modelContext = modelContextOf(document as { modelContext?: unknown }, navigator as { modelContext?: unknown });
if (modelContext) void registerTools(modelContext, PATROL_TOOLS);

try {
  const key = (import.meta.env.VITE_GEOLONIA_API_KEY as string | undefined) || 'YOUR-API-KEY';
  const lib = await loadMachGl();
  map = createMap(lib, $('map'), key, styleUrl(state.basemap, dark));
  if (import.meta.env.DEV) (window as { __map?: MachMap }).__map = map;
  map.on('style.load', () => {
    if (!map) return;
    addPatrolLayers(map, { dark, photo: state.basemap === 'photo' });
    layersReady = true;
    pushMap();
  });
  map.once('load', () => fitCity());
  map.on('click', (ev: MapMouseEvent) => {
    if (!map || !layersReady || !lastView) return;
    const f = map.queryRenderedFeatures([ev.point.x, ev.point.y], { layers: ['incidents', 'spots', 'columns', 'history'] })[0];
    const id = Number(f?.properties.id);
    const t = townsById.get(id);
    if (!f || !t) { closePopup(); return; }
    const layer = f.layer?.id;
    if ((layer === 'spots' || layer === 'columns') && state.mode !== 'history' && lastView.order.includes(id) && state.focusTown !== id) selectTown(id, false);
    const html = layer === 'incidents' ? popupIncidents(id) : layer === 'history' ? popupHistory(id) : popupTown(id);
    openPopup([t.lng, t.lat], html);
  });
  map.on('move', placePopup);
  map.on('mousemove', (ev: MapMouseEvent) => {
    if (!map || !layersReady) return;
    const f = map.queryRenderedFeatures([ev.point.x, ev.point.y], { layers: ['spots', 'incidents', 'history', 'columns'] })[0];
    const rect = map.getCanvas().getBoundingClientRect();
    map.getCanvas().style.cursor = f ? 'pointer' : '';
    if (f?.properties.tip && popupEl.hidden) showTip(rect.left + ev.point.x, rect.top + ev.point.y, esc(String(f.properties.tip)));
    else hideTip();
  });
} catch (err) {
  $('map-error').hidden = false;
  $('map-error').textContent = `地図を表示できませんでした：${(err as Error).message}`;
}
