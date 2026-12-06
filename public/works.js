// 工事中の一覧（浦佐の広場の掲示板）：道の工事・完成予定の場所・空き地の開拓を、完成が近い順に並べる
// 日付はすべて日本時間の0時で区切る。完成から7日たったものは外す（「楽しみ」の数の記録は部屋に残る）
(function () {
  const DAY = 864e5, JST = 9 * 3600_000, WORK_KEEP_DAYS = 7;
  const jstMidnight = (y, m, d) => Date.UTC(y, m - 1, d) - JST;
  const ofDate = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || '')); return m ? jstMidnight(+m[1], +m[2], +m[3]) : null; };
  const ofMonth = (s) => { const m = /^(\d{4})-(\d\d)$/.exec(String(s || '')); return m ? jstMidnight(+m[1], +m[2], 1) : null; };
  /** [{ key, kind:'rw'|'place'|'ev', name, area, word, doneAt, done, src }] */
  function buildWorks({ roadworks = [], places = [], events = [], now = Date.now() }) {
    const out = [];
    for (const r of roadworks) { const t = ofDate(r.date); if (t != null) out.push({ key: 'rw:' + r.id, kind: 'rw', name: r.name, area: r.area, word: r.word || '完成', doneAt: t, src: r }); }
    for (const p of places) { const t = ofMonth(p.done); if (t != null) out.push({ key: 'place:' + p.id, kind: 'place', name: p.name, area: p.area, word: p.doneWord || '完成', doneAt: t, src: p }); }
    for (const e of events) {
      if (!e.plot) continue;
      const t = ofDate(e.date);
      if (t != null) out.push({ key: 'ev:' + e.id, kind: 'ev', name: e.title, area: String(e.plot).split('-')[1] || '', word: '開催', doneAt: t, src: e });
    }
    const list = out.map((w) => ({ ...w, done: now >= w.doneAt })).filter((w) => now < w.doneAt + WORK_KEEP_DAYS * DAY);
    const done = list.filter((w) => w.done).sort((a, b) => b.doneAt - a.doneAt);
    const todo = list.filter((w) => !w.done).sort((a, b) => a.doneAt - b.doneAt);
    return done.concat(todo);
  }
  window.machiWorks = { buildWorks, WORK_KEEP_DAYS };
})();
