// マップのHTMLに Cloudflare の窓口（cloud.js）を差し込む
const TAG = '<script src="cloud.js"></script>';
export function inject(html) {
  if (html.includes(TAG)) return html;
  const i = html.indexOf('<script>');
  if (i < 0) throw new Error('マップの中に <script> が見つかりません');
  return html.slice(0, i) + TAG + '\n' + html.slice(i);
}
