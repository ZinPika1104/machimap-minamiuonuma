// 動画（/media/…）を少しずつ送る（Range）。iPhone の動画再生は、これがないと流れない（2026-12-08 サイネージの五郎丸PV）
/** "bytes=a-b" を読んで {start,end}（end を含む）。範囲がなければ null、範囲外なら 'bad' */
export function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') { const n = Number(m[2]); if (!n) return 'bad'; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end) return 'bad';
  return { start, end };
}

/** 置いてある動画を取り出して、Range があればその部分だけ 206 で返す */
export async function serveMedia(req, assets) {
  const res = await assets.fetch(new Request(req.url, { method: 'GET' }));
  if (!res.ok) return res;
  const buf = await res.arrayBuffer(), size = buf.byteLength;
  const head = { 'content-type': res.headers.get('content-type') || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=86400' };
  const r = parseRange(req.headers.get('range'), size);
  if (r === 'bad') return new Response(null, { status: 416, headers: { ...head, 'content-range': `bytes */${size}` } });
  if (!r) return new Response(req.method === 'HEAD' ? null : buf, { status: 200, headers: { ...head, 'content-length': String(size) } });
  const part = buf.slice(r.start, r.end + 1);
  return new Response(req.method === 'HEAD' ? null : part, { status: 206, headers: { ...head, 'content-length': String(part.byteLength), 'content-range': `bytes ${r.start}-${r.end}/${size}` } });
}
