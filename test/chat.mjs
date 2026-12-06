// クラブの決まりとチャット（メンバーだけに届く）を、部屋につないで確かめる。
// 使い方：npx wrangler dev を別に起動して node test/chat.mjs ws://localhost:8799/ws
// テスト用のID（t_ で始まるID）とクラブは最後に自分で消す
import { readFileSync } from 'node:fs';
const url = process.argv[2];
if (!url) { console.error('つなぎ先のURLを指定してください'); process.exit(1); }
const ADMIN_KEY = (() => { try { return readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/^ADMIN_KEY=(.*)$/m)?.[1]?.trim() || ''; } catch { return ''; } })();
const admin = async (body) => {
  const r = await fetch(url.replace(/^ws/, 'http').replace(/\/ws$/, '/admin'), { method: 'POST', headers: { 'x-admin-key': ADMIN_KEY }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok || j.error) throw new Error('管理用の ' + body.op + ' に失敗 ' + JSON.stringify(j)); return j;
};
let rid = 0;
function client(name) {
  const ws = new WebSocket(url);
  const inbox = [], rawIn = [];
  ws.addEventListener('message', (e) => { rawIn.push(String(e.data)); try { inbox.push(JSON.parse(e.data)); } catch { /* pong */ } });
  const open = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error(name + ' がつながりません'))); });
  const until = (pred, ms, what) => new Promise((res, rej) => {
    const t0 = Date.now();
    const iv = setInterval(() => { const hit = [...inbox].reverse().find(pred); if (hit) { clearInterval(iv); res(hit); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error(name + '：' + what + ' が届きません')); } }, 30);
  });
  const ask = async (m) => { const id = ++rid; ws.send(JSON.stringify({ ...m, rid: id })); return until((x) => x.rid === id, 15000, m.t + ' の返事'); };
  const must = async (m) => { const r = await ask(m); if (r.t !== 'ok') throw new Error(name + '：' + m.t + ' に失敗 ' + JSON.stringify(r)); return r; };
  const mustFail = async (m, what) => { const r = await ask(m); if (r.t !== 'err') throw new Error(name + '：' + what + ' が断られませんでした'); return r; };
  const send = (m) => ws.send(JSON.stringify(m));
  const saw = (s) => rawIn.some((x) => x.includes(s));
  return { name, ws, open, inbox, rawIn, until, ask, must, mustFail, send, saw };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, what) => { if (!cond) throw new Error('NG：' + what); console.log('OK：' + what); };
const stamp = Date.now().toString(36);
const PASS = 'yukiguni-2026';
const L = client('代表A'), M = client('メンバーB'), M2 = client('Bの2台目'), P = client('申請中C'), X = client('入っていないD'), F = client('Aを名乗る人');
const ids = { A: 't_' + stamp + 'a', B: 't_' + stamp + 'b', C: 't_' + stamp + 'c', D: 't_' + stamp + 'd' };
const uids = { A: 'uid-a-' + stamp, B: 'uid-b-' + stamp, C: 'uid-c-' + stamp, D: 'uid-d-' + stamp };
let club = null;
try {
  await Promise.all([L, M, M2, P, X, F].map((c) => c.open));
  L.send({ t: 'hello', uid: uids.A }); M.send({ t: 'hello', uid: uids.B }); P.send({ t: 'hello', uid: uids.C }); X.send({ t: 'hello', uid: uids.D });
  M2.send({ t: 'hello', uid: 'uid-b2-' + stamp });
  await sleep(300);
  await L.must({ t: 'acct-make', aid: ids.A, pass: PASS, prof: { nick: '代表A', col: '#ff8800' } });
  await M.must({ t: 'acct-make', aid: ids.B, pass: PASS, prof: { nick: 'B', col: '#22aa88' } });
  await P.must({ t: 'acct-make', aid: ids.C, pass: PASS, prof: { nick: 'C', col: '#2288ff' } });
  await X.must({ t: 'acct-make', aid: ids.D, pass: PASS, prof: { nick: 'D', col: '#aa22ff' } });
  await M2.must({ t: 'acct-login', aid: ids.B, pass: PASS });
  F.send({ t: 'hello', uid: uids.A }); // 本人の番号だけ知っている人（入場券なし）
  await sleep(200);

  // ---- クラブを作る・招待コードは配らない ----
  X.send({ t: 'sub', col: 'clubs' });
  club = (await L.must({ t: 'club-make', plot: 'p-test-' + stamp, v: { name: 'テスト部', mark: '試', col: '#ff8800', join: 'approve', about: '確認用' } })).id;
  const snap = await X.until((x) => x.t === 'snap' && x.col === 'clubs' && x.docs.some((d) => d.id === club), 3000, 'クラブの一覧');
  const doc = snap.docs.find((d) => d.id === club).v;
  ok(!('code' in doc) && doc.leader === uids.A, 'みんなに配るクラブのデータに招待コードが入っていない');
  const code = (await L.must({ t: 'club-code', club })).code;
  ok(/^[A-Z2-9]{6}$/.test(code), '代表は招待コードを受け取れる');
  await X.mustFail({ t: 'club-code', club }, '入っていない人が招待コードを見る');
  ok(!X.saw(code), '入っていない人の通信に招待コードが1度も出ていない');
  await L.mustFail({ t: 'club-make', plot: 'p-test-' + stamp, v: { name: '二つ目', mark: '二', col: '#ff8800', join: 'open' } }, '同じ空き地に2つ目のクラブ');

  // ---- メンバー登録の決まり ----
  await X.mustFail({ t: 'set', col: 'members', id: club + '_' + uids.D, v: { club, uid: uids.D, nick: 'D', col: '#aa22ff', role: 'member', at: Date.now() } }, '今までの書き込みで自分をメンバーにする');
  await X.mustFail({ t: 'update', col: 'clubs', id: club, v: { leader: uids.D } }, '今までの書き込みでクラブの代表を変える');
  ok((await M.must({ t: 'club-join', club })).role === 'pending', '許可が必要なクラブに入ると申請中になる');
  ok((await P.must({ t: 'club-join', club })).role === 'pending', 'Cも申請中');
  await M.mustFail({ t: 'club-act', club, act: 'ok', uid: uids.C }, '申請中の人がほかの人を承認する');
  await F.mustFail({ t: 'club-act', club, act: 'ok', uid: uids.B }, '入場券なしで代表を名乗って承認する');
  await F.mustFail({ t: 'chat-open', club }, '入場券なしで代表を名乗ってチャットを開く');
  await L.must({ t: 'club-act', club, act: 'ok', uid: uids.B });
  ok(true, '代表がBを承認できる');

  // ---- チャット：メンバーにだけ届く ----
  await P.mustFail({ t: 'chat-open', club }, '申請中の人がチャットを開く');
  await X.mustFail({ t: 'chat-open', club }, '入っていない人がチャットを開く');
  await P.mustFail({ t: 'chat-send', club, text: 'まぎれこみ' }, '申請中の人が書く');
  await L.must({ t: 'chat-open', club });
  await M.must({ t: 'chat-open', club });
  const secret1 = '秘密の相談-' + stamp;
  await L.must({ t: 'chat-send', club, text: secret1 });
  const got = await M.until((x) => x.t === 'chat-msg' && x.msg?.text === secret1, 3000, '書き込み');
  ok(got.msg.nick === '代表A' && got.msg.mine === false && !('uid' in got.msg), 'メンバーBに名前つきで届く（本人の番号は入らない）');
  await sleep(400);
  for (const c of [P, X, F]) ok(!c.saw(secret1), `${c.name}の通信に中身が1度も出ていない`);

  // ---- 未読の数（同じIDの2台） ----
  M.send({ t: 'chat-close' });
  await sleep(200);
  await L.must({ t: 'chat-send', club, text: 'その2-' + stamp });
  await L.must({ t: 'chat-send', club, text: 'その3-' + stamp });
  await M2.until((x) => x.t === 'unread' && x.counts?.[club] === 2, 3000, '未読2');
  await M.until((x) => x.t === 'unread' && x.counts?.[club] === 2, 3000, '未読2');
  ok(true, '閉じている間の書き込みが、Bの2台とも未読2になる');
  ok(!M2.saw('その2-' + stamp), '開いていない機械には中身は届かず、数だけ届く');
  const page = await M.must({ t: 'chat-open', club });
  ok(page.msgs.length === 3 && page.msgs[2].text === 'その3-' + stamp && page.more === false, '開くと古い順に3件');
  await M2.until((x) => x.t === 'unread' && x.counts?.[club] === 0, 3000, '未読0');
  ok(true, 'パソコンで読めば携帯の数も0になる（同じIDの2台）');

  // ---- 消す ----
  const bMsg = (await M.must({ t: 'chat-send', club, text: 'Bの書き込み-' + stamp })).id;
  const aMsg = page.msgs[0].id;
  await M.mustFail({ t: 'chat-del', club, id: aMsg }, 'メンバーがほかの人の書き込みを消す');
  await L.must({ t: 'chat-del', club, id: bMsg });
  await M.until((x) => x.t === 'chat-del' && x.id === bMsg, 3000, '消えた知らせ');
  ok(true, '代表はクラブ内の書き込みを消せて、開いている人の画面からも消える');

  // ---- 報告3人で隠れる ----
  await L.must({ t: 'club-act', club, act: 'ok', uid: uids.C });
  await X.must({ t: 'club-join', club });
  await L.must({ t: 'club-act', club, act: 'ok', uid: uids.D });
  await L.mustFail({ t: 'chat-report', club, id: aMsg }, '自分の書き込みを報告する');
  for (const c of [M, P, X]) await c.must({ t: 'chat-report', club, id: aMsg });
  await M.until((x) => x.t === 'chat-del' && x.id === aMsg, 3000, '隠れた知らせ');
  ok(!(await L.must({ t: 'chat-open', club })).msgs.some((x) => x.id === aMsg), '3人に報告されると隠れる');
  const rep = await admin({ op: 'chat-reports' });
  const r = rep.msgs.find((x) => x.id === aMsg);
  ok(r && r.hidden && r.reports === 3 && r.clubName === 'テスト部' && r.aid === ids.A, '管理用ページに、報告された書き込みだけが出る');
  ok(!rep.msgs.some((x) => x.text === 'その2-' + stamp), '報告されていない書き込みは管理用ページに出ない');
  await admin({ op: 'chat-hide', id: aMsg, hidden: false });
  ok((await L.must({ t: 'chat-open', club })).msgs.some((x) => x.id === aMsg), '運営が戻すと見えるようになる');

  // ---- 外す・抜ける ----
  await L.must({ t: 'club-act', club, act: 'kick', uid: uids.B });
  await M.until((x) => x.t === 'chat-gone' && x.club === club, 3000, 'チャットが閉じられた知らせ');
  ok(true, '外されたBの開いていたチャットが閉じられる');
  const secret2 = '外したあとの話-' + stamp;
  await L.must({ t: 'chat-send', club, text: secret2 });
  await sleep(400);
  ok(!M.saw(secret2) && !M2.saw(secret2), '外されたBの2台には、そのあとの書き込みが届かない');
  await M.mustFail({ t: 'chat-open', club }, '外されたBがチャットを開く');
  await L.mustFail({ t: 'club-leave', club }, 'ほかにメンバーがいるのに代表が抜ける');
  await P.must({ t: 'club-leave', club });
  await P.mustFail({ t: 'chat-open', club }, '抜けたCがチャットを開く');
  ok(true, '抜けたCはチャットを開けない');
  console.log('\nすべて確認できました');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  try { if (club) await admin({ op: 'del', col: 'clubs', id: club }); } catch (e) { console.error(e.message); }
  for (const aid of Object.values(ids)) { try { await admin({ op: 'delacct', aid }); } catch { /* 作れていない */ } }
  for (const c of [L, M, M2, P, X, F]) { try { c.ws.close(); } catch { /* 閉じ済み */ } }
}
