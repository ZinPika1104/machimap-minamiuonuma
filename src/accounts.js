// IDとあいことばのアカウント（個人情報は預からない）
// 無料プランは1回の処理が10ミリ秒まで（手元で測ると10万回は約11.5ms、2万回は約2ms）。
// 回数は記録ごとに保存するので、有料プランにしたら増やしてよい
export const PASS_ITER = 20_000;

/** ID は半角英数字と _ で3〜16文字。大文字は小文字にそろえる。よければ {aid}、だめなら {error} */
export function checkAid(v) {
  if (typeof v !== 'string') return { error: 'IDを入れてください' };
  const aid = v.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,16}$/.test(aid)) return { error: 'IDは半角の英数字と _ で3〜16文字です' };
  return { aid };
}

/** あいことばは8〜64文字。だめならエラー文、よければ null */
export function checkPass(v) {
  if (typeof v !== 'string' || v.length < 8) return 'あいことばは8文字以上です';
  if (v.length > 64) return 'あいことばは64文字までです';
  return null;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));

async function derive(pass, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}

/** あいことばを元に戻せない形にする（塩つき） */
export async function hashPass(pass, iter = PASS_ITER) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: hex(salt), iter, hash: await derive(pass, salt, iter) };
}

/** あいことばが合っているか（比べる時間を一定にする） */
export async function verifyPass(pass, rec) {
  const got = await derive(pass, unhex(rec.salt), rec.iter || PASS_ITER);
  if (got.length !== rec.hash.length) return false;
  let d = 0;
  for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return d === 0;
}

/**
 * ある接続（me）に送る「いま街にいる人」の一覧。
 * 同じ人（uid）が複数の機械で入っているときは、最後に動いた1台だけにする。
 * 自分の2台目は自分には見せない。uid は他人に渡さない。
 */
export function peersFor(me, list) {
  const mine = list.find((p) => p.peer === me);
  const best = new Map(); // uid -> 最後に動いた接続
  const out = [];
  for (const p of list) {
    if (!p.presence) continue;
    if (p.peer === me) { out.push(p); continue; }
    if (!p.uid) { out.push(p); continue; }
    if (mine?.uid && p.uid === mine.uid) continue;
    const cur = best.get(p.uid);
    if (!cur || (p.pAt || 0) > (cur.pAt || 0)) best.set(p.uid, p);
  }
  return out.concat([...best.values()]).map((p) => ({ peer: p.peer, presence: p.presence, ...(p.lv ? { lv: p.lv } : {}) }));
}
