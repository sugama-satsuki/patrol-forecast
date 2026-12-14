/** 月ごとの成績（その前の月末までのデータで選んだ巡回先と、その月の実際の被害の照らし合わせ） */
import { timesOver } from './format';

export interface MonthScore {
  month: string;
  /** その月に地域で起きた被害（実績） */
  actual: number;
  /** この提案の巡回先で起きていた被害 */
  model: number;
  /** 過去の多発地点を毎回まわった場合 */
  fixed: number;
  /** くじ引きで選んだ場合の期待値 */
  random: number;
}

/** これより少ない月の被害では、倍率は確かな比べにならないとみなす */
export const FEW_INCIDENTS = 20;

export const isFewIncidents = (actual: number): boolean => actual < FEW_INCIDENTS;

export function summarizeMonths(rows: MonthScore[]): {
  total: Omit<MonthScore, 'month'>;
  times: number | null;
  timesMin: number | null;
  timesMax: number | null;
  modelMore: number;
  fixedMore: number;
  same: number;
} {
  const sum = (f: (r: MonthScore) => number) => Math.round(rows.reduce((a, r) => a + f(r), 0) * 100) / 100;
  const total = { actual: sum((r) => r.actual), model: sum((r) => r.model), fixed: sum((r) => r.fixed), random: sum((r) => r.random) };
  const each = rows.map((r) => timesOver(r.model, r.random)).filter((t): t is number => t != null);
  return {
    total,
    times: timesOver(total.model, total.random),
    timesMin: each.length ? Math.min(...each) : null,
    timesMax: each.length ? Math.max(...each) : null,
    modelMore: rows.filter((r) => r.model > r.fixed).length,
    fixedMore: rows.filter((r) => r.fixed > r.model).length,
    same: rows.filter((r) => r.fixed === r.model).length,
  };
}
