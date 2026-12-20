const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
require('./helpers/register-tsx.cjs');

const original = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-translation-'));
process.chdir(scratch);
const { getPostById, savePost, updatePost, deletePost, getPendingPostTranslation, finishPostTranslation, incrementViews, getTranslationReviews, getTranslationDraft, queueTranslationDraft, publishTranslationDraft, discardTranslationDraft, postEditRevision, updatePostTranslation } = require('../lib/posts.ts');
const { getPublicPostPage, toPublicPost } = require('../lib/public-posts.ts');
const { processPendingTranslation, translatePostText, TranslationUnavailable } = require('../lib/translation-worker.ts');
const { suggestPostLanguage } = require('../lib/translation-state.ts');

const make = (id, sourceLanguage) => ({ id, sourceLanguage, author: 'Writer', authorEmail: 'w@example.test', title: '제목',
  date: '2026-12-15', tags: ['NAS'], excerpt: '요약', content: '한글 본문' });
after(() => { process.chdir(original); fs.rmSync(scratch, { recursive: true, force: true }); });

test('language recommendation ignores a large fenced example and defaults when ambiguous', () => {
  assert.equal(suggestPostLanguage('나스 배포', '\x60\x60\x60sh\n'+ 'AppLongName '.repeat(100) +'\n\x60\x60\x60', 'en'), 'ko');
  assert.equal(suggestPostLanguage('Deploying a blog', 'Verify the container', 'ko'), 'en');
  assert.equal(suggestPostLanguage('42', '', 'ko'), 'ko');
});

test('both source languages queue once; no legacy backfill; search projects English title without duplicate post', async () => {
  assert.ok(savePost(make('legacy-0')).success);
  assert.equal(getPendingPostTranslation(), null);
  const dirs = [];
  for (const [id, locale] of [['new-1','ko'],['new-2','en']]) {
    assert.ok(savePost(make(id, locale)).success);
    assert.equal(getPostById(id).translation, undefined);
    assert.equal(await processPendingTranslation(async (source, fields) => {
      dirs.push(source);
      return fields.map((_, i) => source === 'ko' ? 'Translated field ' + i : '번역 필드 ' + i);
    }), 'translated');
    const post = getPostById(id);
    assert.equal(post.translation.language, locale === 'ko' ? 'en' : 'ko');
    assert.equal(post.translation.manual, false);
    assert.equal(post.authorEmail, 'w@example.test');
    assert.equal('authorEmail' in toPublicPost(post), false);
  }
  assert.deepEqual(dirs, ['ko', 'en']);
  const matches = getPublicPostPage({ q: 'translated field 0' }).posts;
  assert.deepEqual(matches.map(p => p.id), ['new-1']);
  assert.deepEqual(matches[0].localized, { language: 'en', title: 'Translated field 0', excerpt: 'Translated field 1' });
  assert.equal(await processPendingTranslation(() => assert.fail('already translated')), 'idle');
});

test('links, code and table syntax are preserved, while prose and recognized Mermaid labels translate', async () => {
  const cmd = '\x60docker compose up -d\x60';
  const mermaid = '\x60\x60\x60mermaid\nflowchart LR\nA[배포] -->|승인| B[확인]\n\x60\x60\x60';
  const content = '## 설정\n\n명령: ' + cmd + '\n\n[링크](https://example.test/a?q=b)\n\n| 이름 | 값 |\n|---|---|\n| 주소 | 그대로 |\n\n'+mermaid;
  const p = await translatePostText('ko', { title: '제목', excerpt: '요약', content }, async fields => {
    for (const f of fields) assert.doesNotMatch(f, /docker|flowchart|example\.test/);
    return fields.map(f => f === '배포' ? 'Deploy' : f === '확인' ? 'Verify' : f === '승인' ? 'Approve' : 'English [safe]');
  });
  assert.ok(p.content.includes(cmd));
  assert.ok(p.content.includes(mermaid.replace('배포', '"Deploy"').replace('확인', '"Verify"').replace('승인', 'Approve')));
  assert.ok(p.content.includes('(https://example.test/a?q=b)'));
  assert.match(p.content, /^## English/);
  assert.ok(p.content.includes('English \\[safe\\]'));
  assert.ok(p.content.includes('|---|---|'));
});

test('stale jobs cannot overwrite newer originals, manual public translations, or deleted posts', () => {
  const id = 'concurrent-3';
  const originalPost = make(id, 'ko');
  assert.ok(savePost(originalPost).success);
  const old = getPendingPostTranslation();
  assert.ok(updatePost(id, { ...originalPost, content: '새 원문' }).success);
  const product = { title: 'New translation', excerpt: '', content: 'New content' };
  assert.equal(finishPostTranslation(id, old.key, product), false);
  const job = getPendingPostTranslation();
  assert.ok(incrementViews(id).success);
  assert.ok(finishPostTranslation(id, job.key, product));
  assert.equal(getPostById(id).views, 1);
  assert.ok(updatePost(id, { ...originalPost, content: '직접 고친 번역과 원문', manualTranslation: product }).success);
  assert.ok(updatePost(id, { ...originalPost, content: '원문만 수정' }).success);
  assert.equal(getPostById(id).translation.manual, true);
  assert.equal(getPostById(id).translation.content, product.content);
  assert.equal(getPendingPostTranslation(), null);
  assert.ok(deletePost(id).success);
  assert.equal(finishPostTranslation(id, job.key, product), false);
});

test('bounded retries give up on one revision and resume on an edited source', () => {
  const id = 'retry-4';
  const post = make(id, 'ko');
  assert.ok(savePost(post).success);
  let now = Date.now();
  for (const backoff of [60_000, 120_000, 240_000]) {
    const pending = getPendingPostTranslation(now);
    assert.equal(pending.id, id);
    assert.ok(finishPostTranslation(id, pending.key, null, now));
    assert.equal(getPendingPostTranslation(now), null);
    now += backoff;
  }
  assert.equal(getPendingPostTranslation(now), null);
  assert.ok(updatePost(id, { ...post, title: '다시 번역' }).success);
  assert.equal(getPendingPostTranslation().id, id);
  deletePost(id);
});

test('translator startup failures leave the exact revision queued until service recovery', async () => {
  const id = 'transport-5';
  try {
    assert.ok(savePost(make(id, 'ko')).success);
    const revision = getPendingPostTranslation().key;
    for (let i = 0; i < 4; i++) {
      const result = await processPendingTranslation(async () => { throw new TranslationUnavailable(); });
      assert.equal(result, 'deferred');
      assert.equal(getPendingPostTranslation().key, revision);
    }
    assert.equal(await processPendingTranslation(async (_locale, items) => items.map(() => 'Recovered')), 'translated');
    assert.equal(getPostById(id).translation.title, 'Recovered');
  } finally {
    deletePost(id);
  }
});

test('admin draft stays private until an explicit publish and preserves the original and manual copy', async () => {
  const id = 'admin-review-6';
  const post = make(id);
  assert.ok(savePost(post).success);
  assert.ok(updatePost(id, { ...post, sourceLanguage: 'ko' }).success);
  assert.equal(getPendingPostTranslation(), null, 'editing a legacy post does not queue a public translation');
  assert.equal(getTranslationReviews().find(p => p.id === id).status, 'missing');
  assert.ok(queueTranslationDraft(id, 'ko'));
  const job = getPendingPostTranslation();
  assert.equal(job.id, id);
  assert.equal(queueTranslationDraft(id, 'en'), false, 'duplicate click cannot change the queued job');
  assert.ok(finishPostTranslation(id, job.key, { title: 'Private draft', excerpt: 'Draft', content: 'Private body' }));
  assert.equal(getTranslationReviews().find(p => p.id === id).status, 'ready');
  const draft = getTranslationDraft(id);
  assert.equal(draft.original.content.trim(), post.content);
  assert.equal(draft.text.title, 'Private draft');
  assert.equal(toPublicPost(getPostById(id)).translation, undefined);
  assert.equal(JSON.stringify(toPublicPost(getPostById(id))).includes('Private draft'), false);
  assert.equal(getPublicPostPage({ q: 'Private draft' }).posts.length, 0);
  const reviewed = { title: 'Reviewed title', excerpt: 'Reviewed summary', content: 'Reviewed body' };
  assert.equal(publishTranslationDraft(id, 'wrong-revision', reviewed), false);
  assert.ok(publishTranslationDraft(id, draft.token, reviewed));
  assert.equal(getPostById(id).content, draft.original.content);
  assert.equal(getPostById(id).authorEmail, post.authorEmail);
  assert.deepEqual(toPublicPost(getPostById(id)).translation, { ...reviewed, language: 'en', manual: true });
  assert.equal(getTranslationDraft(id), null);
  assert.equal(queueTranslationDraft(id, 'ko'), false);
});

test('stale private result is never published, and failed jobs can be requeued', () => {
  const id = 'admin-stale-7';
  const post = make(id);
  assert.ok(savePost(post).success);
  assert.ok(queueTranslationDraft(id, 'ko'));
  const old = getPendingPostTranslation();
  const text = { title: 'Old', excerpt: '', content: 'Old content' };
  assert.ok(finishPostTranslation(id, old.key, text));
  assert.ok(updatePost(id, { ...post, content: '다른 본문' }).success);
  assert.equal(getTranslationReviews().find(p => p.id === id).status, 'stale');
  assert.equal(getTranslationDraft(id), null);
  assert.equal(publishTranslationDraft(id, old.key, text), false);
  assert.ok(queueTranslationDraft(id, 'ko'));
  assert.equal(finishPostTranslation(id, old.key, text), false);
  let now = Date.now();
  for (const backoff of [60_000, 120_000, 240_000]) {
    const job = getPendingPostTranslation(now);
    assert.ok(finishPostTranslation(id, job.key, null, now));
    now += backoff + 1;
  }
  assert.equal(getTranslationReviews().find(p => p.id === id).status, 'failed');
  assert.ok(queueTranslationDraft(id, 'ko'));
  assert.equal(getPendingPostTranslation().id, id);
  assert.ok(deletePost(id).success);
});

test('simple sequence text translates, syntax-like model output and unsupported diagrams stay intact', async () => {
  const fence = String.fromCharCode(96).repeat(3);
  const diagram = [fence + 'mermaid', 'sequenceDiagram', '  participant A as 관리자', '  Note over A,B: 협업', '  A->>B: 요청 전달', '  B-->>A: 결과 확인', fence].join('\n');
  const other = [fence + 'mermaid', 'classDiagram', '  class A[운영]', fence].join('\n');
  const res = await translatePostText('ko', { title: '제목', excerpt: '', content: diagram + '\n\n' + other },
    async fields => fields.map(f => f === '요청 전달' ? 'Send request' : f === '결과 확인' ? 'x; destroy A' : f === '관리자' ? 'Administrator' : f === '협업' ? 'Collaboration' : f));
  assert.ok(res.content.includes('A->>B: Send request'));
  assert.ok(res.content.includes('participant A as Administrator'));
  assert.ok(res.content.includes('Note over A,B: Collaboration'));
  assert.ok(res.content.includes('B-->>A: 결과 확인'));
  assert.ok(res.content.includes(other));
});

test('discard permits a new language without the old draft escaping the review gate', () => {
  const id = 'admin-discard-8';
  assert.ok(savePost(make(id, 'ko')).success);
  assert.ok(queueTranslationDraft(id, 'ko'));
  const first = getPendingPostTranslation();
  assert.equal(discardTranslationDraft(id, 'not-this-draft'), false);
  assert.ok(discardTranslationDraft(id, first.key));
  assert.equal(getPendingPostTranslation(), null);
  assert.ok(queueTranslationDraft(id, 'en'));
  assert.equal(getPendingPostTranslation().locale, 'en');
  assert.notEqual(getPendingPostTranslation().key, first.key);
  deletePost(id);
});

test('bilingual initial publish skips the worker; translation-only edit preserves original and metadata', () => {
  const id = 'bilingual-initial-9';
  const post = { ...make(id, 'en'), title: 'Original English', excerpt: 'English note', content: 'English body' };
  const manual = { title: '한글 제목', excerpt: '요약', content: '한글 본문' };
  assert.ok(savePost({ ...post, manualTranslation: manual }).success);
  const before = getPostById(id);
  assert.equal(before.translation.language, 'ko');
  assert.equal(before.translation.manual, true);
  assert.equal(getPendingPostTranslation(), null);
  const token = postEditRevision(before);
  assert.ok(incrementViews(id).success);
  const saved = updatePostTranslation(id, post.authorEmail, token, 'en', { ...manual, title: '새 한국어 제목' });
  assert.ok(saved.success);
  assert.equal(saved.revision, postEditRevision(getPostById(id)));
  assert.equal(updatePostTranslation(id, post.authorEmail, token, 'en', manual).error, 'POST_CHANGED');
  const after = getPostById(id);
  for (const field of ['title', 'excerpt', 'content', 'date', 'tags', 'authorEmail']) assert.deepEqual(after[field], before[field]);
  assert.equal(after.views, 1);
  assert.equal(after.translation.title, '새 한국어 제목');
});

test('original-only editing keeps an existing machine version; stale writes cannot overwrite either side', () => {
  const id = 'bilingual-machine-10';
  const original = make(id, 'ko');
  assert.ok(savePost(original).success);
  const queued = getPendingPostTranslation();
  const translated = { title: 'Machine copy', excerpt: 'note', content: 'content' };
  assert.ok(finishPostTranslation(id, queued.key, translated));
  const current = getPostById(id);
  const token = postEditRevision(current);
  const edited = updatePost(id, { ...original, content: '한국어 원문 수정' }, { expected: token, preserveTranslation: true });
  assert.ok(edited.success);
  assert.deepEqual(getPostById(id).translation, current.translation);
  assert.equal(getPendingPostTranslation(), null, 'editing Korean must not retranslate English silently');
  assert.equal(updatePost(id, original, { expected: token, preserveTranslation: true }).error, 'POST_CHANGED');
  assert.equal(updatePostTranslation(id, original.authorEmail, edited.revision, 'en', translated).error, 'POST_CHANGED');
});


test('editor revision detects Markdown indentation changes without treating view increments as edits', () => {
  const id = 'indentation-revision-11';
  const original = { ...make(id, 'en'), content: 'example' };
  assert.ok(savePost(original).success);
  const prev = postEditRevision(getPostById(id));
  assert.ok(incrementViews(id).success);
  assert.equal(postEditRevision(getPostById(id)), prev);
  assert.ok(updatePost(id, { ...original, content: '    example' }, { expected: prev }).success);
  assert.equal(updatePost(id, { ...original, title: 'Stale title' }, { expected: prev }).error, 'POST_CHANGED');
  assert.match(getPostById(id).content, /^ {4}example/m);
});

test('published translations show when the original changed after they were saved', () => {
  const status = id => getTranslationReviews().find(p => p.id === id).status;
  const manual = { title: 'English title', excerpt: 'Note', content: 'English body' };
  const id = 'translation-source-12';
  const post = { ...make(id, 'ko'), excerpt: '' };
  assert.ok(savePost({ ...post, manualTranslation: manual }).success);
  assert.equal(status(id), 'published');
  const edited = updatePost(id, { ...post, content: '고친 한글 본문' }, { expected: postEditRevision(getPostById(id)), preserveTranslation: true });
  assert.ok(edited.success);
  assert.equal(status(id), 'outdated');
  assert.deepEqual(getPostById(id).translation, { ...manual, language: 'en', manual: true });
  assert.notEqual(getPendingPostTranslation()?.id, id, 'a manual translation is never replaced automatically');
  assert.equal(queueTranslationDraft(id, 'ko'), false, 'published translations stay out of batch drafts');
  assert.ok(updatePostTranslation(id, post.authorEmail, edited.revision, 'ko', { ...manual, content: 'Edited English body' }).success);
  assert.equal(status(id), 'published');
  assert.ok(updatePost(id, { ...post, content: '다시 고친 본문', manualTranslation: manual }, { expected: postEditRevision(getPostById(id)) }).success);
  assert.equal(status(id), 'published');

  const reviewed = 'translation-review-13';
  // An older date puts this draft ahead of jobs left by earlier tests.
  assert.ok(savePost({ ...make(reviewed), date: '2026-12-01' }).success);
  assert.ok(queueTranslationDraft(reviewed, 'ko'));
  const job = getPendingPostTranslation();
  assert.equal(job.id, reviewed);
  assert.ok(finishPostTranslation(reviewed, job.key, manual));
  assert.ok(publishTranslationDraft(reviewed, job.key, manual));
  assert.equal(status(reviewed), 'published');
  assert.ok(updatePost(reviewed, { ...make(reviewed, 'ko'), date: '2026-12-01', title: '바뀐 제목' }, { preserveTranslation: true }).success);
  assert.equal(status(reviewed), 'outdated');

  const legacy = 'translation-legacy-14';
  assert.ok(savePost({ ...make(legacy, 'ko'), manualTranslation: manual }).success);
  const find = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? find(path.join(dir, e.name)) : e.name === legacy + '.md' ? [path.join(dir, e.name)] : []);
  const [file] = find(scratch);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^translationKey: .*\n/m, ''));
  assert.equal(status(legacy), 'unverified', 'manual translations saved before the record cannot be compared');
  assert.ok(updatePostTranslation(legacy, 'w@example.test', postEditRevision(getPostById(legacy)), 'ko', manual).success);
  assert.equal(status(legacy), 'published');
  const indent = 'translation-indent-15';
  const plain = { ...make(indent, 'ko'), excerpt: 'Same summary', content: 'Example' };
  assert.ok(savePost({ ...plain, manualTranslation: manual }).success);
  assert.equal(status(indent), 'published');
  assert.ok(updatePost(indent, { ...plain, content: '    Example' }, { preserveTranslation: true }).success);
  assert.match(getPostById(indent).content, /^ {4}Example/m);
  assert.equal(status(indent), 'outdated', 'a paragraph turned into a code block needs translation review');
  for (const each of [id, reviewed, legacy, indent]) assert.ok(deletePost(each).success);
});

test('translation and view writes preserve Markdown beginning with repeated horizontal-rule blocks', () => {
  const id = 'translation-horizontal-rule-16';
  const original = { ...make(id, 'ko'), content: '---\na: b\n---\n---\nc: d\n---\n본문\n' };
  const text = { title: 'English title', excerpt: 'Note', content: 'English body' };
  assert.ok(savePost({ ...original, manualTranslation: text }).success);
  assert.equal(getPostById(id).content, original.content);
  assert.equal(getTranslationReviews().find(p => p.id === id).status, 'published');
  assert.ok(incrementViews(id).success);
  assert.equal(getPostById(id).content, original.content);
  assert.ok(updatePostTranslation(id, original.authorEmail, postEditRevision(getPostById(id)), 'ko', text).success);
  assert.equal(getPostById(id).content, original.content);
  assert.equal(getTranslationReviews().find(p => p.id === id).status, 'published');
  assert.ok(deletePost(id).success);
});
