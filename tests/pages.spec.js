import {test, expect} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {fixture, paginate} from './helper.js';

const para = (n, tag = 'p') => Array.from({length: n}, (_, i) =>
  `<${tag}>Paragraph ${i}: ` + 'lorem ipsum dolor sit amet '.repeat(30) + `end${i}.</${tag}>`).join('\n');
const list = (n, deep) => '<ul>' + Array.from({length: n}, (_, i) =>
  `<li>item ${i} ${'word '.repeat(20)}` + (deep ? list(3, deep - 1) : '') + '</li>').join('') + '</ul>';
const table = (n) => '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>' +
  Array.from({length: n}, (_, i) => `<tr><td>a${i}</td><td>b${i}</td></tr>`).join('') + '</tbody></table>';
const code = (n) => '<pre><code>' + Array.from({length: n}, (_, i) => `line_${i} <span>x</span>`).join('\n') + '</code></pre>';

const cases = {
  paragraphs: {body: `<main><h1>Title</h1><h2>S1</h2>${para(40)}<h2>S2</h2>${para(20)}</main>`},
  'nested lists': {body: `<main>${list(15, 2)}</main>`},
  table: {body: `<main>${table(200)}</main>`},
  // the only child of <main> is not the content root if it has text or is a table/pre
  'single paragraph': {body: `<main>${para(1).replace('</p>', ' <em>x</em></p>')}</main>`},
  code: {body: `<main>${code(300)}</main>`},
  // regression: a big block of hidden panes was wrapped in nested runs endlessly
  'big hidden tabset': {
    head: '<style>.tab-pane:not(.active) {display: none}</style>',
    body: `<main><p>Intro</p><div class="tabset">${
      Array.from({length: 4}, (_, i) =>
        `<div class="tab-pane${i ? '' : ' active'}">${list(200)}</div>`).join('')
    }</div></main>`
  },
  // the estimate of what fits is too optimistic: blocks are shorter on the probe page than on the pages
  'blocks taller than on the probe page': {
    head: '<style>.pagesjs-settle p {max-height: 6px; overflow: hidden}</style>',
    body: `<main><section>${para(40)}</section><p>end</p></main>`
  },
  'root children taller than on the probe page': {
    head: '<style>.pagesjs-settle p {max-height: 6px; overflow: hidden}</style>',
    body: `<main>${para(40)}</main>`
  },
  'root and front by selector': {
    attrs: 'data-pages-root="div.main" data-pages-front="div.meta"',
    body: `<div class="meta"><h1 class="title">Doc</h1></div><div class="main"><nav id="TOC"><ul><li><a href="#a">A</a></li></ul></nav>${para(30).replace('<p>', '<h2 id="a">A</h2><p>')}</div>`
  },
};

for (const [name, {body, attrs, head}] of Object.entries(cases)) {
  test(name, async ({page}) => {
    const r = await paginate(page, fixture(name.replace(/\W+/g, '-'), body, attrs, head));
    expect(r.pages.length).toBeGreaterThan(0);
    // pages fit (a few pixels of tolerance)
    r.pages.forEach((p, i) => expect(p.overflow, `page ${i + 1} overflows`).toBeLessThanOrEqual(5));
    // no blank pages
    r.pages.forEach((p, i) => expect(p.text, `page ${i + 1} is blank`).not.toBe(''));
    // the pieces of broken elements are consistent
    expect(r.bad).toEqual([]);
    // nothing lost, duplicated, or reordered
    expect(r.pages.map(p => p.text).join('')).toBe(r.before);
  });
}

// Pieces fill pages: when the free space at the bottom of a page is enough for
// the start of a block, the block is broken there instead of moving entirely to
// the next page. The first page is filled up with a div such that `free(h)` pixels
// are left (h is the height of the block), and the first page is returned. (The
// capacity of a page is not exactly its body height, so the free space is swept.)
async function firstPages(page, name, block, free, head = '') {
  await paginate(page, fixture(name + '-probe', `<main><p>x</p>${block}</main>`, '', head));
  const [B, h] = await page.evaluate(() => [
    document.querySelector('.pagesjs-body').getBoundingClientRect().height,
    document.querySelector('.pagesjs-body > * > :nth-child(2)')?.offsetHeight
  ]);
  const out = [];
  for (const f of free(h)) {
    const r = await paginate(page, fixture(name, `<main><div style="height: ${B - f}px"></div>${block}</main>`, '', head));
    expect(r.bad, `free ${f}`).toEqual([]);
    out.push(r.pages[0]);
  }
  return out;
}
const words = 'lorem ipsum dolor sit amet '.repeat(40);
const range = (from, to, by) => Array.from({length: Math.ceil((to - from) / by)}, (_, i) => from + i * by);

test('callout is broken to fill the page', async ({page}) => {
  const tight = '<style>p {margin: 0; line-height: 20px} fieldset {margin: 0; padding: 4px} legend {padding: 0}</style>';
  // the callout fits only if the border at the bottom is hidden, which is
  // the case when it is broken; there is room for the legend and a few lines of text
  const pages = await firstPages(page, 'fill-callout', `<fieldset><legend>Tip</legend><p>${words}</p></fieldset>`,
    h => range(h - 30, h, 2), tight);
  pages.forEach(p => expect(p.text).toContain('Tip'));
});

test('table caption is not left alone at the bottom of a page', async ({page}) => {
  const rows = Array.from({length: 6}, (_, i) => `<tr><td>a${i}</td><td>b${i}</td></tr>`).join('');
  const block = `<div class="table"><div class="caption"><p>CAPTION ${'long caption text '.repeat(25)}</p></div>
<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const pages = await firstPages(page, 'fill-caption', block, () => range(40, 200, 6));
  pages.forEach(p => expect(!p.text.includes('CAPTION') || p.text.includes('a0b0')).toBe(true));
});

test('native table caption stays with the first rows', async ({page}) => {
  const rows = Array.from({length: 12}, (_, i) => `<tr><td>a${i}</td><td>b${i}</td></tr>`).join('');
  const block = `<table><caption>CAPTION ${'long caption text '.repeat(25)}</caption>
<thead><tr><th>A</th><th>B</th></tr></thead><tbody>${rows}</tbody></table>`;
  const pages = await firstPages(page, 'fill-native-caption', block, () => range(40, 260, 6));
  // the caption and the first row are on the same page, and the caption is never alone
  pages.forEach(p => expect(p.text.includes('CAPTION'), p.text.slice(0, 60)).toBe(p.text.includes('a0b0')));
});

test('fragments of a class-less table keep the default table style, classed ones do not', async ({page}) => {
  const root = path.resolve(import.meta.dirname, '..');
  const head = `<link rel="stylesheet" href="file://${root}/css/default.css">`;
  const rows = Array.from({length: 200}, (_, i) => `<tr><td>a${i}</td></tr>`).join('');
  for (const [attr, styled] of [['', true], [' class="foo"', false]]) {
    const body = `<main><table${attr}><thead><tr><th>A</th></tr></thead><tbody>${rows}</tbody></table></main>`;
    const r = await paginate(page, fixture('table-plain-' + styled, body, '', head));
    expect(r.bad).toEqual([]);
    const widths = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-body table.pagesjs-fragmented')]
      .map(t => getComputedStyle(t.querySelector('th')).borderBottomWidth));
    expect(widths.length, attr).toBeGreaterThan(1);
    expect(widths.every(w => w === (styled ? '1px' : '0px')), `${attr}: ${widths}`).toBe(true);
  }
});

// the header repeats on each piece, the footer (totals) only on the last one
test('table footer is only on the last piece', async ({page}) => {
  const rows = Array.from({length: 200}, (_, i) => `<tr><td>a${i}</td></tr>`).join('');
  const body = `<main><table><thead><tr><th>A</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td>TOTAL</td></tr></tfoot></table></main>`;
  const r = await paginate(page, fixture('table-foot-last', body));
  expect(r.bad).toEqual([]);
  const pieces = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-body table.pagesjs-fragmented')]
    .map(t => ({head: !!t.tHead, foot: !!t.tFoot})));
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.every(p => p.head)).toBe(true);
  expect(pieces.map(p => p.foot)).toEqual([...pieces.slice(0, -1).map(() => false), true]);
});

// header rows with a td, or with one cell that has colspan, are not repeated on later pieces
test('header rows with td or a single colspan cell are not repeated on later pieces', async ({page}) => {
  const rows = Array.from({length: 200}, (_, i) => `<tr><td>a${i}</td><td>b${i}</td></tr>`).join('');
  const body = `<main><table><thead><tr><td colspan="2">X</td></tr><tr><td>x</td><td>y</td></tr>` +
    `<tr><th colspan="2">Z</th></tr><tr><th>A</th><th>B</th></tr></thead>` +
    `<tbody>${rows}</tbody></table></main>`;
  const r = await paginate(page, fixture('table-head-title', body));
  expect(r.bad).toEqual([]);
  const heads = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-body table.pagesjs-fragmented')]
    .map(t => t.tHead ? [...t.tHead.rows].map(tr => tr.textContent.trim()) : null));
  expect(heads.length).toBeGreaterThan(1);
  expect(heads[0]).toEqual(['X', 'xy', 'Z', 'AB']);
  for (const h of heads.slice(1)) expect(h).toEqual(['AB']);
});

test('a broken paragraph that is put back is one element again', async ({page}) => {
  // two lines are split between the pages, but the one line left on the page is moved back
  const pages = await firstPages(page, 'fill-rejoin', '<ul><li><p>line one<br>line two</p></li><li><p>next item</p></li></ul>', () => range(20, 140, 2));
  expect(pages.length).toBeGreaterThan(0);
});

test('list item of a few lines is not pushed to the next page', async ({page}) => {
  // there is room for the first item (3 lines) but not for the list
  const items = Array.from({length: 4}, (_, i) => `<li>item${i}<br>line<br>line</li>`).join('');
  const pages = await firstPages(page, 'fill-list', `<ul>${items}</ul>`, h => range(90, 110, 5));
  pages.forEach(p => expect(p.text).toContain('item0'));
});

test('code that fits only without the bottom border and margin is broken', async ({page}) => {
  // a page that is too tall to fit gets a second (blank) page when printed (page-multiple)
  const head = '<style>pre {padding: 10px; border: 3px solid; margin: 13px 0}</style>';
  const block = `<pre><code>${Array.from({length: 12}, (_, i) => 'line ' + i).join('\n')}</code></pre>`;
  for (const free of range(100, 300, 4)) {
    await firstPages(page, 'fill-code', block, () => [free], head);
    expect(await page.evaluate(() => document.querySelectorAll('.page-multiple').length), `free ${free}`).toBe(0);
  }
});

// Notes (footnotes and citations put after their references by sidenotes.js) are measured
// in a block after the page body, as in the end: the content must not run into the notes,
// and must fill the page up to them.
test('notes are measured at the bottom of the page', async ({page}) => {
  const para = (i) => `<p>Text ${i}<sup class="note-ref" data-note="${i}">${i}</sup> ${words}</p>`;
  // (a <div> in a <p> is possible only in the DOM)
  const body = `<main><div style="height: BFILLpx"></div>${para(1)}${para(2)}${para(3)}</main>
<script>document.querySelectorAll('sup').forEach(a => {
  const n = document.createElement('div');
  n.className = 'footnotes'; n.innerHTML = '<p>note ' + a.dataset.note + ' ${words.slice(0, 60)}</p>'; a.after(n);
})</script>`;
  const head = '<style>p {margin: 0 0 10px; line-height: 20px; font-size: 14px}</style>';
  await paginate(page, fixture('notes-probe', '<main><p>x</p></main>', '', head));
  const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
  for (const f of range(150, 400, 10)) {
    await paginate(page, fixture('notes', body.replace('BFILL', B - f), '', head));
    const r = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')].map(pg => {
      const body = pg.querySelector('.pagesjs-body'), br = body.getBoundingClientRect();
      let bottom = br.top;
      for (let e = body; e.lastElementChild;) { e = e.lastElementChild; bottom = Math.max(bottom, e.getBoundingClientRect().bottom); }
      const fn = pg.querySelector('.footnotes');  // (the last margin of the content may reach into the space above the notes)
      return {
        free: br.bottom - bottom, gap: (fn ? fn.getBoundingClientRect().top : br.bottom) - bottom,
        notes: pg.querySelectorAll('.footnotes > p').length, refs: pg.querySelectorAll('sup').length
      };
    }));
    r.forEach((p, i) => {
      expect(p.notes, `free ${f}, page ${i + 1}: every reference has its note`).toBe(p.refs);
      expect(p.gap, `free ${f}, page ${i + 1} runs into the notes`).toBeGreaterThanOrEqual(0);
    });
    // a paragraph is broken to fill the page (less than a widow and an orphan are left)
    r.slice(0, -1).forEach((p, i) => expect(p.free, `free ${f}, page ${i + 1}`).toBeLessThan(65));
  }
});

// A page that is a few pixels too tall in fill mode is fine if the extra space is only white
// space in the end (nothing reaches the footer); otherwise the page needs more physical pages.
test('page-multiple only for content that really overflows', async ({page}) => {
  await paginate(page, fixture('multi-probe', '<main><p>x</p></main>'));
  const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
  const multi = async (over) => {
    await paginate(page, fixture('multi', `<main><div style="height: ${B + over}px"></div><p>x</p></main>`));
    return page.evaluate(() => document.querySelectorAll(".page-multiple").length);
  };
  expect(await multi(5)).toBe(0);  // hangs over the body into the space above the footer
  expect(await multi(80)).toBe(1);  // runs into the footer
});

test('only the last page has data-page-url, without ?paged=1', async ({page}) => {
  const body = '<main>' + '<p style="height: 600px">x</p>'.repeat(4) + '</main>';
  await paginate(page, fixture('page-url', body));
  const r = await page.evaluate(() => ({
    n: document.querySelectorAll('.pagesjs-page').length,
    urls: [...document.querySelectorAll('[data-page-url]')].map(e => e.dataset.pageUrl),
    last: [...document.querySelectorAll('.pagesjs-page')].at(-1).querySelectorAll('[data-page-url]').length
  }));
  expect(r.n).toBeGreaterThan(1);
  expect(r.last).toBe(r.urls.length);
  expect(r.urls.length).toBeGreaterThan(0);
  expect(r.urls.every(u => u.endsWith('page-url.html'))).toBe(true);
});

test('TOC links get the page numbers of their targets', async ({page}) => {
  const ids = [0, 1, 2, 3];
  const body = `<main><nav id="TOC"><ul>${ids.map(i => `<li><a href="#s${i}">S${i}</a></li>`).join('')}</ul></nav>` +
    ids.map(i => `<h2 id="s${i}">S${i}</h2>${para(12)}`).join('') + '</main>';
  await paginate(page, fixture('toc-numbers', body));
  const r = await page.evaluate(() => [...document.querySelectorAll('#TOC a')].map(a => [
    a.dataset.pageNumber, document.getElementById(a.hash.slice(1)).closest('.pagesjs-page').children[0].dataset.pageNumber
  ]));
  expect(r.length).toBe(ids.length);
  r.forEach(([got, want]) => expect(got).toBe(want));
  expect(new Set(r.map(x => x[0])).size).toBeGreaterThan(1);
});

// Blocks that surely fit the page (going by their positions on the probe page) are put there
// together, instead of being measured (via scrollHeight) one by one.
test('short blocks are not measured one by one', async ({page}) => {
  await page.addInitScript(() => {
    const get = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight').get;
    window.reads = 0;
    Object.defineProperty(Element.prototype, 'scrollHeight', {get() { window.reads++; return get.call(this); }});
  });
  const blocks = Array.from({length: 300}, (_, i) => `<p>Short ${i}.</p>`).join('');
  const bodies = {flat: `<main>${blocks}</main>`, nested: `<main><section>${blocks}</section><p>end</p></main>`};
  for (const [name, body] of Object.entries(bodies)) {
    const r = await paginate(page, fixture('short-' + name, body));
    expect(r.pages.length).toBeGreaterThan(1);
    expect(r.pages.map(p => p.text).join(''), name).toBe(r.before);
    const n = await page.evaluate(() => window.reads);
    expect(n, `${name}: scrollHeight reads`).toBeLessThan(120);
  }
});

// book.css styles the first page if it has the frontmatter via the class page-front (not :has(),
// which is re-checked on every change in the page and makes pagination slower)
test('the first page is marked if it has the frontmatter', async ({page}) => {
  const book = `<link rel="stylesheet" href="${new URL('../css/book.css', import.meta.url).href}">`;
  const header = async (n) => page.evaluate((n) => getComputedStyle(document.querySelectorAll('.pagesjs-page')[n].querySelector('.pagesjs-header')).display, n);
  await paginate(page, fixture('front-page', `<header><h1 class="title">Doc</h1></header><main>${para(30)}</main>`, '', book));
  expect(await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')].map(p => p.classList.contains('page-front')))
    .then(a => a.indexOf(true) + ':' + a.filter(Boolean).length)).toBe('0:1');
  expect(await header(0)).toBe('none');
  expect(await header(1)).not.toBe('none');
  await paginate(page, fixture('no-front-page', `<main>${para(30)}</main>`, '', book));
  expect(await page.evaluate(() => document.querySelectorAll('.page-front').length)).toBe(0);
  expect(await header(0)).not.toBe('none');
});

// In a book, every <h1> (a chapter or a part) starts a page, even when several of them are in the
// same chapter element and all fit on one page. The page of a part title is centered vertically.
test('chapters and parts in one element start new pages', async ({page}) => {
  const book = `<link rel="stylesheet" href="${new URL('../css/book.css', import.meta.url).href}">`;
  const body = `<main><article class="chapter"><h1 class="part">Foundations</h1><p>Intro to the part.</p>
<h1>One</h1><p>Chapter one.</p><h1>Two</h1><p>Chapter two.</p></article></main>`;
  const r = await paginate(page, fixture('parts', body, '', book));
  expect(r.pages.map(p => p.text)).toEqual(['FoundationsIntrotothepart.', 'OneChapterone.', 'TwoChaptertwo.']);
  const centered = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')].map(p => ({
    cls: p.classList.contains('page-center'),
    top: p.querySelector('.pagesjs-body > *').getBoundingClientRect().top - p.getBoundingClientRect().top
  })));
  expect(centered.map(c => c.cls)).toEqual([true, false, false]);
  // the part title is far from the top of its page
  expect(centered[0].top).toBeGreaterThan(centered[1].top + 100);
});

// An `h1.appendix` is a divider: the next <h1> follows it on the same page (a sibling).
test('an h1 right after h1.appendix does not start a new page', async ({page}) => {
  const book = `<link rel="stylesheet" href="${new URL('../css/book.css', import.meta.url).href}">`;
  const bodies = {
    flat: `<main><h1>One</h1><p>Chapter one.</p><h1 class="appendix">Appendix</h1><h1>A</h1><p>Chapter A.</p><h1>B</h1><p>Chapter B.</p></main>`,
    nested: `<main><article><h1>One</h1><p>Chapter one.</p><h1 class="appendix">Appendix</h1><h1>A</h1><p>Chapter A.</p><h1>B</h1><p>Chapter B.</p></article></main>`
  };
  for (const [k, body] of Object.entries(bodies)) {
    const r = await paginate(page, fixture('appendix-' + k, body, '', book));
    expect(r.pages.map(p => p.text), k).toEqual(['OneChapterone.', 'AppendixAChapterA.', 'BChapterB.']);
  }
});

test('a global TOC inside the root ends before an h2 summary', async ({page}) => {
  const toc = '<nav id="TOC"><ul><li><a href="#summary">Summary</a></li><li><a href="#one">One</a></li></ul></nav>';
  for (const nested of [false, true]) {
    const content = `${toc}<article><h2 id="summary">Summary</h2><p>Overview.</p></article>
<article><h1 id="one">One</h1><p>Chapter one.</p></article><article><h1>Two</h1><p>Chapter two.</p></article>`;
    const r = await paginate(page, fixture('toc-summary-' + nested, `<main>${nested ? `<section>${content}</section><p>End.</p>` : content}</main>`));
    expect(r.pages.map(p => p.text).join('')).toBe(r.before);
    expect(r.pages.every(p => p.text && p.overflow <= 5)).toBe(true);
    expect(r.bad).toEqual([]);
    const separate = await page.evaluate(() =>
      document.querySelector('#TOC').closest('.pagesjs-page') !== document.getElementById('summary').closest('.pagesjs-page'));
    expect(separate).toBe(true);
    expect(await page.locator('#TOC:not(.chapter-toc)').count()).toBe(1);
  }
});

test('page markers inside chapters start pages without clipping content', async ({page}) => {
  for (const [nested, mark] of [[false, ''], [true, ''], [false, '<p>Marker text.</p>'], [true, '<p>Marker text.</p>']]) {
    const chapter = `<h1>One</h1><div class="chapter-toc" id="toc">Chapter contents</div>
<div class="pagesjs-page">${mark}</div><h2 id="body">Body</h2>${para(20)}`;
    const body = `<main><article class="chapter">${nested ? `<section>${chapter}</section>` : chapter}</article>
<article class="chapter"><h1>Two</h1><p>Chapter two.</p></article></main>`;
    const r = await paginate(page, fixture(`chapter-marker-${nested}-${mark.length}`, body));
    expect(r.pages.map(p => p.text).join('')).toBe(r.before);
    expect(r.pages.every(p => p.text && p.overflow <= 5)).toBe(true);
    expect(r.bad).toEqual([]);
    expect(await page.locator('.pagesjs-page .pagesjs-page').count()).toBe(0);
    const content = await page.evaluate(() => {
      const toc = document.getElementById('toc'), body = document.getElementById('body');
      const box = body.closest('.pagesjs-page'), pages = [...document.querySelectorAll('.pagesjs-page')];
      return {before: pages.indexOf(toc.closest('.pagesjs-page')), after: pages.indexOf(box),
        chapter: !!body.closest('article.chapter'), visible: body.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom};
    });
    // (a marker with text is a page of its own, between the TOC page and the body)
    expect(content.after).toBe(content.before + (mark ? 2 : 1));
    expect(content.chapter).toBe(true);
    expect(content.visible).toBe(true);
  }
});

test('a populated final page does not leave an automatic blank page', async ({page}) => {
  for (const tail of ['', '<div class="chapter-after"></div>', '<div id="empty" style="height: 0"></div>']) {
    const body = `<main><article class="chapter"><h1>Chapter</h1><p>Text.</p>
<div class="pagesjs-page backcover"><p>Back cover.</p></div>${tail}</article></main>`;
    const r = await paginate(page, fixture('final-page-' + tail.length, body));
    expect(r.pages.map(p => p.text)).toEqual(['ChapterText.', 'Backcover.']);
    expect(r.pages.map(p => p.text).join('')).toBe(r.before);
    expect(await page.evaluate(() => {
      const pages = [...document.querySelectorAll('body > .pagesjs-page')];
      return pages.at(-1).classList.contains('backcover') &&
        !!pages.at(-1).querySelector('[data-page-url]');
    })).toBe(true);
  }
});

test('content after a populated page is preserved', async ({page}) => {
  const first = '<p>Text.</p><div class="pagesjs-page"><p>Cover.</p></div>';
  for (const [tail, texts] of [
    ['<p>After.</p>', ['Text.', 'Cover.', 'After.']],
    ['<div style="height: 50px"></div>', ['Text.', 'Cover.', '']]
  ]) {
    const r = await paginate(page, fixture('after-page-' + tail.length, `<main>${first}${tail}</main>`));
    expect(r.pages.map(p => p.text), tail).toEqual(texts);
  }
  await paginate(page, fixture('intentional-blank', `<main>${first}<div id="blank" class="pagesjs-page"></div></main>`));
  expect(await page.evaluate(() =>
    [...document.querySelectorAll('body > .pagesjs-page')].at(-1)?.id)).toBe('blank');
});

// A float (captioned figure, or an element with the class "pagesjs-float") that does not fit waits
// for the next page, where it comes first, and the text after it fills the page.
test('floats wait for the next page and the text fills the gap', async ({page}) => {
  const fig = (id, h, cls = 'figure') => `<div class="${cls}" id="${id}"><div style="height: ${h}px">FIG${id}</div><div class="caption">cap ${id}</div></div>`;
  const run = async (blocks) => {
    await paginate(page, fixture('float-probe', '<main><p>x</p></main>'));
    const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
    const url = fixture('float', `<main><div style="height: ${B - 200}px"></div>${blocks}${para(6)}</main>`);
    const r = await paginate(page, url);
    expect(r.bad).toEqual([]);
    // nothing lost or duplicated (the order changes: floats move)
    expect([...r.pages.map(p => p.text).join('')].sort().join('')).toBe([...r.before].sort().join(''));
    const tops = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-body')].map(b =>
      [...b.querySelectorAll('.pagesjs-waited')].map(e => e.id)));
    return {r, tops};
  };
  for (const cls of ['figure', 'pagesjs-float']) {
    const {r, tops} = await run(fig('a', 300, cls));
    expect(r.pages[0].text, `${cls}: the text fills page 1`).toContain('Paragraph0');
    expect(r.pages[0].text).not.toContain('FIGa');
    expect(tops[1]).toEqual(['a']);
  }
  // order: the small figure waits for the big one
  const {tops} = await run(fig('a', 300) + fig('b', 20));
  expect(tops[1]).toEqual(['a', 'b']);
  // not floats: figures without a caption, and a figure that fits stays in place
  const plain = await run('<div class="figure"><div style="height: 300px">FIGc</div></div>');
  expect(plain.r.pages[0].text).not.toContain('Paragraph0');
  const fits = await run(fig('d', 100));
  expect(fits.r.pages[0].text).toContain('FIGd');
});

// A float that waits for the next page keeps the wrappers of the elements that it was in
// (e.g., a chapter), so CSS selectors that depend on them still apply, and the wrappers
// take no space.
test('floats keep their wrappers', async ({page}) => {
  await paginate(page, fixture('float-wrap-probe', '<main><p>x</p></main>'));
  const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
  const head = '<style>.chapter {padding: 30px; border: 3px solid} .chapter .figure {color: rgb(1, 2, 3)}</style>';
  const body = `<main><section class="chapter" id="ch"><div style="height: ${B - 250}px"></div>
<div class="figure"><div style="height: 300px">FIG</div><div class="caption">cap</div></div>${para(6)}</section></main>`;
  const r = await paginate(page, fixture('float-wrap', body, '', head));
  expect(r.bad).toEqual([]);
  const f = await page.evaluate(() => {
    const e = document.querySelector('.pagesjs-waited'), w = e.parentNode, cs = getComputedStyle(w);
    return {
      page: [...document.querySelectorAll('.pagesjs-page')].indexOf(e.closest('.pagesjs-page')),
      tag: w.tagName, cls: w.className, color: getComputedStyle(e).color, pad: cs.paddingTop, border: cs.borderTopWidth
    };
  });
  expect(f.page).toBe(1);
  expect(f.tag + '.' + f.cls).toMatch(/^SECTION\..*pagesjs-wrap/);
  expect(f.color).toBe('rgb(1, 2, 3)');
  expect([f.pad, f.border]).toEqual(['0px', '0px']);
});

// A float taller than the threshold (70% of the page body by default, or
// <body data-pages-float-page="N">) takes a whole page, vertically centered.
test('a tall float takes a page of its own', async ({page}) => {
  await paginate(page, fixture('float-page-probe', '<main><p>x</p></main>'));
  const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
  const fig = `<div class="figure" id="f"><div style="height: ${Math.round(B * .75)}px">FIG</div><div class="caption">cap</div></div>`;
  const run = async (body, attrs = '') => {
    const r = await paginate(page, fixture('float-page', `<main>${body}</main>`, attrs));
    expect(r.bad).toEqual([]);
    const f = await page.evaluate(() => {
      const e = document.getElementById('f'), pg = e.closest('.pagesjs-page'), b = pg.querySelector('.pagesjs-body').getBoundingClientRect();
      const rc = e.getBoundingClientRect();
      return {page: [...document.querySelectorAll('.pagesjs-page')].indexOf(pg), above: rc.top - b.top, below: b.bottom - rc.bottom,
        others: [...pg.querySelectorAll('.pagesjs-body p, .pagesjs-body pre, .pagesjs-body table')].length};
    });
    return {r, f};
  };
  // after some text, the figure is alone on page 2 (the text after it fills page 1); at the
  // start, it is alone on page 1
  for (const [body, n] of [[`${para(1)}${fig}${para(4)}`, 1], [`${fig}${para(4)}`, 0],
    [`<section>${fig}${para(4)}</section><section>${para(1)}</section>`, 0]]) {
    const {r, f} = await run(body);
    expect(f.others, 'nothing else on the page of the figure').toBe(0);
    expect(Math.abs(f.above - f.below), 'centered').toBeLessThan(3);
    expect(r.pages[f.page].text).not.toContain('Paragraph');
    expect(f.page).toBe(n);
    expect(r.pages.map(p => p.text.includes('Paragraph'))).toEqual(n ? [true, false] : [false, true]);
  }
  // code and tables (broken by the free space) of the element that the float was in come after its page
  for (const block of [code(40), table(40)]) {
    const {f} = await run(`<div style="height: ${Math.round(B - 200)}px"></div><section>${fig}${block}</section>`);
    expect(f.others, 'nothing else on the page of the figure').toBe(0);
  }
  // with a higher threshold, it is just a float that fits where it is
  const {r, f} = await run(`${para(1)}${fig}${para(4)}`, 'data-pages-float-page="90"');
  expect(f.page).toBe(0);
  expect(r.pages[0].text).toContain('Paragraph0');
});

// A float that takes a page comes between the pieces of a broken paragraph, so the piece after
// it is not a lone line (a 2-line paragraph moves entirely).
test('no lone line after a page of a float', async ({page}) => {
  await paginate(page, fixture('float-widow-probe', '<main><p>x</p></main>'));
  const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
  const fig = `<div class="figure" id="f"><div style="height: ${Math.round(B * .75)}px">FIG</div><div class="caption">cap</div></div>`;
  const two = '<p>' + 'lorem ipsum dolor sit amet '.repeat(8) + '</p>';
  const blocks = {paragraph: para(2), 'callout': `<fieldset class="callout"><legend>Tip</legend>${two}</fieldset>`,
    'two lines': two + '<p>' + 'lorem ipsum dolor sit amet '.repeat(8) + '</p>'};
  for (const [name, block] of Object.entries(blocks)) {
    for (const free of range(30, 200, 7)) {
      const r = await paginate(page, fixture('float-widow', `<main><div style="height: ${B - free}px"></div>${fig}${block}${para(3)}</main>`));
      expect(r.bad, `${name}, free ${free}`).toEqual([]);
      const lines = await page.evaluate(() => {
        const pages = [...document.querySelectorAll('.pagesjs-page')], k = pages.findIndex(p => p.querySelector('#f'));
        const e = pages[k + 1]?.querySelector('.pagesjs-body .pagesjs-fragmented.fragment-last');
        const first = pages[k + 1]?.querySelector('.pagesjs-body p');
        if (!e || e !== first) return null;
        const r = document.createRange(); r.selectNodeContents(e);
        return new Set([...r.getClientRects()].map(c => Math.round(c.top))).size;
      });
      lines === null || expect(lines, `${name}, free ${free}: lines of the piece after the float`).toBeGreaterThan(1);
    }
  }
});

// A note in a table header (a citation in <th>) stays with the original header on the first
// page; the copies of the header on the next pages have no note (and no "undefined").
test('notes in a table header appear once', async ({page}) => {
  const rows = Array.from({length: 150}, (_, i) => `<tr><td>a${i} ${words.slice(0, 80)}</td></tr>`).join('');
  const body = `<main><table><thead><tr><th>A<sup class="note-ref">1</sup><div class="footnotes"><p>NOTE ONE ${words.slice(0, 60)}</p></div></th></tr></thead>
<tbody>${rows}</tbody></table></main>`;
  const r = await paginate(page, fixture('table-header-note', body));
  expect(r.bad).toEqual([]);
  expect(r.pages.length).toBeGreaterThan(1);
  const notes = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')].map(pg =>
    pg.querySelector('.footnotes')?.textContent ?? ''));
  notes.forEach((t, i) => expect(t, `page ${i + 1}`).not.toContain('undefined'));
  expect(notes.filter(t => t.includes('NOTE ONE')).length).toBe(1);
  expect(notes[0]).toContain('NOTE ONE');
});

// A citation (or footnote) that is cited twice on a page shows its note once on that page.
// sidenotes.js makes a copy of the note for each reference; the copies must not both go in.
test('a note cited twice on a page appears once', async ({page}) => {
  const root = path.resolve(import.meta.dirname, '..');
  const cite = `<a href="#ref-a" class="citation">a</a>`;
  const body = `<main><p>First ${cite} ${words}</p><p>Second ${cite} ${words}</p>
<div id="refs"><div id="ref-a">CITED REF ${words.slice(0, 60)}</div></div>
<script src="file://${root}/js/sidenotes.js"></script></main>`;
  const r = await paginate(page, fixture('note-twice', body));
  expect(r.bad).toEqual([]);
  const notes = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')].map(pg =>
    [...pg.querySelectorAll('.footnotes')].map(f => f.textContent)));
  notes.forEach((ns, i) => expect(ns.join('').split('CITED REF').length - 1, `page ${i + 1}`).toBeLessThanOrEqual(1));
  expect(notes.flat().join('')).toContain('CITED REF');
});

// A note cited on different pages is shown on each of them (sidenotes.js shows it once in the margin).
test('a note cited on different pages appears on each page', async ({page}) => {
  const root = path.resolve(import.meta.dirname, '..');
  const cite = `<a href="#ref-a" class="citation">a</a>`;
  const body = `<main><p>First ${cite}</p>${para(60)}<p>Last ${cite}</p>
<div id="refs"><div id="ref-a">CITED REF</div></div>
<script src="file://${root}/js/sidenotes.js"></script></main>`;
  const r = await paginate(page, fixture('note-pages', body));
  expect(r.bad).toEqual([]);
  const notes = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')].map(pg =>
    [...pg.querySelectorAll('.footnotes')].map(f => f.textContent).join('').split('CITED REF').length - 1));
  expect(notes.length).toBeGreaterThan(1);
  expect(notes[0]).toBe(1);
  expect(notes.at(-1)).toBe(1);
  expect(notes.every(n => n <= 1)).toBe(true);
});

// When no row of a table fits at the bottom of a page, the table (and the notes in its
// header) moves to the next page: the notes must not get lost with the discarded copy.
test('notes in a table header are kept when the table moves to the next page', async ({page}) => {
  const rows = Array.from({length: 60}, (_, i) => `<tr><td>a${i}</td></tr>`).join('');
  const body = `<main><div style="height: BFILLpx"></div><table><thead><tr><th>A<sup class="note-ref">1</sup><div class="footnotes"><p>NOTE ONE</p></div></th></tr></thead>
<tbody>${rows}</tbody></table></main>`;
  const head = '<style>p, td, th {margin: 0; line-height: 20px; font-size: 14px}</style>';
  await paginate(page, fixture('table-note-probe', '<main><p>x</p></main>', '', head));
  const B = await page.evaluate(() => document.querySelector('.pagesjs-body').getBoundingClientRect().height);
  for (const f of range(0, 120, 10)) {
    const r = await paginate(page, fixture('table-note-move', body.replace('BFILL', B - f), '', head));
    expect(r.bad).toEqual([]);
    const notes = await page.evaluate(() => [...document.querySelectorAll('.pagesjs-page')]
      .filter(pg => pg.querySelector('tbody')).map(pg => pg.querySelector('.footnotes')?.textContent ?? ''));
    expect(notes.length, `free ${f}`).toBeGreaterThan(0);
    expect(notes[0], `free ${f}: the first page of the table`).toContain('NOTE ONE');
    expect(notes.filter(t => t.includes('NOTE ONE')).length, `free ${f}`).toBe(1);
  }
});

test('a button lists problems to click through', async ({page}) => {
  const url = fixture('report', `<main><p>Intro</p>
<div id="wide" style="width: 200px; overflow: auto"><div style="width: 600px; height: 10px">x</div><img class="figure" alt="" style="width: 500px"></div>
<div id="out" class="figure" style="width: 3000px; height: 20px">z</div>
<div id="fine" style="overflow: auto">ok</div></main>`);
  await page.goto(url + '?paged=1');
  const btn = page.locator('.pagesjs-tools > a:not(.pagesjs-tool-print)'), panel = page.locator('.pagesjs-panel'), hit = page.locator('.pagesjs-hit');
  await expect(btn).toHaveText('\u26a0');
  await expect(panel).toBeHidden();
  await btn.click();
  await expect(panel.locator('li')).toHaveCount(2);
  await panel.locator('li').nth(1).click();
  await expect(hit).toHaveAttribute('id', 'out');
  await panel.locator('li').nth(0).click();
  await expect(hit).toHaveAttribute('id', 'wide');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(hit).toHaveCount(0);
});

// The problems panel names pages by the number on the page, not by the index of the box (the
// frontmatter page is not counted, so the two differ).
test('problems name pages by their page numbers', async ({page}) => {
  const book = `<link rel="stylesheet" href="${new URL('../css/book.css', import.meta.url).href}">`;
  await paginate(page, fixture('problem-number', `<header><h1 class="title">Doc</h1></header><main><h1>One</h1>${para(30)}
<div id="out" class="figure" style="width: 3000px; height: 20px">z</div></main>`, '', book));
  const {label, index} = await page.evaluate(() => {
    const pages = [...document.querySelectorAll('.pagesjs-page')], pg = pages.find(p => p.querySelector('#out'));
    return {label: pg.children[0].dataset.pageNumber, index: pages.indexOf(pg) + 1};
  });
  expect(label).not.toBe(String(index));
  await page.locator('.pagesjs-tools > a', {hasText: '\u26a0'}).click();
  await expect(page.locator('.pagesjs-panel li', {hasText: 'figure'})).toContainText(`p.${label} `);
});

// KaTeX writes a hidden <math> (1px, clipped) next to the visible HTML for screen readers; its
// box is laid out as one line and sticks out where the visible math wraps.
test('the hidden MathML of KaTeX does not stick out', async ({page}) => {
  const wide = `<math><mtext>${'x'.repeat(400)}</mtext></math>`;
  const katex = `<span class="katex"><span class="katex-mathml" style="position: absolute; clip: rect(1px, 1px, 1px, 1px); width: 1px; height: 1px; overflow: hidden">${wide}</span><span class="katex-html">x</span></span>`;
  const warn = page.locator('.pagesjs-tools > a', {hasText: '\u26a0'});
  await paginate(page, fixture('katex-mathml', `<main><p>Rendered to ${katex}.</p></main>`));
  await expect(warn).toHaveCount(0);
  // a visible MathML that is too wide is still reported
  await paginate(page, fixture('wide-mathml', `<main><p>Rendered to ${wide}.</p></main>`));
  await expect(warn).toHaveCount(1);
});

// KaTeX display math (e.g., a big aligned environment) is laid out with tables and blocks
// inside; breaking it, or wrapping its parts in run blocks, garbles it
test('KaTeX display math is never broken, even if big', async ({page}) => {
  const rows = Array.from({length: 40}, (_, i) =>
    `<span style="display: block">${'<span>x</span>'.repeat(10)}${i}</span>`).join('');
  const math = `<span class="katex-display" style="display: block"><span class="katex" style="display: block"><span class="katex-html" style="display: block">y ${rows}</span></span></span>`;
  await paginate(page, fixture('katex-display', `<main>${para(4)}<p>${math}</p>${para(4)}</main>`));
  expect(await page.locator('.katex-display').count()).toBe(1);
  expect(await page.locator('.katex-display .pagesjs-run, .katex-display.pagesjs-fragmented').count()).toBe(0);
});

// a diagram rendered into <pre> (e.g., Pele) is not code: it is never broken
test('a pre with an svg (diagram) is not broken', async ({page}) => {
  const rows = Array.from({length: 200}, (_, i) => `<text x="0" y="${i * 10 + 10}">row ${i}</text>`).join('');
  const pre = `<pre class="pele"><svg width="300" height="2000">${rows}</svg><div class="pele-zoom">zoom</div></pre>`;
  await paginate(page, fixture('pre-svg', `<main>${para(8)}${pre}${para(2)}</main>`));
  expect(await page.locator('pre.pele').count()).toBe(1);
  expect(await page.locator('pre.pagesjs-fragmented').count()).toBe(0);
});

test('run blocks are unwrapped on all pages', async ({page}) => {
  await paginate(page, fixture('runs-unwrapped', `<main>${list(15, 2)}</main>`));
  expect(await page.locator('.pagesjs-page').count()).toBeGreaterThan(1);
  expect(await page.locator('.pagesjs-run').count()).toBe(0);
});

test('no button for problems if there are none', async ({page}) => {
  await page.goto(fixture('clean', `<main>${para(3)}</main>`) + '?paged=1');
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
  await expect(page.locator('.pagesjs-tools > a:not(.pagesjs-tool-print)')).toHaveCount(0);
});

test('the last toolbar button prints the paginated pages', async ({page}) => {
  await page.goto(fixture('printbtn', `<main>${para(20)}</main>`) + '?paged=1');
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
  await page.evaluate(() => { window.printed = 0; window.print = () => { window.printed++; }; });
  const btn = page.locator('.pagesjs-tools > a').last();
  await expect(btn).toHaveAttribute('title', 'Print this page');
  await expect(page.locator('.pagesjs-print')).toHaveCount(0);  // (the paginate button is gone)
  await btn.click();
  expect(await page.evaluate(() => window.printed)).toBe(1);
  expect(page.url()).toContain('paged=1');  // (no navigation)
});

test('a collapsed TOC button opens a clone of the TOC', async ({page}) => {
  const url = fixture('tocbtn', `<main><nav id="TOC"><ul><li><a href="#a">A</a></li></ul></nav>${para(20).replace('<p>', '<h2 id="a">A</h2><p>')}</main>`);
  await page.goto(url + '?paged=1');
  const btn = page.locator('.pagesjs-tools > a:not(.pagesjs-tool-print)'), panel = page.locator('.pagesjs-panel');
  await expect(btn).toBeVisible();
  await expect(panel).toBeHidden();
  await btn.click();
  await expect(panel.locator('a[href="#a"]')).toBeVisible();
  expect(await panel.locator('#TOC').count()).toBe(0);  // (the id stays unique)
  await panel.locator('a').click();
  await expect(panel).toBeVisible();  // (stays open after a link is clicked)
  await page.mouse.click(5, 500);  // outside the panel
  await expect(panel).toBeHidden();
});

test('the TOC button clones the whole TOC of a multipage TOC', async ({page}) => {
  const n = 120, items = Array.from({length: n}, (_, i) => `<li><a href="#s${i}">S${i}</a></li>`).join('');
  const heads = Array.from({length: n}, (_, i) => `<h2 id="s${i}">S${i}</h2><p>x</p>`).join('');
  await page.goto(fixture('tocmulti', `<main><nav id="TOC"><ul>${items}</ul></nav>${heads}</main>`) + '?paged=1');
  await page.locator('.pagesjs-tools > a:not(.pagesjs-tool-print)').first().click();
  expect(await page.locator('.pagesjs-panel a[href^="#s"]').count()).toBe(n);
});

test('a print button paginates; Back returns to the unpaginated view', async ({page}) => {
  const url = fixture('toggle', `<main>${para(20)}</main>`);
  await page.goto(url);
  const btn = page.locator('.pagesjs-print'), paged = () => page.evaluate(() => document.body.classList.contains('pagesjs'));
  await expect(btn).toBeVisible();
  expect(await page.locator('.pagesjs-tools').evaluate(el => getComputedStyle(el).position)).toBe('absolute');
  await btn.click();
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
  expect(page.url()).toContain('paged=1');
  await expect(btn).toHaveCount(0);  // (no button in the paged view)
  await page.goBack();
  await expect(btn).toBeVisible();
  expect(page.url()).not.toContain('paged');
  expect(await paged()).toBe(false);
  await page.goForward();
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
});

test('the key p toggles the pagination, except in form fields or with a modifier', async ({page}) => {
  await page.goto(fixture('key', `<main><input id="in">${para(20)}</main>`));
  const paged = () => page.evaluate(() => document.body.classList.contains('pagesjs'));
  await page.locator('#in').press('p');
  await page.keyboard.press('Alt+p');  // (Ctrl+P opens the print dialog of the browser)
  await page.waitForTimeout(300);
  expect(await paged()).toBe(false);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('p');
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
  expect(page.url()).toContain('paged=1');
  await page.keyboard.press('p');  // (back to the unpaginated view)
  await page.waitForFunction(() => !location.search.includes('paged') && !document.body.classList.contains('pagesjs'));
  await expect(page.locator('.pagesjs-print')).toBeVisible();
});

test('the print button goes in a reserved place', async ({page}) => {
  const url = fixture('slot', `<nav><span class="pagesjs-toggle"></span></nav><main>${para(20)}</main>`);
  await page.goto(url);
  await expect(page.locator('nav .pagesjs-toggle > .pagesjs-print')).toBeVisible();
  expect(await page.locator('.pagesjs-print').evaluate(el => el.tagName)).toBe('A');  // (a link, styled like the site's)
  await expect(page.locator('.pagesjs-tools')).toHaveCount(0);  // (no floating bar)
  await page.locator('.pagesjs-print').click();
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
  await expect(page.locator('.pagesjs-print')).toHaveCount(0);
});

test('data-pages-toggle="false" removes the print button', async ({page}) => {
  const url = fixture('notoggle', `<main>${para(3)}</main>`, 'data-pages-toggle="false"');
  await page.goto(url);
  await page.waitForTimeout(300);
  await expect(page.locator('.pagesjs-print')).toHaveCount(0);
  await page.goto(url + '?paged=1');
  await page.waitForFunction(() => document.body.classList.contains('pagesjs') && !document.body.classList.contains('pagesjs-filling'));
  await expect(page.locator('.pagesjs-print')).toHaveCount(0);
});

// An element with the class pagesjs-wide takes a landscape page of its own (and is not
// full width there). The same whether the window is wide or narrow (article.css caps
// .fullwidth at the viewport).
test('pagesjs-wide takes a landscape page', async ({page}) => {
  const table = `<table><thead><tr>${
    Array.from({length: 12}, (_, i) => `<th style="white-space:nowrap">Column ${i} ${'wide '.repeat(4)}</th>`).join('')
  }</tr></thead><tbody><tr>${Array.from({length: 12}, (_, i) => `<td>${i}</td>`).join('')}</tr></tbody></table>`;
  const body = `<main>${para(2)}<div id="w" class="fullwidth pagesjs-wide">${table}</div>${para(2)}
<div id="n" class="fullwidth">${table}</div></main>`;
  const size = async (vw) => {
    await page.setViewportSize({width: vw, height: 900});
    const r = await paginate(page, fixture('wide-table', body));
    expect(r.bad).toEqual([]);
    return page.evaluate(() => {
      const boxes = document.querySelectorAll('.page-wide'), box = boxes[0], w = document.getElementById('w');
      return {n: document.querySelectorAll('.pagesjs-page').length, boxes: boxes.length,
        inside: box?.contains(w), full: w.classList.contains('fullwidth'),
        other: document.getElementById('n').closest('.pagesjs-page').classList.contains('page-wide'),
        w: box?.getBoundingClientRect().width, h: box?.getBoundingClientRect().height,
        footer: !!box?.querySelector('.pagesjs-footer')};
    });
  };
  const narrow = await size(800), wideWin = await size(1400);
  for (const s of [narrow, wideWin]) {
    expect(s.boxes).toBe(1);
    expect(s.inside).toBe(true);
    expect(s.full, 'not full width').toBe(false);
    expect(s.other, 'only marked elements get a landscape page').toBe(false);
    expect(s.w).toBeGreaterThan(s.h);
    expect(s.footer).toBe(true);
  }
  expect(narrow.n).toBe(wideWin.n);
});

// Lazy images/iframes off screen are not loaded, so they would be blank or have the wrong
// size when paginated or printed.
const lazyPage = (name) => {
  const url = fixture(name, `<main>${para(3)}<div style="height: 5000px"></div>
<img id="im" loading="lazy" src="i.svg" width="50" height="50" alt="">
<iframe loading="lazy" src="about:blank"></iframe>${para(3)}</main>`);
  fs.writeFileSync(path.join(path.dirname(url.replace('file://', '')), 'i.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>');
  return url;
};
const lazyState = (page) => page.evaluate(() => ({
  lazy: document.querySelectorAll('[loading=lazy]').length,
  loaded: [...document.images].every(i => i.complete && i.naturalWidth > 0)
}));

test('lazy images and iframes are loaded before paginating', async ({page}) => {
  const url = lazyPage('lazy-paginate');
  await page.goto(url);
  expect(await lazyState(page)).toEqual({lazy: 2, loaded: false});
  await paginate(page, url);
  expect(await lazyState(page)).toEqual({lazy: 0, loaded: true});
});

test('lazy images and iframes are loaded before printing an unpaginated page', async ({page}) => {
  await page.goto(lazyPage('lazy-print'));
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await page.waitForFunction(() => [...document.images].every(i => i.complete));
  expect((await lazyState(page)).lazy).toBe(0);
});

test('@scope style keeps applying to all pieces of a split parent', async ({page}) => {
  const body = `<main><div class="box"><style>@scope { :scope { background-color: rgb(1, 2, 3) } p { color: rgb(255, 0, 0) } }</style>${para(40)}</div>
<p id="out">outside</p><style>#out { color: rgb(0, 0, 255) }</style></main>`;
  await paginate(page, fixture('scoped-style', body));
  const r = await page.evaluate(() => ({
    pieces: document.querySelectorAll('.pagesjs-body .box').length,
    colors: [...new Set([...document.querySelectorAll('.box p')].map(p => getComputedStyle(p).color))],
    bgs: [...new Set([...document.querySelectorAll('.box')].map(b => getComputedStyle(b).backgroundColor))],
    outside: getComputedStyle(document.querySelector('#out')).color
  }));
  expect(r.bgs).toEqual(['rgb(1, 2, 3)']);
  expect(r.pieces).toBeGreaterThan(1);
  expect(r.colors).toEqual(['rgb(255, 0, 0)']);
  expect(r.outside).toBe('rgb(0, 0, 255)');
});
