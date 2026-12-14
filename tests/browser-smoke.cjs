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
    const candidate = process.env.CSP_STRICT_REPORT_ONLY === '1';
    const policies = new Set();
    await page.exposeFunction('observePolicy', (mode, directive, source) => {
      policies.add([mode, directive, source].join(':'));
    });
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', e => {
        window.observePolicy(e.disposition, e.effectiveDirective, e.blockedURI === 'inline' ? 'inline' : 'other');
      });
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 180));
    });
    const response = (route, method) => page.waitForResponse(r =>
      r.url() === origin + route && r.request().method() === method);

    const url = origin + '/blog/synthetic-0';
    const title = 'Browser edited post';
    const caption = 'Browser Markdown roundtrip';
    const body = '**' + caption + '**\n\n![Local fixture](/optimizer-fixture.png)';
    const name = 'browser-test.txt';
    const buffer = Buffer.from('Synthetic attachment for local verification.\n');
    const detail = await page.goto(url);
    assert.equal(detail.status(), 200);
    assert.equal(detail.headers()['content-security-policy'], "base-uri 'self'; object-src 'none'; frame-ancestors 'none'");
    const report = detail.headers()['content-security-policy-report-only'];
    if (candidate) {
      assert.match(report, /style-src 'self'/);
      assert.doesNotMatch(report, /report-to|report-uri/);
    } else assert.equal(report, undefined);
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
    await page.getByText(caption, { exact: true }).waitFor();
    const image = page.getByRole('img', { name: 'Local fixture' });
    await image.waitFor();
    await image.evaluate(node => node.decode());
    assert.equal(await image.evaluate(node => node.naturalWidth), 1);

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
    const observed = [...policies].sort();
    console.log('Observed CSP directives (before probe):', observed);
    if (candidate) {
      assert.ok(observed.every(value => value.startsWith('report:')), 'Unexpected enforced CSP violation');
      // Distinguish a genuinely clean page from a browser ignoring the policy.
      const evaluated = await page.evaluate(() => new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), 3000);
        document.addEventListener('securitypolicyviolation', event => {
          if (event.disposition === 'report' && event.blockedURI === 'inline' && event.effectiveDirective === 'style-src-elem') {
            clearTimeout(timer);
            resolve(true);
          }
        });
        const probe = document.createElement('style');
        probe.textContent = '.unused-csp-probe { color: inherit; }';
        document.head.append(probe);
        probe.remove();
      }));
      assert.ok(evaluated, 'No report-only event for inline style probe');
    } else assert.deepEqual(observed, []);
    assert.deepEqual(errors, []);
    console.log('Browser smoke passed:', browser.version(), 'edit, upload, comment, download, no page or console errors');
  } finally {
    await browser.close();
  }
};
