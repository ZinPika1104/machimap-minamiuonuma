// クラブの定例（2026-12-08 社長：だれでもクラブを作って、ZoomのURLを貼り、決めたタイミングで通知を送れるように）
// 定例の中身 meet：{ rep:'weekly', dow, start, end, notify } または { rep:'once', date, start, end, notify }
// 時刻はすべて日本時間。notify は「始まる何分前に通知するか」（-1＝通知しない）
// ZoomのURLは中身とは別に持ち、クラブのメンバーにだけ渡す（clubs.js の publicClub で外す）
export const NOTIFY_MINS = [-1, 0, 10, 30, 60];
const JST = 9 * 60 * 60_000, DAY = 24 * 60 * 60_000;
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (s) => { const m = HM.exec(s); return m ? +m[1] * 60 + +m[2] : null; };

/** ZoomかGoogle MeetのURLとして使えるか（https で、zoom.us・zoom.com・meet.google.com のもの。2026-12-08 社長：Meetも） */
export function zoomOk(u) {
  if (typeof u !== 'string' || u.length > 300) return false;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && (/(^|\.)zoom\.(us|com)$/i.test(x.hostname) || /^meet\.google\.com$/i.test(x.hostname));
  } catch { return false; }
}

/** 定例を決めるときの中身。null はやめる。よければ {meet, zoom}、だめなら {error} */
export function checkMeet(v) {
  if (v === null) return { meet: null, zoom: '' };
  if (!v || typeof v !== 'object') return { error: '定例の中身が正しくありません' };
  const start = String(v.start ?? ''), end = String(v.end ?? '');
  const s = mins(start), e = mins(end);
  if (s === null || e === null) return { error: '始まりと終わりの時刻を選んでください' };
  if (e <= s) return { error: '終わりは始まりより後にしてください' };
  const notify = Number(v.notify);
  if (!NOTIFY_MINS.includes(notify)) return { error: '通知のタイミングが正しくありません' };
  const zoom = String(v.zoom ?? '').trim();
  if (zoom && !zoomOk(zoom)) return { error: 'ZoomかGoogle MeetのURL（https://…zoom.us/… または https://meet.google.com/…）を貼ってください' };
  if (v.rep === 'weekly') {
    const dow = Number(v.dow);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) return { error: '曜日を選んでください' };
    return { meet: { rep: 'weekly', dow, start, end, notify }, zoom };
  }
  if (v.rep === 'once') {
    const date = String(v.date ?? '');
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || isNaN(Date.parse(date))) return { error: '日にちを選んでください' };
    return { meet: { rep: 'once', date, start, end, notify }, zoom };
  }
  return { error: '毎週か1回だけかを選んでください' };
}

/** 日本時間のその日・その時刻（YYYY-MM-DD と HH:MM）を、世界共通の時刻（ミリ秒）に */
const at = (ymd, hm) => Date.parse(ymd + 'T00:00:00Z') + mins(hm) * 60_000 - JST;

/** 次に通知を出す時刻（now より後）。出さないなら null */
export function nextFire(meet, now) {
  if (!meet || !NOTIFY_MINS.includes(meet.notify) || meet.notify < 0) return null;
  const off = meet.notify * 60_000;
  if (meet.rep === 'once') { const t = at(meet.date, meet.start) - off; return t > now ? t : null; }
  if (meet.rep !== 'weekly') return null;
  for (let k = -1; k <= 8; k++) { // 通知が前の日にまたがるときも拾えるように、前の日から見る
    const d = new Date(now + JST + k * DAY);
    if (d.getUTCDay() !== meet.dow) continue;
    const t = at(d.toISOString().slice(0, 10), meet.start) - off;
    if (t > now) return t;
  }
  return null;
}

const clean = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

/** ZoomかMeetか（ボタンの名前に使う） */
export const callName = (u) => { try { return /^meet\.google\.com$/i.test(new URL(u).hostname) ? 'Meet' : 'Zoom'; } catch { return 'Zoom'; } };

/** 定例の通知の文面（url：貼ってあるURL。ボタンの名前を合わせる） */
export function meetNotice(name, meet, url = '') {
  const btn = `「${callName(url)}に入る」`;
  const nm = clean(name, 12) || 'クラブ';
  const body = meet.notify === 0
    ? `${nm}が始まりました（${meet.start}〜${meet.end}）。まちマップの${btn}から参加できます`
    : `${meet.notify >= 60 ? `${meet.notify / 60}時間` : `${meet.notify}分`}後の${meet.start}から${nm}です。まちマップの${btn}から参加できます`;
  return { title: 'まちマップ南魚沼', body, url: '/' };
}
