import { describe, it, expect } from 'vitest';
import { noticeFor, quotaOk } from '../src/notify.js';

describe('noticeFor（通知の文面）', () => {
  it('旗の予定（when あり）', () => {
    expect(noticeFor({ nick: 'たろう', title: '雪かき交流会', when: '1/27 10:00〜' })).toEqual({ title: 'まちマップ南魚沼', body: 'たろうさんが新しい予定を立てました：雪かき交流会（1/27 10:00〜）', url: '/' });
  });
  it('開拓の予定（date と time）', () => {
    expect(noticeFor({ nick: 'はな', title: '読書会', date: '2027-01-05', time: '21:00' }).body).toBe('はなさんが新しい予定を立てました：読書会（1/5 21:00）');
    expect(noticeFor({ nick: 'はな', title: '読書会', date: '2027-01-05' }).body).toBe('はなさんが新しい予定を立てました：読書会（1/5）');
  });
  it('名前がない・長い・改行があっても形がくずれない', () => {
    expect(noticeFor({ title: 'あ\nい' }).body).toBe('ゲストさんが新しい予定を立てました：あ い');
    expect(noticeFor({ nick: 'x'.repeat(30), title: 'y'.repeat(50) }).body).toBe(`${'x'.repeat(10)}さんが新しい予定を立てました：${'y'.repeat(24)}`);
    expect(noticeFor(null).body).toBe('ゲストさんが新しい予定を立てました：新しい予定');
  });
});

describe('quotaOk（連発を防ぐ）', () => {
  const H = 3600_000, now = 100 * 24 * H;
  it('同じ人は1時間に1回まで', () => {
    expect(quotaOk([], 'a', now)).toBe(true);
    expect(quotaOk([{ uid: 'a', at: now - H + 1 }], 'a', now)).toBe(false);
    expect(quotaOk([{ uid: 'a', at: now - H }], 'a', now)).toBe(true);
    expect(quotaOk([{ uid: 'b', at: now - 1 }], 'a', now)).toBe(true);
  });
  it('街全体で24時間に townMax 回まで（決めなければ30回）', () => {
    const many = (n) => Array.from({ length: n }, (_, i) => ({ uid: 'u' + i, at: now - 2 * H }));
    expect(quotaOk(many(29), 'a', now)).toBe(true);
    expect(quotaOk(many(30), 'a', now)).toBe(false);
    expect(quotaOk([...many(29), { uid: 'x', at: now - 24 * H }], 'a', now)).toBe(true);
    expect(quotaOk(many(9), 'a', now, 10)).toBe(true);
    expect(quotaOk(many(10), 'a', now, 10)).toBe(false);
  });
});
