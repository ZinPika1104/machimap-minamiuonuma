// ポイントとレベルを、部屋につないで確かめる。使い方：node test/pts.mjs ws://localhost:8787/ws
// テスト用のID（t_ で始まるID）・クラブ・予定は最後に自分で消す
const url = process.argv[2];
if (!url) { console.error('つなぎ先のURLを指定してください'); process.exit(1); }
let rid = 0;
function client(uid) {
  const ws = new WebSocket(url);
  const inbox = [];
  ws.addEventListener('message', (e) => { try { inbox.push(JSON.parse(e.data)); } catch { /* pong */ } });
  const open = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('つながりません'))); });
  const until = (pred, ms, what) => new Promise((res, rej) => {
    const t0 = Date.now();
    const iv = setInterval(() => { const hit = [...inbox].reverse().find(pred); if (hit) { clearInterval(iv); res(hit); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error(what + ' が届きません')); } }, 30);
  });
  const ask = async (m) => { const id = ++rid; ws.send(JSON.stringify({ ...m, rid: id })); const r = await until((x) => x.rid === id, 15000, m.t + ' の返事'); return r; };
  const must = async (m) => { const r = await ask(m); if (r.t !== 'ok') throw new Error(m.t + ' に失敗 ' + JSON.stringify(r)); return r; };
  const lastPts = () => [...inbox].reverse().find((x) => x.t === 'pts');
  const pts = (total, what) => until((x) => x.t === 'pts' && x.total === total, 3000, `${what}（合計${total}点）`);
  return { ws, open, inbox, until, ask, must, lastPts, pts, hello: () => ws.send(JSON.stringify({ t: 'hello', uid })), pres: (p) => ws.send(JSON.stringify({ t: 'pres', p })) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const made = { clubs: [], events: [], members: [] };
const A = client(''), A2 = client('uid-a2-' + Date.now()), B = client('');
const aid = 't_' + Date.now().toString(36), bid = aid + 'b', PASS = 'yukiguni-2026';
try {
  await Promise.all([A.open, A2.open, B.open]);
  A2.hello();
  const uA = 'uid-a-' + aid, uB = 'uid-b-' + aid;
  A.ws.send(JSON.stringify({ t: 'hello', uid: uA })); B.ws.send(JSON.stringify({ t: 'hello', uid: uB }));
  await sleep(200);

  await A.must({ t: 'acct-make', aid, pass: PASS, prof: { nick: 'たろう' } });
  let p = await A.pts(1, 'IDを作ったときの点');
  if (p.lv !== 1 || p.dokusho !== false || p.next !== 3) throw new Error('ID作成直後の中身が違います ' + JSON.stringify(p));
  console.log('  ・ IDを作る：1点・Lv1・読書会まだ：OK');

  const memA = 'c-dokusho_' + uA;
  await A.must({ t: 'set', col: 'members', id: memA, v: { club: 'c-dokusho', uid: uA, nick: 'たろう', col: '#ff4f8b', role: 'member', at: Date.now() } });
  p = await A.pts(3, '読書会に入ったときの点');
  if (p.lv !== 2 || !p.up || p.dokusho !== true) throw new Error('読書会でLv2になっていません ' + JSON.stringify(p));
  console.log('  ・ 読書会に入る：3点・Lv2・お祝い・読書会済み：OK');

  await A.must({ t: 'del', col: 'members', id: memA });
  await A.must({ t: 'set', col: 'members', id: memA, v: { club: 'c-dokusho', uid: uA, nick: 'たろう', col: '#ff4f8b', role: 'member', at: Date.now() } });
  await sleep(300);
  if (A.lastPts().total !== 3) throw new Error('抜けて入り直したら点が増えました');
  console.log('  ・ 抜けて入り直しても増えない：OK');

  const fake = 'c-nai-' + aid + '_' + uA;
  await A.must({ t: 'set', col: 'members', id: fake, v: { club: 'c-nai-' + aid, uid: uA, nick: 'たろう', col: '#ff4f8b', role: 'member', at: Date.now() } });
  await A.must({ t: 'del', col: 'members', id: fake });
  await sleep(300);
  if (A.lastPts().total !== 3) throw new Error('ないクラブに入った形で点がつきました');
  console.log('  ・ ないクラブでは点がつかない：OK');

  await A2.must({ t: 'acct-login', aid, pass: PASS });
  p = await A2.pts(3, '2台目でIDで入ったときの点');
  console.log('  ・ 2台目でも同じ点が届く：OK');

  await B.must({ t: 'acct-make', aid: bid, pass: PASS, prof: { nick: 'はなこ' } });
  await B.pts(1, 'はなこのID');
  A2.pres({ nick: 'たろう', x: 2, y: 2 }); B.pres({ nick: 'はなこ', x: 3, y: 3 });
  const seen = await B.until((m) => m.t === 'peers' && m.peers.some((x) => x.presence?.nick === 'たろう') && m.peers.some((x) => x.presence?.nick === 'はなこ'), 3000, 'はなこから見た一覧');
  if (seen.peers.find((x) => x.presence?.nick === 'たろう').lv !== 2) throw new Error('名札にLv2が付いていません ' + JSON.stringify(seen.peers));
  if (seen.peers.some((x) => 'total' in x || 'uid' in x)) throw new Error('一覧に点や番号が入っています');
  console.log('  ・ 他人の名札にLv2：OK');

  const club = await B.must({ t: 'add', col: 'clubs', v: { name: 'テスト部', mark: 'テ', col: '#3b82f6', join: 'approve', about: '', plot: 'p-test', leader: uB, nick: 'はなこ', code: 'ABCDEF', at: Date.now() } });
  made.clubs.push(club.id);
  await B.pts(4, 'クラブを作った点');
  const memB = club.id + '_' + uB;
  await B.must({ t: 'set', col: 'members', id: memB, v: { club: club.id, uid: uB, nick: 'はなこ', col: '#3b82f6', role: 'leader', at: Date.now() } });
  made.members.push(memB);
  await B.pts(6, '代表として入った点');
  const club2 = await B.must({ t: 'add', col: 'clubs', v: { name: 'テスト部2', mark: 'テ', col: '#3b82f6', join: 'open', about: '', plot: 'p-test2', leader: uB, nick: 'はなこ', code: 'ABCDEG', at: Date.now() } });
  made.clubs.push(club2.id);
  await sleep(300);
  if (B.lastPts().total !== 6) throw new Error('2つ目のクラブ作りで点がつきました');
  console.log('  ・ クラブを作る：3点（2つ目は0点）・代表で入る：2点：OK');

  const memA2 = club.id + '_' + uA;
  await A.must({ t: 'set', col: 'members', id: memA2, v: { club: club.id, uid: uA, nick: 'たろう', col: '#ff4f8b', role: 'pending', at: Date.now() } });
  made.members.push(memA2);
  await sleep(300);
  if (A.lastPts().total !== 3) throw new Error('申請中で点がつきました');
  await B.must({ t: 'update', col: 'members', id: memA2, v: { role: 'member' } });
  await A.pts(4, '承認されたときの点');
  await sleep(200);
  if (B.lastPts().total !== 6) throw new Error('承認した代表に点がつきました');
  console.log('  ・ 申請中は0点、承認で申請者に1点：OK');

  await A.must({ t: 'set', col: 'joins', id: uA, v: { ev: ['w1', 'w2', 'w3', 'w4'] } });
  await A.pts(7, '行きたい（1日3回まで）');
  await A.must({ t: 'set', col: 'joins', id: uA, v: { ev: [] } });
  await A.must({ t: 'set', col: 'joins', id: uA, v: { ev: ['w1'] } });
  await sleep(300);
  if (A.lastPts().total !== 7) throw new Error('行きたいの上限・付け直しが効いていません');
  console.log('  ・ 行きたい：1日3回まで、付け直しで増えない：OK');

  const up = await B.until((m) => m.t === 'lvup' && m.nick === 'たろう' && m.lv === 3, 3000, 'はなこへの「たろうがLv3」');
  if ('total' in up || 'uid' in up || !Array.isArray(up.peers) || !up.peers.length) throw new Error('レベルアップの知らせの中身が違います ' + JSON.stringify(up));
  if (A.inbox.some((m) => m.t === 'lvup' && m.nick === 'たろう')) throw new Error('本人にも自分のレベルアップの知らせが届きました');
  const C = client('uid-c-' + aid);
  await C.open; C.hello();
  const recent = await C.until((m) => m.t === 'lvups', 3000, 'あとから来た人への最近のレベルアップ');
  if (!recent.list.some((x) => x.nick === 'たろう' && x.lv === 3)) throw new Error('最近のレベルアップに入っていません ' + JSON.stringify(recent));
  C.ws.close();
  console.log('  ・ レベルアップが街のみんなに届く（本人以外・点数なし・あとから来た人にも）：OK');

  const e1 = await A.must({ t: 'add', col: 'events', v: { place: 'test', title: 'テスト', when: '', by: uA, nick: 'たろう', at: Date.now(), notify: false } });
  made.events.push(e1.id);
  await A.pts(9, '予定を立てた点');
  const e2 = await A.must({ t: 'add', col: 'events', v: { place: 'test', title: 'テスト2', when: '', by: uA, nick: 'たろう', at: Date.now(), notify: false } });
  made.events.push(e2.id);
  await sleep(300);
  if (A.lastPts().total !== 9) throw new Error('予定の1日1回が効いていません');
  if (!A.lastPts().items?.length || A.lastPts().items[0].reason !== 'event') throw new Error('内訳が新しい順になっていません');
  console.log('  ・ 予定・旗：1日1回で2点、内訳あり：OK');

  // 後片付け（IDを消すと点も消える）
  for (const id of made.events) await A.must({ t: 'del', col: 'events', id });
  for (const id of made.members) await B.must({ t: 'del', col: 'members', id });
  for (const id of made.clubs) await B.must({ t: 'del', col: 'clubs', id });
  await A.must({ t: 'del', col: 'joins', id: uA });
  await A.must({ t: 'acct-del', aid, pass: PASS });
  await A.must({ t: 'acct-make', aid, pass: PASS });
  await A.pts(1, 'IDを作り直したときの点');
  console.log('  ・ IDを消すと点も消える：OK');
  await A.must({ t: 'acct-del', aid, pass: PASS });
  await B.must({ t: 'acct-del', aid: bid, pass: PASS });
  const D = client('uid-d-' + aid);
  await D.open; D.hello();
  const left = await D.until((m) => m.t === 'lvups', 3000, '消したあとの最近のレベルアップ');
  if (left.list.some((x) => x.nick === 'たろう' || x.nick === 'はなこ')) throw new Error('消したIDのレベルアップが流れる欄に残っています');
  if (left.list.some((x) => 'uid' in x)) throw new Error('流れる欄に本人の番号が入っています');
  D.ws.close();
  console.log('  ・ IDを消すとレベルアップの知らせも消える：OK');
  for (const c of [A, A2, B]) c.ws.close();
  console.log('PTS OK', aid);
  process.exit(0);
} catch (e) {
  console.error('PTS NG:', e.message);
  try {
    for (const id of made.events) await A.ask({ t: 'del', col: 'events', id });
    for (const id of made.members) await B.ask({ t: 'del', col: 'members', id });
    for (const id of made.clubs) await B.ask({ t: 'del', col: 'clubs', id });
    await A.ask({ t: 'acct-del', aid, pass: PASS });
    await B.ask({ t: 'acct-del', aid: bid, pass: PASS });
  } catch { /* 片付けられない分は管理用ページで */ }
  process.exit(1);
}
