// ポイントとレベルの決まり（設計メモ：社長室_2026-12-06_まちマップ_レベル_設計メモ.md）
// ポイントは「関わりの足あと」。同じ理由は1回だけ、抜けても減らない。ランキングは作らない
export const PTS = { id: 1, clubFirst: 2, club: 1, want: 1, event: 2, clubMake: 3, board: 1, wakaru: 1 };
const WANT_PER_DAY = 3; // 行きたい：1日3回まで
const EVENT_PER_DAY = 1; // 予定・旗：1日1回まで
const JST = 9 * 3600_000, DAY = 24 * 3600_000;

/** Lv1=0点、Lv n（n≥2）= n(n+1)/2 点。{lv, cur（今のレベルの下限）, next（次のレベルの点）} */
export function levelOf(total) {
  const p = Number.isFinite(total) ? total : 0;
  let lv = 1;
  while (((lv + 1) * (lv + 2)) / 2 <= p) lv++;
  const at = (n) => (n <= 1 ? 0 : (n * (n + 1)) / 2);
  return { lv, cur: at(lv), next: at(lv + 1) };
}

/** その日の日本時間0時（ミリ秒） */
export function dayStartJST(now) {
  return Math.floor((now + JST) / DAY) * DAY - JST;
}

/** その人の今までの記録 rows を見て、つける点を決める（0＝つけない） */
export function decideAward(reason, target, rows, now) {
  const has = (rs, t) => rows.some((r) => r.reason === rs && (t === undefined || r.target === t));
  const today = (rs) => rows.filter((r) => r.reason === rs && r.at >= dayStartJST(now)).length;
  switch (reason) {
    case 'id': return has('id') ? 0 : PTS.id;
    case 'club': return has('club', target) ? 0 : has('club') ? PTS.club : PTS.clubFirst;
    case 'want': return has('want', target) || today('want') >= WANT_PER_DAY ? 0 : PTS.want;
    case 'event': return has('event', target) || today('event') >= EVENT_PER_DAY ? 0 : PTS.event;
    case 'club-make': return has('club-make') ? 0 : PTS.clubMake;
    case 'board': return today('board') >= 1 ? 0 : PTS.board; // 目安箱の投稿：1日1回だけ
    case 'wakaru': return has('wakaru', target) || today('wakaru') >= 1 ? 0 : PTS.wakaru; // 「わかる」を押す：1日1回だけ（2026-12-07 社長）
    default: return 0;
  }
}
