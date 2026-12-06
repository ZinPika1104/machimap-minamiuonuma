// IDとあいことばを、部屋につないで確かめる。使い方：node test/acct.mjs ws://localhost:8787/ws
// テスト用のID（t_ で始まるID）は最後に自分で消す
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
  const ask = async (m) => { const id = ++rid; ws.send(JSON.stringify({ ...m, rid: id })); return until((x) => x.rid === id, 15000, m.t + ' の返事'); };
  return { ws, open, inbox, until, ask, hello: () => ws.send(JSON.stringify({ t: 'hello', uid })), pres: (p) => ws.send(JSON.stringify({ t: 'pres', p })) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const aid = 't_' + Date.now().toString(36);
  const TARO = 'たろう' + aid.slice(-4), HANA = 'はなこ' + aid.slice(-4); // ほかの人と混ざらない名前
  const PC = client('uid-pc-' + aid), PHONE = client('uid-phone-' + aid), OTHER = client('uid-other-' + aid);
  await Promise.all([PC.open, PHONE.open, OTHER.open]);
  PC.hello(); PHONE.hello(); OTHER.hello();
  await sleep(200);

  // 作る
  let r = await PC.ask({ t: 'acct-make', aid: 'ab', pass: 'yukiguni-2026' });
  if (r.t !== 'err') throw new Error('短すぎるIDが通りました');
  r = await PC.ask({ t: 'acct-make', aid, pass: 'short' });
  if (r.t !== 'err') throw new Error('短すぎるあいことばが通りました');
  r = await PC.ask({ t: 'acct-make', aid: aid.toUpperCase(), pass: 'yukiguni-2026', prof: { nick: TARO, col: '#ff4f8b' } });
  if (r.t !== 'ok' || r.aid !== aid) throw new Error('IDを作れません ' + JSON.stringify(r));
  r = await OTHER.ask({ t: 'acct-make', aid, pass: 'another-pass' });
  if (r.t !== 'err' || !r.msg.includes('使われています')) throw new Error('同じIDが2回作れました');
  r = await PC.ask({ t: 'acct-make', aid: aid + 'x', pass: 'yukiguni-2026' });
  if (r.t !== 'err' || !r.msg.includes('もうIDを作っています')) throw new Error('1台で2つ目のIDが作れました');
  const aid2 = aid + 'h';
  r = await OTHER.ask({ t: 'acct-make', aid: aid2, pass: 'hanako-2026', prof: { nick: HANA, col: '#3fa7ff' } }); // IDは必須なので、はなこも作る
  if (r.t !== 'ok') throw new Error('はなこのIDを作れません ' + JSON.stringify(r));
  console.log('  ・ 作る：OK');

  // 入る
  r = await PHONE.ask({ t: 'acct-login', aid, pass: 'wrong-pass-1' });
  if (r.t !== 'err') throw new Error('違うあいことばで入れました');
  r = await PHONE.ask({ t: 'acct-login', aid, pass: 'yukiguni-2026' });
  if (r.t !== 'ok' || r.uid !== 'uid-pc-' + aid || r.prof?.nick !== TARO) throw new Error('入れません ' + JSON.stringify(r));
  console.log('  ・ 入る：OK（携帯がPCと同じ人になった）');

  // 同じ人は1人に見える
  PC.pres({ nick: TARO, x: 1, y: 1 }); await sleep(100);
  PHONE.pres({ nick: TARO, x: 2, y: 2 }); OTHER.pres({ nick: HANA, x: 3, y: 3 });
  const seen = await OTHER.until((m) => m.t === 'peers' && m.peers.some((p) => p.presence?.nick === HANA) && m.peers.some((p) => p.presence?.nick === TARO), 3000, 'はなこから見た一覧');
  const taro = seen.peers.filter((p) => p.presence?.nick === TARO);
  if (taro.length !== 1 || taro[0].presence.x !== 2) throw new Error('はなこから見て、たろうが1人（携帯の位置）になっていません ' + JSON.stringify(seen.peers));
  if (seen.peers.some((p) => 'uid' in p)) throw new Error('一覧に本人の番号が入っています');
  const mine = await PC.until((m) => m.t === 'peers' && m.peers.some((p) => p.presence?.nick === HANA), 3000, 'PCから見た一覧');
  if (mine.peers.filter((p) => p.presence?.nick === TARO).length !== 1) throw new Error('PCから自分の携帯が見えています');
  console.log('  ・ 同じ人は1人に見える：OK');

  // 当てずっぽう対策（あと4回まちがえると、正しいあいことばでも入れない）
  for (let i = 0; i < 4; i++) await OTHER.ask({ t: 'acct-login', aid, pass: 'wrong-pass-' + i });
  r = await OTHER.ask({ t: 'acct-login', aid, pass: 'yukiguni-2026' });
  if (r.t !== 'err' || !r.msg.includes('待って')) throw new Error('5回まちがえても止まりません ' + JSON.stringify(r));
  console.log('  ・ 5回まちがえると10分止まる：OK');

  // 自分のIDを消す：他人・違うあいことばでは消せない
  r = await OTHER.ask({ t: 'acct-del', aid, pass: 'yukiguni-2026' });
  if (r.t !== 'err') throw new Error('他人がIDを消せました');
  r = await PC.ask({ t: 'acct-del', aid, pass: 'wrong-pass-x' });
  if (r.t !== 'err') throw new Error('違うあいことばでIDを消せました');
  r = await PC.ask({ t: 'acct-del', aid, pass: 'yukiguni-2026' });
  if (r.t !== 'ok') throw new Error('自分のIDを消せません ' + JSON.stringify(r));
  await PHONE.until((m) => m.t === 'acct-gone', 3000, '携帯への「ぬけてください」');
  r = await PHONE.ask({ t: 'acct-login', aid, pass: 'yukiguni-2026' });
  if (r.t !== 'err') throw new Error('消したIDで入れました');
  r = await OTHER.ask({ t: 'acct-del', aid: aid2, pass: 'hanako-2026' });
  if (r.t !== 'ok') throw new Error('はなこのIDを消せません');
  console.log('  ・ 自分のIDを消す：OK');
  for (const c of [PC, PHONE, OTHER]) c.ws.close();
  console.log('ACCT OK', aid);
  process.exit(0);
} catch (e) {
  console.error('ACCT NG:', e.message);
  process.exit(1);
}
