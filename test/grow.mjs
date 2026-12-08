// 街の育ちぐあい（みんなの合計ポイントで段階が上がる・下がらない）を、部屋につないで確かめる。
// 使い方：node test/grow.mjs ws://localhost:8787/ws <運営用の合言葉>
// 前提：.dev.vars に GROW_AT="[0,5,10,20,40]"。テスト用のID（t_ で始まるID）は最後に自分で消す
const url = process.argv[2], key = process.argv[3];
if (!url || !key) { console.error('つなぎ先のURLと運営用の合言葉を指定してください'); process.exit(1); }
const admin = async (body) => {
  const r = await fetch(url.replace(/^ws/, 'http').replace(/\/ws$/, '/admin'), { method: 'POST', headers: { 'x-admin-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error('運営用 ' + body.op + ' に失敗 ' + r.status + ' ' + JSON.stringify(j));
  return j;
};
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
  const ask = async (m) => { const id = ++rid; ws.send(JSON.stringify({ ...m, rid: id })); return until((x) => x.rid === id, 15000, m.t + ' の返事'); };
  const must = async (m) => { const r = await ask(m); if (r.t !== 'ok') throw new Error(m.t + ' に失敗 ' + JSON.stringify(r)); return r; };
  const ups = () => inbox.filter((x) => x.t === 'grow' && x.up);
  return { ws, open, inbox, until, ask, must, ups, hello: () => ws.send(JSON.stringify({ t: 'hello', uid })) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aid = 't_' + Date.now().toString(36), PASS = 'yukiguni-2026';
const uA = 'uid-ga-' + aid;
const A = client(uA), A2 = client('uid-ga2-' + aid), N = client('uid-gn-' + aid);
let made = false;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
try {
  await Promise.all([A.open, A2.open, N.open]);
  for (const c of [A, A2, N]) c.hello();
  for (const c of [A, A2, N]) {
    const g = await c.until((m) => m.t === 'grow', 3000, 'grow');
    if (!isNum(g.n) || !isNum(g.total) || typeof g.name !== 'string' || 'up' in g) throw new Error('grow の中身が違います ' + JSON.stringify(g));
  }
  console.log('  ・ つなぐと、IDなしでも段階（grow）が届く：OK');

  await A.must({ t: 'acct-make', aid, pass: PASS, prof: { nick: 'そだて' } });
  made = true;
  await A2.must({ t: 'acct-login', aid, pass: PASS });
  await sleep(500); // IDを作った点で配り直しが落ち着くのを待つ

  let s = await admin({ op: 'grow' });
  if (!isNum(s.total) || !isNum(s.n) || !Array.isArray(s.at)) throw new Error('運営用 grow の中身が違います ' + JSON.stringify(s));
  if (JSON.stringify(s.at) !== '[0,5,10,20,40]') throw new Error('.dev.vars の GROW_AT="[0,5,10,20,40]" が効いていません ' + JSON.stringify(s.at));
  if (s.n + 3 > s.at.length) throw new Error(`手元の街がもう段階${s.n}まで育っていて、確かめる余地がありません（.wrangler の手元の記録を消してから）`);

  // 区切りをちょうど超える点を足す → 3台に up:true が1回ずつ、段階が1つ上がる
  const before = s.n;
  let seen = [A, A2, N].map((c) => c.ups().length);
  await admin({ op: 'pts', aid, pts: s.at[s.n] - s.total, note: '育ちぐあいのテスト' });
  for (const c of [A, A2, N]) await c.until((m) => m.t === 'grow' && m.up && m.n === before + 1, 3000, `段階${before + 1}に上がった知らせ`);
  await sleep(600);
  [A, A2, N].forEach((c, i) => {
    const got = c.ups().slice(seen[i]);
    if (got.length !== 1) throw new Error(`up:true が${got.length}回届きました（1回のはず）`);
    if (!isNum(got[0].upAt) || typeof got[0].name !== 'string') throw new Error('上がった知らせの中身が違います ' + JSON.stringify(got[0]));
  });
  console.log(`  ・ 区切りを超えると、本人・2台目・IDなしに1回ずつ知らせ、段階${before}→${before + 1}：OK`);

  // 2段階分を一度に足す → up:true は1回だけ、段階が2つ上がる
  s = await admin({ op: 'grow' });
  if (s.n !== before + 1) throw new Error('運営用 grow の段階が上がっていません ' + JSON.stringify(s));
  seen = [A, A2, N].map((c) => c.ups().length);
  await admin({ op: 'pts', aid, pts: s.at[s.n + 1] - s.total, note: '育ちぐあいのテスト' });
  for (const c of [A, A2, N]) await c.until((m) => m.t === 'grow' && m.up && m.n === before + 3, 3000, `段階${before + 3}に上がった知らせ`);
  await sleep(600);
  [A, A2, N].forEach((c, i) => { const n = c.ups().length - seen[i]; if (n !== 1) throw new Error(`2段階を一度に上がったのに up:true が${n}回届きました`); });
  console.log(`  ・ 2段階を一度に超えても知らせは1回、段階${before + 1}→${before + 3}：OK`);

  // IDを消して合計が下がっても、段階は下がらない
  await admin({ op: 'delacct', aid });
  made = false;
  await sleep(500);
  const C = client('uid-gc-' + aid);
  await C.open; C.hello();
  const g = await C.until((m) => m.t === 'grow', 3000, 'あとから来た機械への grow');
  s = await admin({ op: 'grow' });
  if (g.n !== before + 3 || s.n !== before + 3) throw new Error('IDを消したら段階が下がりました ' + JSON.stringify({ g, s }));
  if (g.total >= s.at[before + 2]) throw new Error('IDを消しても合計が下がっていません ' + JSON.stringify(g));
  C.ws.close();
  console.log('  ・ IDを消して合計が下がっても、段階は下がらない：OK');

  for (const c of [A, A2, N]) c.ws.close();
  console.log('すべて通りました', aid);
  process.exit(0);
} catch (e) {
  console.error('GROW NG:', e.message);
  if (made) { try { await admin({ op: 'delacct', aid }); } catch { /* 片付けられない分は管理用ページで */ } }
  process.exit(1);
}
