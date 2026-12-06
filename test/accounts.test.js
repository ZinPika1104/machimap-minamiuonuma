import { describe, it, expect } from 'vitest';
import { checkAid, checkPass, hashPass, verifyPass, peersFor } from '../src/accounts.js';

describe('checkAid（IDの決まり）', () => {
  it('半角英数字と _ で3〜16文字ならよい（大文字は小文字にそろえる）', () => {
    expect(checkAid('Taro_01')).toEqual({ aid: 'taro_01' });
    expect(checkAid('abc')).toEqual({ aid: 'abc' });
    expect(checkAid('a'.repeat(16))).toEqual({ aid: 'a'.repeat(16) });
  });
  it('短すぎ・長すぎ・使えない文字はエラー文を返す', () => {
    for (const bad of ['ab', 'a'.repeat(17), 'たろう', 'a b', 'a-b', '', null, 3]) {
      expect(typeof checkAid(bad).error).toBe('string');
    }
  });
});

describe('checkPass（あいことばの決まり）', () => {
  it('8〜64文字ならよい', () => {
    expect(checkPass('12345678')).toBeNull();
    expect(checkPass('あ'.repeat(64))).toBeNull();
  });
  it('7文字以下・65文字以上・文字列でないものはエラー文', () => {
    for (const bad of ['1234567', 'a'.repeat(65), null, 12345678]) expect(typeof checkPass(bad)).toBe('string');
  });
});

describe('hashPass / verifyPass（あいことばはそのまま保存しない）', () => {
  it('同じあいことばなら通り、違えば通らない。保存する値にあいことばが含まれない', async () => {
    const h = await hashPass('yukiguni-2026', 1000);
    expect(h.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(h.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(h)).not.toContain('yukiguni');
    expect(await verifyPass('yukiguni-2026', h)).toBe(true);
    expect(await verifyPass('yukiguni-2025', h)).toBe(false);
  });
  it('同じあいことばでも、塩が違うので保存する値は毎回変わる', async () => {
    const a = await hashPass('same-pass-1', 1000), b = await hashPass('same-pass-1', 1000);
    expect(a.hash).not.toBe(b.hash);
  });
});

describe('peersFor（同じ人の2台目は1人にまとめる）', () => {
  const list = [
    { peer: 'p1', uid: 'U', pAt: 10, presence: { nick: 'たろう(PC)' } },
    { peer: 'p2', uid: 'U', pAt: 20, presence: { nick: 'たろう(携帯)' } },
    { peer: 'p3', uid: 'V', pAt: 5, presence: { nick: 'はなこ' } },
    { peer: 'p4', uid: '', pAt: 1, presence: { nick: 'まだ名乗っていない人' } },
  ];
  it('ほかの人から見ると、たろうは最後に動いた携帯の1人だけ', () => {
    const got = peersFor('p3', list).map((p) => p.peer).sort();
    expect(got).toEqual(['p2', 'p3', 'p4']);
  });
  it('たろうのPCから見ると、自分（PC）だけが出て、携帯のたろうは出ない', () => {
    const got = peersFor('p1', list).map((p) => p.peer).sort();
    expect(got).toEqual(['p1', 'p3', 'p4']);
  });
  it('レベル（lv）があれば一緒に返す。なければ付けない', () => {
    const got = peersFor('p3', [{ ...list[2], lv: 2 }, list[3]]);
    expect(got.find((p) => p.peer === 'p3').lv).toBe(2);
    expect('lv' in got.find((p) => p.peer === 'p4')).toBe(false);
  });
  it('返す中身に uid を含めない（番号を他人に見せない）', () => {
    for (const p of peersFor('p3', list)) expect(p).toEqual({ peer: p.peer, presence: p.presence });
  });
  it('位置をまだ送っていない接続は出さない', () => {
    expect(peersFor('p1', [{ peer: 'p1', uid: 'U', pAt: 0, presence: null }])).toEqual([]);
  });
});
