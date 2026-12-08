import { describe, it, expect } from 'vitest';
import { parseRange } from '../src/media.js';

describe('parseRange（動画を少しずつ送る範囲）', () => {
  it('範囲なしは null', () => { expect(parseRange(null, 100)).toBe(null); expect(parseRange('', 100)).toBe(null); });
  it('はじめから', () => { expect(parseRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 }); });
  it('終わりなしは最後まで', () => { expect(parseRange('bytes=10-', 100)).toEqual({ start: 10, end: 99 }); });
  it('大きすぎる終わりは最後に合わせる', () => { expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 }); });
  it('うしろから n バイト', () => { expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 }); });
  it('範囲外はだめ', () => { expect(parseRange('bytes=100-', 100)).toBe('bad'); expect(parseRange('bytes=5-2', 100)).toBe('bad'); });
});
