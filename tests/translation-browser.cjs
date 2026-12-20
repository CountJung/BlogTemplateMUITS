// Isolated production UI smoke. The local translator transport is unavailable; inject a synthetic worker result.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const matter = require('gray-matter');
const { chromium } = require('playwright');

module.exports = async function checkTranslationBrowser(origin, runtime, admin) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const proof = process.env.BLOG_QA_SCREENSHOTS;
  const endpoint = origin + '/api/admin/translations';
  const existing = path.join(runtime, 'content/posts/2026/10/23/synthetic-0.md');
  const fence = String.fromCharCode(96).repeat(3);
  const caption = ['## 번역할 표', '', '| 단계 | 점검 |', '|---|---|', '| 최초 배포 | 서비스 확인 |', '',
    fence + 'mermaid', 'flowchart LR', 'A[배포] --> B[확인]', fence].join('\n');
  const initial = matter(fs.readFileSync(existing, 'utf8'), {});
  fs.writeFileSync(existing, matter.stringify(caption, { ...initial.data, title: '합성 NAS 배포 가이드' }, {}));
  const output = { title: 'Synthetic deployment draft', excerpt: 'Draft summary', content:
    ['## Deployment checklist', '', '| Step | What to verify |', '|---|---|', '| Initial release | Check if the service is online |', '',
      fence + 'mermaid', 'flowchart LR', 'A["Deploy"] --> B["Verify"]', fence].join('\n') };
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addCookies([{ url: origin, name: 'next-auth.session-token', httpOnly: true, value: admin.split('=')[1] }]);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = origin + '/admin/translations';
    await page.goto(origin + '/admin');
    await page.getByRole('button', { name: '번역 관리' }).click();
    await page.waitForURL(url);
    await page.getByRole('button', { name: '새로고침' }).waitFor();
    // The legacy post is initially on the second page. Search it, then select two matching posts individually.
    await page.getByRole('textbox', { name: '검색', exact: true }).fill('합성 NAS');
    await page.getByRole('checkbox', { name: '합성 NAS 배포 가이드 선택' }).press('Space');
    await page.getByRole('textbox', { name: '검색', exact: true }).fill('Synthetic 1');
    await page.getByRole('checkbox', { name: 'Synthetic 1 선택', exact: true }).check();
    const batch = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'POST');
    await page.getByRole('button', { name: '선택한 2건 번역' }).click();
    assert.deepEqual((await (await batch).json()).queued.sort(), ['synthetic-0', 'synthetic-1']);
    const generated = matter(fs.readFileSync(existing, 'utf8'), {});
    assert.equal(generated.data.translationDraft.source, 'ko');
    assert.equal(generated.data.translation, undefined);
    const anonymous = await browser.newContext();
    const publicPage = await anonymous.newPage();
    // Finish the page's asynchronous view write before injecting the synthetic translator result.
    const firstView = publicPage.waitForResponse(response => response.url() === origin + '/api/posts/synthetic-0/view' && response.request().method() === 'POST');
    await publicPage.goto(origin + '/blog/synthetic-0');
    await (await firstView).finished();
    assert.ok((await publicPage.locator('#__NEXT_DATA__').textContent()).includes('합성 NAS 배포 가이드'));
    generated.data.translationDraft.text = output;
    fs.writeFileSync(existing, matter.stringify(generated.content, generated.data, {}));
    assert.ok(!(await (await anonymous.request.get(origin + '/blog/synthetic-0')).text()).includes(output.title));
    assert.equal((await anonymous.request.get(endpoint + '?id=synthetic-0')).status(), 401);

    for (const language of ['ko', 'en']) {
      await page.evaluate(value => localStorage.setItem('language', value), language);
      for (const width of [1440, 390]) {
        for (const scheme of ['light', 'dark']) {
          await page.setViewportSize({ width, height: 950 });
          await page.emulateMedia({ colorScheme: scheme });
          await page.reload();
          await page.getByRole('textbox', { name: language === 'ko' ? '검색' : 'Search', exact: true }).fill('합성 NAS');
          const label = language === 'ko' ? '번역 초안 검토' : 'Review translation draft';
          if (proof) await page.screenshot({ animations: 'disabled', path: path.join(proof, language + '-' + width + '-' + scheme + '-list.png') });
          await page.getByRole('button', { name: label, exact: true }).click();
          const dialog = page.getByRole('dialog');
          const table = dialog.getByRole('table');
          await table.waitFor();
          const header = table.getByRole('columnheader').first();
          assert.equal(await header.evaluate(el => getComputedStyle(el).borderBottomWidth), '1px');
          assert.equal(await header.evaluate(el => getComputedStyle(el).borderRightWidth), '1px');
          const chart = dialog.locator('[data-mermaid-state="rendered"] img');
          await chart.waitFor();
          await chart.evaluate(img => img.decode());
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (proof) {
            await page.screenshot({ animations: 'disabled', path: path.join(proof, language + '-' + width + '-' + scheme + '-review.png') });
            await table.scrollIntoViewIfNeeded();
            await page.screenshot({ animations: 'disabled', path: path.join(proof, language + '-' + width + '-' + scheme + '-preview.png') });
          }
          if (language === 'en' && width === 390 && scheme === 'dark') {
            await dialog.getByRole('textbox', { name: 'Translated title', exact: true }).fill('Reviewed NAS guide');
            const saved = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'POST');
            await dialog.getByRole('button', { name: 'Publish reviewed translation' }).click();
            assert.equal((await saved).status(), 200);
          } else await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
        }
      }
    }
    const firstAfterPublish = await anonymous.request.get(origin + '/blog/synthetic-0');
    assert.equal(firstAfterPublish.headers()['cache-control'], 'private, no-store');
    assert.ok((await firstAfterPublish.text()).includes('Reviewed NAS guide'));
    await publicPage.evaluate(() => localStorage.setItem('language', 'en'));
    await publicPage.reload();
    await publicPage.getByRole('heading', { name: 'Reviewed NAS guide' }).waitFor();
    await publicPage.locator('[data-mermaid-state="rendered"] img').waitFor();
    const published = JSON.parse(await publicPage.locator('#__NEXT_DATA__').textContent()).props.pageProps.post;
    assert.equal(published.title, '합성 NAS 배포 가이드');
    assert.equal(published.content.trim(), caption);
    assert.equal(published.translation.title, 'Reviewed NAS guide');
    assert.equal(published.translation.manual, true);
    const savedPost = matter(fs.readFileSync(existing, 'utf8'), {});
    assert.ok(savedPost.data.translationKey);
    fs.writeFileSync(existing, matter.stringify(savedPost.content, { ...savedPost.data, title: '바뀐 합성 NAS 가이드' }, {}));
    const legacyPath = path.join(runtime, 'content/posts/2026/10/23/synthetic-2.md');
    const legacy = matter(fs.readFileSync(legacyPath, 'utf8'), {});
    fs.writeFileSync(legacyPath, matter.stringify(legacy.content, { ...legacy.data, sourceLanguage: 'ko',
      translation: { ...output, language: 'en', manual: true } }, {}));
    for (const language of ['ko', 'en']) {
      await page.evaluate(value => localStorage.setItem('language', value), language);
      for (const width of [1440, 390]) {
        for (const scheme of ['light', 'dark']) {
          const korean = language === 'ko';
          await page.setViewportSize({ width, height: 950 });
          await page.emulateMedia({ colorScheme: scheme });
          await page.reload();
          await page.getByRole('combobox').first().click();
          await page.getByRole('option', { name: korean ? '게시 번역 점검 필요' : 'Published translations to check', exact: true }).click();
          await page.locator('#__next').getByText(korean ? '원문 바뀜' : 'Original changed since translation', { exact: true }).waitFor();
          await page.locator('#__next').getByText(korean ? '원문 기준 미기록' : 'Source not recorded', { exact: true }).waitFor();
          const edit = page.getByRole('link', { name: korean ? '글 편집에서 번역 고치기' : 'Fix in post editor' });
          assert.deepEqual((await edit.evaluateAll(links => links.map(link => link.getAttribute('href')))).sort(),
            ['/blog/edit/synthetic-0', '/blog/edit/synthetic-2']);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (proof) await page.screenshot({ animations: 'disabled', path: path.join(proof, language + '-' + width + '-' + scheme + '-check.png') });
        }
      }
    }
    assert.deepEqual(errors, []);
    await anonymous.close();
    await context.close();
    console.log('Translation admin browser: batch selection, private draft, bilingual review, chart, table borders, publish and original preservation passed.');
  } finally { await browser.close(); }
};
