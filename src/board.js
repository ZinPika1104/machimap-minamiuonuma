// 掲示板の決まり（設計メモ：社長室_2026-12-06_まちマップ_掲示板_設計メモ.md）
import { dayStartJST } from './points.js';

export const POST_MAX_CHARS = 140; // 1件の字数（絵文字も1字）
export const POST_MAX_LINE_BREAKS = 2; // 改行は2つまで
export const POST_PER_DAY = 3; // 1人1日3件まで（日本時間0時区切り）
export const MAX_POSTS = 2000; // 全体の上限
export const HIDE_AT = 3; // この人数に報告されたら自動で隠す

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORK = /^(rw|place|ev):[A-Za-z0-9_-]{1,80}$/;

/** 目安箱の本文。よければ {text}、だめなら {error} */
export function checkPostText(text) {
  if (typeof text !== 'string') return { error: '書く内容がありません' };
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return { error: '書く内容がありません' };
  if ([...t].length > POST_MAX_CHARS) return { error: `${POST_MAX_CHARS}字までです` };
  if ((t.match(/\n/g) || []).length > POST_MAX_LINE_BREAKS) return { error: `改行は${POST_MAX_LINE_BREAKS}つまでです` };
  return { text: t };
}

/** 押す相手の番号。だめならエラー文、よければ null */
export function checkTarget(kind, target) {
  if (typeof target !== 'string') return '押す相手が正しくありません';
  if (kind === 'wakaru') return UUID.test(target) ? null : '押す相手が正しくありません';
  if (kind === 'tanoshimi') return WORK.test(target) ? null : '押す相手が正しくありません';
  return '知らない種類です';
}

/** 日本時間の今日の件数 */
export function postsToday(ats, now) {
  const d = dayStartJST(now);
  return ats.filter((a) => a >= d).length;
}
