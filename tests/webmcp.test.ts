import { describe, expect, test, vi } from 'vitest';
import { emptyFilters, type FilterContext } from '../src/filter';
import {
  DATA_KIND,
  filtersFromLabels,
  modelContextOf,
  parseBlock,
  parseCity,
  parseDate,
  parseOption,
  parseWeather,
  registerTools,
  type ModelContextLike,
  type WebMcpTool,
} from '../src/webmcp';

const tool = (name: string): WebMcpTool => ({
  name,
  description: `${name} の説明`,
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ ok: true }),
});

describe('対応しているブラウザを見分ける', () => {
  test('document.modelContext があればそれを使う', () => {
    const mc = { registerTool: vi.fn() };
    expect(modelContextOf({ modelContext: mc }, { modelContext: { registerTool: vi.fn() } })).toBe(mc);
  });
  test('古いブラウザの navigator.modelContext にも対応する', () => {
    const mc = { registerTool: vi.fn() };
    expect(modelContextOf({}, { modelContext: mc })).toBe(mc);
  });
  test('対応していないブラウザでは null（何も登録しない）', () => {
    expect(modelContextOf({}, {})).toBeNull();
    expect(modelContextOf({ modelContext: {} }, {})).toBeNull();
  });
});

describe('ツールを登録する', () => {
  test('すべてのツールを、取り消しの合図付きで登録する', async () => {
    const registerTool = vi.fn(async (_t: WebMcpTool, _o?: { signal?: AbortSignal }) => undefined);
    const mc: ModelContextLike = { registerTool };
    const res = await registerTools(mc, [tool('a'), tool('b')]);
    expect(res.registered).toEqual(['a', 'b']);
    expect(registerTool).toHaveBeenCalledTimes(2);
    const opts = registerTool.mock.calls[0]![1] as { signal: AbortSignal };
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });
  test('登録に失敗したツールがあっても、ほかのツールは登録する', async () => {
    const mc: ModelContextLike = {
      registerTool: vi.fn((t: WebMcpTool) => {
        if (t.name === 'a') throw new Error('重複');
      }),
    };
    const res = await registerTools(mc, [tool('a'), tool('b')]);
    expect(res.registered).toEqual(['b']);
    expect(res.failed).toEqual([{ name: 'a', message: '重複' }]);
  });
  test('取り消すと合図が止まり、古いブラウザでは unregisterTool も呼ぶ', async () => {
    const unregisterTool = vi.fn();
    const registerTool = vi.fn((_t: WebMcpTool, _o?: { signal?: AbortSignal }) => undefined);
    const res = await registerTools({ registerTool, unregisterTool }, [tool('a')]);
    res.unregister();
    expect((registerTool.mock.calls[0]![1] as { signal: AbortSignal }).signal.aborted).toBe(true);
    expect(unregisterTool).toHaveBeenCalledWith('a');
  });
});

describe('ツールに渡された値を読む', () => {
  test('時間帯は番号でも名前でも受け付ける', () => {
    expect(parseBlock(0)).toBe(0);
    expect(parseBlock('3')).toBe(3);
    expect(parseBlock('深夜')).toBe(0);
    expect(parseBlock('午前')).toBe(1);
    expect(parseBlock('午後')).toBe(2);
    expect(parseBlock('夜')).toBe(3);
    expect(parseBlock('夜 18〜24時')).toBe(3);
    expect(parseBlock(undefined, 2)).toBe(2);
  });
  test('時間帯が分からないときは、選べる値を挙げて断る', () => {
    expect(() => parseBlock('朝')).toThrow(/深夜.*午前.*午後.*夜/);
    expect(() => parseBlock(4)).toThrow();
  });
  test('地域は「市」「町」「村」を省いても受け付ける', () => {
    const cities = ['那覇市', '沖縄市', '北谷町', '読谷村'];
    expect(parseCity('那覇市', cities)).toBe('那覇市');
    expect(parseCity('那覇', cities)).toBe('那覇市');
    expect(parseCity('北谷', cities)).toBe('北谷町');
    expect(parseCity(undefined, cities, '沖縄市')).toBe('沖縄市');
  });
  test('選べない地域は、選べる地域を挙げて断る', () => {
    expect(() => parseCity('東京都', ['那覇市', '沖縄市'])).toThrow(/那覇市、沖縄市/);
  });
  test('日付は YYYY-MM-DD の実在する日だけ受け付ける', () => {
    expect(parseDate('2026-12-16')).toBe('2026-12-16');
    expect(parseDate(undefined, '2026-01-01')).toBe('2026-01-01');
    expect(() => parseDate('2026-02-30')).toThrow(/YYYY-MM-DD/);
    expect(() => parseDate('12/16')).toThrow(/YYYY-MM-DD/);
  });
  test('天気は名前でも英語のキーでも受け付ける', () => {
    expect(parseWeather('晴れ')).toBe('dry');
    expect(parseWeather('dry')).toBe('dry');
    expect(parseWeather('雨')).toBe('rain');
    expect(parseWeather('大雨')).toBe('heavy');
    expect(parseWeather(undefined, 'rain')).toBe('rain');
    expect(() => parseWeather('雪')).toThrow(/晴れ.*雨.*大雨/);
  });
  test('か所数は選べる数だけ受け付ける', () => {
    expect(parseOption(10, [5, 10, 15, 20], 'か所数')).toBe(10);
    expect(parseOption('15', [5, 10, 15, 20], 'か所数')).toBe(15);
    expect(parseOption(undefined, [5, 10, 15, 20], 'か所数', 5)).toBe(5);
    expect(() => parseOption(7, [5, 10, 15, 20], 'か所数')).toThrow(/5、10、15、20/);
  });
});

describe('過去の被害の条件を、画面と同じ名前で受け付ける', () => {
  const ctx: FilterContext = {
    start: '2023-01-01', precip: [], tmax: [], years: [2023, 2024],
    types: ['自転車盗', 'オートバイ盗'], places: ['道路上'], locks: ['施錠せず', ''],
  };
  test('名前から画面の条件に直す', () => {
    const f = filtersFromLabels({ year: ['2024年'], block: ['夜'], type: ['自転車盗'], lock: ['記載なし'] }, ctx);
    expect(f).toEqual({ ...emptyFilters(), year: [2024], block: [3], type: [0], lock: [1] });
  });
  test('年は数だけでもよく、条件が無ければ絞らない', () => {
    expect(filtersFromLabels({ year: ['2023'] }, ctx).year).toEqual([2023]);
    expect(filtersFromLabels(undefined, ctx)).toEqual(emptyFilters());
  });
  test('知らない項目や選択肢は、選べるものを挙げて断る', () => {
    expect(() => filtersFromLabels({ color: ['赤'] }, ctx)).toThrow(/year/);
    expect(() => filtersFromLabels({ type: ['強盗'] }, ctx)).toThrow(/自転車盗、オートバイ盗/);
  });
});

describe('混ぜるな危険：結果の値に確かさの区別を付ける', () => {
  test('予測・実績・計算・検証・登録を別の言葉で示す', () => {
    expect(DATA_KIND.predicted).toMatch(/^予測/);
    expect(DATA_KIND.actual).toMatch(/^実績/);
    expect(DATA_KIND.calculated).toMatch(/^計算/);
    expect(DATA_KIND.verified).toMatch(/^検証/);
    expect(DATA_KIND.user).toMatch(/^登録/);
    expect(new Set(Object.values(DATA_KIND)).size).toBe(5);
  });
});
