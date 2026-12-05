import { describe, it, expect } from 'vitest';
import { checkWrite, makeLimiter, COLS, keyMatches } from '../src/rules.js';

describe('checkWrite', () => {
  it('ふつうの予定は通す', () => {
    expect(checkWrite('events', 'a', { title: 'x' })).toBeNull();
  });
  it('知らない種類のデータは断る', () => {
    expect(checkWrite('secrets', 'a', {})).toBeTypeOf('string');
  });
  it('81文字の番号は断る', () => {
    expect(checkWrite('events', 'a'.repeat(81), {})).toBeTypeOf('string');
    expect(checkWrite('events', 'a'.repeat(80), {})).toBeNull();
  });
  it('ふつうのオブジェクトでなければ断る', () => {
    expect(checkWrite('events', 'a', null)).toBeTypeOf('string');
    expect(checkWrite('events', 'a', [1])).toBeTypeOf('string');
    expect(checkWrite('events', 'a', 'x')).toBeTypeOf('string');
  });
  it('空の番号は断る', () => {
    expect(checkWrite('events', '', {})).toBeTypeOf('string');
  });
});

describe('種類ごとの大きさの上限', () => {
  const big = (n) => ({ t: 'x'.repeat(n - 8) }); // JSON にすると n バイト
  it('members は500バイトまで', () => {
    expect(checkWrite('members', 'a', big(500))).toBeNull();
    expect(checkWrite('members', 'a', big(501))).toBeTypeOf('string');
  });
  it('clubs と events は1000バイトまで', () => {
    expect(checkWrite('clubs', 'a', big(1000))).toBeNull();
    expect(checkWrite('clubs', 'a', big(1001))).toBeTypeOf('string');
    expect(checkWrite('events', 'a', big(1001))).toBeTypeOf('string');
  });
  it('joins は2000バイトまで', () => {
    expect(checkWrite('joins', 'a', big(2000))).toBeNull();
    expect(checkWrite('joins', 'a', big(2001))).toBeTypeOf('string');
  });
});

describe('COLS', () => {
  it('4種類と件数の上限', () => {
    expect(COLS).toEqual({ clubs: 300, members: 3000, events: 500, joins: 1000 });
  });
});

describe('makeLimiter', () => {
  it('1000ミリ秒に3回までなら4回目を断る', () => {
    let now = 0;
    const ok = makeLimiter(3, 1000, () => now);
    expect([ok(), ok(), ok(), ok()]).toEqual([true, true, true, false]);
  });
  it('時間がたてばまた許可する', () => {
    let now = 0;
    const ok = makeLimiter(3, 1000, () => now);
    ok(); ok(); ok();
    now = 1001;
    expect(ok()).toBe(true);
  });
});

describe('keyMatches', () => {
  it('同じ合言葉なら通す', () => { expect(keyMatches('abc', 'abc')).toBe(true); });
  it('前後の改行や空白は無視する', () => { expect(keyMatches('abc', 'abc\n')).toBe(true); expect(keyMatches(' abc', 'abc')).toBe(true); });
  it('違う合言葉・空の合言葉は断る', () => {
    expect(keyMatches('abd', 'abc')).toBe(false);
    expect(keyMatches('', '')).toBe(false);
    expect(keyMatches('abc', undefined)).toBe(false);
  });
});
