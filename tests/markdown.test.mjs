import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../js/markdown.js';

const text = html => html.replace(/<\/(?:li|p|ol)>/g, ' ').replace(/<[^>]+>/g, '');

test('footnotes: [^n] becomes a raised number and [^n]: notes become a numbered list, with the text unchanged', () => {
  const html = renderMarkdown('Villagers,[^7] a 1962 study.\n\n[^7]: Herbert J. Gans, [The Urban Villagers](https://archive.org/x).\n\n[^8]: Second.');
  assert.match(html, /<sup class="footnote-ref"><a href="#fn-7" data-footnote="7">7<\/a><\/sup>/);
  assert.match(html, /<ol class="footnotes"><li data-fn-def="7" value="7"[^>]*>Herbert J. Gans, <a href="https:\/\/archive.org\/x"[^>]*>The Urban Villagers<\/a>.<\/li><li data-fn-def="8" value="8"/);
  assert.equal(text(html).replace(/\s+/g, ' ').trim(), 'Villagers,7 a 1962 study. Herbert J. Gans, The Urban Villagers. Second.');
});

test('Substack-style footnotes work as they are, and other in-page links no longer change the address', () => {
  const html = renderMarkdown('Posts[1](#footnote-1) here, and a [jump](#somewhere).\n\n[1](#footnote-anchor-1)\n\nThe note.');
  assert.match(html, /<sup class="footnote-ref"><a href="#footnote-1" data-footnote="1">1<\/a><\/sup>/);
  assert.match(html, /<div class="footnote" data-fn-def="1"><p class="footnote-number"><a href="#footnote-anchor-1" class="footnote-back" data-footnote-ref="1">1<\/a><\/p><p>The note.<\/p><\/div>/);
  assert.doesNotMatch(html, /href="#somewhere"/);
  assert.match(html, /a jump\./);
});

test('a link whose text starts with ^ and an article link are unaffected', () => {
  assert.match(renderMarkdown('[^x](https://example.com)'), /<a href="https:\/\/example.com"/);
  assert.match(renderMarkdown('[Other](#article=other-slug)'), /data-article="other-slug"/);
});
