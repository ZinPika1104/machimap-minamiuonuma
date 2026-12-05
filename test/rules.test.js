import { describe, it, expect } from 'vitest';
import { checkWrite, makeLimiter, COLS } from '../src/rules.js';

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
  it('2,001バイトのデータは断る', () => {
    const base = JSON.stringify({ t: '' }).length; // {"t":""} = 8
    expect(checkWrite('events', 'a', { t: 'x'.repeat(2001 - base) })).toBeTypeOf('string');
    expect(checkWrite('events', 'a', { t: 'x'.repeat(2000 - base) })).toBeNull();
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
