// Optional Playwright client for the isolated server created by http-smoke.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const matter = require('gray-matter');
const { chromium } = require('playwright');

module.exports = async function browserSmoke(origin, runtime, writer) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({
      locale: 'ko-KR', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
    });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    await context.addCookies([{ url: origin, name: 'next-auth.session-token', httpOnly: true,
      value: writer.slice(writer.indexOf('=') + 1) }]);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 180));
    });
    const response = (route, method) => page.waitForResponse(r =>
      r.url() === origin + route && r.request().method() === method);

    const url = origin + '/blog/synthetic-0';
    const title = 'Browser edited post';
    const body = 'Browser Markdown roundtrip';
    const name = 'browser-test.txt';
    const buffer = Buffer.from('Synthetic attachment for local verification.\n');
    const detail = await page.goto(url);
    assert.equal(detail.status(), 200);
    await page.getByRole('link', { name: /^(수정|Edit)$/ }).press('Enter');
    const field = page.getByRole('textbox', { name: /^(제목|Title)/ });
    await page.waitForURL(origin + '/blog/edit/synthetic-0');
    await field.fill(title);
    await page.getByRole('textbox', { name: /^(내용|Content)/ }).fill(body);
    const [upload] = await Promise.all([
      response('/api/upload', 'POST'),
      page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer }),
    ]);
    assert.equal(upload.status(), 200);
    await page.getByText(name, { exact: true }).waitFor();
    const [edit] = await Promise.all([
      response('/api/posts/synthetic-0', 'PUT'),
      page.getByRole('button', { name: /^(게시글 수정|Edit Post)$/ }).press('Enter'),
    ]);
    assert.equal(edit.status(), 200);
    const post = matter(fs.readFileSync(path.join(runtime, 'content/posts/2026/10/23/synthetic-0.md'), 'utf8'));
    assert.equal(post.data.title, title);
    assert.equal(post.content.trim(), body);
    assert.equal(post.data.attachments[0].originalName, name);
    await page.waitForURL(url);

    // The first response after the ISR interval may still be stale.
    const deadline = Date.now() + 30000;
    const heading = page.getByRole('heading', { name: title, exact: true });
    while (!(await heading.isVisible()) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      await page.reload();
    }
    assert.ok(await heading.isVisible(), 'Edited detail did not refresh');
    await page.getByText(body, { exact: true }).waitFor();

    const comment = 'Browser comment roundtrip';
    const input = page.getByPlaceholder(/^(댓글 작성|Write Comment)/);
    await input.fill(comment);
    const [submitted] = await Promise.all([
      response('/api/comments/synthetic-0', 'POST'),
      page.getByRole('button', { name: /^(댓글 작성|Write Comment)$/ }).press('Enter'),
    ]);
    assert.equal(submitted.status(), 201);
    const displayed = page.getByText(comment, { exact: true });
    await displayed.waitFor();
    assert.equal(await input.inputValue(), '');
    const comments = JSON.parse(fs.readFileSync(path.join(runtime, 'data/comments/synthetic-0.json'), 'utf8'));
    assert.deepEqual(comments.map(c => c.content), [comment]);
    await page.reload();
    await displayed.waitFor();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /^(다운로드|Download)$/ }).press('Enter'),
    ]);
    assert.equal(await download.failure(), null);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), buffer);
    assert.deepEqual(errors, []);
    console.log('Browser smoke passed:', browser.version(), 'edit, upload, comment, download, no page or console errors');
  } finally {
    await browser.close();
  }
};
