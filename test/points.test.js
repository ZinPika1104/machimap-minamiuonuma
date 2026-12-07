import { describe, it, expect } from 'vitest';
import { PTS, levelOf, dayStartJST, decideAward } from '../src/points.js';

describe('levelOf（レベルの区切り）', () => {
  it('Lv1=0点、Lv n = n(n+1)/2 点', () => {
    expect(levelOf(0)).toEqual({ lv: 1, cur: 0, next: 3 });
    expect(levelOf(2).lv).toBe(1);
    expect(levelOf(3)).toEqual({ lv: 2, cur: 3, next: 6 });
    expect(levelOf(6).lv).toBe(3);
    expect(levelOf(10).lv).toBe(4);
    expect(levelOf(14).lv).toBe(4);
    expect(levelOf(15).lv).toBe(5);
    expect(levelOf(55)).toEqual({ lv: 10, cur: 55, next: 66 });
  });
  it('マイナスや数でない値は Lv1', () => {
    expect(levelOf(-5).lv).toBe(1);
    expect(levelOf(NaN).lv).toBe(1);
  });
});

describe('dayStartJST（日本時間の0時）', () => {
  it('日本時間で日付が変わるところで区切る', () => {
    expect(dayStartJST(Date.UTC(2026, 11, 6, 14, 59))).toBe(Date.UTC(2026, 11, 5, 15, 0));
    expect(dayStartJST(Date.UTC(2026, 11, 6, 15, 0))).toBe(Date.UTC(2026, 11, 6, 15, 0));
  });
});

describe('decideAward（つける点）', () => {
  const now = Date.UTC(2026, 11, 6, 3, 0); // 日本時間12/6 12:00
  const yday = now - 24 * 3600_000;
  const r = (reason, target, at = now) => ({ reason, target, at });
  it('点数表', () => {
    expect(PTS).toEqual({ id: 1, clubFirst: 2, club: 1, want: 1, event: 2, clubMake: 3, board: 1, wakaru: 1 });
  });
  it('ID は1回だけ', () => {
    expect(decideAward('id', '', [], now)).toBe(1);
    expect(decideAward('id', '', [r('id', '')], now)).toBe(0);
  });
  it('初めてのクラブは2点、2つ目以降は1点、同じクラブは0点', () => {
    expect(decideAward('club', 'c-dokusho', [], now)).toBe(2);
    expect(decideAward('club', 'c-b', [r('club', 'c-dokusho', yday)], now)).toBe(1);
    expect(decideAward('club', 'c-dokusho', [r('club', 'c-dokusho', yday)], now)).toBe(0);
  });
  it('行きたいは予定ごとに1回、1日3回まで（前日の分は数えない）', () => {
    expect(decideAward('want', 'e1', [], now)).toBe(1);
    expect(decideAward('want', 'e1', [r('want', 'e1', yday)], now)).toBe(0);
    const three = [r('want', 'a'), r('want', 'b'), r('want', 'c')];
    expect(decideAward('want', 'd', three, now)).toBe(0);
    expect(decideAward('want', 'd', three.map((x) => ({ ...x, at: yday })), now)).toBe(1);
  });
  it('予定・旗は1日1回まで', () => {
    expect(decideAward('event', 'e1', [], now)).toBe(2);
    expect(decideAward('event', 'e2', [r('event', 'e1')], now)).toBe(0);
    expect(decideAward('event', 'e2', [r('event', 'e1', yday)], now)).toBe(2);
  });
  it('クラブを作るは1人1回まで', () => {
    expect(decideAward('club-make', 'c1', [], now)).toBe(3);
    expect(decideAward('club-make', 'c2', [r('club-make', 'c1', yday)], now)).toBe(0);
  });
  it('目安箱の投稿は1日1回だけ1点（前日の分は数えない）', () => {
    expect(decideAward('board', 'p1', [], now)).toBe(1);
    expect(decideAward('board', 'p2', [r('board', 'p1')], now)).toBe(0);
    expect(decideAward('board', 'p2', [r('board', 'p1', yday)], now)).toBe(1);
  });
  it('「わかる」は1日1回だけ1点、同じ投稿には二度つかない', () => {
    expect(decideAward('wakaru', 'p1', [], now)).toBe(1);
    expect(decideAward('wakaru', 'p2', [r('wakaru', 'p1')], now)).toBe(0);
    expect(decideAward('wakaru', 'p2', [r('wakaru', 'p1', yday)], now)).toBe(1);
    expect(decideAward('wakaru', 'p1', [r('wakaru', 'p1', yday)], now)).toBe(0);
  });
  it('チュートリアルの流れ：ID→読書会でLv2、書く＋わかるでLv3まであと1点', () => {
    expect(levelOf(PTS.id + PTS.clubFirst).lv).toBe(2);
    const t = PTS.id + PTS.clubFirst + PTS.board + PTS.wakaru;
    expect(levelOf(t).lv).toBe(2);
    expect(levelOf(t).next - t).toBe(1);
  });
  it('知らない理由は0点', () => {
    expect(decideAward('manual', 'x', [], now)).toBe(0);
    expect(decideAward('???', 'x', [], now)).toBe(0);
  });
});
