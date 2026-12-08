// 街の部屋：共有データ（SQLite）と、いま街にいる人（接続ごとに保持）
import { DurableObject } from 'cloudflare:workers';
import { COLS, checkWrite, makeLimiter, keyMatches } from './rules.js';
import { checkTarget, checkPostText, postsToday, POST_PER_DAY, MAX_POSTS, HIDE_AT } from './board.js';
import { checkAid, checkPass, hashPass, verifyPass, peersFor } from './accounts.js';
import { allowedEndpoint, sendPush } from './webpush.js';
import { noticeFor, quotaOk, dokushoNotice, TOWN_MS, TOWN_MAX_DEFAULT, TOWN_MAX_LIMIT } from './notify.js';
import { levelOf, decideAward } from './points.js';
import { FIXED, isFixed, capOf, MY_MAX, IN_CLUB, newCode, checkClubInput, joinRole, canAct, publicClub } from './clubs.js';
import { checkMeet, nextFire, meetNotice } from './meet.js';
import { checkChatText, chatNotice, CHAT_PER_MIN, CHAT_KEEP, CHAT_PAGE, CHAT_PUSH_GAP, CHAT_HIDE_AT } from './chat.js';
import { stagesFrom, stageOf, growNotice } from './grow.js';

const MAX_CONN = 220;
const PEERS_EVERY = 200; // ms
const MAX_PRES_BYTES = 2000;
const MAX_ACCTS = 3000;
const MAX_PUSH_SUBS = 3000;
const PUSH_BATCH = 10; // 1回のタイマーで送る台数（無料プランの上限に合わせて小さく区切る）
const PUSH_SUBJECT = 'https://machimap-minamiuonuma.otayuki1104.workers.dev';
const FIXED_CLUB_IDS = Object.keys(FIXED); // マップに組み込みのクラブ（共有データにクラブの記録がない）
const LVUP_KEEP_MS = 3600_000, LVUP_MAX = 3; // 流れる欄に出すレベルアップ：1時間以内の最新3件
const DOKUSHO = 'c-dokusho'; // チュートリアルで入る読書会
const FAIL_MAX = 5, FAIL_WINDOW = 10 * 60_000; // 同じIDで間違えられるのは10分に5回まで

export class Town extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (col, id))');
    // アカウント：ID・本人の番号・あいことば（元に戻せない形）・名前と色
    this.sql.exec('CREATE TABLE IF NOT EXISTS accounts (aid TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, rec TEXT NOT NULL, prof TEXT, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS acct_fail (aid TEXT NOT NULL, at INTEGER NOT NULL)');
    // 通知：受け取る機械・出した記録・送信待ち・設定（一時停止）
    this.sql.exec('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, uid TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS push_log (uid TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS push_queue (n INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL, payload TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    // ポイント：同じ理由と対象の組み合わせは1回だけ。抜けても減らない
    this.sql.exec('CREATE TABLE IF NOT EXISTS points (uid TEXT NOT NULL, reason TEXT NOT NULL, target TEXT NOT NULL, pts INTEGER NOT NULL, at INTEGER NOT NULL, note TEXT, PRIMARY KEY (uid, reason, target))');
    this.backfillPoints();
    // 掲示板：入場券（ID作成・ログインで配る。掲示板の操作で本人を確かめる）とリアクション
    try { this.sql.exec('ALTER TABLE accounts ADD COLUMN tok TEXT'); } catch { /* もうある */ }
    this.sql.exec('CREATE TABLE IF NOT EXISTS board_posts (id TEXT PRIMARY KEY, uid TEXT NOT NULL, nick TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS board_reports (uid TEXT NOT NULL, post TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, post))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS board_reacts (uid TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, kind, target))');
    try { this.sql.exec('ALTER TABLE board_posts ADD COLUMN restored INTEGER NOT NULL DEFAULT 0'); } catch { /* もうある */ } // 運営が戻した印
    this.sql.exec('CREATE TABLE IF NOT EXISTS board_log (uid TEXT NOT NULL, at INTEGER NOT NULL)'); // 書いた記録（消しても残す。1日の上限に使う）
    this.sql.exec('CREATE INDEX IF NOT EXISTS board_reacts_target ON board_reacts (kind, target)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meet_remind (club TEXT PRIMARY KEY, at INTEGER NOT NULL)'); // クラブの定例：次に通知を出す時刻
    this.boardTimer = null;
    // クラブのチャット：書き込み・報告・どこまで読んだか・最後に通知した時刻・通知を切ったクラブ
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat_msgs (id TEXT PRIMARY KEY, club TEXT NOT NULL, uid TEXT NOT NULL, nick TEXT NOT NULL, col TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, restored INTEGER NOT NULL DEFAULT 0)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS chat_msgs_club ON chat_msgs (club, at)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat_reports (uid TEXT NOT NULL, msg TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, msg))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat_reads (uid TEXT NOT NULL, club TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, club))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat_push (uid TEXT NOT NULL, club TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, club))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat_mute (uid TEXT NOT NULL, club TEXT NOT NULL, PRIMARY KEY (uid, club))');
    // 街の育ちぐあい：まだ覚えていなければ、今の段階を黙って覚える（今ある合計で公開しても知らせを出さない）
    this.growReached();
    this.growSent = null; // 最後に全員へ配った合計（最初の sendPeers で決まり、変わったら配り直す）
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
  memberDocs(uid) {
    return this.sql.exec("SELECT id, v FROM docs WHERE col = 'members' AND json_extract(v, '$.uid') = ?", uid).toArray().map((r) => ({ id: r.id, v: JSON.parse(r.v) }));
  }
  /** その本人の番号でIDが作られているか（IDは必須。2026-12-06 社長） */
  hasAcct(uid) {
    return !!uid && this.sql.exec('SELECT 1 FROM accounts WHERE uid = ?', uid).toArray().length > 0;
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
  /** みんなに配る形（クラブの招待コードは外す） */
  pubRows(col) {
    const docs = this.rows(col);
    return col === 'clubs' ? docs.map((d) => ({ id: d.id, v: publicClub(d.v) })) : docs;
  }
  broadcastSnap(col) {
    const msg = JSON.stringify({ t: 'snap', col, docs: this.pubRows(col) });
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
          att.ok = false;
          {
            const row = typeof m.aid === 'string' ? this.sql.exec('SELECT tok FROM accounts WHERE aid = ? AND uid = ?', m.aid, att.uid).toArray()[0] : null;
            if (row?.tok) att.ok = typeof m.tok === 'string' && keyMatches(m.tok, row.tok);
            else if (row) { // 入場券ができる前からIDで入っている機械：入り直しなしで一度だけ配る（2026-12-06 社長）。
              // 番号とIDを知る他人が先にもらう危険は受け入れる。起きたら運営があいことばを付け直すと入場券も作り直され、止められる
              const tok = this.newTok();
              this.sql.exec('UPDATE accounts SET tok = ? WHERE aid = ?', tok, m.aid);
              this.safeSend(ws, { t: 'tok', tok });
              att.ok = true;
            }
          }
          ws.serializeAttachment(att);
          // 消されたIDで入ったままの機械には、ぬけてもらう
          if (typeof m.aid === 'string' && !this.sql.exec('SELECT 1 FROM accounts WHERE aid = ? AND uid = ?', m.aid, att.uid).toArray().length) this.safeSend(ws, { t: 'acct-gone' });
          else if (this.hasAcct(att.uid)) {
            this.safeSend(ws, this.ptsMsg(att.uid));
            if (att.ok) this.safeSend(ws, this.unreadMsg(att.uid));
          }
          this.safeSend(ws, this.lvupsMsg());
          this.safeSend(ws, this.growMsg());
          this.schedulePeers();
          return;
        case 'sub':
          if (!Object.hasOwn(COLS, m.col)) return fail('知らない種類のデータです');
          if (!att.subs.includes(m.col)) att.subs.push(m.col);
          ws.serializeAttachment(att);
          this.safeSend(ws, { t: 'snap', col: m.col, docs: this.pubRows(m.col) });
          return;
        case 'get': {
          if (!Object.hasOwn(COLS, m.col)) return fail('知らない種類のデータです');
          const v = typeof m.id === 'string' ? this.getDoc(m.col, m.id) : null;
          return reply({ t: 'ok', exists: !!v, v: m.col === 'clubs' ? publicClub(v) : v });
        }
        case 'pres': {
          if (!this.lim(ws).pres()) return; // 多すぎる位置は捨てる
          if (!this.hasAcct(att.uid)) return; // IDのない機械は街を歩けない（眺めるだけ）
          const p = m.p;
          if (!p || typeof p !== 'object' || Array.isArray(p) || JSON.stringify(p).length > MAX_PRES_BYTES) return;
          att.presence = p;
          att.pAt = Date.now();
          ws.serializeAttachment(att);
          this.schedulePeers();
          return;
        }
        case 'set': case 'update': case 'add': case 'del':
          return this.write(ws, m, reply, fail);
        case 'acct-make': case 'acct-login': case 'acct-prof': case 'acct-del':
          return await this.account(ws, att, m, reply, fail);
        case 'push-sub': case 'push-unsub':
          return this.pushSub(ws, att, m, reply, fail);
        case 'board-sub':
          att.board = true;
          ws.serializeAttachment(att);
          this.safeSend(ws, this.boardMsg(att.uid));
          return;
        case 'board-react':
          return this.boardReact(ws, att, m, reply, fail);
        case 'board-post':
          return this.boardPost(ws, att, m, reply, fail);
        case 'board-del':
          return this.boardDel(ws, att, m, reply, fail);
        case 'board-report':
          return this.boardReport(ws, att, m, reply, fail);
        case 'club-make': case 'club-join': case 'club-leave': case 'club-act': case 'club-code': case 'club-meet': case 'club-zoom':
          return this.club(ws, att, m, reply, fail);
        case 'chat-open': case 'chat-close': case 'chat-send': case 'chat-del': case 'chat-report': case 'chat-mute':
          return this.chat(ws, att, m, reply, fail);
        default:
          return;
      }
    } catch (e) {
      return fail('うまく処理できませんでした');
    }
  }

  write(ws, m, reply, fail) {
    if (!this.lim(ws).write()) return fail('書き込みが多すぎます。少し待ってください');
    if (!this.hasAcct(ws.deserializeAttachment()?.uid)) return fail('IDを作るか、IDで入ってから使えます');
    const col = m.col;
    // クラブとメンバーは専用の操作（club-…）だけで変える。部屋の側で決まりを守るため
    if (col === 'clubs' || col === 'members') return fail('クラブの操作は、マップを読み込み直してからもう一度どうぞ');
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
    const before = col === 'joins' ? this.getDoc(col, id) : null;
    this.put(col, id, v);
    this.broadcastSnap(col);
    try { this.awardForWrite(ws.deserializeAttachment()?.uid || '', m.t, col, id, v, before); } catch { /* 点がつかなくても書き込みは保存済み */ }
    if (m.t === 'add' && col === 'events' && v.notify !== false) { // notify:false は試験用（通知しない）
      try { this.queueNotice(v, ws.deserializeAttachment()?.uid || ''); } catch { /* 通知に失敗しても予定は保存済み */ }
    }
    return reply({ t: 'ok', id });
  }

  // ---- 通知 ----
  pushSub(ws, att, m, reply, fail) {
    if (!this.lim(ws).write()) return fail('操作が多すぎます。少し待ってください');
    if (m.t === 'push-unsub') {
      if (typeof m.endpoint === 'string') this.sql.exec('DELETE FROM push_subs WHERE endpoint = ?', m.endpoint);
      return reply({ t: 'ok' });
    }
    const sub = m.sub;
    const ep = sub?.endpoint, p = sub?.keys?.p256dh, a = sub?.keys?.auth;
    if (!allowedEndpoint(ep)) return fail('この通知の送り先は使えません');
    if (typeof p !== 'string' || !/^[A-Za-z0-9_-]{80,100}$/.test(p) || typeof a !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(a)) return fail('通知の鍵が正しくありません');
    if (!this.hasAcct(att.uid)) return fail('IDを作るか、IDで入ってから使えます');
    const had = this.sql.exec('SELECT 1 FROM push_subs WHERE endpoint = ?', ep).toArray().length;
    if (!had && this.sql.exec('SELECT COUNT(*) AS n FROM push_subs').one().n >= MAX_PUSH_SUBS) return fail('これ以上は登録できません');
    this.sql.exec('INSERT INTO push_subs (endpoint, p256dh, auth, uid, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, uid = excluded.uid, at = excluded.at', ep, p, a, att.uid, Date.now());
    return reply({ t: 'ok' });
  }
  vapid() {
    try { const j = JSON.parse(this.env.VAPID_PRIVATE || ''); return j?.d && j?.x && j?.y ? j : null; } catch { return null; }
  }
  townMax() {
    const v = Number(this.sql.exec("SELECT v FROM kv WHERE k = 'push_town_max'").toArray()[0]?.v);
    return Number.isInteger(v) && v >= 1 && v <= TOWN_MAX_LIMIT ? v : TOWN_MAX_DEFAULT;
  }
  pushPaused() {
    return this.sql.exec("SELECT v FROM kv WHERE k = 'push_paused'").toArray()[0]?.v === '1';
  }
  /** 新しい予定の通知を、立てた本人以外の全員分、送信待ちに積む */
  queueNotice(ev, uid) {
    if (!this.vapid() || this.pushPaused()) return false;
    const now = Date.now();
    this.sql.exec('DELETE FROM push_log WHERE at < ?', now - TOWN_MS);
    if (!quotaOk(this.sql.exec('SELECT uid, at FROM push_log').toArray(), uid, now, this.townMax())) return false;
    this.sql.exec('INSERT INTO push_log (uid, at) VALUES (?, ?)', uid, now);
    return this.enqueue(noticeFor(ev), 'SELECT endpoint FROM push_subs WHERE uid != ?', uid);
  }
  /** 読書会の定例のお知らせ（毎週月曜20:30の cron から呼ばれる）。読書会のメンバーで通知を受け取っている機械へ。
   *  同じ日に2回は送らない。一時停止中・鍵がないときは送らない。force は運営の試し用（同じ日でも送る） */
  dokushoRemind(now = Date.now(), force = false) {
    if (!this.vapid()) return { sent: 0, why: 'no-key' };
    if (this.pushPaused()) return { sent: 0, why: 'paused' };
    const r = dokushoNotice(now);
    if (!r) return { sent: 0, why: 'not-today' };
    const last = this.sql.exec("SELECT v FROM kv WHERE k = 'dokusho_sent'").toArray()[0]?.v;
    if (last === r.ymd && !force) return { sent: 0, why: 'already' };
    this.sql.exec("INSERT INTO kv (k, v) VALUES ('dokusho_sent', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", r.ymd);
    const sent = this.enqueue(r.notice, `SELECT endpoint FROM push_subs WHERE uid IN (SELECT json_extract(v, '$.uid') FROM docs WHERE col = 'members' AND json_extract(v, '$.club') = ? AND json_extract(v, '$.role') IN ('leader', 'sub', 'member'))`, DOKUSHO);
    return { sent, ymd: r.ymd, body: r.notice.body };
  }
  enqueue(notice, sel, ...args) {
    const payload = JSON.stringify(notice);
    const eps = this.sql.exec(sel, ...args).toArray();
    for (const r of eps) this.sql.exec('INSERT INTO push_queue (endpoint, payload) VALUES (?, ?)', r.endpoint, payload);
    if (eps.length) this.ctx.storage.setAlarm(Date.now());
    return eps.length;
  }
  /** 時刻になったクラブの定例の通知を、そのクラブのメンバーの分だけ送信待ちに積み、次の回を決める */
  fireMeets(now = Date.now()) {
    const due = this.sql.exec('SELECT club FROM meet_remind WHERE at <= ?', now).toArray();
    const fired = [];
    for (const { club } of due) {
      const c = this.getDoc('clubs', club);
      if (!c?.meet) { this.sql.exec('DELETE FROM meet_remind WHERE club = ?', club); continue; }
      if (this.vapid() && !this.pushPaused()) {
        const n = this.enqueue(meetNotice(c.name, c.meet, c.zoom), `SELECT endpoint FROM push_subs WHERE uid IN (SELECT json_extract(v, '$.uid') FROM docs WHERE col = 'members' AND json_extract(v, '$.club') = ? AND json_extract(v, '$.role') IN ('leader', 'sub', 'member'))`, club);
        fired.push({ club, n });
      }
      const next = nextFire(c.meet, now);
      if (next) this.sql.exec('UPDATE meet_remind SET at = ? WHERE club = ?', next, club);
      else this.sql.exec('DELETE FROM meet_remind WHERE club = ?', club);
    }
    return fired;
  }
  /** タイマーを、いちばん早い仕事（送信待ち・定例の通知）に合わせる */
  async armAlarm() {
    const q = this.sql.exec('SELECT COUNT(*) AS n FROM push_queue').one().n;
    const m = this.sql.exec('SELECT MIN(at) AS t FROM meet_remind').one().t;
    const want = q ? Date.now() + 1000 : m;
    if (!want) return;
    const cur = await this.ctx.storage.getAlarm();
    if (!cur || want < cur) await this.ctx.storage.setAlarm(want);
  }
  async alarm() {
    try { this.fireMeets(); } catch (e) { console.log('定例の通知', String(e)); }
    const jwk = this.vapid();
    const rows = this.sql.exec('SELECT q.n, q.endpoint, q.payload, s.p256dh, s.auth FROM push_queue q LEFT JOIN push_subs s ON s.endpoint = q.endpoint ORDER BY q.n LIMIT ?', PUSH_BATCH).toArray();
    for (const r of rows) {
      this.sql.exec('DELETE FROM push_queue WHERE n = ?', r.n);
      if (!jwk || !r.p256dh) continue; // 鍵がない・その間に通知をやめた機械
      let status;
      try { status = await sendPush({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }, JSON.parse(r.payload), jwk, PUSH_SUBJECT); }
      catch { status = -1; } // 鍵が壊れていて暗号化できない機械
      if (status === 404 || status === 410 || status === -1) this.sql.exec('DELETE FROM push_subs WHERE endpoint = ?', r.endpoint);
      this.sql.exec("INSERT INTO kv (k, v) VALUES ('push_last', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify({ at: Date.now(), status }));
    }
    const q = this.sql.exec('SELECT COUNT(*) AS n FROM push_queue').one().n;
    const m = this.sql.exec('SELECT MIN(at) AS t FROM meet_remind').one().t;
    if (q) await this.ctx.storage.setAlarm(Date.now() + 1000);
    else if (m) await this.ctx.storage.setAlarm(Math.max(m, Date.now() + 1000));
  }

  // ---- ポイントとレベル ----
  ptsTotal(uid) {
    return this.sql.exec('SELECT COALESCE(SUM(pts), 0) AS n FROM points WHERE uid = ?', uid).one().n;
  }
  /** 本人に送る自分の点（合計・レベル・読書会に入ったことがあるか・掲示板に書いたことがあるか・新しい順30件の内訳） */
  ptsMsg(uid, up = false) {
    const total = this.ptsTotal(uid);
    const dokusho = this.sql.exec("SELECT 1 FROM points WHERE uid = ? AND reason = 'club' AND target = ?", uid, DOKUSHO).toArray().length > 0;
    const board = this.sql.exec("SELECT 1 FROM points WHERE uid = ? AND reason = 'board' LIMIT 1", uid).toArray().length > 0; // 掲示板に書いたことがあるか（チュートリアル用。2026-12-07）
    const wakaru = this.sql.exec("SELECT 1 FROM board_reacts WHERE uid = ? AND kind = 'wakaru' LIMIT 1", uid).toArray().length > 0 || this.sql.exec("SELECT 1 FROM points WHERE uid = ? AND reason = 'wakaru' LIMIT 1", uid).toArray().length > 0; // 「わかる」を押したことがあるか（チュートリアル用。2026-12-07）
    const items = this.sql.exec('SELECT reason, target, pts, at, note FROM points WHERE uid = ? ORDER BY at DESC, rowid DESC LIMIT 30', uid).toArray()
      .map((r) => ({ reason: r.reason, target: r.target, pts: r.pts, at: r.at, ...(r.note ? { note: r.note } : {}) }));
    return { t: 'pts', total, ...levelOf(total), dokusho, board, wakaru, items, ...(up ? { up: true } : {}) };
  }
  /** 点を記録して、その人の全部の機械に知らせる（名札のレベルも配り直す） */
  addPoints(uid, reason, target, pts, note = null, now = Date.now()) {
    const was = levelOf(this.ptsTotal(uid)).lv;
    this.sql.exec('INSERT OR IGNORE INTO points (uid, reason, target, pts, at, note) VALUES (?, ?, ?, ?, ?, ?)', uid, reason, target, pts, now, note);
    const msg = this.ptsMsg(uid);
    if (msg.lv > was) msg.up = true;
    for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.uid === uid) this.safeSend(w, msg);
    if (msg.up) { try { this.announceLvup(uid, msg.lv, now); } catch { /* 知らせられなくても点は記録済み */ } }
    try { this.checkGrow(now); } catch (e) { console.log('街の育ちの知らせ', String(e)); /* 知らせられなくても点は記録済み */ }
    this.schedulePeers();
  }

  // ---- 街の育ちぐあい（みんなの合計ポイントで段階が上がる。下がらない） ----
  growStages() {
    return stagesFrom(this.env);
  }
  townTotal() {
    return this.sql.exec('SELECT COALESCE(SUM(pts), 0) AS n FROM points').one().n;
  }
  /** 届いたことのある段階。まだ覚えていなければ、今の段階を黙って覚える（up も通知も出さない） */
  growReached() {
    const v = Number(this.sql.exec("SELECT v FROM kv WHERE k = 'grow_stage'").toArray()[0]?.v);
    if (Number.isFinite(v) && v >= 1) return v;
    const n = stageOf(this.townTotal(), 1, this.growStages()).n;
    this.sql.exec("INSERT INTO kv (k, v) VALUES ('grow_stage', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", String(n));
    return n;
  }
  /** 全員に配る街の段階。at は今の段階の下の区切り、upAt は最後に段階が上がった時刻（お知らせを24時間出すのに使う） */
  growMsg(up = false, known = null) {
    const total = known ?? this.townTotal();
    const st = this.growStages();
    const s = stageOf(total, this.growReached(), st);
    const upAt = Number(this.sql.exec("SELECT v FROM kv WHERE k = 'grow_up_at'").toArray()[0]?.v) || null;
    // at：今の段階に届く合計点（上の帯の進み具合の棒に使う）
    return { t: 'grow', n: s.n, name: s.name, total, at: st[s.n - 1], next: s.next, upAt, ...(up ? { up: true } : {}) };
  }
  /** 点が入ったあとに呼ぶ。段階が上がったら覚えて、全員に知らせ、通知も出す（街の通知の回数には数えない） */
  checkGrow(now = Date.now()) {
    const reached = this.growReached();
    const total = this.townTotal();
    const s = stageOf(total, reached, this.growStages());
    if (s.n <= reached) return;
    this.sql.exec("INSERT INTO kv (k, v) VALUES ('grow_stage', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", String(s.n));
    this.sql.exec("INSERT INTO kv (k, v) VALUES ('grow_up_at', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", String(now));
    const msg = JSON.stringify(this.growMsg(true));
    for (const w of this.ctx.getWebSockets()) this.safeSend(w, msg);
    this.growSent = total; // 同じ合計を sendPeers でもう一度配らない
    if (this.vapid() && !this.pushPaused()) this.enqueue(growNotice(s.name), 'SELECT endpoint FROM push_subs');
  }
  /** 最近（1時間以内）のレベルアップ。流れる欄に出す。点数は入れない */
  recentLvups(now = Date.now()) {
    let list = [];
    try { list = JSON.parse(this.sql.exec("SELECT v FROM kv WHERE k = 'lvups'").toArray()[0]?.v || '[]'); } catch { /* 壊れていたら空 */ }
    return (Array.isArray(list) ? list : []).filter((x) => now - x.at < LVUP_KEEP_MS).slice(-LVUP_MAX);
  }
  saveLvups(list) {
    this.sql.exec("INSERT INTO kv (k, v) VALUES ('lvups', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify(list));
  }
  lvupsMsg() {
    return { t: 'lvups', list: this.recentLvups().map(({ nick, lv, at }) => ({ nick, lv, at })) };
  }
  /** レベルが上がったことを、本人以外の街のみんなに知らせる（名前とレベルだけ） */
  announceLvup(uid, lv, now) {
    const row = this.sql.exec('SELECT prof FROM accounts WHERE uid = ?', uid).toArray()[0];
    let nick = 'ゲスト';
    try { nick = String(JSON.parse(row?.prof || '{}')?.nick || 'ゲスト').slice(0, 10) || 'ゲスト'; } catch { /* 名前なし */ }
    const item = { nick, lv, at: now };
    this.saveLvups(this.recentLvups(now).concat({ ...item, uid }).slice(-LVUP_MAX)); // 本人の番号は消すときのためだけに持つ（配らない）
    const socks = this.ctx.getWebSockets();
    const peers = socks.map((w) => w.deserializeAttachment()).filter((a) => a?.uid === uid).map((a) => a.peer);
    for (const w of socks) if (w.deserializeAttachment()?.uid !== uid) this.safeSend(w, { t: 'lvup', ...item, peers });
  }
  /** 決まり（points.js）に合えば点をつける。IDのない人にはつけない */
  award(uid, reason, target) {
    if (!this.hasAcct(uid)) return 0;
    const now = Date.now();
    const rows = this.sql.exec('SELECT reason, target, at FROM points WHERE uid = ?', uid).toArray();
    const pts = decideAward(reason, String(target), rows, now);
    if (pts > 0) this.addPoints(uid, reason, String(target), pts, null, now);
    return pts;
  }
  /** 書き込みに応じた点。クラブは書いた人ではなく、その記録の本人（承認されたとき申請者につく） */
  awardForWrite(writer, t, col, id, v, before) {
    if (t === 'del') return;
    if (col === 'members' && v && IN_CLUB.includes(v.role) && typeof v.uid === 'string' && typeof v.club === 'string'
      && (FIXED_CLUB_IDS.includes(v.club) || this.getDoc('clubs', v.club))) this.award(v.uid, 'club', v.club); // あるクラブだけ（作り話のクラブで点を増やせないように）
    if (col === 'joins' && id === writer && Array.isArray(v?.ev)) {
      const had = new Set(Array.isArray(before?.ev) ? before.ev.map(String) : []);
      for (const e of v.ev) if (typeof e === 'string' && e.length <= 80 && !had.has(e)) this.award(writer, 'want', e);
    }
    if (t === 'add' && col === 'events') this.award(writer, 'event', id);
    if (t === 'add' && col === 'clubs') this.award(writer, 'club-make', id);
  }
  /** 公開時に一度だけ、今ある記録（ID・クラブ参加・行きたい）から点をつける。1日の上限は使わない */
  backfillPoints() {
    if (this.sql.exec("SELECT 1 FROM kv WHERE k = 'pts_backfill_v1'").toArray().length) return;
    const ins = (uid, reason, target, pts, at) => this.sql.exec('INSERT OR IGNORE INTO points (uid, reason, target, pts, at, note) VALUES (?, ?, ?, ?, ?, NULL)', uid, reason, target, pts, at);
    for (const a of this.sql.exec('SELECT uid, at FROM accounts').toArray()) {
      ins(a.uid, 'id', '', 1, a.at);
      const mem = this.memberDocs(a.uid).map((d) => d.v).filter((m) => IN_CLUB.includes(m.role) && typeof m.club === 'string' && (FIXED_CLUB_IDS.includes(m.club) || this.getDoc('clubs', m.club))).sort((x, y) => (+x.at || 0) - (+y.at || 0));
      mem.forEach((m, i) => ins(a.uid, 'club', m.club, i === 0 ? 2 : 1, +m.at || a.at));
      const j = this.getDoc('joins', a.uid);
      if (Array.isArray(j?.ev)) for (const e of new Set(j.ev.map(String))) if (e.length <= 80) ins(a.uid, 'want', e, 1, a.at);
    }
    this.sql.exec("INSERT INTO kv (k, v) VALUES ('pts_backfill_v1', ?)", String(Date.now()));
  }

  // ---- 掲示板（浦佐の広場） ----
  newTok() {
    return crypto.randomUUID().replace(/-/g, ''); // 32文字
  }
  /** みんなに同じ部分（投稿と数）。配り直し1回につき1度だけ作る */
  boardBase() {
    const tano = {};
    for (const r of this.sql.exec("SELECT target, COUNT(*) AS n FROM board_reacts WHERE kind = 'tanoshimi' GROUP BY target").toArray()) tano[r.target] = r.n;
    const n = new Map(this.sql.exec("SELECT target, COUNT(*) AS n FROM board_reacts WHERE kind = 'wakaru' GROUP BY target").toArray().map((r) => [r.target, r.n]));
    const posts = this.sql.exec('SELECT id, uid, text, nick, at FROM board_posts WHERE hidden = 0 ORDER BY at DESC').toArray()
      .map((r) => ({ id: r.id, uid: r.uid, text: r.text, nick: r.nick, at: r.at, n: n.get(r.id) || 0 }));
    return { posts, tano };
  }
  /** その人に送る掲示板の中身。本人の番号は入れず、「自分の投稿か・自分が押したか」だけ付ける */
  boardMsg(uid, base = this.boardBase()) {
    const mine = new Set(uid ? this.sql.exec('SELECT kind, target FROM board_reacts WHERE uid = ?', uid).toArray().map((r) => r.kind + ':' + r.target) : []);
    const tano = {};
    for (const [k, n] of Object.entries(base.tano)) tano[k] = { n, me: mine.has('tanoshimi:' + k) };
    const posts = base.posts.map((p) => ({ id: p.id, text: p.text, nick: p.nick, at: p.at, n: p.n, mine: !!uid && p.uid === uid, me: mine.has('wakaru:' + p.id) }));
    return { t: 'board', posts, tano };
  }
  /** 掲示板を見ている人に配り直す。続けて変わったときは少し待ってまとめて1回にする */
  broadcastBoard() {
    if (this.boardTimer) return;
    this.boardTimer = setTimeout(() => { this.boardTimer = null; this.sendBoard(); }, 200);
  }
  sendBoard() {
    const socks = this.ctx.getWebSockets().filter((ws) => ws.deserializeAttachment()?.board);
    if (!socks.length) return;
    const base = this.boardBase(), cache = new Map();
    for (const ws of socks) {
      const uid = ws.deserializeAttachment()?.uid || '';
      if (!cache.has(uid)) cache.set(uid, JSON.stringify(this.boardMsg(uid, base)));
      this.safeSend(ws, cache.get(uid));
    }
  }
  /** 掲示板の操作は、入場券で確かめた接続だけ */
  boardOk(ws, att, fail) {
    if (!this.lim(ws).write()) { fail('操作が多すぎます。少し待ってください'); return false; }
    if (!att.ok || !this.hasAcct(att.uid)) { fail('掲示板を使うには、もう一度IDとあいことばで入ってください（名前と色を変える → IDで入る）'); return false; }
    return true;
  }
  boardReact(ws, att, m, reply, fail) {
    if (!this.boardOk(ws, att, fail)) return;
    const err = checkTarget(m.kind, m.target);
    if (err) return fail(err);
    if (m.kind === 'wakaru' && !this.sql.exec('SELECT 1 FROM board_posts WHERE id = ? AND hidden = 0', m.target).toArray().length) return fail('その投稿は見つかりません');
    if (m.on) this.sql.exec('INSERT OR IGNORE INTO board_reacts (uid, kind, target, at) VALUES (?, ?, ?, ?)', att.uid, m.kind, m.target, Date.now());
    else this.sql.exec('DELETE FROM board_reacts WHERE uid = ? AND kind = ? AND target = ?', att.uid, m.kind, m.target);
    if (m.on && m.kind === 'wakaru') { try { this.award(att.uid, 'wakaru', m.target); } catch { /* 点がつかなくても押したことは保存済み */ } }
    reply({ t: 'ok' });
    this.broadcastBoard();
  }

  boardPost(ws, att, m, reply, fail) {
    if (!this.boardOk(ws, att, fail)) return;
    const c = checkPostText(m.text);
    if (c.error) return fail(c.error);
    const now = Date.now();
    this.sql.exec('DELETE FROM board_log WHERE at < ?', now - 2 * 864e5);
    const mine = this.sql.exec('SELECT at FROM board_log WHERE uid = ?', att.uid).toArray().map((r) => r.at);
    if (postsToday(mine, now) >= POST_PER_DAY) return fail(`目安箱に書けるのは1日${POST_PER_DAY}件までです`);
    if (this.sql.exec('SELECT COUNT(*) AS n FROM board_posts').one().n >= MAX_POSTS) return fail('これ以上は書けません');
    let nick = 'ゲスト';
    try { nick = String(JSON.parse(this.sql.exec('SELECT prof FROM accounts WHERE uid = ?', att.uid).toArray()[0]?.prof || '{}')?.nick || 'ゲスト').slice(0, 10) || 'ゲスト'; } catch { /* 名前なし */ }
    const id = crypto.randomUUID();
    this.sql.exec('INSERT INTO board_posts (id, uid, nick, text, at) VALUES (?, ?, ?, ?, ?)', id, att.uid, nick, c.text, now);
    this.sql.exec('INSERT INTO board_log (uid, at) VALUES (?, ?)', att.uid, now);
    try { this.award(att.uid, 'board', id); } catch { /* 点がつかなくても投稿は保存済み */ }
    reply({ t: 'ok', id });
    this.broadcastBoard();
  }
  /** 投稿と、それについたわかる・報告を消す */
  removePost(id) {
    this.sql.exec('DELETE FROM board_posts WHERE id = ?', id);
    this.sql.exec("DELETE FROM board_reacts WHERE kind = 'wakaru' AND target = ?", id);
    this.sql.exec('DELETE FROM board_reports WHERE post = ?', id);
  }
  boardDel(ws, att, m, reply, fail) {
    if (!this.boardOk(ws, att, fail)) return;
    if (typeof m.id !== 'string' || !this.sql.exec('SELECT 1 FROM board_posts WHERE id = ? AND uid = ?', m.id, att.uid).toArray().length) return fail('自分の投稿だけ消せます');
    this.removePost(m.id);
    reply({ t: 'ok' });
    this.broadcastBoard();
  }
  boardReport(ws, att, m, reply, fail) {
    if (!this.boardOk(ws, att, fail)) return;
    if (typeof m.id !== 'string' || !this.sql.exec('SELECT 1 FROM board_posts WHERE id = ?', m.id).toArray().length) return fail('その投稿は見つかりません');
    const added = this.sql.exec('INSERT OR IGNORE INTO board_reports (uid, post, at) VALUES (?, ?, ?)', att.uid, m.id, Date.now()).rowsWritten > 0;
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM board_reports WHERE post = ?', m.id).one().n;
    // 3人になったら隠す。運営が戻した投稿は、そのあとの報告ではもう自動で隠さない
    const cur = this.sql.exec('SELECT hidden, restored FROM board_posts WHERE id = ?', m.id).one();
    const hide = added && n >= HIDE_AT && cur.hidden === 0 && cur.restored === 0;
    if (hide) this.sql.exec('UPDATE board_posts SET hidden = 1 WHERE id = ?', m.id);
    reply({ t: 'ok' }); // 隠れたかどうかは言わない
    if (hide) this.broadcastBoard();
  }

  // ---- クラブ（入る・抜ける・承認などは部屋の側で決まりを守る） ----
  /** クラブの記録（組み込みのクラブは決まった中身） */
  clubInfo(id) {
    if (typeof id !== 'string' || !id || id.length > 80) return null;
    if (isFixed(id)) return { ...FIXED[id], id, code: '' };
    const v = this.getDoc('clubs', id);
    return v ? { ...v, id } : null;
  }
  memberOf(club, uid) {
    return uid ? this.getDoc('members', club + '_' + uid) : null;
  }
  roleOf(club, uid) {
    return this.memberOf(club, uid)?.role || null;
  }
  /** そのクラブに入っている人（申請中を除く）の本人の番号 */
  clubUids(club) {
    return this.sql.exec("SELECT json_extract(v, '$.uid') AS uid FROM docs WHERE col = 'members' AND json_extract(v, '$.club') = ? AND json_extract(v, '$.role') IN ('leader', 'sub', 'member')", club).toArray().map((r) => r.uid);
  }
  /** その人が入っている・申請しているクラブの数（もうないクラブは数えない） */
  myClubCount(uid) {
    return this.memberDocs(uid).filter((d) => this.clubInfo(d.v.club)).length;
  }
  profOf(uid) {
    let p = {};
    try { p = JSON.parse(this.sql.exec('SELECT prof FROM accounts WHERE uid = ?', uid).toArray()[0]?.prof || '{}') || {}; } catch { /* 名前なし */ }
    return { nick: String(p.nick || 'ゲスト').slice(0, 10) || 'ゲスト', col: /^#[0-9a-fA-F]{3,8}$/.test(String(p.col || '')) ? p.col : '#9aa0b5' };
  }
  /** クラブとチャットの操作は、入場券で確かめた接続だけ */
  idOk(ws, att, fail, what) {
    if (!this.lim(ws).write()) { fail('操作が多すぎます。少し待ってください'); return false; }
    if (!att.ok || !this.hasAcct(att.uid)) { fail(`${what}を使うには、もう一度IDとあいことばで入ってください（名前と色を変える → IDで入る）`); return false; }
    return true;
  }
  club(ws, att, m, reply, fail) {
    if (!this.idOk(ws, att, fail, 'クラブ')) return;
    const uid = att.uid;
    if (m.t === 'club-make') {
      const c = checkClubInput(m.v);
      if (c.error) return fail(c.error);
      const plot = String(m.plot ?? '');
      if (!/^p-[a-z0-9-]{1,40}$/.test(plot)) return fail('空き地が正しくありません');
      if (Object.values(FIXED).some((f) => f.plot === plot) || this.sql.exec("SELECT 1 FROM docs WHERE col = 'clubs' AND json_extract(v, '$.plot') = ?", plot).toArray().length) return fail('ほかの人が先に使いました');
      if (this.myClubCount(uid) >= MY_MAX) return fail(`入れるクラブは${MY_MAX}つまでです`);
      if (this.count('clubs') >= COLS.clubs) return fail('これ以上は登録できません');
      const p = this.profOf(uid), id = crypto.randomUUID(), now = Date.now();
      this.put('clubs', id, { ...c.club, plot, leader: uid, nick: p.nick, code: newCode(), at: now });
      this.put('members', id + '_' + uid, { club: id, uid, nick: p.nick, col: p.col, role: 'leader', at: now });
      try { this.award(uid, 'club-make', id); this.award(uid, 'club', id); } catch { /* 点がつかなくても作成は済み */ }
      this.broadcastSnap('clubs'); this.broadcastSnap('members');
      this.sendUnread(uid);
      return reply({ t: 'ok', id });
    }
    const info = this.clubInfo(m.club);
    if (!info) return fail('そのクラブはありません');
    const cid = info.id, mine = this.roleOf(cid, uid);
    if (m.t === 'club-join') {
      if (mine) return fail(mine === 'pending' ? 'もう申請しています' : 'もう入っています');
      if (this.myClubCount(uid) >= MY_MAX) return fail(`入れるクラブは${MY_MAX}つまでです`);
      const j = joinRole(info, m.code);
      if (j.error) return fail(j.error);
      if (j.role !== 'pending' && this.clubUids(cid).length >= capOf(cid)) return fail(`このクラブは満員です（${capOf(cid)}人）`);
      const p = this.profOf(uid);
      this.put('members', cid + '_' + uid, { club: cid, uid, nick: p.nick, col: p.col, role: j.role, at: Date.now() });
      if (j.role !== 'pending') { try { this.award(uid, 'club', cid); } catch { /* 点なし */ } }
      this.broadcastSnap('members');
      this.sendUnread(uid);
      return reply({ t: 'ok', role: j.role });
    }
    if (m.t === 'club-leave') {
      if (!mine) return fail('このクラブには入っていません');
      if (mine === 'leader' && !isFixed(cid)) {
        if (this.clubUids(cid).length > 1) return fail('先にだれかに代表を渡してください');
        this.removeClub(cid); // 代表1人だけ：クラブをたたむ
        return reply({ t: 'ok', folded: true });
      }
      this.remove('members', cid + '_' + uid);
      this.leftClub(uid, cid);
      this.broadcastSnap('members');
      return reply({ t: 'ok' });
    }
    if (m.t === 'club-zoom') {
      if (!IN_CLUB.includes(mine)) return fail('クラブのメンバーだけが見られます');
      return reply({ t: 'ok', zoom: info.zoom || '' });
    }
    if (m.t === 'club-meet') { // 定例（曜日・時刻・URL・通知）を決める・やめる。クラブのメンバーならだれでも（2026-12-08 社長）
      if (!IN_CLUB.includes(mine)) return fail('クラブのメンバーだけが決められます');
      if (isFixed(cid)) return fail('このクラブの定例は運営が決めます');
      const r = checkMeet(m.v);
      if (r.error) return fail(r.error);
      const c = this.getDoc('clubs', cid);
      if (!c) return fail('そのクラブはありません');
      const { meet: _m, zoom: _z, ...rest } = c;
      this.put('clubs', cid, r.meet ? { ...rest, meet: r.meet, ...(r.zoom ? { zoom: r.zoom } : {}) } : rest);
      const next = nextFire(r.meet, Date.now());
      if (next) this.sql.exec('INSERT INTO meet_remind (club, at) VALUES (?, ?) ON CONFLICT (club) DO UPDATE SET at = excluded.at', cid, next);
      else this.sql.exec('DELETE FROM meet_remind WHERE club = ?', cid);
      this.broadcastSnap('clubs');
      this.armAlarm();
      return reply({ t: 'ok', next });
    }
    if (m.t === 'club-code') {
      if (mine !== 'leader' && mine !== 'sub') return fail('代表・副代表だけが見られます');
      return reply({ t: 'ok', code: info.code || '' });
    }
    // club-act：代表・副代表がほかのメンバーにする操作
    const target = typeof m.uid === 'string' ? m.uid : '';
    if (target === uid) return fail('自分には使えません');
    const tm = this.memberOf(cid, target);
    const err = canAct(mine, m.act, tm?.role, isFixed(cid));
    if (err) return fail(err);
    const tid = cid + '_' + target;
    if (m.act === 'ok') {
      if (this.clubUids(cid).length >= capOf(cid)) return fail(`このクラブは満員です（${capOf(cid)}人）`);
      this.put('members', tid, { ...tm, role: 'member' });
      try { this.award(target, 'club', cid); } catch { /* 点なし */ }
      this.sendUnread(target);
    } else if (m.act === 'no' || m.act === 'kick') {
      this.remove('members', tid);
      this.leftClub(target, cid);
    } else if (m.act === 'sub' || m.act === 'mem') {
      this.put('members', tid, { ...tm, role: m.act === 'sub' ? 'sub' : 'member' });
    } else if (m.act === 'boss') {
      this.put('members', tid, { ...tm, role: 'leader' });
      this.put('members', cid + '_' + uid, { ...this.memberOf(cid, uid), role: 'sub' });
      const c = this.getDoc('clubs', cid);
      if (c) this.put('clubs', cid, { ...c, leader: target, nick: tm.nick });
      this.broadcastSnap('clubs');
    }
    this.broadcastSnap('members');
    return reply({ t: 'ok' });
  }
  /** クラブを消す（メンバー・チャットもいっしょに） */
  removeClub(cid) {
    const uids = this.rows('members').filter((d) => d.v.club === cid).map((d) => { this.remove('members', d.id); return d.v.uid; });
    this.remove('clubs', cid);
    this.sql.exec('DELETE FROM meet_remind WHERE club = ?', cid);
    this.sql.exec('DELETE FROM chat_reports WHERE msg IN (SELECT id FROM chat_msgs WHERE club = ?)', cid);
    for (const t of ['chat_msgs', 'chat_reads', 'chat_push', 'chat_mute']) this.sql.exec(`DELETE FROM ${t} WHERE club = ?`, cid);
    for (const u of uids) this.leftClub(u, cid);
    this.broadcastSnap('clubs'); this.broadcastSnap('members');
  }
  /** クラブから抜けた・外された人：開いていたチャットを閉じ、数を送り直す */
  leftClub(uid, cid) {
    this.sql.exec('DELETE FROM chat_push WHERE uid = ? AND club = ?', uid, cid);
    this.sql.exec('DELETE FROM chat_mute WHERE uid = ? AND club = ?', uid, cid);
    for (const w of this.ctx.getWebSockets()) {
      const a = w.deserializeAttachment();
      if (a?.uid !== uid || a.chat !== cid) continue;
      a.chat = null;
      w.serializeAttachment(a);
      this.safeSend(w, { t: 'chat-gone', club: cid });
    }
    this.sendUnread(uid);
  }

  // ---- クラブのチャット（メンバーだけに送る） ----
  /** その人の未読の数（入っているクラブごと）と、通知を切っているクラブ */
  unreadMsg(uid) {
    const counts = {};
    for (const d of this.memberDocs(uid)) {
      const cid = d.v.club;
      if (!IN_CLUB.includes(d.v.role) || !this.clubInfo(cid)) continue;
      const read = this.sql.exec('SELECT at FROM chat_reads WHERE uid = ? AND club = ?', uid, cid).toArray()[0]?.at || 0;
      const since = Math.max(read, +d.v.at || 0);
      counts[cid] = this.sql.exec('SELECT COUNT(*) AS n FROM chat_msgs WHERE club = ? AND uid != ? AND hidden = 0 AND at > ?', cid, uid, since).one().n;
    }
    const muted = this.sql.exec('SELECT club FROM chat_mute WHERE uid = ?', uid).toArray().map((r) => r.club);
    return { t: 'unread', counts, muted };
  }
  sendUnread(uid) {
    let msg = null;
    for (const w of this.ctx.getWebSockets()) {
      const a = w.deserializeAttachment();
      if (a?.uid !== uid || !a.ok) continue;
      msg ??= JSON.stringify(this.unreadMsg(uid));
      this.safeSend(w, msg);
    }
  }
  markRead(uid, cid, at = Date.now()) {
    this.sql.exec('INSERT INTO chat_reads (uid, club, at) VALUES (?, ?, ?) ON CONFLICT (uid, club) DO UPDATE SET at = MAX(at, excluded.at)', uid, cid, at);
  }
  /** そのチャットを開いている、メンバーの接続 */
  chatViewers(cid) {
    const inClub = new Set(this.clubUids(cid));
    return this.ctx.getWebSockets().filter((w) => { const a = w.deserializeAttachment(); return a?.ok && a.chat === cid && inClub.has(a.uid); });
  }
  chatRow(r, uid) {
    return { id: r.id, n: r.n, nick: r.nick, col: r.col, text: r.text, at: r.at, mine: r.uid === uid };
  }
  chat(ws, att, m, reply, fail) {
    if (m.t === 'chat-close') {
      att.chat = null;
      ws.serializeAttachment(att);
      return reply({ t: 'ok' });
    }
    if (!this.idOk(ws, att, fail, 'チャット')) return;
    const uid = att.uid, info = this.clubInfo(m.club);
    if (!info) return fail('そのクラブはありません');
    const cid = info.id, role = this.roleOf(cid, uid);
    if (!IN_CLUB.includes(role)) return fail('チャットはクラブのメンバーだけが使えます');
    if (m.t === 'chat-open') {
      const before = Number.isInteger(m.before) && m.before > 0 ? m.before : null;
      if (!before) {
        att.chat = cid;
        ws.serializeAttachment(att);
        this.markRead(uid, cid);
        this.sendUnread(uid);
      }
      const rows = this.sql.exec(`SELECT rowid AS n, id, uid, nick, col, text, at FROM chat_msgs WHERE club = ? AND hidden = 0${before ? ' AND rowid < ?' : ''} ORDER BY rowid DESC LIMIT ?`, ...(before ? [cid, before, CHAT_PAGE + 1] : [cid, CHAT_PAGE + 1])).toArray();
      const more = rows.length > CHAT_PAGE;
      const msgs = rows.slice(0, CHAT_PAGE).reverse().map((r) => this.chatRow(r, uid));
      const muted = this.sql.exec('SELECT 1 FROM chat_mute WHERE uid = ? AND club = ?', uid, cid).toArray().length > 0;
      return reply({ t: 'ok', club: cid, msgs, more, muted, role });
    }
    if (m.t === 'chat-mute') {
      if (m.on) this.sql.exec('INSERT OR IGNORE INTO chat_mute (uid, club) VALUES (?, ?)', uid, cid);
      else this.sql.exec('DELETE FROM chat_mute WHERE uid = ? AND club = ?', uid, cid);
      this.sendUnread(uid);
      return reply({ t: 'ok', muted: !!m.on });
    }
    if (m.t === 'chat-send') {
      const c = checkChatText(m.text);
      if (c.error) return fail(c.error);
      const now = Date.now();
      if (this.sql.exec('SELECT COUNT(*) AS n FROM chat_msgs WHERE uid = ? AND at > ?', uid, now - 60_000).one().n >= CHAT_PER_MIN) return fail(`書けるのは1分に${CHAT_PER_MIN}件までです。少し待ってください`);
      const p = this.profOf(uid), id = crypto.randomUUID();
      this.sql.exec('INSERT INTO chat_msgs (id, club, uid, nick, col, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, cid, uid, p.nick, p.col, c.text, now);
      const n = this.sql.exec('SELECT rowid AS n FROM chat_msgs WHERE id = ?', id).one().n;
      if (this.sql.exec('SELECT COUNT(*) AS n FROM chat_msgs WHERE club = ?', cid).one().n > CHAT_KEEP) { // 古いものから消す
        this.sql.exec('DELETE FROM chat_reports WHERE msg IN (SELECT id FROM chat_msgs WHERE club = ? ORDER BY rowid DESC LIMIT -1 OFFSET ?)', cid, CHAT_KEEP);
        this.sql.exec('DELETE FROM chat_msgs WHERE id IN (SELECT id FROM chat_msgs WHERE club = ? ORDER BY rowid DESC LIMIT -1 OFFSET ?)', cid, CHAT_KEEP);
      }
      reply({ t: 'ok', id });
      const row = { n, id, uid, nick: p.nick, col: p.col, text: c.text, at: now };
      const viewing = new Set();
      for (const w of this.chatViewers(cid)) {
        const a = w.deserializeAttachment();
        viewing.add(a.uid);
        this.safeSend(w, { t: 'chat-msg', club: cid, msg: this.chatRow(row, a.uid) });
      }
      for (const u of viewing) this.markRead(u, cid, now);
      const online = new Set(this.ctx.getWebSockets().map((w) => w.deserializeAttachment()?.uid));
      const members = this.clubUids(cid);
      for (const u of members) if (u !== uid && online.has(u)) this.sendUnread(u);
      try { this.queueChatPush(cid, info.name, uid, members, viewing, now); } catch { /* 通知に失敗しても書き込みは保存済み */ }
      return;
    }
    const msg = typeof m.id === 'string' ? this.sql.exec('SELECT uid, hidden, restored FROM chat_msgs WHERE id = ? AND club = ?', m.id, cid).toArray()[0] : null;
    if (!msg) return fail('その書き込みは見つかりません');
    if (m.t === 'chat-del') {
      if (msg.uid !== uid && role !== 'leader' && role !== 'sub') return fail('自分の書き込みだけ消せます');
      this.removeChatMsg(m.id);
      reply({ t: 'ok' });
      return this.chatGoneMsg(cid, m.id);
    }
    // chat-report
    if (msg.uid === uid) return fail('自分の書き込みは報告できません');
    const added = this.sql.exec('INSERT OR IGNORE INTO chat_reports (uid, msg, at) VALUES (?, ?, ?)', uid, m.id, Date.now()).rowsWritten > 0;
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM chat_reports WHERE msg = ?', m.id).one().n;
    const hide = added && n >= CHAT_HIDE_AT && msg.hidden === 0 && msg.restored === 0; // 運営が戻したものは、もう自動で隠さない
    if (hide) this.sql.exec('UPDATE chat_msgs SET hidden = 1 WHERE id = ?', m.id);
    reply({ t: 'ok' }); // 隠れたかどうかは言わない
    if (hide) this.chatGoneMsg(cid, m.id);
  }
  removeChatMsg(id) {
    this.sql.exec('DELETE FROM chat_msgs WHERE id = ?', id);
    this.sql.exec('DELETE FROM chat_reports WHERE msg = ?', id);
  }
  /** 消えた・隠れた書き込みを、開いている人の画面から消し、数を送り直す */
  chatGoneMsg(cid, id) {
    for (const w of this.chatViewers(cid)) this.safeSend(w, { t: 'chat-del', club: cid, id });
    const online = new Set(this.ctx.getWebSockets().map((w) => w.deserializeAttachment()?.uid));
    for (const u of this.clubUids(cid)) if (online.has(u)) this.sendUnread(u);
  }
  /** 開いている人の画面を読み込み直してもらう（運営が戻したときなど） */
  chatReload(cid) {
    for (const w of this.chatViewers(cid)) this.safeSend(w, { t: 'chat-reload', club: cid });
    const online = new Set(this.ctx.getWebSockets().map((w) => w.deserializeAttachment()?.uid));
    for (const u of this.clubUids(cid)) if (online.has(u)) this.sendUnread(u);
  }
  /** 新しい書き込みの通知：1人1クラブにつき1時間に1回まで。開いている人・切っている人・書いた本人には送らない */
  queueChatPush(cid, name, writer, members, viewing, now) {
    if (!this.vapid() || this.pushPaused()) return 0;
    const muted = new Set(this.sql.exec('SELECT uid FROM chat_mute WHERE club = ?', cid).toArray().map((r) => r.uid));
    const last = new Map(this.sql.exec('SELECT uid, at FROM chat_push WHERE club = ?', cid).toArray().map((r) => [r.uid, r.at]));
    let sent = 0;
    for (const u of members) {
      if (u === writer || viewing.has(u) || muted.has(u) || now - (last.get(u) || 0) < CHAT_PUSH_GAP) continue;
      const n = this.enqueue(chatNotice(name), 'SELECT endpoint FROM push_subs WHERE uid = ?', u);
      if (n) {
        this.sql.exec('INSERT INTO chat_push (uid, club, at) VALUES (?, ?, ?) ON CONFLICT (uid, club) DO UPDATE SET at = excluded.at', u, cid, now);
        sent += n;
      }
    }
    return sent;
  }

  // ---- いま街にいる人 ----
  schedulePeers() {
    if (this.peersTimer) return;
    this.peersTimer = setTimeout(() => { this.peersTimer = null; this.sendPeers(); }, PEERS_EVERY);
  }
  sendPeers() {
    const socks = this.ctx.getWebSockets();
    const list = [];
    const totals = new Map(this.sql.exec('SELECT uid, SUM(pts) AS n FROM points GROUP BY uid').toArray().map((r) => [r.uid, r.n]));
    for (const ws of socks) {
      const a = ws.deserializeAttachment();
      if (a) list.push({ peer: a.peer, uid: a.uid, pAt: a.pAt || 0, presence: a.presence, ...(totals.has(a.uid) ? { lv: levelOf(totals.get(a.uid)).lv } : {}) });
    }
    // 同じ人が複数の機械で入っていても1人に見せる（相手ごとに一覧を作る）
    for (const ws of socks) {
      const a = ws.deserializeAttachment();
      this.safeSend(ws, { t: 'peers', you: a?.peer, peers: peersFor(a?.peer, list) });
    }
    // 街の合計が変わっていたら、段階を全員に配り直す（間引きにそのまま乗る）
    let total = 0;
    for (const n of totals.values()) total += n;
    if (total !== this.growSent) {
      this.growSent = total;
      const msg = JSON.stringify(this.growMsg(false, total));
      for (const ws of socks) this.safeSend(ws, msg);
    }
  }

  // ---- アカウント（IDとあいことば） ----
  cleanProf(p) {
    if (!p || typeof p !== 'object') return null;
    return { nick: String(p.nick || '').slice(0, 10), col: String(p.col || '').slice(0, 16) };
  }
  async account(ws, att, m, reply, fail) {
    if (!this.lim(ws).write()) return fail('操作が多すぎます。少し待ってください');
    if (m.t === 'acct-prof') { // 名前と色を変えたら、アカウントにも覚えておく
      const prof = this.cleanProf(m.prof);
      if (att.uid && prof) this.sql.exec('UPDATE accounts SET prof = ? WHERE uid = ?', JSON.stringify(prof), att.uid);
      return reply({ t: 'ok' });
    }
    const a = checkAid(m.aid);
    if (a.error) return fail(a.error);
    if (m.t === 'acct-make') {
      const pe = checkPass(m.pass);
      if (pe) return fail(pe);
      if (!att.uid) return fail('つながり直してからもう一度どうぞ');
      const had = this.sql.exec('SELECT aid FROM accounts WHERE uid = ?', att.uid).toArray()[0];
      if (had) return fail(`この機械はもうIDを作っています（ID：${had.aid}）`);
      if (this.sql.exec('SELECT 1 FROM accounts WHERE aid = ?', a.aid).toArray().length) return fail('このIDはもう使われています');
      if (this.sql.exec('SELECT COUNT(*) AS n FROM accounts').one().n >= MAX_ACCTS) return fail('これ以上は登録できません');
      const rec = await hashPass(m.pass), tok = this.newTok();
      this.sql.exec('INSERT INTO accounts (aid, uid, rec, prof, at, tok) VALUES (?, ?, ?, ?, ?, ?)', a.aid, att.uid, JSON.stringify(rec), JSON.stringify(this.cleanProf(m.prof)), Date.now(), tok);
      att.ok = true;
      ws.serializeAttachment(att);
      reply({ t: 'ok', aid: a.aid, tok });
      this.award(att.uid, 'id', '');
      return;
    }
    if (m.t === 'acct-del') { // 自分のIDを消す（いま入っている本人が、あいことばを入れ直したときだけ）
      if (typeof m.pass !== 'string' || m.pass.length > 64) return fail('IDかあいことばが違います');
      const row = this.sql.exec('SELECT uid, rec FROM accounts WHERE aid = ?', a.aid).toArray()[0];
      if (!row || row.uid !== att.uid || !(await verifyPass(m.pass, JSON.parse(row.rec)))) return fail('IDかあいことばが違います');
      const r = this.deleteAccount(a.aid, row.uid);
      return reply({ t: 'ok', ...r });
    }
    // acct-login
    if (typeof m.pass !== 'string' || m.pass.length > 64) return fail('IDかあいことばが違います');
    const now = Date.now();
    this.sql.exec('DELETE FROM acct_fail WHERE at < ?', now - FAIL_WINDOW);
    if (this.sql.exec('SELECT COUNT(*) AS n FROM acct_fail WHERE aid = ?', a.aid).one().n >= FAIL_MAX) return fail('間違いが続いたので、10分ほど待ってからもう一度どうぞ');
    const row = this.sql.exec('SELECT uid, rec, prof, tok FROM accounts WHERE aid = ?', a.aid).toArray()[0];
    if (!row || !(await verifyPass(m.pass, JSON.parse(row.rec)))) {
      this.sql.exec('INSERT INTO acct_fail (aid, at) VALUES (?, ?)', a.aid, now);
      return fail('IDかあいことばが違います');
    }
    let tok = row.tok;
    if (!tok) { tok = this.newTok(); this.sql.exec('UPDATE accounts SET tok = ? WHERE aid = ?', tok, a.aid); }
    att.uid = row.uid;
    att.ok = true;
    ws.serializeAttachment(att);
    this.schedulePeers();
    reply({ t: 'ok', aid: a.aid, uid: row.uid, prof: row.prof ? JSON.parse(row.prof) : null, tok });
    this.safeSend(ws, this.ptsMsg(row.uid));
  }
  /** IDを消す。入っていたクラブと「行きたい」の記録・通知の登録も消し、入っている機械にはぬけてもらう */
  deleteAccount(aid, uid) {
    const mem = this.memberDocs(uid);
    const lead = mem.filter((d) => d.v.role === 'leader').map((d) => this.getDoc('clubs', d.v.club)?.name).filter(Boolean);
    for (const d of mem) this.remove('members', d.id);
    const hadJoins = !!this.getDoc('joins', uid);
    this.remove('joins', uid);
    this.sql.exec('DELETE FROM accounts WHERE aid = ?', aid);
    this.sql.exec('DELETE FROM acct_fail WHERE aid = ?', aid);
    this.sql.exec('DELETE FROM push_subs WHERE uid = ?', uid);
    this.sql.exec('DELETE FROM points WHERE uid = ?', uid);
    for (const r of this.sql.exec('SELECT id FROM board_posts WHERE uid = ?', uid).toArray()) this.removePost(r.id);
    this.sql.exec('DELETE FROM board_reacts WHERE uid = ?', uid);
    this.sql.exec('DELETE FROM board_reports WHERE uid = ?', uid);
    this.sql.exec('DELETE FROM board_log WHERE uid = ?', uid);
    this.broadcastBoard();
    // クラブのチャット：その人の書き込み・報告・既読・通知の設定
    const chatClubs = this.sql.exec('SELECT DISTINCT club FROM chat_msgs WHERE uid = ?', uid).toArray().map((r) => r.club);
    this.sql.exec('DELETE FROM chat_reports WHERE msg IN (SELECT id FROM chat_msgs WHERE uid = ?)', uid);
    for (const t of ['chat_msgs', 'chat_reports', 'chat_reads', 'chat_push', 'chat_mute']) this.sql.exec(`DELETE FROM ${t} WHERE uid = ?`, uid);
    for (const c of chatClubs) this.chatReload(c);
    const ups = this.recentLvups();
    if (ups.some((x) => x.uid === uid)) { // 消したIDのレベルアップは流れる欄からも消す
      this.saveLvups(ups.filter((x) => x.uid !== uid));
      const msg = JSON.stringify(this.lvupsMsg());
      for (const w of this.ctx.getWebSockets()) this.safeSend(w, msg);
    }
    this.broadcastSnap('members'); this.broadcastSnap('joins');
    for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.uid === uid) this.safeSend(w, { t: 'acct-gone' });
    this.schedulePeers(); // 街の合計が下がったので配り直す（段階は下がらない）
    return { members: mem.length, joins: hadJoins ? 1 : 0, leaderOf: lead };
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
    // 運営用：IDの一覧（あいことばと本人の番号は返さない）
    if (body?.op === 'accounts') {
      const clubs = new Map(this.rows('clubs').map((c) => [c.id, c.v]));
      const online = new Set(this.ctx.getWebSockets().map((w) => w.deserializeAttachment()?.uid).filter(Boolean));
      const list = this.sql.exec('SELECT aid, uid, prof, at FROM accounts ORDER BY at DESC').toArray().map((r) => {
        const prof = r.prof ? JSON.parse(r.prof) : {};
        const mem = this.memberDocs(r.uid).map((d) => ({ club: clubs.get(d.v.club)?.name || '（消えたクラブ）', role: d.v.role }));
        const pts = this.ptsTotal(r.uid);
        return { aid: r.aid, nick: prof?.nick || '', col: prof?.col || '', at: r.at, online: online.has(r.uid), clubs: mem, pts, lv: levelOf(pts).lv };
      });
      return Response.json({ accounts: list });
    }
    // 運営用：IDを消す。入っていたクラブと「行きたい」の記録も消し、入っている機械にはぬけてもらう
    if (body?.op === 'delacct') {
      const a = checkAid(body.aid);
      if (a.error) return Response.json({ error: a.error }, { status: 400 });
      const row = this.sql.exec('SELECT uid FROM accounts WHERE aid = ?', a.aid).toArray()[0];
      if (!row) return Response.json({ error: 'そのIDはありません' }, { status: 404 });
      return Response.json({ ok: true, ...this.deleteAccount(a.aid, row.uid) });
    }
    // ポイントを手で足す・引く（第2弾の「実際に参加した」や間違いの直しに使う）
    if (body?.op === 'pts' || body?.op === 'pts-list') {
      const a = checkAid(body.aid);
      if (a.error) return Response.json({ error: a.error }, { status: 400 });
      const row = this.sql.exec('SELECT uid FROM accounts WHERE aid = ?', a.aid).toArray()[0];
      if (!row) return Response.json({ error: 'そのIDはありません' }, { status: 404 });
      if (body.op === 'pts-list') {
        const items = this.sql.exec('SELECT reason, target, pts, at, note FROM points WHERE uid = ? ORDER BY at DESC, rowid DESC', row.uid).toArray();
        return Response.json({ total: this.ptsTotal(row.uid), items });
      }
      const pts = Number(body.pts), note = String(body.note ?? '').trim().slice(0, 40);
      if (!Number.isInteger(pts) || pts === 0 || pts < -100 || pts > 100) return Response.json({ error: '点は -100〜100 の整数（0以外）です' }, { status: 400 });
      if (!note) return Response.json({ error: '理由を書いてください' }, { status: 400 });
      this.addPoints(row.uid, 'manual', crypto.randomUUID(), pts, note);
      return Response.json({ ok: true, total: this.ptsTotal(row.uid) });
    }
    // 街の育ちぐあい：今の合計・段階・各段階に届く合計点
    if (body?.op === 'grow') {
      const g = this.growMsg();
      return Response.json({ total: g.total, n: g.n, name: g.name, at: this.growStages() });
    }
    // あいことばを忘れた人のために、運営があいことばを付け直す（本人確認は対面などで）
    if (body?.op === 'resetpass') {
      const a = checkAid(body.aid), pe = checkPass(body.pass);
      if (a.error || pe) return Response.json({ error: a.error || pe }, { status: 400 });
      if (!this.sql.exec('SELECT 1 FROM accounts WHERE aid = ?', a.aid).toArray().length) return Response.json({ error: 'そのIDはありません' }, { status: 404 });
      // 入場券も作り直す（前の入場券を持っている機械は、掲示板ではIDで入り直しになる）
      this.sql.exec('UPDATE accounts SET rec = ?, tok = ? WHERE aid = ?', JSON.stringify(await hashPass(body.pass)), this.newTok(), a.aid);
      this.sql.exec('DELETE FROM acct_fail WHERE aid = ?', a.aid);
      return Response.json({ ok: true });
    }
    // 通知：受け取っている機械の数・送信待ち・一時停止
    if (body?.op === 'push-status') {
      const last = this.sql.exec("SELECT v FROM kv WHERE k = 'push_last'").toArray()[0]?.v;
      return Response.json({
        ready: !!this.vapid(),
        paused: this.pushPaused(),
        subs: this.sql.exec('SELECT COUNT(*) AS n FROM push_subs').one().n,
        queued: this.sql.exec('SELECT COUNT(*) AS n FROM push_queue').one().n,
        max: this.townMax(),
        today: this.sql.exec('SELECT COUNT(*) AS n FROM push_log WHERE at >= ?', Date.now() - TOWN_MS).one().n,
        last: last ? JSON.parse(last) : null,
        meets: this.sql.exec('SELECT COUNT(*) AS n, MIN(at) AS next FROM meet_remind').one(), // クラブの定例：通知を待っている数と、いちばん近い時刻
      });
    }
    if (body?.op === 'push-pause') {
      const paused = !!body.paused;
      this.sql.exec("INSERT INTO kv (k, v) VALUES ('push_paused', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", paused ? '1' : '0');
      if (paused) this.sql.exec('DELETE FROM push_queue');
      return Response.json({ ok: true, paused });
    }
    // 街全体で24時間に何回まで通知を出すか（1〜500）
    if (body?.op === 'push-max') {
      const max = Number(body.max);
      if (!Number.isInteger(max) || max < 1 || max > TOWN_MAX_LIMIT) return Response.json({ error: `回数は1〜${TOWN_MAX_LIMIT}の整数です` }, { status: 400 });
      this.sql.exec("INSERT INTO kv (k, v) VALUES ('push_town_max', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", String(max));
      return Response.json({ ok: true, max });
    }
    // IDを指定して、その人の機械だけに試しの通知を送る（上限・一時停止は関係なし）
    if (body?.op === 'push-test') {
      const a = checkAid(body.aid);
      if (a.error) return Response.json({ error: a.error }, { status: 400 });
      if (!this.vapid()) return Response.json({ error: '通知の鍵（VAPID_PRIVATE）が設定されていません' }, { status: 501 });
      const row = this.sql.exec('SELECT uid FROM accounts WHERE aid = ?', a.aid).toArray()[0];
      if (!row) return Response.json({ error: 'そのIDはありません' }, { status: 404 });
      const n = this.enqueue({ title: 'まちマップ南魚沼', body: '通知のテストです。これが見えたら通知は届いています。', url: '/' }, 'SELECT endpoint FROM push_subs WHERE uid = ?', row.uid);
      return Response.json({ ok: true, devices: n });
    }
    // 読書会のお知らせを今すぐ試す（運営用）。now を付けるとその時刻として扱う（月曜でないと送らない）。同じ日でも送り直す
    if (body?.op === 'dokusho-remind') {
      const now = body.now ? Date.parse(body.now) : Date.now();
      if (!Number.isFinite(now)) return Response.json({ error: '時刻の形が正しくありません' }, { status: 400 });
      return Response.json({ ok: true, ...this.dokushoRemind(now, true) });
    }
    // クラブの役割を変える（代表・副代表・メンバー）。id＝メンバーの記録、または club＋aid（そのIDをクラブに入れる）
    // マップに組み込みのクラブ（読書会など）は代表がいないので、運営がここで決める
    if (body?.op === 'setrole') {
      const role = body.role;
      if (!['leader', 'sub', 'member'].includes(role)) return Response.json({ error: 'role は leader・sub・member です' }, { status: 400 });
      let mid = typeof body.id === 'string' ? body.id : null, cur = mid ? this.getDoc('members', mid) : null;
      if (mid && !cur) return Response.json({ error: 'そのメンバーはいません' }, { status: 404 });
      if (!mid) {
        const club = String(body.club || '');
        if (!FIXED_CLUB_IDS.includes(club) && !this.getDoc('clubs', club)) return Response.json({ error: 'そのクラブはありません' }, { status: 404 });
        const a = checkAid(body.aid);
        if (a.error) return Response.json({ error: a.error }, { status: 400 });
        const row = this.sql.exec('SELECT uid, prof FROM accounts WHERE aid = ?', a.aid).toArray()[0];
        if (!row) return Response.json({ error: 'そのIDはありません' }, { status: 404 });
        mid = club + '_' + row.uid;
        const prof = row.prof ? JSON.parse(row.prof) : {};
        cur = this.getDoc('members', mid) || { club, uid: row.uid, nick: String(prof?.nick || 'ゲスト').slice(0, 10), col: String(prof?.col || '#9aa0b5').slice(0, 16), at: Date.now() };
      }
      if (role === 'leader') { // 代表は1人。今の代表は副代表にする
        for (const d of this.rows('members')) if (d.v.club === cur.club && d.v.role === 'leader' && d.id !== mid) this.put('members', d.id, { ...d.v, role: 'sub' });
        const c = this.getDoc('clubs', cur.club);
        if (c) this.put('clubs', cur.club, { ...c, leader: cur.uid, nick: cur.nick });
      }
      this.put('members', mid, { ...cur, role });
      this.broadcastSnap('members'); this.broadcastSnap('clubs');
      this.sendUnread(cur.uid);
      return Response.json({ ok: true, id: mid, role });
    }
    // 運営用：五郎丸庵の「泊まりたい」希望の名簿（日ごと。マップでは人数しか出さない。2026-12-07 社長）
    if (body?.op === 'goro-list') {
      const acc = new Map(this.sql.exec('SELECT aid, uid, prof FROM accounts').toArray().map((r) => {
        let nick = ''; try { nick = JSON.parse(r.prof || '{}')?.nick || ''; } catch { /* 名前なし */ }
        return [r.uid, { aid: r.aid, nick }];
      }));
      const byDay = new Map();
      for (const d of this.rows('joins')) {
        const g = Array.isArray(d.v?.goro) ? d.v.goro : [];
        for (const day of g) {
          if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day)) continue;
          const a = acc.get(d.id);
          if (!byDay.has(day)) byDay.set(day, []);
          byDay.get(day).push({ nick: a?.nick || String(d.v?.nick || ''), aid: a?.aid || '' });
        }
      }
      const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, people]) => ({ day, people }));
      return Response.json({ days });
    }
    // 掲示板（目安箱）：全投稿の一覧（隠れたものも。書いた人のID・報告の数・わかるの数つき）、隠す・戻す、消す
    if (body?.op === 'board-list') {
      const posts = this.sql.exec(`SELECT p.id, p.text, p.nick, p.at, p.hidden, a.aid,
          (SELECT COUNT(*) FROM board_reports r WHERE r.post = p.id) AS reports,
          (SELECT COUNT(*) FROM board_reacts r WHERE r.kind = 'wakaru' AND r.target = p.id) AS n
        FROM board_posts p LEFT JOIN accounts a ON a.uid = p.uid ORDER BY p.at DESC`).toArray()
        .map((r) => ({ id: r.id, text: r.text, nick: r.nick, at: r.at, hidden: !!r.hidden, aid: r.aid || '', reports: r.reports, n: r.n }));
      return Response.json({ posts });
    }
    if (body?.op === 'board-hide' || body?.op === 'board-del') {
      if (typeof body.id !== 'string' || !this.sql.exec('SELECT 1 FROM board_posts WHERE id = ?', body.id).toArray().length) return Response.json({ error: 'その投稿はありません' }, { status: 404 });
      if (body.op === 'board-del') this.removePost(body.id);
      else if (body.hidden) this.sql.exec('UPDATE board_posts SET hidden = 1 WHERE id = ?', body.id);
      else this.sql.exec('UPDATE board_posts SET hidden = 0, restored = 1 WHERE id = ?', body.id);
      this.broadcastBoard();
      return Response.json({ ok: true });
    }
    // クラブのチャット：報告された・隠れた書き込みだけの一覧（ふだんの中身は運営も見ない。2026-12-06 社長）
    if (body?.op === 'chat-reports') {
      const msgs = this.sql.exec(`SELECT m.id, m.club, m.text, m.nick, m.at, m.hidden, a.aid,
          (SELECT COUNT(*) FROM chat_reports r WHERE r.msg = m.id) AS reports
        FROM chat_msgs m LEFT JOIN accounts a ON a.uid = m.uid
        WHERE m.hidden = 1 OR EXISTS (SELECT 1 FROM chat_reports r WHERE r.msg = m.id) ORDER BY m.at DESC`).toArray()
        .map((r) => ({ id: r.id, club: r.club, clubName: this.clubInfo(r.club)?.name || '（消えたクラブ）', text: r.text, nick: r.nick, at: r.at, hidden: !!r.hidden, aid: r.aid || '', reports: r.reports }));
      return Response.json({ msgs });
    }
    if (body?.op === 'chat-hide' || body?.op === 'chat-del') {
      const row = typeof body.id === 'string' ? this.sql.exec('SELECT club FROM chat_msgs WHERE id = ?', body.id).toArray()[0] : null;
      if (!row) return Response.json({ error: 'その書き込みはありません' }, { status: 404 });
      if (body.op === 'chat-del') { this.removeChatMsg(body.id); this.chatGoneMsg(row.club, body.id); }
      else if (body.hidden) { this.sql.exec('UPDATE chat_msgs SET hidden = 1 WHERE id = ?', body.id); this.chatGoneMsg(row.club, body.id); }
      else { this.sql.exec('UPDATE chat_msgs SET hidden = 0, restored = 1 WHERE id = ?', body.id); this.chatReload(row.club); }
      return Response.json({ ok: true });
    }
    if (!Object.hasOwn(COLS, body?.col)) return Response.json({ error: '知らない種類のデータです' }, { status: 400 });
    if (body.op === 'list') return Response.json({ docs: this.rows(body.col) });
    if (body.op === 'del' && typeof body.id === 'string') {
      if (body.col === 'clubs') { this.removeClub(body.id); return Response.json({ ok: true }); } // メンバー・チャットもいっしょに
      const before = body.col === 'members' ? this.getDoc('members', body.id) : null;
      this.remove(body.col, body.id);
      this.broadcastSnap(body.col);
      if (before?.uid && before?.club) this.leftClub(before.uid, before.club);
      return Response.json({ ok: true });
    }
    return Response.json({ error: 'op は list・del・restore・reboot・status・accounts・goro-list・delacct・resetpass・pts・pts-list・push-status・push-pause・push-max・push-test・setrole・board-list・board-hide・board-del・chat-reports・chat-hide・chat-del です' }, { status: 400 });
  }
}
