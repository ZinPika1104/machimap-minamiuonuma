import { describe, it, expect } from 'vitest';
import { inject } from '../scripts/inject.js';

describe('inject', () => {
  it('最初の <script> の直前に cloud.js を差し込む', () => {
    const out = inject('<body><p>x</p>\n<script>\n{a()}</script><script>b()</script></body>');
    expect(out).toBe('<body><p>x</p>\n<script src="cloud.js"></script>\n<script>\n{a()}</script><script>b()</script></body>');
  });
  it('<script> が無ければエラーで止める', () => {
    expect(() => inject('<body></body>')).toThrow();
  });
  it('2回差し込まない', () => {
    const once = inject('<script>a()</script>');
    expect(inject(once)).toBe(once);
  });
});
