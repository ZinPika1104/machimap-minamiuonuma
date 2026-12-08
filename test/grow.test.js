import { describe, it, expect } from 'vitest';
import { STAGE_NAMES, stagesFrom, stageOf, growNotice } from '../src/grow.js';

const AT = [0, 10, 30, 60, 100];

describe('stageOf', () => {
  it('合計で段階が決まる', () => {
    expect(stageOf(0, 1, AT)).toEqual({ n: 1, name: 'はじまりの集落', next: { name: '村', need: 10 } });
    expect(stageOf(10, 1, AT)).toEqual({ n: 2, name: '村', next: { name: '町', need: 20 } });
    expect(stageOf(100, 1, AT)).toEqual({ n: 5, name: '市', next: null });
  });
  it('下がらない：合計が減っても届いた段階のまま', () => {
    expect(stageOf(5, 3, AT)).toEqual({ n: 3, name: '町', next: { name: 'にぎわう町', need: 55 } });
  });
  it('一気に2段階こえたら上のほう', () => {
    expect(stageOf(35, 1, AT).n).toBe(3);
  });
  it('おかしな値は段階1', () => {
    expect(stageOf(NaN, 0, AT).n).toBe(1);
    expect(stageOf(-3, undefined, AT).n).toBe(1);
  });
});

describe('stagesFrom', () => {
  it('GROW_AT が正しければ使う', () => {
    expect(stagesFrom({ GROW_AT: '[0,5,10,20,40]' })).toEqual([0, 5, 10, 20, 40]);
  });
  it('長さ違い・減っている・0始まりでない・壊れたJSONは使わない', () => {
    for (const v of ['[0,5]', '[0,5,4,20,40]', '[1,5,10,20,40]', 'x']) {
      expect(stagesFrom({ GROW_AT: v })).toBe(stagesFrom({}));
    }
  });
});

it('growNotice の文面', () => {
  expect(growNotice('町')).toEqual({ title: 'まちマップ南魚沼', body: '街が「町」に育ちました。みんなの足あとのおかげです', url: '/' });
  expect(STAGE_NAMES.length).toBe(5);
});
