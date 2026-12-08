// クラブとメンバーの決まり（設計メモ：社長室_2026-12-06_まちマップ_クラブチャット_設計メモ.md）
// 画面の側の決まり（定員・1人3クラブ・入り方）と同じものを、部屋の側でも守る
export const CLUB_CAP = 50; // ふつうのクラブの定員
export const MY_MAX = 3; // 1人が入れるクラブの数（申請中も数える）
export const IN_CLUB = ['leader', 'sub', 'member']; // 申請中（pending）は入っていない扱い
export const ROLES = [...IN_CLUB, 'pending'];
export const JOINS = ['open', 'approve', 'invite'];
// マップに組み込みのクラブ（共有データにクラブの記録がない）。中身はマップの FIXED_CLUBS と合わせる
export const FIXED = { 'c-dokusho': { name: '読書会', join: 'open', cap: 200, plot: 'p-muika-2' } };
export const isFixed = (id) => Object.hasOwn(FIXED, id);
export const capOf = (id) => (isFixed(id) ? FIXED[id].cap : CLUB_CAP);
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 新しい招待コード（6文字） */
export function newCode(rand = Math.random) {
  return Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)]).join('');
}

/** クラブを作るときの中身。よければ {club}、だめなら {error} */
export function checkClubInput(v) {
  if (!v || typeof v !== 'object') return { error: 'クラブの中身が正しくありません' };
  const name = [...String(v.name ?? '').trim()].slice(0, 12).join('');
  const mark = [...String(v.mark ?? '').trim()][0] || '';
  const about = [...String(v.about ?? '').trim()].slice(0, 40).join('');
  const col = String(v.col ?? '');
  if (!name) return { error: 'クラブの名前を書いてください' };
  if (!mark) return { error: 'マークの1文字を書いてください' };
  if (!/^#[0-9a-fA-F]{3,8}$/.test(col)) return { error: 'クラブの色が正しくありません' };
  if (!JOINS.includes(v.join)) return { error: '入り方が正しくありません' };
  return { club: { name, mark, col, join: v.join, about } };
}

/** そのクラブに入るときの立場。よければ {role}、だめなら {error} */
export function joinRole(club, given) {
  if (club?.join === 'open') return { role: 'member' };
  if (club?.join === 'invite') {
    const g = String(given ?? '').trim().toUpperCase();
    return club.code && g === club.code ? { role: 'member' } : { error: '招待コードがちがいます' };
  }
  return { role: 'pending' }; // 代表の許可が必要（知らない入り方も同じ扱い）
}

/** 代表・副代表がほかのメンバーにする操作。だめならエラー文、よければ null
 *  ok：承認／no：断る／kick：外す／sub：副代表にする／mem：メンバーに戻す／boss：代表を渡す */
export function canAct(actor, act, target, fixed) {
  const mgr = actor === 'leader' || actor === 'sub';
  if (!mgr) return '代表・副代表だけができます';
  if (!target) return 'そのメンバーはいません';
  switch (act) {
    case 'ok': case 'no':
      return target === 'pending' ? null : '申請中の人ではありません';
    case 'kick':
      return target === 'leader' ? '代表は外せません' : null;
    case 'sub':
      if (actor !== 'leader') return '代表だけができます';
      return target === 'member' ? null : 'メンバーだけを副代表にできます';
    case 'mem':
      if (actor !== 'leader') return '代表だけができます';
      return target === 'sub' ? null : '副代表だけをメンバーに戻せます';
    case 'boss':
      if (actor !== 'leader') return '代表だけができます';
      if (fixed) return 'このクラブの代表は運営が決めます';
      return target === 'member' || target === 'sub' ? null : '代表を渡せる相手ではありません';
    default:
      return '知らない操作です';
  }
}

/** みんなに配るクラブの記録（招待コードとZoomのURLは外す。招待コードは代表・副代表、Zoomはメンバーにだけ別に渡す） */
export function publicClub(v) {
  if (!v || typeof v !== 'object') return v;
  const { code, zoom, ...rest } = v; // ZoomのURLもメンバーにだけ別に渡す
  return rest;
}
