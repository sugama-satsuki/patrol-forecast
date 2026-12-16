/**
 * WebMCP：ブラウザの中の AI エージェントに、このページの機能をツールとして渡す。
 * 対応していないブラウザでは何も登録しない。
 */
import { emptyFilters, FILTER_DIMS, type FilterContext, type FilterKey, type Filters } from './filter';

export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; untrustedContentHint?: boolean; consequentialHint?: boolean };
  execute: (input: Record<string, unknown>) => Promise<unknown>;
}

export interface ModelContextLike {
  registerTool: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => unknown;
  unregisterTool?: (name: string) => unknown;
}

/** 結果の値の確かさ。予測と実績と計算を、同じ項目に混ぜない */
export const DATA_KIND = {
  predicted: '予測（過去の被害から計算した見込み。実際に起きた件数ではない）',
  actual: '実績（警察が公開した、実際に起きた被害の記録）',
  calculated: '計算（地図の上の直線距離など。道に沿った距離ではない）',
  user: '登録（利用者が登録した予定。予測でも実績でもない）',
  verified: '検証（予測で選んだ巡回先で、実際に起きた被害を数えた。件数は実績）',
} as const;

const hasRegister = (x: unknown): x is ModelContextLike =>
  typeof x === 'object' && x !== null && typeof (x as ModelContextLike).registerTool === 'function';

/** document.modelContext を使い、無ければ古い navigator.modelContext を使う */
export function modelContextOf(doc: { modelContext?: unknown }, nav: { modelContext?: unknown }): ModelContextLike | null {
  if (hasRegister(doc.modelContext)) return doc.modelContext;
  if (hasRegister(nav.modelContext)) return nav.modelContext;
  return null;
}

/** ツールを1つずつ登録する。失敗したツールは飛ばし、名前と理由を返す */
export async function registerTools(mc: ModelContextLike, tools: WebMcpTool[]): Promise<{
  registered: string[];
  failed: Array<{ name: string; message: string }>;
  unregister: () => void;
}> {
  const controller = new AbortController();
  const registered: string[] = [];
  const failed: Array<{ name: string; message: string }> = [];
  for (const t of tools) {
    try {
      await mc.registerTool(t, { signal: controller.signal });
      registered.push(t.name);
    } catch (e) {
      failed.push({ name: t.name, message: (e as Error).message });
    }
  }
  return {
    registered,
    failed,
    unregister: () => {
      controller.abort();
      for (const name of registered) {
        try { mc.unregisterTool?.(name); } catch { /* 新しいブラウザでは合図だけで外れる */ }
      }
    },
  };
}

const list = (xs: ReadonlyArray<string | number>) => xs.join('、');

/** 時間帯：0〜3 の番号か、深夜・午前・午後・夜 */
export const BLOCK_KEYS = ['深夜', '午前', '午後', '夜'] as const;
export function parseBlock(v: unknown, fallback?: number): number {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
  } else {
    const s = String(v).trim();
    if (/^[0-3]$/.test(s)) return Number(s);
    const i = BLOCK_KEYS.findIndex((k) => s === k || s.startsWith(`${k} `) || s.startsWith(`${k}（`));
    if (i >= 0) return i;
  }
  throw new Error(`時間帯は ${list(BLOCK_KEYS)}（または 0〜3 の番号）から選んでください。`);
}

/** 地域：選べる市町村の名前。「市」「町」「村」を省いてもよい */
export function parseCity(v: unknown, cities: string[], fallback?: string): string {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
  } else {
    const s = String(v).trim();
    const hit = cities.find((c) => c === s) ?? cities.find((c) => ['市', '町', '村'].some((x) => c === s + x));
    if (hit) return hit;
  }
  throw new Error(`地域は次から選んでください：${list(cities)}`);
}

/** 日付：YYYY-MM-DD の実在する日 */
export function parseDate(v: unknown, fallback?: string): string {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
  } else {
    const s = String(v).trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
    if (d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s) return s;
  }
  throw new Error('日付は YYYY-MM-DD の形（例：2026-12-24）で、実在する日を指定してください。');
}

export const WEATHER_KEYS = [
  { key: 'dry', name: '晴れ' },
  { key: 'rain', name: '雨' },
  { key: 'heavy', name: '大雨' },
] as const;
export type WeatherKey = (typeof WEATHER_KEYS)[number]['key'];
/** 天気：晴れ・雨・大雨（dry・rain・heavy でもよい） */
export function parseWeather(v: unknown, fallback?: WeatherKey): WeatherKey {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
  } else {
    const s = String(v).trim();
    const hit = WEATHER_KEYS.find((w) => w.key === s || w.name === s);
    if (hit) return hit.key;
  }
  throw new Error(`天気は ${list(WEATHER_KEYS.map((w) => w.name))} から選んでください。`);
}

/** 決まった値の中から選ぶ数（か所数・最高気温など） */
export function parseOption(v: unknown, options: number[], name: string, fallback?: number): number {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
  } else {
    const n = Number(v);
    if (options.includes(n)) return n;
  }
  throw new Error(`${name}は ${list(options)} から選んでください。`);
}

/** 過去の被害の条件を、画面の選択肢の名前で受け取って画面の条件に直す */
export function filtersFromLabels(input: unknown, ctx: FilterContext): Filters {
  const f = emptyFilters();
  if (input === undefined || input === null) return f;
  if (typeof input !== 'object') throw new Error('条件は { 項目: [選択肢の名前, …] } の形で指定してください。');
  for (const [key, values] of Object.entries(input as Record<string, unknown>)) {
    const dim = FILTER_DIMS.find((d) => d.key === key);
    if (!dim) throw new Error(`条件の項目は次から選んでください：${list(FILTER_DIMS.map((d) => `${d.key}（${d.name}）`))}`);
    const opts = dim.options(ctx);
    const wanted = Array.isArray(values) ? values : [values];
    f[key as FilterKey] = wanted.map((w) => {
      const s = String(w).trim();
      const hit = opts.find((o) => o.label === s || o.label.startsWith(`${s}（`) || (key === 'year' && `${s}年` === o.label));
      if (!hit) throw new Error(`${dim.name}は次から選んでください：${list(opts.map((o) => o.label))}`);
      return hit.v;
    }).sort((a, b) => a - b);
  }
  return f;
}

/** 条件の項目と選択肢の名前（エージェントに見せる） */
export function filterChoices(ctx: FilterContext): Record<string, { name: string; options: string[] }> {
  return Object.fromEntries(FILTER_DIMS.map((d) => [d.key, { name: d.name, options: d.options(ctx).map((o) => o.label) }]));
}
