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
