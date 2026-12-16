import {test, expect} from '@playwright/test';
import {fixture} from './helper.js';

const js = new URL('../js/snap.js', import.meta.url).href;

for (const [name, front, content] of [
  ['semantic', 'header', '<main><article>CONTENT</article></main>'],
  ['legacy', 'div', '<div class="body">CONTENT</div>']
]) {
  test(`snap.js finds slides after ${name} frontmatter`, async ({page}) => {
    const body = `<${front} class="frontmatter">
      <div class="title"><h1>Title</h1></div>
      <div class="subtitle"><h2>Subtitle</h2></div>
      <div class="author"><h2>Author</h2></div>
    </${front}>
    ${content.replace('CONTENT', '<h2>First</h2><p>First slide</p><h2>Second</h2><p>Second slide</p>')}
    <script src="${js}"></script>`;
    await page.goto(fixture(`snap-${name}`, body));
    const slides = page.locator('.slide');
    await expect(slides).toHaveCount(3);
    await expect(slides.nth(0)).toContainText('Subtitle');
    await expect(slides.nth(1)).toContainText('First slide');
    await expect(slides.nth(2)).toContainText('Second slide');
  });
}

test('snap.js ignores frontmatter when there are no slides', async ({page}) => {
  const body = `<header class="frontmatter">
    <div class="subtitle"><h2>Subtitle</h2></div>
  </header><main><article><p>No slides</p></article></main>
  <script src="${js}"></script>`;
  await page.goto(fixture('snap-no-slides', body));
  await expect(page.locator('.slide')).toHaveCount(0);
});
