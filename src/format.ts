/** 見込みの件数を「件」まで付けて書く。1件以上は小数1けた、1件未満は有効数字2けた。 */
export function formatExpected(v: number): string {
  if (v <= 0) return '0件';
  if (v < 0.001) return '0.001件未満';
  if (v >= 1) return `${v.toFixed(1)}件`;
  return `${v.toPrecision(2)}件`;
}

/** 見込みの大きい順の順位（同じ値は同じ順位） */
export function rankOf(risks: Map<number, number>): Map<number, number> {
  const sorted = [...risks.entries()].sort((a, b) => b[1] - a[1]);
  const out = new Map<number, number>();
  sorted.forEach(([id, v], i) => {
    const prev = sorted[i - 1];
    out.set(id, prev && prev[1] === v ? out.get(prev[0])! : i + 1);
  });
  return out;
}

/** model が base の何倍か（小数1けた）。base が 0 以下なら null */
export function timesOver(model: number, base: number): number | null {
  if (base <= 0) return null;
  return Math.round((model / base) * 10) / 10;
}

/** 多発地点を毎回まわる場合（fixed）と比べた差。差が fixed の 1 割未満なら「ほぼ同じ」 */
export function compareWithFixed(model: number, fixed: number): string {
  const d = Math.round(model - fixed);
  const diff = d === 0 ? '同じ人数' : `${Math.abs(d)}人${d > 0 ? '多い' : '少ない'}`;
  return Math.abs(model - fixed) < Math.max(fixed, 1) * 0.1 ? `ほぼ同じ（${diff}）` : diff;
}
