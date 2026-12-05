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
  globalThis.location = { protocol: 'http:', host: 'localhost:8787' };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  globalThis.addEventListener = winEvents.addEventListener.bind(winEvents);
  globalThis.document = { visibilityState: 'visible', addEventListener: docEvents.addEventListener.bind(docEvents) };
  globalThis.WebSocket = FakeWS;
  FakeWS.all = [];
  vi.resetModules();
  await import('../public/cloud.js');
  const c = window.claude;
  return { c, db: await c.use('db'), room: await c.use('room'), winEvents, docEvents, ws: () => FakeWS.all.at(-1) };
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
});
