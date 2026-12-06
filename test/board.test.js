import { describe, it, expect } from 'vitest';
import { POST_MAX_CHARS, POST_MAX_LINE_BREAKS, POST_PER_DAY, MAX_POSTS, HIDE_AT, checkPostText, checkTarget, postsToday } from '../src/board.js';

describe('掲示板の数字', () => {
  it('設計メモのとおり', () => {
    expect([POST_MAX_CHARS, POST_MAX_LINE_BREAKS, POST_PER_DAY, MAX_POSTS, HIDE_AT]).toEqual([140, 2, 3, 2000, 3]);
  });
});

describe('checkPostText（目安箱の本文）', () => {
  it('前後の空白を除く', () => {
    expect(checkPostText('  駅前に勉強できる場所  ')).toEqual({ text: '駅前に勉強できる場所' });
  });
  it('空・空白だけ・文字でないものは断る', () => {
    for (const t of ['', ' \n ', null, undefined, 12, {}]) expect(checkPostText(t).error).toBeTruthy();
  });
  it('140字まで（絵文字も1字）', () => {
    expect(checkPostText('あ'.repeat(140)).text.length).toBe(140);
    expect(checkPostText('あ'.repeat(141)).error).toBeTruthy();
    expect(checkPostText('😀'.repeat(140)).text).toBe('😀'.repeat(140));
    expect(checkPostText('😀'.repeat(141)).error).toBeTruthy();
  });
  it('改行は2つまで', () => {
    expect(checkPostText('a\nb\nc').text).toBe('a\nb\nc');
    expect(checkPostText('a\nb\nc\nd').error).toBeTruthy();
    expect(checkPostText('a\r\nb\r\nc').text).toBe('a\nb\nc');
  });
});

describe('checkTarget（押す相手の番号）', () => {
  it('楽しみは 道の工事・場所・予定 の番号', () => {
    for (const t of ['rw:shinkansen', 'place:kanetsugu', 'ev:abc-123']) expect(checkTarget('tanoshimi', t)).toBeNull();
    for (const t of ['x:1', 'rw:', 'rw:a b', 'rw:' + 'a'.repeat(81), 5, null]) expect(checkTarget('tanoshimi', t)).toBeTruthy();
  });
  it('わかるは投稿の番号', () => {
    expect(checkTarget('wakaru', crypto.randomUUID())).toBeNull();
    expect(checkTarget('wakaru', 'rw:shinkansen')).toBeTruthy();
  });
  it('知らない種類は断る', () => {
    expect(checkTarget('iine', 'rw:shinkansen')).toBeTruthy();
  });
});

describe('postsToday（今日の投稿数・日本時間）', () => {
  it('日本時間の0時で区切る', () => {
    const noon = Date.UTC(2026, 11, 6, 3, 0); // 日本時間12/6 12:00
    const ydayLate = Date.UTC(2026, 11, 5, 14, 59); // 12/5 23:59
    const midnight = Date.UTC(2026, 11, 5, 15, 0); // 12/6 0:00
    expect(postsToday([ydayLate, midnight, noon], noon)).toBe(2);
  });
});
