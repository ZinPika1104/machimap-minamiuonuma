import { describe, it, expect } from 'vitest';
import { CHAT_MAX_CHARS, CHAT_MAX_BREAKS, CHAT_PER_MIN, CHAT_KEEP, CHAT_PAGE, CHAT_PUSH_GAP, CHAT_HIDE_AT, checkChatText, chatNotice, unreadLabel } from '../src/chat.js';

describe('チャットの数字', () => {
  it('設計メモのとおり', () => {
    expect([CHAT_MAX_CHARS, CHAT_MAX_BREAKS, CHAT_PER_MIN, CHAT_KEEP, CHAT_PAGE, CHAT_PUSH_GAP, CHAT_HIDE_AT]).toEqual([300, 10, 10, 2000, 50, 3600_000, 3]);
  });
});

describe('checkChatText', () => {
  it('前後の空白を除く・改行をそろえる', () => {
    expect(checkChatText('  あした行けます\r\nよろしく  ')).toEqual({ text: 'あした行けます\nよろしく' });
  });
  it('空・空白だけ・文字でないものは断る', () => {
    for (const t of ['', ' \n ', null, undefined, 3, {}]) expect(checkChatText(t).error).toBeTruthy();
  });
  it('300字まで（絵文字も1字）', () => {
    expect(checkChatText('😀'.repeat(300)).text).toBe('😀'.repeat(300));
    expect(checkChatText('あ'.repeat(301)).error).toBeTruthy();
  });
  it('改行は10個まで', () => {
    expect(checkChatText(Array(11).fill('a').join('\n')).text).toBeTruthy();
    expect(checkChatText(Array(12).fill('a').join('\n')).error).toBeTruthy();
  });
});

describe('chatNotice', () => {
  it('中身は出さず、クラブの名前だけ', () => {
    expect(chatNotice('雪かき部')).toEqual({ title: 'まちマップ南魚沼', body: '雪かき部に新しい書き込みがあります', url: '/' });
    expect(chatNotice('').body).toBe('クラブに新しい書き込みがあります');
  });
});

describe('unreadLabel', () => {
  it('0は出さない、100以上は99+', () => {
    expect([unreadLabel(0), unreadLabel(-1), unreadLabel(1), unreadLabel(99), unreadLabel(100)]).toEqual(['', '', '1', '99', '99+']);
  });
});
