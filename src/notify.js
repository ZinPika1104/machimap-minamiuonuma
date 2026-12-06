// 新しい予定の通知：文面と、連発を防ぐ決まり
export const PER_PERSON_MS = 60 * 60_000; // 1人につき1時間に1回
export const TOWN_MS = 24 * 60 * 60_000;
export const TOWN_MAX_DEFAULT = 30, TOWN_MAX_LIMIT = 500; // 街全体で24時間に何回まで（管理用ページで変えられる）

const s = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

/** 予定（events の中身）から通知の文面を作る */
export function noticeFor(ev) {
  const nick = s(ev?.nick, 10) || 'ゲスト';
  const title = s(ev?.title, 24) || '新しい予定';
  let when = s(ev?.when, 20);
  if (!when && /^\d{4}-\d\d-\d\d$/.test(String(ev?.date || ''))) {
    const [, m, d] = ev.date.split('-').map(Number);
    when = `${m}/${d}` + (s(ev?.time, 12) ? ' ' + s(ev.time, 12) : '');
  }
  return { title: 'まちマップ南魚沼', body: `${nick}さんが新しい予定を立てました：${title}${when ? `（${when}）` : ''}`, url: '/' };
}

/** これまでの通知の記録（{uid, at}）を見て、いま通知を出してよいか */
export function quotaOk(log, uid, now, townMax = TOWN_MAX_DEFAULT) {
  if (log.some((r) => r.uid === uid && now - r.at < PER_PERSON_MS)) return false;
  return log.filter((r) => now - r.at < TOWN_MS).length < townMax;
}
