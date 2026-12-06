// 掲示板（入場券・工事中の楽しみ・目安箱）を、部屋につないで確かめる。
// 使い方：npx wrangler dev を別に起動して node test/board.mjs ws://localhost:8787/ws
// テスト用のID（t_ で始まるID）と投稿は最後に自分で消す
import { readFileSync } from 'node:fs';
const url = process.argv[2];
if (!url) { console.error('つなぎ先のURLを指定してください'); process.exit(1); }
const ADMIN_KEY = (() => { try { return readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/^ADMIN_KEY=(.*)$/m)?.[1]?.trim() || ''; } catch { return ''; } })();
const admin = async (body) => {
  const r = await fetch(url.replace(/^ws/, 'http').replace(/\/ws$/, '/admin'), { method: 'POST', headers: { 'x-admin-key': ADMIN_KEY }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok || j.error) throw new Error('管理用の ' + body.op + ' に失敗 ' + JSON.stringify(j)); return j;
};
let rid = 0;
function client() {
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
  const mustFail = async (m, what) => { const r = await ask(m); if (r.t !== 'err') throw new Error(what + ' が断られませんでした'); return r; };
  const board = () => [...inbox].reverse().find((x) => x.t === 'board');
  // 条件に合う掲示板の知らせを待つ
  const boardWhere = (pred, what) => until((x) => x.t === 'board' && pred(x), 3000, what);
  const send = (m) => ws.send(JSON.stringify(m));
  return { ws, open, inbox, until, ask, must, mustFail, board, boardWhere, send };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = 'rw:shinkansen';
const tano = (m) => m.tano?.[T] || { n: 0, me: false };
const A = client(), A2 = client(), B = client(), X = client();
const stamp = Date.now().toString(36);
const aid = 't_' + stamp, bid = 't_' + stamp + 'b', PASS = 'yukiguni-2026';
const uA = 'uid-a-' + stamp, uB = 'uid-b-' + stamp;
try {
  await Promise.all([A.open, A2.open, B.open, X.open]);
  A.send({ t: 'hello', uid: uA }); B.send({ t: 'hello', uid: uB }); A2.send({ t: 'hello', uid: 'uid-a2-' + stamp }); X.send({ t: 'hello', uid: 'uid-x-' + stamp });
  await sleep(200);

  // ---- 入場券 ----
  const made = await A.must({ t: 'acct-make', aid, pass: PASS, prof: { nick: 'たろう' } });
  if (typeof made.tok !== 'string' || made.tok.length !== 32) throw new Error('IDを作った返事に入場券がありません ' + JSON.stringify(made));
  const login2 = await A2.must({ t: 'acct-login', aid, pass: PASS });
  if (login2.tok !== made.tok) throw new Error('2台目のログインで同じ入場券が返りません');
  console.log('  ・ IDを作る・入ると入場券（2台目も同じ）：OK');

  // ---- 楽しみ ----
  for (const c of [A, A2, B]) c.send({ t: 'board-sub' });
  await B.boardWhere(() => true, 'Bの掲示板');
  if (B.board().posts?.length !== undefined && B.board().posts.some((p) => 'uid' in p)) throw new Error('投稿に本人の番号が入っています');
  const base = tano(B.board()).n;
  await A.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: true });
  await B.boardWhere((m) => tano(m).n === base + 1 && !tano(m).me, 'Bに楽しみ+1（自分ではない）');
  await A.boardWhere((m) => tano(m).n === base + 1 && tano(m).me, 'Aに楽しみ+1（自分）');
  await A2.boardWhere((m) => tano(m).me, '同じIDの2台目にも「押した」');
  console.log('  ・ 楽しみが全員に届き、押した人（2台とも）だけ「押した」：OK');

  // 二重に押しても増えない
  await A.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: true });
  await sleep(300);
  if (tano(B.board()).n !== base + 1) throw new Error('二重に押して増えました');

  // ほかの人の番号を名乗った接続（入場券なし）は断られる
  X.send({ t: 'hello', uid: uA });
  await sleep(200);
  await X.mustFail({ t: 'board-react', kind: 'tanoshimi', target: T, on: false }, '他人の番号を名乗った楽しみ');
  await X.mustFail({ t: 'board-react', kind: 'tanoshimi', target: 'x:1', on: true }, '形の違う相手');
  // IDとこの番号の組を名乗っても、入場券がなければ断られる（すでに入場券があるID）
  X.send({ t: 'hello', uid: uA, aid });
  await sleep(200);
  await X.mustFail({ t: 'board-react', kind: 'tanoshimi', target: T, on: false }, 'IDを名乗っただけの楽しみ');
  if (X.inbox.some((m) => m.t === 'tok')) throw new Error('入場券のあるIDに、名乗っただけで入場券を配りました');
  // 入場券をそえれば通る
  X.send({ t: 'hello', uid: uA, aid, tok: made.tok });
  await sleep(200);
  await X.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: true });
  await X.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: false });
  await X.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: true });
  await B.boardWhere((m) => tano(m).n === base + 1, '入場券をそえた接続の楽しみ');
  console.log('  ・ 他人の番号・IDを名乗っただけでは断られる、形の違う相手も断られる：OK');

  await A.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: false });
  await B.boardWhere((m) => tano(m).n === base, 'もう一度押して元に戻る');
  console.log('  ・ もう一度押すと取り消せる：OK');

  // IDのない人は押せない
  await B.mustFail({ t: 'board-react', kind: 'tanoshimi', target: T, on: true }, 'IDのない人の楽しみ');

  // IDを消すと、その人の楽しみも消える
  await B.must({ t: 'acct-make', aid: bid, pass: PASS, prof: { nick: 'はなこ' } });
  await B.must({ t: 'board-react', kind: 'tanoshimi', target: T, on: true });
  await A.boardWhere((m) => tano(m).n === base + 1, 'Bの楽しみ');
  await B.must({ t: 'acct-del', aid: bid, pass: PASS });
  await A.boardWhere((m) => tano(m).n === base, 'IDを消したBの楽しみが消える');
  console.log('  ・ IDを消すと楽しみも消える：OK');

  if (process.argv[3] !== 'phase1') {
    // ---- 目安箱（第2弾） ----
    const { phase2 } = await import('./board-phase2.mjs');
    await phase2({ A, A2, B, X, client, admin, aid, bid, PASS, sleep, stamp });
  }

  await A.must({ t: 'acct-del', aid, pass: PASS });
  for (const c of [A, A2, B, X]) c.ws.close();
  console.log('BOARD OK', aid);
  process.exit(0);
} catch (e) {
  console.error('BOARD NG:', e.message);
  try { await A.ask({ t: 'acct-del', aid, pass: PASS }); await B.ask({ t: 'acct-del', aid: bid, pass: PASS }); } catch { /* 片付けられない分は管理用ページで */ }
  process.exit(1);
}
