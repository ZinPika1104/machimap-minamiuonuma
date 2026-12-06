import { describe, it, expect } from 'vitest';
import { inject } from '../scripts/inject.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('inject', () => {
  it('最初の <script> の直前に cloud.js と works.js を差し込む', () => {
    const out = inject('<body><p>x</p>\n<script>\n{a()}</script><script>b()</script></body>');
    expect(out).toBe('<body><p>x</p>\n<script src="cloud.js"></script>\n<script src="works.js"></script>\n<script>\n{a()}</script><script>b()</script></body>');
  });
  it('<script> が無ければエラーで止める', () => {
    expect(() => inject('<body></body>')).toThrow();
  });
  it('2回差し込まない', () => {
    const once = inject('<script>a()</script>');
    expect(inject(once)).toBe(once);
  });
});

describe('作ったマップ（public/index.html）', () => {
  const html = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');
  it('浦佐の広場と掲示板が入っている', () => {
    expect(html).toContain('<script src="works.js"></script>');
    expect(html).toContain("id:'hiroba'");
  });
  it('入場券のない古いIDの人には、入り直しを案内する', () => {
    expect(html).toContain('function boardErr(');
    expect(html).toContain('もう一度IDとあいことばで入り直してください');
  });
  it('目安箱が書けるようになっている', () => {
    expect(html).toContain('南魚沼がこうなってほしい、を書こう');
    expect(html).toContain('個人名・悪口は書かない');
    expect(html).not.toContain('もうすぐ書けるようになります');
  });
});
