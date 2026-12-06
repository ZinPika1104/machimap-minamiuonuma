import { describe, it, expect } from 'vitest';
import { CLUB_CAP, MY_MAX, capOf, isFixed, newCode, checkClubInput, joinRole, canAct, publicClub } from '../src/clubs.js';

describe('クラブの数字', () => {
  it('定員50人（読書会は200人）、1人3クラブまで', () => {
    expect([CLUB_CAP, MY_MAX, capOf('x'), capOf('c-dokusho')]).toEqual([50, 3, 50, 200]);
    expect(isFixed('c-dokusho')).toBe(true);
    expect(isFixed('toString')).toBe(false);
  });
});

describe('newCode', () => {
  it('6文字で、まぎらわしい文字（0・O・1・I）を使わない', () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
});

describe('checkClubInput（クラブを作るときの中身）', () => {
  const ok = { name: ' 雪かき部 ', mark: '雪だるま', col: '#ff8800', join: 'approve', about: ' 雪をかく ' };
  it('前後の空白を除き、マークは1文字、名前12字・紹介40字まで', () => {
    expect(checkClubInput(ok)).toEqual({ club: { name: '雪かき部', mark: '雪', col: '#ff8800', join: 'approve', about: '雪をかく' } });
    expect(checkClubInput({ ...ok, name: 'あ'.repeat(20) }).club.name).toBe('あ'.repeat(12));
  });
  it('名前・マークなし、色や入り方がおかしいものは断る', () => {
    for (const v of [null, { ...ok, name: ' ' }, { ...ok, mark: '' }, { ...ok, col: 'red' }, { ...ok, join: 'secret' }]) expect(checkClubInput(v).error).toBeTruthy();
  });
});

describe('joinRole（入るときの立場）', () => {
  it('だれでも入れる → メンバー、許可が必要 → 申請中', () => {
    expect(joinRole({ join: 'open' })).toEqual({ role: 'member' });
    expect(joinRole({ join: 'approve' })).toEqual({ role: 'pending' });
    expect(joinRole({})).toEqual({ role: 'pending' });
  });
  it('招待：コードが合えばメンバー（小文字・空白も可）、ちがえば断る', () => {
    const c = { join: 'invite', code: 'AB23CD' };
    expect(joinRole(c, ' ab23cd ')).toEqual({ role: 'member' });
    expect(joinRole(c, 'AB23CE').error).toBeTruthy();
    expect(joinRole(c, '').error).toBeTruthy();
    expect(joinRole({ join: 'invite', code: '' }, '').error).toBeTruthy();
  });
});

describe('canAct（代表・副代表の操作）', () => {
  it('メンバー・申請中・入っていない人は何もできない', () => {
    for (const a of ['member', 'pending', null]) expect(canAct(a, 'ok', 'pending', false)).toBeTruthy();
  });
  it('承認・断るは申請中の人だけ。副代表もできる', () => {
    expect(canAct('sub', 'ok', 'pending', false)).toBeNull();
    expect(canAct('leader', 'no', 'pending', false)).toBeNull();
    expect(canAct('leader', 'ok', 'member', false)).toBeTruthy();
  });
  it('外す：代表は外せない', () => {
    expect(canAct('sub', 'kick', 'member', false)).toBeNull();
    expect(canAct('sub', 'kick', 'leader', false)).toBeTruthy();
    expect(canAct('leader', 'kick', undefined, false)).toBeTruthy();
  });
  it('副代表にする・戻す・代表を渡すは代表だけ。組み込みのクラブは代表を渡せない', () => {
    expect(canAct('leader', 'sub', 'member', false)).toBeNull();
    expect(canAct('sub', 'sub', 'member', false)).toBeTruthy();
    expect(canAct('leader', 'mem', 'sub', false)).toBeNull();
    expect(canAct('leader', 'boss', 'sub', false)).toBeNull();
    expect(canAct('leader', 'boss', 'pending', false)).toBeTruthy();
    expect(canAct('leader', 'boss', 'member', true)).toBeTruthy();
    expect(canAct('leader', 'hack', 'member', false)).toBeTruthy();
  });
});

describe('publicClub', () => {
  it('招待コードを外す', () => {
    expect(publicClub({ name: 'a', code: 'AB23CD', join: 'invite' })).toEqual({ name: 'a', join: 'invite' });
  });
});
