// Optional Playwright client for the isolated server created by http-smoke.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const matter = require('gray-matter');
const { execFileSync } = require('node:child_process');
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

    const changeLanguage = p => p.getByRole('button', { name: /^(언어 변경|Change language)$/ });
    const languageOption = (p, choice) => p.getByRole('menuitemradio', {
      name: { ko: /^한국어$/, en: /^English$/, system: /^(시스템|System)( |$)/ }[choice],
    });
    const chooseLanguage = async (p, choice) => {
      await changeLanguage(p).click();
      await languageOption(p, choice).click();
    };
    for (const [locale, expected] of [['ko-KR', 'ko'], ['en-US', 'en'], ['ja-JP', 'en']]) {
      const first = await browser.newContext({ locale, serviceWorkers: 'block' });
      await first.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const visitor = await first.newPage();
      await visitor.goto(origin + '/blog');
      await visitor.waitForFunction(lang => document.documentElement.lang === lang, expected);
      assert.equal(await visitor.evaluate(() => localStorage.getItem('language')), null);
      await changeLanguage(visitor).press('Enter');
      const initialSystem = languageOption(visitor, 'system');
      assert.equal(await initialSystem.getAttribute('aria-checked'), 'true');
      await visitor.keyboard.press('Escape');
      await visitor.waitForFunction(() => document.activeElement?.getAttribute('aria-label') ===
        (document.documentElement.lang === 'ko' ? '언어 변경' : 'Change language'));
      const manual = expected === 'ko' ? 'en' : 'ko';
      await chooseLanguage(visitor, manual);
      await visitor.waitForFunction(lang => document.documentElement.lang === lang, manual);
      await visitor.reload();
      await changeLanguage(visitor).click();
      assert.equal(await languageOption(visitor, manual).getAttribute('aria-checked'), 'true');
      assert.ok((await languageOption(visitor, 'system').innerText()).trim().endsWith(expected === 'ko' ? '한국어' : 'English'));
      await languageOption(visitor, 'system').press('Enter');
      await visitor.waitForFunction(lang => document.documentElement.lang === lang, expected);
      assert.equal(await visitor.evaluate(() => localStorage.getItem('language')), 'system');
      await visitor.reload();
      await visitor.waitForFunction(lang => document.documentElement.lang === lang, expected);
      await visitor.evaluate(() => {
        Object.defineProperty(navigator, 'languages', { configurable: true, value: ['fr-FR', 'ko-KR'] });
        window.dispatchEvent(new Event('languagechange'));
      });
      await visitor.waitForFunction(() => document.documentElement.lang === 'en');
      await chooseLanguage(visitor, 'ko');
      await visitor.evaluate(() => window.dispatchEvent(new Event('languagechange')));
      assert.equal(await visitor.locator('html').getAttribute('lang'), 'ko');
      await first.close();
    }
    const languageProof = process.env.BLOG_LANGUAGE_PROOF_DIR;
    if (languageProof) {
      fs.mkdirSync(languageProof, { recursive: true });
      for (const lang of ['ko', 'en']) for (const theme of ['light', 'dark']) for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(origin + '/blog');
        await page.evaluate(({lang,theme}) => {
          localStorage.setItem('language', lang);
          localStorage.setItem('theme-mode', theme);
        }, {lang,theme});
        await page.reload();
        await page.waitForFunction(lang => document.documentElement.lang === lang, lang);
        const themeButton = page.locator('#theme-button');
        const langBounds = await changeLanguage(page).boundingBox(), themeBounds = await themeButton.boundingBox();
        assert.ok(langBounds.x < themeBounds.x);
        assert.equal(Math.round(langBounds.height), Math.round(themeBounds.height));
        await changeLanguage(page).click();
        const menu = page.getByRole('menu', { name: /^(언어 변경|Change language)$/ });
        await menu.waitFor();
        const rect = await menu.boundingBox();
        assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1);
        await page.screenshot({ path: path.join(languageProof, [lang,theme,width].join('-')+'.png'), animations: 'disabled' });
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.evaluate(() => { localStorage.removeItem('language'); localStorage.removeItem('theme-mode'); });
    }
    const url = origin + '/blog/synthetic-0';
    const title = 'Browser edited post';
    const caption = 'Browser Markdown roundtrip';
    const diagram = ['```Mermaid', 'flowchart LR', '  A[준비] --> B[검증]', '```'].join('\n');
    const invalid = ['```mermaid', 'flowchart LR', 'A[', '```'].join('\n');
    const blocked = ['```mermaid', 'flowchart LR', '%%{init: {"securityLevel": "loose"}}%%', 'A --> B', '```'].join('\n');
    const body = '**' + caption + '**\n\n![Local fixture](/optimizer-fixture.png)\n\n' + [diagram, invalid, blocked].join('\n\n');
    const expectDiagram = async () => {
      const diagram = page.getByRole('img', { name: /^Mermaid (diagram|도식)$/ });
      await diagram.waitFor();
      await diagram.evaluate(img => img.decode());
      assert.ok(await diagram.evaluate(img => img.naturalWidth > 1 && img.getBoundingClientRect().width <= img.parentElement.clientWidth));
    };
    await page.goto(origin + '/blog/create');
    await page.getByRole('textbox', { name: /^(내용|Content)/ }).fill(body);
    await page.getByRole('button', { name: /^(미리보기|Preview)$/ }).click();
    await expectDiagram();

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
    await page.waitForURL(origin + '/blog/edit/synthetic-0?lang=ko');
    await page.getByRole('tab', { name: 'English', exact: true }).click();
    await field.fill(title);
    await page.getByRole('textbox', { name: /^(내용|Content)/ }).fill(body);
    await page.getByRole('button', { name: /^(미리보기|Preview)$/ }).click();
    await expectDiagram();
    const [upload] = await Promise.all([
      response('/api/upload', 'POST'),
      page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer }),
    ]);
    assert.equal(upload.status(), 200);
    await page.getByText(name, { exact: true }).waitFor();
    const [edit] = await Promise.all([
      response('/api/posts/synthetic-0', 'PUT'),
      page.getByRole('button', { name: /^(영문만 저장|Save English only)$/ }).press('Enter'),
    ]);
    assert.equal(edit.status(), 200);
    const post = matter(fs.readFileSync(path.join(runtime, 'content/posts/2026/10/23/synthetic-0.md'), 'utf8'));
    assert.equal(post.data.title, title);
    assert.equal(post.content.trim(), body);
    assert.equal(post.data.attachments[0].originalName, name);
    await page.waitForURL(url);

    // The first response after the ISR interval may still be stale.
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await page.getByText(caption, { exact: true }).waitFor();
    const image = page.getByRole('img', { name: 'Local fixture' });
    await image.waitFor();
    await image.evaluate(node => node.decode());
    assert.equal(await image.evaluate(node => node.naturalWidth), 1);
    await expectDiagram();
    for (const fallback of ['A[', '%%{init:']) {
      await page.locator('[data-mermaid-state=fallback]').filter({ hasText: fallback }).waitFor();
    }
    const proof = process.env.BLOG_MERMAID_PROOF_DIR;
    if (proof) {
      fs.mkdirSync(proof, { recursive: true });
      for (const locale of ['ko','en']) for (const theme of ['light','dark']) {
        await page.evaluate(([l,t]) => { localStorage.setItem('language', l); localStorage.setItem('theme-mode', t); }, [locale,theme]);
        await page.reload();
        for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
          await page.setViewportSize(viewport);
          await expectDiagram();
          await page.locator('figure[data-mermaid-state=rendered]').scrollIntoViewIfNeeded();
          await page.screenshot({ animations: 'disabled', path: path.join(proof, [locale,theme,viewport.width].join('-')+'.png') });
          const fallback = page.locator('[data-mermaid-state=fallback]').filter({ hasText: 'A[' }).first();
          await fallback.scrollIntoViewIfNeeded();
          await fallback.getByText(locale === 'ko' ? 'Mermaid 도식을 표시할 수 없어 원문 코드를 보여줍니다.' : 'This Mermaid diagram could not be rendered. The original code is shown below.', { exact: true }).waitFor();
          await page.screenshot({ animations: 'disabled', path: path.join(proof, [locale,theme,viewport.width,'fallback'].join('-')+'.png') });
        }
      }
      await page.setViewportSize({width:1280,height:900});
    }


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
    await page.evaluate(() => { localStorage.setItem('language', 'ko'); localStorage.setItem('theme-mode', 'light'); });
    await page.goto(origin + '/blog/create');
    const localeSelector = page.getByRole('tab', { name: '한국어', exact: true });
    await localeSelector.waitFor();
    await localeSelector.press('Enter');
    const makeTranslation = async (source, title, text, targetTitle, targetBody) => {
      const id = 'browser-translation-' + source;
      const saved = await page.request.post(origin + '/api/posts', {
        headers: { Origin: origin },
        data: { id, title, content: text, excerpt: '', sourceLanguage: source, date: '2026-12-15', tags: [] },
      });
      assert.equal(saved.status(), 201);
      const postUrl = origin + '/blog/' + id;
      await page.goto(postUrl);
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      execFileSync(process.execPath, ['-r', require.resolve('./helpers/register-tsx.cjs'), '-e',
        'const assert=require("node:assert/strict"); const {processPendingTranslation}=require(process.argv[1]);' +
        'processPendingTranslation(async (locale, field)=>{assert.equal(locale,process.argv[2]);return field.map((text,i)=>!text?"":i===0?process.argv[3]:process.argv[4]);})' +
        '.then(value=>assert.equal(value,"translated")).catch(error=>{console.error(error);process.exitCode=1;});',
        require.resolve('../lib/translation-worker.ts'), source, targetTitle, targetBody], { cwd: runtime });
      const target = source === 'ko' ? 'en' : 'ko';
      const setLang = l => page.evaluate(value => localStorage.setItem('language', value), l);
      await setLang(target);
      const until = Date.now() + 25000;
      const expected = page.getByRole('heading', { name: targetTitle, exact: true });
      while (!(await expected.isVisible()) && Date.now() < until) {
        await page.waitForTimeout(1200);
        await page.reload();
      }
      assert.ok(await expected.isVisible(), 'Stored translation should replace the title in the matching locale');
      await page.getByText(targetBody, { exact: true }).waitFor();
      await page.getByText(/^(기계 번역|Machine translation)$/).waitFor();
      const proof = process.env.BLOG_TRANSLATION_PROOF_DIR;
      if (proof) {
        fs.mkdirSync(proof, { recursive: true });
        for (const theme of ['light', 'dark']) {
          await page.evaluate(mode => localStorage.setItem('theme-mode', mode), theme);
          await page.reload();
          const bg = theme === 'dark' ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)';
          await page.waitForFunction(value => getComputedStyle(document.body).backgroundColor === value, bg);
          for (const width of [390,1440]) {
            await page.setViewportSize({ width, height: 900 });
            await expected.waitFor();
            assert.ok(await expected.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
            await page.screenshot({ path: path.join(proof, [target,theme,width].join('-')+'.png') });
          }
        }
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      await chooseLanguage(page, source);
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      await setLang('ko');
      if (source === 'ko') {
        await page.getByRole('link', { name: '수정', exact: true }).click();
        await page.getByRole('tab', { name: 'English', exact: true }).click();
        await page.getByRole('tabpanel').getByRole('textbox', { name: /^(제목|Title)/ }).fill('Human corrected title');
        if (proof) {
          await page.setViewportSize({ width: 390, height: 900 });
          await page.getByRole('tabpanel').getByRole('textbox', { name: /^(제목|Title)/ }).scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(proof, 'manual-editor-390.png') });
          await page.setViewportSize({ width: 1280, height: 900 });
        }
        const [edited] = await Promise.all([
          response('/api/posts/' + id, 'PATCH'),
          page.getByRole('button', { name: '영문만 저장', exact: true }).click(),
        ]);
        assert.equal(edited.status(), 200);
        await page.waitForURL(postUrl, { waitUntil: 'load' });
        const record = matter(fs.readFileSync(path.join(runtime, 'content/posts/2026/12/15/' + id + '.md'), 'utf8'));
        assert.equal(record.data.translation.title, 'Human corrected title');
        assert.equal(record.data.translation.manual, true);
        assert.equal(record.content.trim(), text);
      }
    };
    await makeTranslation('ko', '한글 번역 테스트', '원본 한국어 본문', 'English translation proof', 'English translated body');
    await makeTranslation('en', 'English source proof', 'Original English body', '영문 번역 확인', '한글로 번역된 본문');

    assert.deepEqual(errors, []);
    console.log('Browser smoke passed:', browser.version(), 'edit, upload, comment, download, no page or console errors');
  } finally {
    await browser.close();
  }
};
