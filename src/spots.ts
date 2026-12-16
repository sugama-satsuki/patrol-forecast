/**
 * 利用者が登録したスポット（イベントなどの予定）。予測でも実績でもない。
 * 巡回の提案で、町丁目を「避ける」か「必ず回る」に使う。
 */
import { pickTopK, type Town } from './model';

export type SpotAction = 'avoid' | 'visit';
export const SPOT_ACTIONS: Array<{ v: SpotAction; label: string }> = [
  { v: 'avoid', label: '避ける（混雑する）' },
  { v: 'visit', label: '必ず回る' },
];

export interface UserSpot {
  id: string;
  name: string;
  city: string;
  /** 町丁目の id */
  town: number;
  /** YYYY-MM-DD */
  date: string;
  /** 0〜3 の時間帯。null は終日 */
  block: number | null;
  action: SpotAction;
}

/** その地域・日付・時間帯に当てはまるスポット */
export function spotsFor(spots: UserSpot[], city: string, date: string, block: number): UserSpot[] {
  return spots.filter((s) => s.city === city && s.date === date && (s.block === null || s.block === block));
}

export interface SpotPlan {
  /** 巡回先（必ず回る町丁目が先、残りは予測の上位） */
  picked: number[];
  /** 必ず回る町丁目 */
  forced: number[];
  /** 避けた町丁目と、避けなければ巡回先に入っていたか */
  avoided: Array<{ town: number; wouldPick: boolean }>;
  /** 避けると必ず回るの両方があった町丁目（必ず回るを使う） */
  conflicts: number[];
  /** 必ず回る町丁目が、か所数より多い */
  overflow: boolean;
}

/** 見込みから巡回先を選ぶ。避ける町丁目は外し、必ず回る町丁目は先に入れる */
export function planWithSpots(risks: Map<number, number>, k: number, spots: UserSpot[]): SpotPlan {
  const forced = [...new Set(spots.filter((s) => s.action === 'visit').map((s) => s.town))];
  const visit = new Set(forced);
  const avoidAll = [...new Set(spots.filter((s) => s.action === 'avoid').map((s) => s.town))];
  const conflicts = avoidAll.filter((t) => visit.has(t));
  const avoid = new Set(avoidAll.filter((t) => !visit.has(t)));
  const plain = new Set(pickTopK(risks, k));
  const rest = new Map([...risks].filter(([id]) => !avoid.has(id) && !visit.has(id)));
  const fill = pickTopK(rest, Math.max(0, k - forced.length));
  return {
    picked: [...forced, ...fill],
    forced,
    avoided: [...avoid].map((town) => ({ town, wouldPick: plain.has(town) })),
    conflicts,
    overflow: forced.length > k,
  };
}

const toFullDigits = (s: string) => s.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));

const norm = (s: string) => toFullDigits(s.replace(/[\s\u3000]/g, ''));

/** 地域の中で町丁目を名前から探す。半角の数字・空白・「字」の省略を許す */
export function findTown(query: string, towns: Town[], city: string): Town {
  const q = norm(query);
  const inCity = towns.filter((t) => t.city === city);
  const exact = inCity.find((t) => norm(t.name) === q || norm(t.name) === `字${q}`);
  if (exact) return exact;
  const hits = q ? inCity.filter((t) => norm(t.name).includes(q)) : [];
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) {
    throw new Error(`「${query}」に当てはまる町丁目がいくつもあります：${hits.slice(0, 15).map((t) => t.name).join('、')}${hits.length > 15 ? ' ほか' : ''}`);
  }
  throw new Error(`${city}に「${query}」という町丁目が見つかりません。`);
}

const isSpot = (x: unknown): x is UserSpot => {
  const s = x as UserSpot;
  return typeof s === 'object' && s !== null
    && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.city === 'string'
    && Number.isInteger(s.town) && typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date)
    && (s.block === null || (Number.isInteger(s.block) && s.block >= 0 && s.block <= 3))
    && (s.action === 'avoid' || s.action === 'visit');
};

/** 保存した文字列からスポットを読む。形の合わないものは捨てる */
export function parseSpots(raw: string | null): UserSpot[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isSpot) : [];
  } catch {
    return [];
  }
}
