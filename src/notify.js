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

// ---- 読書会の定例のお知らせ（2026-12-06 社長）----
// 毎週月曜20:30（日本時間）に、読書会のメンバーで通知を受け取っている人へ送る（cron：wrangler.jsonc の triggers）
// 中身はマップの FIXED_CLUBS（読書会の weekly：月曜21:00〜21:30、12/7が第30回）と合わせる。変えるときは両方直す
export const DOKUSHO_WEEKLY = { dow: 1, start: '21:00', base: { date: '2026-12-07', n: 30 } };
const WEEK = 7 * 24 * 60 * 60_000;

/** 日本時間の日付（YYYY-MM-DD）と曜日（0＝日） */
export function jstDay(now) {
  const d = new Date(now + 9 * 60 * 60_000);
  return { ymd: d.toISOString().slice(0, 10), dow: d.getUTCDay() };
}

/** その時刻が定例の日なら { ymd, notice }、ちがう日なら null */
export function dokushoNotice(now, w = DOKUSHO_WEEKLY) {
  const { ymd, dow } = jstDay(now);
  if (dow !== w.dow) return null;
  const n = w.base ? w.base.n + Math.round((Date.parse(ymd) - Date.parse(w.base.date)) / WEEK) : 0;
  return { ymd, notice: { title: 'まちマップ南魚沼', body: `今日${w.start}から読書会${n > 0 ? `（第${n}回）` : ''}です。まちマップの「Zoomに入る」から参加できます`, url: '/' } };
}
