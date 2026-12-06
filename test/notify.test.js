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

import { dokushoNotice, jstDay } from '../src/notify.js';
describe('読書会の定例のお知らせ（毎週月曜20:30）', () => {
  // cron は世界時の月曜11:30 ＝ 日本時間の月曜20:30
  const utc = (s) => Date.parse(s + 'Z');
  it('日本時間で日付と曜日を見る', () => {
    expect(jstDay(utc('2026-12-07T11:30:00'))).toEqual({ ymd: '2026-12-07', dow: 1 });
    expect(jstDay(utc('2026-12-06T15:30:00'))).toEqual({ ymd: '2026-12-07', dow: 1 }); // 世界時では日曜でも日本時間は月曜0:30
  });
  it('12/7は第30回、1週ごとに1つ増える', () => {
    expect(dokushoNotice(utc('2026-12-07T11:30:00'))).toEqual({ ymd: '2026-12-07', notice: { title: 'まちマップ南魚沼', body: '今日21:00から読書会（第30回）です。まちマップの「Zoomに入る」から参加できます', url: '/' } });
    expect(dokushoNotice(utc('2026-12-14T11:30:00')).notice.body).toContain('第31回');
    expect(dokushoNotice(utc('2027-01-04T11:30:00')).notice.body).toContain('第34回');
  });
  it('月曜以外は送らない', () => {
    expect(dokushoNotice(utc('2026-12-08T11:30:00'))).toBeNull();
    expect(dokushoNotice(utc('2026-12-06T11:30:00'))).toBeNull();
  });
});
