// ブラウザ側の窓口（public/cloud.js）を、にせの接続で確かめる
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; this.ls = {}; this.closed = false; FakeWS.all.push(this); }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); }
  fire(t, e = {}) { for (const f of this.ls[t] || []) f(e); }
  send(s) { if (this.closed) throw new Error('closed'); this.sent.push(s); }
  close() { if (this.closed) return; this.closed = true; this.fire('close', {}); }
  open() { this.fire('open'); }
  msg(o) { this.fire('message', { data: typeof o === 'string' ? o : JSON.stringify(o) }); }
  types() { return this.sent.map((s) => { try { return JSON.parse(s).t; } catch { return s; } }); }
}

async function load() {
  const winEvents = new EventTarget(), docEvents = new EventTarget();
  globalThis.window = globalThis;
  globalThis.location = { protocol: 'http:', host: 'localhost:8787', reload: vi.fn() };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.addEventListener = winEvents.addEventListener.bind(winEvents);
  globalThis.document = { visibilityState: 'visible', addEventListener: docEvents.addEventListener.bind(docEvents) };
  globalThis.WebSocket = FakeWS;
  FakeWS.all = [];
  vi.resetModules();
  await import('../public/cloud.js');
  const c = window.claude;
  return { c, store, acct: window.machiAcct, db: await c.use('db'), room: await c.use('room'), winEvents, docEvents, ws: () => FakeWS.all.at(-1) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('cloud.js', () => {
  it('つながっていないときの書き込みはすぐ失敗し、あとで送られない', async () => {
    const { db, ws } = await load();
    let failed = false;
    db.collection('clubs').add({ name: 'x' }).catch(() => { failed = true; });
    await vi.advanceTimersByTimeAsync(10);
    expect(failed).toBe(true);
    ws().open();
    expect(ws().types()).not.toContain('add');
  });

  it('位置は1秒に1回までにまとめ、最後の位置は必ず送る', async () => {
    const { room, ws } = await load();
    ws().open();
    for (let i = 0; i < 10; i++) room.presence({ x: i });
    const pres = () => ws().sent.map((s) => JSON.parse(s)).filter((m) => m.t === 'pres');
    expect(pres().length).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pres().length).toBe(2);
    expect(pres().at(-1).p.x).toBe(9);
    await vi.advanceTimersByTimeAsync(3000);
    expect(pres().length).toBe(2);
  });

  it('25秒ごとに ping を送り、40秒なにも届かなければつなぎ直す', async () => {
    const { ws } = await load();
    const first = ws();
    first.open();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(first.sent).toContain('ping');
    await vi.advanceTimersByTimeAsync(16_000);
    expect(first.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWS.all.length).toBe(2);
  });

  it('pong などが届いていれば切らない', async () => {
    const { ws } = await load();
    const first = ws();
    first.open();
    for (let i = 0; i < 4; i++) { await vi.advanceTimersByTimeAsync(20_000); first.msg('pong'); }
    expect(first.closed).toBe(false);
  });

  it('電波が戻ったら待たずにすぐつなぎ直す', async () => {
    const { winEvents, ws } = await load();
    ws().close(); await vi.advanceTimersByTimeAsync(1000);
    ws().close(); await vi.advanceTimersByTimeAsync(2000);
    ws().close(); await vi.advanceTimersByTimeAsync(4000);
    ws().close(); // 次は8秒待ちのはず
    const before = FakeWS.all.length;
    winEvents.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(FakeWS.all.length).toBe(before + 1);
  });

  it('画面に戻ったときも、切れていればすぐつなぎ直す', async () => {
    const { docEvents, ws } = await load();
    ws().close();
    const before = FakeWS.all.length;
    docEvents.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(10);
    expect(FakeWS.all.length).toBe(before + 1);
  });

  it('IDを作ると acct-make を送り、成功したらこの機械にIDを覚える', async () => {
    const { acct, store, ws } = await load();
    ws().open();
    const p = acct.make('Taro_01', 'yukiguni-2026', { nick: 'たろう', col: '#ff4f8b' });
    const sent = JSON.parse(ws().sent.at(-1));
    expect(sent).toMatchObject({ t: 'acct-make', aid: 'Taro_01', pass: 'yukiguni-2026', prof: { nick: 'たろう' } });
    ws().msg({ t: 'ok', rid: sent.rid, aid: 'taro_01' });
    await p;
    expect(store.get('machi-aid')).toBe('taro_01');
    expect(acct.current()).toBe('taro_01');
  });

  it('IDで入ると、この機械の番号をアカウントの番号に替えて読み込み直す', async () => {
    const { acct, store, ws } = await load();
    ws().open();
    const p = acct.login('taro_01', 'yukiguni-2026');
    const sent = JSON.parse(ws().sent.at(-1));
    expect(sent).toMatchObject({ t: 'acct-login', aid: 'taro_01' });
    ws().msg({ t: 'ok', rid: sent.rid, aid: 'taro_01', uid: 'U-ACCOUNT', prof: { nick: 'たろう', col: '#ff4f8b' } });
    await p;
    expect(store.get('machi-uid')).toBe('U-ACCOUNT');
    expect(store.get('machi-aid')).toBe('taro_01');
    expect(JSON.parse(store.get('machi-prof'))).toEqual({ nick: 'たろう', col: '#ff4f8b' });
    expect(location.reload).toHaveBeenCalled();
  });

  it('あいことばが違えば失敗し、この機械の番号は変わらない', async () => {
    const { acct, store, ws } = await load();
    ws().open();
    const before = store.get('machi-uid');
    const p = acct.login('taro_01', 'wrong-pass');
    const sent = JSON.parse(ws().sent.at(-1));
    ws().msg({ t: 'err', rid: sent.rid, msg: 'IDかあいことばが違います' });
    await expect(p).rejects.toThrow('IDかあいことばが違います');
    expect(store.get('machi-uid')).toBe(before);
    expect(location.reload).not.toHaveBeenCalled();
  });

  it('この機械からぬけると、IDを忘れて新しい番号で読み込み直す', async () => {
    const { acct, store } = await load();
    store.set('machi-aid', 'taro_01');
    const before = store.get('machi-uid');
    acct.logout();
    expect(store.has('machi-aid')).toBe(false);
    expect(store.get('machi-uid')).not.toBe(before);
    expect(location.reload).toHaveBeenCalled();
  });

  it('IDで入っている機械は、hello でIDも伝える', async () => {
    const { store, ws } = await load();
    store.set('machi-aid', 'taro_01');
    ws().open();
    expect(JSON.parse(ws().sent[0])).toMatchObject({ t: 'hello', aid: 'taro_01' });
  });

  it('運営がIDを消したと知らされたら、IDを忘れて新しい番号で読み込み直す', async () => {
    const { store, ws } = await load();
    store.set('machi-aid', 'taro_01');
    const before = store.get('machi-uid');
    ws().open();
    ws().msg({ t: 'acct-gone' });
    expect(store.has('machi-aid')).toBe(false);
    expect(store.get('machi-uid')).not.toBe(before);
    expect(location.reload).toHaveBeenCalled();
  });
  it('自分の点（pts）を覚えて、知らせる先に渡す', async () => {
    const { ws } = await load();
    const got = [];
    window.machiPts.on((m) => got.push(m.total));
    expect(window.machiPts.last).toBe(null);
    ws().open();
    ws().msg({ t: 'pts', total: 3, lv: 2, cur: 3, next: 6, dokusho: true, items: [], up: true });
    expect(window.machiPts.last.lv).toBe(2);
    expect(got).toEqual([3]);
  });
  it('街の育ちぐあい（grow）を覚えて、知らせる先に渡す', async () => {
    const { ws } = await load();
    const got = [];
    window.machiGrow.on((m) => got.push(m.name));
    expect(window.machiGrow.last).toBe(null);
    ws().open();
    const g = { t: 'grow', n: 2, name: '村', total: 12, next: { name: '町', need: 18 }, upAt: 1, up: true };
    ws().msg(g);
    expect(window.machiGrow.last).toEqual(g);
    expect(got).toEqual(['村']);
  });
  it('名札の一覧にレベル（lv）を通す', async () => {
    const { room, ws } = await load();
    let peers = null;
    room.onPeers((ch) => { peers = ch.peers; });
    ws().open();
    ws().msg({ t: 'peers', you: 'p1', peers: [{ peer: 'p1', presence: {}, lv: 2 }, { peer: 'p2', presence: {} }] });
    expect(peers[0].lv).toBe(2);
    expect(peers[1].lv).toBe(undefined);
  });
  it('レベルアップの知らせ（lvup・lvups）を覚えて、知らせる先に渡す', async () => {
    const { ws } = await load();
    const got = [];
    window.machiLvup.on((ev) => got.push(ev.t + ':' + (ev.nick || ev.list.length)));
    ws().open();
    ws().msg({ t: 'lvups', list: [{ nick: 'はな', lv: 2, at: 1 }] });
    ws().msg({ t: 'lvup', nick: 'みく', lv: 3, at: 2, peers: ['p9'] });
    expect(got).toEqual(['lvups:1', 'lvup:みく']);
    expect(window.machiLvup.list.map((x) => x.nick)).toEqual(['はな', 'みく']);
  });
  it('IDを作る・入るの返事の入場券（tok）を覚え、次の hello で送る', async () => {
    const { acct, store, ws } = await load();
    ws().open();
    const p = acct.make('Taro_01', 'yukiguni-2026', { nick: 'たろう' });
    const sent = JSON.parse(ws().sent.at(-1));
    ws().msg({ t: 'ok', rid: sent.rid, aid: 'taro_01', tok: 'T'.repeat(32) });
    await p;
    expect(store.get('machi-tok')).toBe('T'.repeat(32));
    const q = acct.login('taro_01', 'yukiguni-2026');
    const s2 = JSON.parse(ws().sent.at(-1));
    ws().msg({ t: 'ok', rid: s2.rid, aid: 'taro_01', uid: 'U-ACCOUNT', tok: 'K'.repeat(32) });
    await q;
    expect(store.get('machi-tok')).toBe('K'.repeat(32));
    ws().close(); await vi.advanceTimersByTimeAsync(1100); ws().open();
    expect(JSON.parse(ws().sent[0])).toMatchObject({ t: 'hello', aid: 'taro_01', tok: 'K'.repeat(32) });
  });
  it('部屋から入場券（tok）が届いたら覚える。ぬけたら忘れる', async () => {
    const { acct, store, ws } = await load();
    store.set('machi-aid', 'taro_01');
    ws().open();
    ws().msg({ t: 'tok', tok: 'Z'.repeat(32) });
    expect(store.get('machi-tok')).toBe('Z'.repeat(32));
    acct.logout();
    expect(store.has('machi-tok')).toBe(false);
  });
  it('掲示板：sub で board-sub を送り、つなぎ直しで送り直し、届いた board を渡す', async () => {
    const { ws } = await load();
    ws().open();
    const got = [];
    const off = window.machiBoard.sub((m) => got.push(m));
    expect(ws().types()).toContain('board-sub');
    ws().msg({ t: 'board', posts: [], tano: { 'rw:shinkansen': { n: 1, me: true } } });
    expect(got.at(-1).tano['rw:shinkansen'].n).toBe(1);
    ws().close(); await vi.advanceTimersByTimeAsync(1100); ws().open();
    expect(ws().types()).toContain('board-sub');
    off();
    ws().msg({ t: 'board', posts: [], tano: {} });
    expect(got.length).toBe(1);
  });
  it('掲示板：楽しみを押すと board-react を送り、返事で終わる', async () => {
    const { ws } = await load();
    ws().open();
    const p = window.machiBoard.react('tanoshimi', 'rw:shinkansen', true);
    const sent = JSON.parse(ws().sent.at(-1));
    expect(sent).toMatchObject({ t: 'board-react', kind: 'tanoshimi', target: 'rw:shinkansen', on: true });
    ws().msg({ t: 'ok', rid: sent.rid });
    await p;
  });
});
