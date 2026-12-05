// 街の部屋：共有データ（SQLite）と、いま街にいる人（接続ごとに保持）
import { DurableObject } from 'cloudflare:workers';
import { COLS, checkWrite, makeLimiter } from './rules.js';

const MAX_CONN = 220;
const PEERS_EVERY = 200; // ms
const MAX_PRES_BYTES = 2000;

export class Town extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (col, id))');
    // ping には部屋を起こさずに pong と返す（無料枠の節約）
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.limits = new WeakMap(); // ws -> {write, pres}（休止で消えても作り直す）
    this.peersTimer = null;
    this.bootAt = Date.now(); // 部屋が起動した時刻（巻き戻しの再起動を確かめる）
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/admin') return this.admin(req);
    if (url.pathname === '/health') return Response.json({ bootAt: this.bootAt });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket only', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    if (this.ctx.getWebSockets().length > MAX_CONN) {
      server.close(1013, 'いま満員です');
      return new Response(null, { status: 101, webSocket: client });
    }
    server.serializeAttachment({ peer: crypto.randomUUID().slice(0, 8), uid: '', presence: null, subs: [] });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- データ ----
  rows(col) {
    return this.sql.exec('SELECT id, v FROM docs WHERE col = ?', col).toArray().map((r) => ({ id: r.id, v: JSON.parse(r.v) }));
  }
  getDoc(col, id) {
    const r = this.sql.exec('SELECT v FROM docs WHERE col = ? AND id = ?', col, id).toArray()[0];
    return r ? JSON.parse(r.v) : null;
  }
  count(col) {
    return this.sql.exec('SELECT COUNT(*) AS n FROM docs WHERE col = ?', col).one().n;
  }
  put(col, id, v) {
    this.sql.exec('INSERT INTO docs (col, id, v) VALUES (?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET v = excluded.v', col, id, JSON.stringify(v));
  }
  remove(col, id) {
    this.sql.exec('DELETE FROM docs WHERE col = ? AND id = ?', col, id);
  }
  broadcastSnap(col) {
    const msg = JSON.stringify({ t: 'snap', col, docs: this.rows(col) });
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.deserializeAttachment()?.subs?.includes(col)) this.safeSend(ws, msg);
    }
  }

  // ---- 通信 ----
  safeSend(ws, data) {
    try { ws.send(typeof data === 'string' ? data : JSON.stringify(data)); } catch { /* 切れた接続は無視 */ }
  }
  lim(ws) {
    let l = this.limits.get(ws);
    if (!l) { l = { write: makeLimiter(20, 10_000), pres: makeLimiter(5, 1000) }; this.limits.set(ws, l); }
    return l;
  }

  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const att = ws.deserializeAttachment() || { peer: crypto.randomUUID().slice(0, 8), uid: '', presence: null, subs: [] };
    const reply = (o) => this.safeSend(ws, { rid: m.rid, ...o });
    const fail = (msg) => reply({ t: 'err', msg });
    try {
      switch (m.t) {
        case 'hello':
          if (typeof m.uid === 'string' && m.uid.length <= 80) att.uid = m.uid;
          ws.serializeAttachment(att);
          this.schedulePeers();
          return;
        case 'sub':
          if (!Object.hasOwn(COLS, m.col)) return fail('知らない種類のデータです');
          if (!att.subs.includes(m.col)) att.subs.push(m.col);
          ws.serializeAttachment(att);
          this.safeSend(ws, { t: 'snap', col: m.col, docs: this.rows(m.col) });
          return;
        case 'get': {
          if (!Object.hasOwn(COLS, m.col)) return fail('知らない種類のデータです');
          const v = typeof m.id === 'string' ? this.getDoc(m.col, m.id) : null;
          return reply({ t: 'ok', exists: !!v, v });
        }
        case 'pres': {
          if (!this.lim(ws).pres()) return; // 多すぎる位置は捨てる
          const p = m.p;
          if (!p || typeof p !== 'object' || Array.isArray(p) || JSON.stringify(p).length > MAX_PRES_BYTES) return;
          att.presence = p;
          ws.serializeAttachment(att);
          this.schedulePeers();
          return;
        }
        case 'set': case 'update': case 'add': case 'del':
          return this.write(ws, m, reply, fail);
        default:
          return;
      }
    } catch (e) {
      return fail('うまく処理できませんでした');
    }
  }

  write(ws, m, reply, fail) {
    if (!this.lim(ws).write()) return fail('書き込みが多すぎます。少し待ってください');
    const col = m.col;
    if (m.t === 'del') {
      const err = checkWrite(col, m.id, {});
      if (err) return fail(err);
      this.remove(col, m.id);
      this.broadcastSnap(col);
      return reply({ t: 'ok' });
    }
    const id = m.t === 'add' ? crypto.randomUUID() : m.id;
    let v = m.v;
    if (m.t === 'update') {
      const cur = typeof id === 'string' ? this.getDoc(col, id) : null;
      if (!cur) return fail('更新するデータが見つかりません');
      if (v && typeof v === 'object' && !Array.isArray(v)) v = { ...cur, ...v };
    }
    const err = checkWrite(col, id, v);
    if (err) return fail(err);
    if (m.t !== 'update' && !this.getDoc(col, id) && this.count(col) >= COLS[col]) return fail('これ以上は登録できません');
    this.put(col, id, v);
    this.broadcastSnap(col);
    return reply({ t: 'ok', id });
  }

  // ---- いま街にいる人 ----
  schedulePeers() {
    if (this.peersTimer) return;
    this.peersTimer = setTimeout(() => { this.peersTimer = null; this.sendPeers(); }, PEERS_EVERY);
  }
  sendPeers() {
    const socks = this.ctx.getWebSockets();
    const peers = [];
    for (const ws of socks) {
      const a = ws.deserializeAttachment();
      if (a?.presence) peers.push({ peer: a.peer, presence: a.presence });
    }
    for (const ws of socks) {
      const a = ws.deserializeAttachment();
      this.safeSend(ws, { t: 'peers', you: a?.peer, peers });
    }
  }
  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch { /* すでに閉じている */ }
    this.schedulePeers();
  }
  async webSocketError() {
    this.schedulePeers();
  }

  // ---- 運営用 ----
  async admin(req) {
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'JSONで送ってください' }, { status: 400 }); }
    // 巻き戻し：at（ミリ秒の時刻、30日以内）の状態に戻す。荒らされたときの最後の手段
    if (body?.op === 'restore') {
      // 戻し先は bookmark（記録しておいた位置）か at（ミリ秒の時刻）で指定する
      const at = Number(body.at);
      const given = typeof body.bookmark === 'string' && /^[0-9a-f-]{20,100}$/.test(body.bookmark) ? body.bookmark : null;
      if (!given && (!Number.isFinite(at) || at > Date.now() || at < Date.now() - 30 * 864e5)) return Response.json({ error: 'at は30日以内の過去の時刻です' }, { status: 400 });
      let bookmark;
      try {
        bookmark = given || await this.ctx.storage.getBookmarkForTime(at);
        await this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
      } catch (e) {
        return Response.json({ error: 'この環境では巻き戻しが使えません（手元の試験環境では使えません）', detail: String(e?.message || e) }, { status: 501 });
      }
      for (const ws of this.ctx.getWebSockets()) { try { ws.close(1012, '巻き戻しのため再接続します'); } catch { /* 閉じ済み */ } }
      // 再起動（op: reboot）したときに巻き戻しが完了する
      return Response.json({ ok: true, bookmark, current: await this.ctx.storage.getCurrentBookmark(), bootAt: this.bootAt });
    }
    // 部屋を再起動する（この返事は届かず、呼び出し側ではエラーになる）
    if (body?.op === 'reboot') this.ctx.abort('巻き戻しのため再起動');
    // 調査用：起動時刻・いまの位置・予定の件数
    if (body?.op === 'status') {
      let current = null;
      try { current = await this.ctx.storage.getCurrentBookmark(); } catch (e) { current = 'なし: ' + String(e?.message || e); }
      let forAt = null;
      if (Number.isFinite(Number(body.at))) { try { forAt = await this.ctx.storage.getBookmarkForTime(Number(body.at)); } catch (e) { forAt = 'なし: ' + String(e?.message || e); } }
      return Response.json({ now: Date.now(), bootAt: this.bootAt, current, forAt, events: this.count('events') });
    }
    if (!Object.hasOwn(COLS, body?.col)) return Response.json({ error: '知らない種類のデータです' }, { status: 400 });
    if (body.op === 'list') return Response.json({ docs: this.rows(body.col) });
    if (body.op === 'del' && typeof body.id === 'string') {
      this.remove(body.col, body.id);
      this.broadcastSnap(body.col);
      return Response.json({ ok: true });
    }
    return Response.json({ error: 'op は list・del・restore・reboot・status です' }, { status: 400 });
  }
}
