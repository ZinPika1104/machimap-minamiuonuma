// まちマップ ⇄ Cloudflare の窓口。マップが使う window.claude.use('db'|'room'|'user') を用意する
(function () {
  if (!/^https?:$/.test(location.protocol)) return; // ファイルを直接開いたときはお試しモードのまま
  const TIMEOUT = 8000;
  const PRES_EVERY = 1000;   // 位置は1秒に1回まで（最後の位置は必ず送る）
  const PING_EVERY = 25000;  // つながっているかの確認
  const STALE_AFTER = 40000; // これだけ何も届かなければ切れたとみなす
  const uid = (() => {
    try {
      let v = localStorage.getItem('machi-uid');
      if (!v) { v = crypto.randomUUID(); localStorage.setItem('machi-uid', v); }
      return v;
    } catch { return crypto.randomUUID(); }
  })();

  let ws = null, ready = false, backoff = 1000, rid = 0, lastPres = null;
  let presSentAt = 0, presTimer = null, lastSeen = 0, pingTimer = null, retryTimer = null;
  const queue = [];                 // つながる前に出したもの
  const pending = new Map();        // rid -> {res, rej, timer}
  const subs = new Map();           // col -> Set(cb)
  const cache = new Map();          // col -> 最新の docs
  const peerCbs = new Set();
  const boardCbs = new Set();      // 掲示板を見ている画面
  let boardLast = null;
  // クラブのチャット：届いたもの（新しい書き込み・消えた・閉じられた・未読の数）を画面に渡す
  const chatCbs = new Set();
  let chatOpen = null; // いま開いているチャットのクラブ
  const chatEmit = (m) => { for (const cb of chatCbs) { try { cb(m); } catch (err) { console.error(err); } } };

  function raw(m) {
    const s = JSON.stringify(m);
    if (ready) { try { ws.send(s); return; } catch { /* 下で積む */ } }
    queue.push(s);
  }
  function request(m) {
    // つながっていないときはすぐ失敗にする（あとで勝手に送られないように）
    if (!ready) return Promise.reject(new Error('つながっていません。少し待ってからもう一度どうぞ'));
    return new Promise((res, rej) => {
      const id = ++rid;
      const timer = setTimeout(() => { pending.delete(id); rej(new Error('返事がありません')); }, TIMEOUT);
      pending.set(id, { res, rej, timer });
      raw({ ...m, rid: id });
    });
  }
  const snapOf = (docs) => ({ docs: docs.map((d) => ({ id: d.id, data: () => ({ ...d.v }) })) });

  function sendPres() {
    presTimer = null;
    if (!ready || !lastPres) return;
    presSentAt = Date.now();
    raw({ t: 'pres', p: lastPres });
  }
  // 自分の点とレベル（部屋の側が数えて送ってくる。この機械では数えない）
  const ptsCbs = new Set();
  const ptsBox = { last: null, on(cb) { ptsCbs.add(cb); return () => ptsCbs.delete(cb); } };
  window.machiPts = ptsBox;
  const lvCbs = new Set();
  const lvBox = { list: [], on(cb) { lvCbs.add(cb); return () => lvCbs.delete(cb); } };
  window.machiLvup = lvBox;
  // 街の育ちぐあい（段階・合計・次の段階。部屋の側が数えて送ってくる）
  const growCbs = new Set();
  const growBox = { last: null, on(cb) { growCbs.add(cb); return () => growCbs.delete(cb); } };
  window.machiGrow = growBox;
  function connect() {
    clearTimeout(retryTimer); retryTimer = null;
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.addEventListener('open', () => {
      ready = true; backoff = 1000; lastSeen = Date.now();
      let pingAt = Date.now();
      clearInterval(pingTimer);
      pingTimer = setInterval(() => { // 5秒ごとに見回る
        const now = Date.now();
        if (now - lastSeen >= STALE_AFTER) { try { ws.close(); } catch { /* 閉じ済み */ } return; }
        if (now - pingAt >= PING_EVERY) { pingAt = now; try { ws.send('ping'); } catch { /* 閉じ済み */ } }
      }, 5000);
      let aid = null, tok = null; try { aid = localStorage.getItem('machi-aid'); tok = localStorage.getItem('machi-tok'); } catch { /* 読めない */ }
      ws.send(JSON.stringify({ t: 'hello', uid, ...(aid ? { aid } : {}), ...(aid && tok ? { tok } : {}) }));
      for (const col of subs.keys()) ws.send(JSON.stringify({ t: 'sub', col }));
      if (boardCbs.size) ws.send(JSON.stringify({ t: 'board-sub' }));
      syncPush(); // 通知を受け取っている機械は、いまの本人の番号で登録し直す
      if (lastPres) { presSentAt = Date.now(); ws.send(JSON.stringify({ t: 'pres', p: lastPres })); }
      while (queue.length) ws.send(queue.shift());
      if (chatOpen) { const c = chatOpen; setTimeout(() => chatEmit({ t: 'chat-reload', club: c })); } // つなぎ直したら開き直してもらう
    });
    ws.addEventListener('message', (e) => {
      lastSeen = Date.now();
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'snap') {
        cache.set(m.col, m.docs);
        for (const cb of subs.get(m.col) || []) { try { cb(snapOf(m.docs)); } catch (err) { console.error(err); } }
      } else if (m.t === 'peers') {
        const ch = { peers: (m.peers || []).map((p) => ({ peer: p.peer, kind: 'viewer', sameTab: p.peer === m.you, presence: p.presence, ...(p.lv ? { lv: p.lv } : {}) })) };
        for (const cb of peerCbs) { try { cb(ch); } catch (err) { console.error(err); } }
      } else if (m.t === 'pts') { // 自分の点とレベル
        ptsBox.last = m;
        for (const cb of ptsCbs) { try { cb(m); } catch (err) { console.error(err); } }
      } else if (m.t === 'grow') { // 街の育ちぐあい
        growBox.last = m;
        for (const cb of growCbs) { try { cb(m); } catch (err) { console.error(err); } }
      } else if (m.t === 'lvups' || m.t === 'lvup') { // 街のだれかのレベルアップ（流れる欄・お祝い）
        if (m.t === 'lvups') lvBox.list = Array.isArray(m.list) ? m.list.slice(-3) : [];
        else lvBox.list = lvBox.list.concat({ nick: m.nick, lv: m.lv, at: m.at }).slice(-3);
        for (const cb of lvCbs) { try { cb(m); } catch (err) { console.error(err); } }
      } else if (m.t === 'tok') { // 入場券（掲示板で本人を確かめるもの）
        if (typeof m.tok === 'string') { try { localStorage.setItem('machi-tok', m.tok); } catch { /* 保存できない */ } }
      } else if (m.t === 'board') { // 掲示板（目安箱と工事中の楽しみ）
        boardLast = m;
        for (const cb of boardCbs) { try { cb(m); } catch (err) { console.error(err); } }
      } else if (m.t === 'unread') { // クラブごとの未読の数と、通知を切っているクラブ
        window.machiChat.unread = { counts: m.counts || {}, muted: Array.isArray(m.muted) ? m.muted : [] };
        chatEmit(m);
      } else if (m.t === 'chat-msg' || m.t === 'chat-del' || m.t === 'chat-reload' || m.t === 'chat-gone') {
        if (m.t === 'chat-gone' && m.club === chatOpen) chatOpen = null;
        chatEmit(m);
      } else if (m.t === 'acct-gone') { // 運営がこのIDを消した
        window.machiAcct?.logout();
      } else if ((m.t === 'ok' || m.t === 'err') && pending.has(m.rid)) {
        const p = pending.get(m.rid); pending.delete(m.rid); clearTimeout(p.timer);
        m.t === 'ok' ? p.res(m) : p.rej(new Error(m.msg || '書き込めませんでした'));
      }
    });
    const me = ws;
    ws.addEventListener('close', () => {
      if (me !== ws) return; // もう新しい接続に切り替わっている
      ready = false; clearInterval(pingTimer);
      for (const [id, p] of pending) { clearTimeout(p.timer); p.rej(new Error('つながりが切れました')); pending.delete(id); }
      retryTimer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 15000);
    });
  }
  connect();
  // 電波が戻った・画面に戻ったときは、切れていれば待たずにつなぎ直す
  function wake() {
    if (ready && Date.now() - lastSeen > STALE_AFTER) { try { ws.close(); } catch { /* 閉じ済み */ } }
    if (!ready && retryTimer) { backoff = 1000; connect(); }
  }
  addEventListener('online', wake);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });

  function docRef(col, id) {
    return {
      set: (v) => request({ t: 'set', col, id, v }).then(() => undefined),
      update: (v) => request({ t: 'update', col, id, v }).then(() => undefined),
      delete: () => request({ t: 'del', col, id }).then(() => undefined),
      get: () => request({ t: 'get', col, id }).then((m) => ({ exists: !!m.exists, data: () => (m.v ? { ...m.v } : undefined) })),
    };
  }
  function collection(col) {
    const q = {
      orderBy: () => q, limit: () => q, where: () => q,
      onSnapshot(cb) {
        if (!subs.has(col)) { subs.set(col, new Set()); raw({ t: 'sub', col }); }
        subs.get(col).add(cb);
        if (cache.has(col)) setTimeout(() => cb(snapOf(cache.get(col))));
        return () => subs.get(col)?.delete(cb);
      },
      add: (v) => request({ t: 'add', col, v }).then((m) => ({ id: m.id })),
      doc: (id) => docRef(col, id),
    };
    return q;
  }
  const db = { collection, doc: (path) => { const [col, id] = String(path).split('/'); return docRef(col, id); } };
  const room = {
    presence(p) {
      lastPres = p;
      if (ready && !presTimer) {
        const wait = PRES_EVERY - (Date.now() - presSentAt);
        if (wait <= 0) sendPres(); else presTimer = setTimeout(sendPres, wait);
      }
      return Promise.resolve();
    },
    onPeers(cb) { peerCbs.add(cb); return () => peerCbs.delete(cb); },
  };
  const user = { id: () => Promise.resolve(uid), can: () => Promise.resolve(true) };
  const apis = { db, room, user };
  // IDとあいことば（任意）。ほかの機械でも同じ人として入るためのもの
  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 保存できない */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch { /* 保存できない */ } },
  };
  window.machiAcct = {
    current: () => ls.get('machi-aid'),
    async make(aid, pass, prof) {
      const m = await request({ t: 'acct-make', aid, pass, prof });
      ls.set('machi-aid', m.aid);
      if (m.tok) ls.set('machi-tok', m.tok);
      return m.aid;
    },
    async login(aid, pass) {
      const m = await request({ t: 'acct-login', aid, pass });
      ls.set('machi-uid', m.uid);
      ls.set('machi-aid', m.aid);
      if (m.tok) ls.set('machi-tok', m.tok);
      if (m.prof?.nick) ls.set('machi-prof', JSON.stringify(m.prof));
      location.reload();
      return m.aid;
    },
    // 自分のIDを消す（あいことばを入れ直す）。消したら、この機械は新しい人になる
    async remove(aid, pass) {
      await request({ t: 'acct-del', aid, pass });
      ls.del('machi-aid');
      ls.del('machi-tok');
      ls.set('machi-uid', crypto.randomUUID());
      location.reload();
    },
    saveProf: (prof) => (ls.get('machi-aid') ? request({ t: 'acct-prof', prof }).catch(() => {}) : Promise.resolve()),
    logout() {
      ls.del('machi-aid');
      ls.del('machi-tok');
      ls.set('machi-uid', crypto.randomUUID());
      location.reload();
    },
  };
  // 掲示板（浦佐の広場）：目安箱と工事中の「楽しみ」
  window.machiBoard = {
    sub(cb) {
      if (!boardCbs.size && ready) raw({ t: 'board-sub' });
      boardCbs.add(cb);
      if (boardLast) setTimeout(() => { if (boardCbs.has(cb)) cb(boardLast); });
      return () => boardCbs.delete(cb);
    },
    react: (kind, target, on) => request({ t: 'board-react', kind, target, on: !!on }),
    post: (text) => request({ t: 'board-post', text }).then((m) => m.id),
    del: (id) => request({ t: 'board-del', id }),
    report: (id) => request({ t: 'board-report', id }),
  };
  // クラブ：作る・入る・抜ける・代表や副代表の操作は、部屋の側で決まりを確かめる
  window.machiClub = {
    make: (plot, v) => request({ t: 'club-make', plot, v }).then((m) => m.id),
    join: (club, code) => request({ t: 'club-join', club, ...(code ? { code } : {}) }).then((m) => m.role),
    leave: (club) => request({ t: 'club-leave', club }).then((m) => !!m.folded),
    act: (club, act, uid) => request({ t: 'club-act', club, act, uid }),
    code: (club) => request({ t: 'club-code', club }).then((m) => m.code || ''),
    meet: (club, v) => request({ t: 'club-meet', club, v }), // 定例を決める（v が null ならやめる）
    zoom: (club) => request({ t: 'club-zoom', club }).then((m) => m.zoom || ''), // ZoomのURL（メンバーだけ）
  };
  // クラブのチャット（メンバーだけ）
  window.machiChat = {
    unread: { counts: {}, muted: [] },
    on(cb) { chatCbs.add(cb); return () => chatCbs.delete(cb); },
    async open(club) { const m = await request({ t: 'chat-open', club }); chatOpen = club; return m; },
    more: (club, before) => request({ t: 'chat-open', club, before }),
    close() { if (chatOpen) { chatOpen = null; if (ready) raw({ t: 'chat-close' }); } },
    current: () => chatOpen,
    send: (club, text) => request({ t: 'chat-send', club, text }).then((m) => m.id),
    del: (club, id) => request({ t: 'chat-del', club, id }),
    report: (club, id) => request({ t: 'chat-report', club, id }),
    mute: (club, on) => request({ t: 'chat-mute', club, on: !!on }),
  };
  // 通知（新しい予定が立ったら知らせる）。iPhone・iPad はホーム画面から開いたときだけ使える
  const nav = typeof navigator === 'object' ? navigator : {};
  const pushOK = !!(nav.serviceWorker && typeof PushManager !== 'undefined' && typeof Notification !== 'undefined');
  const isIOS = /iP(hone|ad|od)/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = nav.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
  const swReg = pushOK ? nav.serviceWorker.register('/sw.js').catch(() => null) : Promise.resolve(null);
  const keyBytes = (k) => { const s = atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (k.length % 4)) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  const currentSub = async () => { const r = await swReg; return r ? r.pushManager.getSubscription() : null; };
  async function syncPush() {
    if (!pushOK) return;
    try { const sub = await currentSub(); if (sub && ready) raw({ t: 'push-sub', sub: sub.toJSON() }); } catch { /* 次につながったときにまた */ }
  }
  window.machiPush = {
    async state() {
      if (isIOS && !standalone) return 'need-home';
      if (!pushOK) return 'unsupported';
      if (Notification.permission === 'denied') return 'denied';
      try { return (await currentSub()) ? 'on' : 'off'; } catch { return 'off'; }
    },
    async enable() {
      if (!pushOK) throw new Error('このブラウザは通知に対応していません');
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('通知が許可されませんでした');
      const res = await fetch('/push-key', { cache: 'no-store' });
      if (!res.ok) throw new Error('通知の準備がまだできていません。運営に知らせてね');
      const key = keyBytes((await res.text()).trim());
      const reg = await swReg;
      if (!reg) throw new Error('通知の準備ができませんでした。読み込み直してもう一度どうぞ');
      await nav.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      const same = (s) => { const k = s?.options?.applicationServerKey; return !k || new Uint8Array(k).join() === key.join(); };
      if (sub && !same(sub)) { await sub.unsubscribe(); sub = null; } // 鍵が変わっていたら申し込み直す
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await request({ t: 'push-sub', sub: sub.toJSON() });
    },
    async disable() {
      const sub = await currentSub();
      if (!sub) return;
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      await request({ t: 'push-unsub', endpoint }).catch(() => {}); // 届かなくても、次に送ったときに片付く
    },
  };
  window.claude = { use: (name) => (apis[name] ? Promise.resolve(apis[name]) : Promise.reject(new Error('使えません: ' + name))) };
})();
