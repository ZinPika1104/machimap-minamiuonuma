// 工事中の一覧（public/works.js）
import { describe, it, expect, beforeAll } from 'vitest';

let buildWorks, KEEP;
beforeAll(async () => {
  globalThis.window = globalThis;
  await import('../public/works.js');
  ({ buildWorks, WORK_KEEP_DAYS: KEEP } = window.machiWorks);
});
// 日本時間の y年m月d日 h時（テストは日本時間の前提で書く。端末の時刻設定に左右されないよう UTC で作る）
const jst = (y, m, d, h = 0) => Date.UTC(y, m - 1, d, h) - 9 * 3600_000;
const ROADWORKS = [
  { id: 'bokushi', area: 'shio', name: '牧之通り', date: '2026-12-20', at: jst(2026, 12, 6), word: '完成' },
  { id: 'ilstreet', area: 'muika', name: '商店街のイルミ', date: '2026-12-19', at: jst(2026, 12, 5), word: '点灯' },
  { id: 'shinkansen', area: 'urasa', name: '新幹線の線路', date: '2027-01-06', at: jst(2026, 12, 6), word: '開通' },
];
const PLACES = [
  { id: 'kanetsugu', area: 'muika', name: '兼続庵', done: '2027-04' },
  { id: 'shoka', area: 'muika', name: '松下村塾', done: '2027-04', doneWord: 'オープン' },
  { id: 'urasa', area: 'urasa', name: '浦佐駅' },
];
const EVENTS = [
  { id: 'e1', plot: 'p-muika-3', title: '雪かき交流会', date: '2026-12-16', at: jst(2026, 12, 6) },
  { id: 'e2', place: 'goro', title: '鍋', when: '土曜' },
];
const run = (now) => buildWorks({ roadworks: ROADWORKS, places: PLACES, events: EVENTS, now });

describe('buildWorks（工事中の一覧）', () => {
  it('7日で一覧から外す', () => { expect(KEEP).toBe(7); });
  it('道の工事・完成予定の場所・空き地の開拓が、完成が近い順に並ぶ', () => {
    const w = run(jst(2026, 12, 6, 12));
    expect(w.map((x) => x.key)).toEqual(['ev:e1', 'rw:ilstreet', 'rw:bokushi', 'rw:shinkansen', 'place:kanetsugu', 'place:shoka']);
    expect(w.every((x) => !x.done)).toBe(true);
    expect(w.find((x) => x.key === 'rw:shinkansen')).toMatchObject({ name: '新幹線の線路', area: 'urasa', word: '開通', doneAt: jst(2027, 1, 6) });
    expect(w.find((x) => x.key === 'place:shoka').word).toBe('オープン');
    expect(w.find((x) => x.key === 'place:kanetsugu').word).toBe('完成');
    expect(w.find((x) => x.key === 'ev:e1')).toMatchObject({ name: '雪かき交流会', area: 'muika', word: '開催' });
  });
  it('完成した日の0時に「完成」になって先頭に来る', () => {
    const w = run(jst(2026, 12, 19, 0));
    expect(w[0]).toMatchObject({ key: 'rw:ilstreet', done: true });
    expect(run(jst(2026, 12, 18, 23)).find((x) => x.key === 'rw:ilstreet').done).toBe(false);
  });
  it('完成した順に新しいものが上', () => {
    const w = run(jst(2026, 12, 20, 1));
    expect(w.slice(0, 3).map((x) => x.key)).toEqual(['rw:bokushi', 'rw:ilstreet', 'ev:e1']);
  });
  it('完成から7日たった0時に一覧から外れる', () => {
    expect(run(jst(2026, 12, 25, 23)).some((x) => x.key === 'rw:ilstreet')).toBe(true);
    expect(run(jst(2026, 12, 26, 0)).some((x) => x.key === 'rw:ilstreet')).toBe(false);
  });
  it('年月だけの完成予定は、その月の1日0時に完成', () => {
    expect(run(jst(2027, 3, 31, 23)).find((x) => x.key === 'place:kanetsugu').done).toBe(false);
    expect(run(jst(2027, 4, 1, 0)).find((x) => x.key === 'place:kanetsugu').done).toBe(true);
  });
  it('日付のない旗や、形の違う日付は入らない', () => {
    const w = buildWorks({ roadworks: [], places: [], events: [...EVENTS, { id: 'e3', plot: 'p1', title: 'x', date: '12/30' }], now: jst(2026, 12, 6) });
    expect(w.map((x) => x.key)).toEqual(['ev:e1']);
  });
});
