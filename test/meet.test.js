import { describe, it, expect } from 'vitest';
import { checkMeet, nextFire, meetNotice, zoomOk } from '../src/meet.js';
import { publicClub } from '../src/clubs.js';

const J = (s) => Date.parse(s + '+09:00'); // 日本時間
const Z = 'https://us04web.zoom.us/j/123?pwd=abc';

describe('zoomOk', () => {
  it('https の zoom.us / zoom.com だけ', () => {
    expect(zoomOk(Z)).toBe(true);
    expect(zoomOk('https://zoom.us/j/1')).toBe(true);
    expect(zoomOk('http://zoom.us/j/1')).toBe(false);
    expect(zoomOk('https://evilzoom.us/j/1')).toBe(false);
    expect(zoomOk('https://zoom.us.evil.com/j/1')).toBe(false);
    expect(zoomOk('javascript:alert(1)')).toBe(false);
    expect(zoomOk('https://meet.google.com/abc-defg-hij')).toBe(true); // Google Meet も
    expect(zoomOk('https://meet.google.com.evil.com/x')).toBe(false);
    expect(zoomOk('https://google.com/meet')).toBe(false);
  });
});

describe('checkMeet', () => {
  it('毎週・1回だけ・やめる', () => {
    expect(checkMeet({ rep: 'weekly', dow: 5, start: '20:00', end: '22:00', notify: 30, zoom: Z })).toEqual({ meet: { rep: 'weekly', dow: 5, start: '20:00', end: '22:00', notify: 30 }, zoom: Z });
    expect(checkMeet({ rep: 'once', date: '2026-12-12', start: '20:00', end: '21:00', notify: -1 }).meet.date).toBe('2026-12-12');
    expect(checkMeet(null)).toEqual({ meet: null, zoom: '' });
  });
  it('おかしな中身ははじく', () => {
    const b = { rep: 'weekly', dow: 5, start: '20:00', end: '22:00', notify: 30 };
    expect(checkMeet({ ...b, end: '19:00' }).error).toBeTruthy();
    expect(checkMeet({ ...b, start: '25:00' }).error).toBeTruthy();
    expect(checkMeet({ ...b, dow: 7 }).error).toBeTruthy();
    expect(checkMeet({ ...b, notify: 5 }).error).toBeTruthy();
    expect(checkMeet({ ...b, zoom: 'https://example.com/' }).error).toBeTruthy();
    expect(checkMeet({ ...b, rep: 'x' }).error).toBeTruthy();
    expect(checkMeet({ ...b, rep: 'once', date: 'あした' }).error).toBeTruthy();
  });
});

describe('nextFire（次に通知を出す時刻）', () => {
  const wk = { rep: 'weekly', dow: 5, start: '20:00', end: '22:00', notify: 30 }; // 毎週金曜20:00、30分前
  it('毎週：次の金曜19:30（日本時間）', () => {
    expect(nextFire(wk, J('2026-12-08T12:00:00'))).toBe(J('2026-12-11T19:30:00'));
    expect(nextFire(wk, J('2026-12-11T19:29:00'))).toBe(J('2026-12-11T19:30:00'));
    expect(nextFire(wk, J('2026-12-11T19:30:00'))).toBe(J('2026-12-18T19:30:00')); // 送ったら次の週
  });
  it('1時間前の通知が前の日にまたがっても拾う', () => {
    const m = { rep: 'weekly', dow: 2, start: '00:30', end: '01:00', notify: 60 }; // 火曜0:30 → 月曜23:30に通知
    expect(nextFire(m, J('2026-12-14T23:00:00'))).toBe(J('2026-12-14T23:30:00'));
  });
  it('1回だけ：過ぎたら null。通知しないなら null', () => {
    const o = { rep: 'once', date: '2026-12-12', start: '20:00', end: '21:00', notify: 0 };
    expect(nextFire(o, J('2026-12-08T00:00:00'))).toBe(J('2026-12-12T20:00:00'));
    expect(nextFire(o, J('2026-12-12T20:00:00'))).toBe(null);
    expect(nextFire({ ...wk, notify: -1 }, 0)).toBe(null);
  });
});

describe('meetNotice と publicClub', () => {
  it('文面', () => {
    expect(meetNotice('toitoi', { start: '20:00', end: '22:00', notify: 30 }).body).toBe('30分後の20:00からtoitoiです。まちマップの「Zoomに入る」から参加できます');
    expect(meetNotice('toitoi', { start: '20:00', end: '22:00', notify: 60 }).body).toMatch(/^1時間後/);
    expect(meetNotice('toitoi', { start: '20:00', end: '22:00', notify: 0 }).body).toMatch(/^toitoiが始まりました/);
    expect(meetNotice('toitoi', { start: '20:00', end: '22:00', notify: 0 }, 'https://meet.google.com/abc').body).toMatch(/「Meetに入る」/);
  });
  it('みんなに配る記録から ZoomのURLを外す', () => {
    expect(publicClub({ name: 'a', code: 'X', zoom: Z, meet: { rep: 'weekly' } })).toEqual({ name: 'a', meet: { rep: 'weekly' } });
  });
});
