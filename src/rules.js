// 書き込みのチェック（データの種類・大きさ・回数制限）
export const COLS = { clubs: 300, members: 3000, events: 500, joins: 1000 };
const MAX_ID = 80;
// 種類ごとの1件の大きさの上限（バイト）。ふだんのデータは400バイト程度
export const MAX_BYTES = { clubs: 1000, members: 500, events: 1000, joins: 2000 };

/** だめならエラー文、よければ null */
export function checkWrite(col, id, v) {
  if (!Object.hasOwn(COLS, col)) return '知らない種類のデータです';
  if (typeof id !== 'string' || !id || id.length > MAX_ID) return '番号が正しくありません';
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'データの形が正しくありません';
  if (new TextEncoder().encode(JSON.stringify(v)).length > MAX_BYTES[col]) return 'データが大きすぎます';
  return null;
}

/** ms ミリ秒のあいだに max 回まで true を返す */
export function makeLimiter(max, ms, now = Date.now) {
  const hits = [];
  return () => {
    const t = now();
    while (hits.length && t - hits[0] > ms) hits.shift();
    if (hits.length >= max) return false;
    hits.push(t);
    return true;
  };
}

/** 運営用の合言葉が一致するか（前後の空白・改行は無視。比べる時間を一定にする） */
export function keyMatches(given, expected) {
  const a = new TextEncoder().encode(String(given ?? '').trim());
  const b = new TextEncoder().encode(String(expected ?? '').trim());
  if (!b.length || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
