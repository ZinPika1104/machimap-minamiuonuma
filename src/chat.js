// クラブのチャットの決まり（設計メモ：社長室_2026-12-06_まちマップ_クラブチャット_設計メモ.md）
export const CHAT_MAX_CHARS = 300; // 1件の字数（絵文字も1字）
export const CHAT_MAX_BREAKS = 10; // 改行は10個まで
export const CHAT_PER_MIN = 10; // 1人1分に10件まで
export const CHAT_KEEP = 2000; // 1クラブに残す件数（古いものから消す）
export const CHAT_PAGE = 50; // 1回に送る件数
export const CHAT_PUSH_GAP = 60 * 60_000; // 通知は1人1クラブにつき1時間に1回まで
export const CHAT_HIDE_AT = 3; // この人数に報告されたら自動で隠す

/** チャットの本文。よければ {text}、だめなら {error} */
export function checkChatText(text) {
  if (typeof text !== 'string') return { error: '書く内容がありません' };
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return { error: '書く内容がありません' };
  if ([...t].length > CHAT_MAX_CHARS) return { error: `${CHAT_MAX_CHARS}字までです` };
  if ((t.match(/\n/g) || []).length > CHAT_MAX_BREAKS) return { error: `改行は${CHAT_MAX_BREAKS}個までです` };
  return { text: t };
}

/** 通知の文面（中身は出さない。ロック画面で他人に見られないように） */
export function chatNotice(clubName) {
  const name = String(clubName ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 12) || 'クラブ';
  return { title: 'まちマップ南魚沼', body: `${name}に新しい書き込みがあります`, url: '/' };
}

/** 未読の数の見せ方（0なら出さない。100以上は 99+） */
export function unreadLabel(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '';
  return v > 99 ? '99+' : String(v);
}
