// 目安箱（第2弾）の接続テスト。test/board.mjs から呼ばれる
export async function phase2({ A, A2, B, X, client, admin, aid, bid, PASS, sleep, stamp }) {
  const post = (m, id) => m.posts?.find((p) => p.id === id);
  // B はIDを作り直して入る
  await B.must({ t: 'acct-make', aid: bid, pass: PASS, prof: { nick: 'はなこ' } });

  // ---- 投稿 ----
  const { id } = await A.must({ t: 'board-post', text: '  駅前に夜まで勉強できる場所がほしい  ' });
  const pB = (await B.boardWhere((m) => post(m, id), 'Bに投稿')).posts.find((p) => p.id === id);
  if (pB.text !== '駅前に夜まで勉強できる場所がほしい' || pB.nick !== 'たろう' || pB.n !== 0 || pB.mine || pB.me) throw new Error('Bに届いた投稿の中身が違います ' + JSON.stringify(pB));
  if ('uid' in pB) throw new Error('投稿に本人の番号が入っています');
  await A.boardWhere((m) => post(m, id)?.mine === true, 'Aに自分の投稿');
  await A2.boardWhere((m) => post(m, id)?.mine === true, '同じIDの2台目にも自分の投稿');
  console.log('  ・ 投稿が全員に届き、名前つき・本人の番号なし・書いた人（2台とも）だけ自分の投稿：OK');

  await A.mustFail({ t: 'board-post', text: 'あ'.repeat(141) }, '141字');
  await A.mustFail({ t: 'board-post', text: ' \n ' }, '空白だけ');
  X.send({ t: 'hello', uid: 'uid-a-' + stamp }); // A の番号を名乗るだけ（入場券なし）
  await sleep(200);
  await X.mustFail({ t: 'board-post', text: 'なりすまし' }, '他人の番号を名乗った投稿');
  console.log('  ・ 141字・空白だけは断られる：OK');

  // ---- ポイント：1日1回だけ+1（1件目で増えたことは pts の up/total で確かめる） ----
  if (![...A.inbox].some((m) => m.t === 'pts' && m.items?.some((x) => x.reason === 'board'))) throw new Error('投稿で点がついていません');
  const before = [...A.inbox].reverse().find((m) => m.t === 'pts')?.total;
  await A.must({ t: 'board-post', text: '冬のバスの本数を増やしてほしい' });
  await sleep(300);
  const after = [...A.inbox].reverse().find((m) => m.t === 'pts')?.total;
  if (before === undefined || after !== before) throw new Error(`同じ日の2件目で点が変わりました ${before}→${after}`);
  await A.must({ t: 'board-post', text: '3件目' });
  await A.mustFail({ t: 'board-post', text: '4件目' }, '1日4件目');
  console.log('  ・ 1日3件まで、点は1日1回だけ：OK');

  // ---- わかる ----
  await B.must({ t: 'board-react', kind: 'wakaru', target: id, on: true });
  await B.boardWhere((m) => post(m, id)?.n === 1 && post(m, id)?.me === true, 'Bにわかる1（押した）');
  await A.boardWhere((m) => post(m, id)?.n === 1 && post(m, id)?.me === false, 'Aにわかる1（押していない）');
  await A.must({ t: 'board-react', kind: 'wakaru', target: id, on: true });
  await A2.boardWhere((m) => post(m, id)?.n === 2 && post(m, id)?.me === true, '同じIDの2台目にも押した');
  await A.must({ t: 'board-react', kind: 'wakaru', target: id, on: false });
  await B.boardWhere((m) => post(m, id)?.n === 1, 'Aのわかるを取り消し');
  await B.mustFail({ t: 'board-react', kind: 'wakaru', target: crypto.randomUUID(), on: true }, 'ない投稿へのわかる');
  console.log('  ・ わかる：自分の投稿にも押せる・取り消せる・ない投稿は断られる：OK');

  // ---- 続けて押しても、配り直しはまとめて1回 ----
  const nb = () => B.inbox.filter((m) => m.t === 'board').length;
  await sleep(500);
  const nb0 = nb();
  A.send({ t: 'board-react', kind: 'wakaru', target: id, on: true }); A.send({ t: 'board-react', kind: 'wakaru', target: id, on: false });
  A.send({ t: 'board-react', kind: 'wakaru', target: id, on: true }); A.send({ t: 'board-react', kind: 'wakaru', target: id, on: false });
  await sleep(1000);
  if (nb() - nb0 !== 1) throw new Error(`続けて4回押して、配り直しが ${nb() - nb0} 回でした（1回のはず）`);
  console.log('  ・ 続けて押しても配り直しはまとめて1回：OK');

  // ---- 他人の投稿は消せない ----
  await B.mustFail({ t: 'board-del', id }, '他人の投稿を消す');

  // ---- 報告：3人で隠れる ----
  const extra = [];
  const mk = async (n) => {
    const c = client(); await c.open; c.send({ t: 'hello', uid: `uid-r${n}-${stamp}` }); await sleep(150);
    const a = `t_${stamp}r${n}`; await c.must({ t: 'acct-make', aid: a, pass: PASS }); extra.push({ c, a }); return c;
  };
  const R1 = await mk(1), R2 = await mk(2);
  await R1.must({ t: 'board-report', id });
  await R1.must({ t: 'board-report', id }); // 同じ人の2回目は数えない
  await B.must({ t: 'board-report', id });
  await sleep(300);
  if (!post(B.board(), id)) throw new Error('2人の報告で隠れました');
  await R2.must({ t: 'board-report', id });
  await B.boardWhere((m) => !post(m, id), '3人の報告で隠れる');
  await A.boardWhere((m) => !post(m, id), '書いた本人にも隠れる');
  await B.mustFail({ t: 'board-react', kind: 'wakaru', target: id, on: true }, '隠れた投稿へのわかる');
  console.log('  ・ 3人の報告で隠れる（同じ人の2回目は数えない）：OK');

  // ---- 管理画面 ----
  const list = await admin({ op: 'board-list' });
  const row = list.posts.find((p) => p.id === id);
  if (!row || row.hidden !== true || row.reports !== 3 || row.aid !== aid || row.n !== 1) throw new Error('管理画面の一覧が違います ' + JSON.stringify(row));
  await admin({ op: 'board-hide', id, hidden: false });
  await B.boardWhere((m) => post(m, id)?.n === 1, '戻すと、わかるの数もそのまま');
  await admin({ op: 'board-hide', id, hidden: true });
  await B.boardWhere((m) => !post(m, id), '管理画面で隠す');
  await admin({ op: 'board-hide', id, hidden: false });
  await B.boardWhere((m) => post(m, id), 'もう一度戻す');
  // 社長が戻した投稿は、4人目の報告ではもう自動で隠れない
  // 報告した1人がIDを消して報告が2件に減り、別の人の報告でまた3件目になっても隠れない
  const r1 = extra.shift(); await r1.c.must({ t: 'acct-del', aid: r1.a, pass: PASS }); r1.c.ws.close();
  const R3 = await mk(3);
  await R3.must({ t: 'board-report', id });
  await sleep(300);
  if (!post(B.board(), id)) throw new Error('戻した投稿が4人目の報告でまた隠れました');
  console.log('  ・ 管理画面：一覧（ID・報告の数つき）・隠す・戻す（わかるはそのまま）：OK');

  // ---- 自分の投稿を消す ----
  const { id: id2 } = await B.must({ t: 'board-post', text: 'Bの投稿' });
  await A.boardWhere((m) => post(m, id2), 'Bの投稿');
  await B.must({ t: 'board-del', id: id2 });
  await A.boardWhere((m) => !post(m, id2), '自分で消した投稿が消える');
  const { id: id3 } = await B.must({ t: 'board-post', text: '管理画面で消す' });
  await admin({ op: 'board-del', id: id3 });
  await A.boardWhere((m) => !post(m, id3), '管理画面で消した投稿が消える');
  console.log('  ・ 自分の投稿を消せる・管理画面で消せる：OK');
  const { id: id4 } = await B.must({ t: 'board-post', text: 'Bの3件目' });
  await B.must({ t: 'board-del', id: id4 });
  await B.mustFail({ t: 'board-post', text: '消して書き直した4件目' }, '消して書き直した4件目');
  console.log('  ・ 消して書き直しても1日3件まで：OK');

  // ---- あいことばを付け直すと、前の入場券は使えなくなる ----
  const oldTok = (await B.must({ t: 'acct-login', aid: bid, pass: PASS })).tok;
  await admin({ op: 'resetpass', aid: bid, pass: PASS });
  const Y = client(); await Y.open;
  const uB = 'uid-b-' + stamp;
  Y.send({ t: 'hello', uid: uB, aid: bid, tok: oldTok }); await sleep(200);
  await Y.mustFail({ t: 'board-react', kind: 'tanoshimi', target: 'rw:bokushi', on: true }, '付け直す前の入場券'); // B は今日もう3件書いたので、投稿ではなく楽しみで確かめる
  const newTok = (await Y.must({ t: 'acct-login', aid: bid, pass: PASS })).tok;
  if (!newTok || newTok === oldTok) throw new Error('あいことばを付け直しても入場券が変わりません');
  Y.ws.close();
  console.log('  ・ あいことばを付け直すと前の入場券は使えない：OK');

  // ---- IDを消すと投稿も消える ----
  await A.must({ t: 'acct-del', aid, pass: PASS });
  await B.boardWhere((m) => !post(m, id), 'IDを消した人の投稿が消える');
  if ((await admin({ op: 'board-list' })).posts.some((p) => p.aid === aid)) throw new Error('IDを消した人の投稿が管理画面に残っています');
  console.log('  ・ IDを消すと投稿も消える：OK');
  // 呼び出し側が最後に A を消すので作り直しておく
  await A.must({ t: 'acct-make', aid, pass: PASS });

  for (const { c, a } of extra) { await c.must({ t: 'acct-del', aid: a, pass: PASS }); c.ws.close(); }
  await B.must({ t: 'acct-del', aid: bid, pass: PASS });
}
