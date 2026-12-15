/* Executes inside a disposable app container, never on production. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { encode } = require('/app/node_modules/next-auth/jwt');
const matter = require('/app/node_modules/gray-matter');
const base = 'http://127.0.0.1:65002';
const folder = '/app/content/posts/2026/12/15';
const guideId = 'argos-guide-check-08';
const englishId = 'argos-english-check-11';
const koId = 'argos-korean-check-10';

async function soon(check, seconds) {
  const until = Date.now() + seconds * 1000;
  do {
    try { const result = await check(); if (result) return result; } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
    }
    await new Promise(r => setTimeout(r, 900));
  } while (Date.now() < until);
  throw Error('Verification timed out');
}
async function publicPost(id) {
  const res = await fetch(base + '/blog/' + id, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  return JSON.parse((await res.text()).match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]+?)<\/script>/)[1])
    .props.pageProps.post;
}
function stored(id) {
  return matter(fs.readFileSync(path.join(folder, id + '.md'), 'utf8'), {});
}
const codeBlocks = s => (s.match(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm) ?? []);
async function main() {
  const stage = process.argv[2];
  if (stage === 'seed') {
    await soon(async () => (await fetch(base + '/', { signal: AbortSignal.timeout(5000) })).ok, 100);
    const raw = fs.readFileSync(0, 'utf8');
    const original = JSON.parse(raw.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]+?)<\/script>/)[1])
      .props.pageProps.post;
    assert.match(original.title, /시놀로지 NAS 배포 매뉴얼/);
    assert.equal(codeBlocks(original.content).filter(x => x.startsWith('```mermaid')).length, 3);
    const email = 'isolated-translator@example.test';
    const token = await encode({ secret: process.env.NEXTAUTH_SECRET, token: { email, name: 'Isolated test', sub: 'argos-test' } });
    for (const [id, sourceLanguage, title, content, excerpt] of [
      [koId, 'ko', '배포를 확인합니다', '컨테이너의 저장 경로를 확인하세요.', '테스트 요약'],
      [englishId, 'en', 'Verify the deployment', 'Check the container and its data directory.', 'Test summary'],
      [guideId, 'ko', original.title, original.content, original.excerpt],
    ]) {
      const res = await fetch(base + '/api/posts', { method: 'POST', headers: {
        Origin: base, Cookie: 'next-auth.session-token=' + token, 'Content-Type': 'application/json',
      }, body: JSON.stringify({ id, sourceLanguage, title, content, excerpt, tags: [], date: '2026-12-15' }), signal: AbortSignal.timeout(15000) });
      assert.equal(res.status, 201, 'An isolated post could not be published');
      assert.ok((await publicPost(id))?.content, 'The original must be visible before translation');
    }
    console.log('ORIGINALS_VISIBLE_WITHOUT_TRANSLATOR=3');
  } else if (stage === 'offline') {
    assert.equal(await fetch('http://translator:5000/translate', { signal: AbortSignal.timeout(3000) }).then(() => true, () => false), false);
    for (const id of [koId, englishId, guideId]) {
      const post = stored(id).data;
      assert.equal(post.translation, undefined);
      assert.equal(post.translationFailure, undefined, 'Unavailable service consumed a post retry');
    }
    console.log('TRANSLATOR_DOWN_JOBS_STILL_QUEUED=yes');
  } else if (stage === 'probe') {
    const start = Date.now();
    const expect = async (id, lang) => await soon(async () => {
      const tr = (await publicPost(id))?.translation;
      if (!tr) return null;
      assert.equal(tr.language, lang);
      assert.equal(tr.manual, false);
      assert.ok(tr.title.trim() && tr.content.trim());
      return tr;
    }, 420);
    const original = stored(guideId);
    const tr = await expect(guideId, 'en');
    const isMermaid = x => x.startsWith('```mermaid');
    assert.deepEqual(codeBlocks(tr.content).filter(x => !isMermaid(x)), codeBlocks(original.content).filter(x => !isMermaid(x)));
    const sourceCharts = codeBlocks(original.content).filter(isMermaid);
    const translatedCharts = codeBlocks(tr.content).filter(isMermaid);
    const shape = block => block.replace(/\[[^\]]+\]/g, '[label]');
    assert.equal(translatedCharts.length, 3);
    assert.deepEqual(translatedCharts.map(shape), sourceCharts.map(shape));
    assert.ok(translatedCharts.some((chart, index) => chart !== sourceCharts[index]), 'Expected localized Mermaid labels');
    assert.equal(tr.content.includes('/api/files/'), original.content.includes('/api/files/'));
    console.log('GUIDE_SOURCE_CHARS=' + original.content.trim().length + ' GUIDE_CODE_BLOCKS=' + codeBlocks(tr.content).length);
    console.log('GUIDE_SECONDS_INCLUDING_QUEUE_AND_ISR=' + ((Date.now() - start) / 1000).toFixed(1));
    await expect(koId, 'en');
    await expect(englishId, 'ko');
    console.log('APP_HTTP_KO_TO_EN=OK APP_HTTP_EN_TO_KO=OK');
    console.log('BLOG_ARGOS_PIPELINE=OK');
  } else throw Error('Unknown verification stage');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
