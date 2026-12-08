// 街の育ちぐあいの決まり：みんなの合計ポイントで、街が段階的に育つ。下がらない
export const STAGE_NAMES = ['はじまりの集落', '村', '町', 'にぎわう町', '市'];
// 各段階に届く合計点（2026-12-09 社長：村200・町300・にぎわう町400・市600）
export const STAGE_AT = [0, 200, 300, 400, 600];

/** 環境変数 GROW_AT（JSON）が「0始まり・増加・段階数と同じ長さ」ならそれ、ほかは既定の STAGE_AT */
export function stagesFrom(env) {
  try {
    const a = JSON.parse(env?.GROW_AT);
    const ok = Array.isArray(a) && a.length === STAGE_NAMES.length && a[0] === 0
      && a.every((v, i) => Number.isFinite(v) && (i === 0 || v > a[i - 1]));
    if (ok) return a;
  } catch {}
  return STAGE_AT;
}

/** 合計 total と、届いたことのある段階 reached から今の段階を決める（下がらない）。{n（1始まり）, name, next: {name, need}|null} */
export function stageOf(total, reached, at) {
  const t = Number.isFinite(total) ? total : 0;
  let n = 1;
  while (n < at.length && at[n] <= t) n++;
  if (Number.isFinite(reached) && reached > n) n = Math.min(Math.floor(reached), at.length);
  const next = n < at.length ? { name: STAGE_NAMES[n], need: Math.max(0, at[n] - t) } : null;
  return { n, name: STAGE_NAMES[n - 1], next };
}

/** 段階が上がったときのお知らせの文面 */
export function growNotice(name) {
  return { title: 'まちマップ南魚沼', body: `街が「${name}」に育ちました。みんなの足あとのおかげです`, url: '/' };
}
