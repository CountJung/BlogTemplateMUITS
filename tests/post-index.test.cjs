const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
require('./helpers/register-tsx.cjs');

const original = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-index-'));
process.chdir(scratch);
process.env.ADMIN_EMAILS = 'admin@example.test';
const { getAllPosts, getPostById, incrementViews, savePost, updatePost, deletePost, postEditRevision, getPendingPostTranslation, finishPostTranslation } = require('../lib/posts.ts');
const { getPublicPostPage } = require('../lib/public-posts.ts');
const folder = path.resolve('content/posts/2026/12/14');
const input = id => ({ id, date: '2026-12-14', title: 'Index', author: 'Writer', authorEmail: 'w@example.test',
  content: '본문 Needle', excerpt: 'excerptOnly', tags: ['Exact'] });

after(async () => {
  process.chdir(original);
  await fs.promises.rm(scratch, { recursive: true, force: true, maxRetries: 5 });
});

test('warm detail reuses the exact path but still reads the original', t => {
  assert.ok(savePost(input('post-1')).success);
  t.after(() => deletePost('post-1'));
  assert.equal(getPostById('post-1').title, 'Index');
  const dirs = t.mock.method(fs, 'readdirSync');
  const reads = t.mock.method(fs, 'readFileSync');
  assert.equal(getPostById('post-1').title, 'Index');
  assert.equal(reads.mock.calls.filter(c => String(c.arguments[0]).endsWith('.md')).length, 1);
  assert.equal(dirs.mock.callCount(), 0);
  assert.ok(incrementViews('post-1').success);
  dirs.mock.resetCalls();
  assert.equal(getPostById('post-1').views, 1);
  assert.equal(dirs.mock.callCount(), 1, 'only the affected directory is re-listed after the atomic replacement');
});

test('warm search reads no Markdown, preserves ordering, tags and per-request permissions', t => {
  for (const id of ['post-2', 'post-10']) assert.ok(savePost(input(id)).success);
  const query = { q: 'nEedLe', tag: 'Exact' };
  const page = getPublicPostPage(query, 'admin@example.test');
  assert.deepEqual(page.posts.map(p => p.id), ['post-10', 'post-2']);
  assert.equal(page.posts[0].canManage, true);

  const reads = t.mock.method(fs, 'readFileSync');
  for (const q of ['WRITER', '본문', 'inDeX', 'needle']) {
    const next = getPublicPostPage({ ...query, q });
    assert.equal(next.totalPosts, 2);
    assert.equal(next.posts[0].canManage, false);
    assert.deepEqual(next.allTags, ['Exact']);
  }
  assert.equal(getPublicPostPage({ q: 'excerptOnly' }).totalPosts, 0);
  assert.equal(getPublicPostPage({ ...query, tag: 'exact' }).totalPosts, 0);
  assert.equal(reads.mock.calls.filter(c => String(c.arguments[0]).endsWith('.md')).length, 0);
  page.posts[0].tags.push('client');
  assert.deepEqual(getPublicPostPage(query).allTags, ['Exact']);
});

test('re-read only the changed file; recover after direct edit, move, deletion and recreation', t => {
  const id = 'moved';
  assert.ok(savePost(input('unchanged')).success);
  assert.equal(getPostById(id), null);
  assert.ok(savePost(input(id)).success);
  const file = path.join(folder, id + '.md');
  const next = path.resolve('content/posts', id + '.md');
  getPublicPostPage({});
  const raw = fs.readFileSync(file, 'utf8');
  const reads = t.mock.method(fs, 'readFileSync');
  fs.writeFileSync(file, raw.replace('Needle', 'Direct').replace('w@example', 'z@example'));
  assert.equal(getPublicPostPage({ q: 'direct' }).totalPosts, 1);
  assert.deepEqual(reads.mock.calls.map(c => c.arguments[0]).filter(f => String(f).endsWith('.md')), [file]);
  assert.equal(updatePost(id, input(id)).success, false);
  assert.equal(deletePost(id, 'w@example.test').success, false);
  fs.renameSync(file, next);
  assert.equal(getPostById(id).authorEmail, 'z@example.test');
  fs.unlinkSync(next);
  assert.equal(getPostById(id), null);
  assert.equal(getPublicPostPage({ q: 'direct' }).totalPosts, 0);
  fs.writeFileSync(next, raw);
  assert.equal(getPostById(id).authorEmail, 'w@example.test');
  assert.ok(deletePost(id).success);
});
test('atomic writes, a cold process and deletion all see the same revisions', () => {
  const id = 'writes';
  const current = () => getPublicPostPage({ q: 'revised' }).posts[0];
  assert.ok(savePost(input(id)).success);
  assert.equal(current(), undefined);
  assert.ok(updatePost(id, { ...input(id), title: 'Revised' }).success);
  assert.equal(current().id, id);
  assert.ok(incrementViews(id).success);
  assert.equal(current().views, 1);
  const script = 'const { getPublicPostPage } = require(process.argv[1]);' +
    'process.stdout.write(JSON.stringify(getPublicPostPage({q:"revised"}).posts[0]));';
  const cold = execFileSync(process.execPath, ['-r', require.resolve('./helpers/register-tsx.cjs'), '-e',
    script, require.resolve('../lib/public-posts.ts')], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(cold), current());
  assert.ok(deletePost(id).success);
  assert.equal(current(), undefined);
  assert.equal(getPostById(id), null);
});

test('replacing a cached ancestor with a link cannot redirect reads or mutations', () => {
  const id = 'links';
  assert.ok(savePost(input(id)).success);
  assert.equal(getPostById(id).id, id);
  const moved = path.join(scratch, 'outside');
  fs.renameSync(folder, moved);
  fs.symlinkSync(moved, folder, 'junction');
  try {
    assert.equal(getPostById(id), null);
    assert.equal(getAllPosts().some(post => post.id === id), false);
    assert.equal(deletePost(id).success, false);
    assert.equal(savePost(input('escaped')).success, false);
    assert.equal(fs.existsSync(path.join(moved, 'escaped.md')), false);
  } finally {
    fs.unlinkSync(folder);
    fs.renameSync(moved, folder);
  }
});


test('a new duplicate in an existing directory invalidates warm reads without exposing either copy', () => {
  const id = 'ambiguous';
  const source = { ...input(id), sourceLanguage: 'ko', content: 'original synthetic body' };
  const duplicateDir = path.resolve('content/posts/2025/12/14');
  const duplicateFile = path.join(duplicateDir, id + '.md');
  const originalFile = path.join(folder, id + '.md');
  fs.mkdirSync(duplicateDir, { recursive: true });
  assert.ok(savePost(source).success);
  assert.equal(getPostById(id).content.trim(), source.content);
  const original = fs.readFileSync(originalFile, 'utf8');
  const existingJob = getPendingPostTranslation();
  assert.equal(existingJob.id, id);
  fs.writeFileSync(duplicateFile, original.replace(source.content, 'different synthetic body'));
  try {
    assert.equal(getPostById(id), null);
    assert.equal(getPublicPostPage({}).posts.some(post => post.id === id), false);
    assert.equal(getAllPosts({ includeAmbiguous: true }).filter(post => post.id === id).length, 2);
    assert.equal(updatePost(id, source).success, false);
    assert.equal(incrementViews(id).success, false);
    assert.equal(deletePost(id).success, false);
    assert.equal(finishPostTranslation(id, existingJob.key, { title: 'Test', excerpt: '', content: 'Test' }), false);
    assert.equal(savePost(source).error, 'Post already exists');
    assert.ok(savePost({ ...input('separate'), sourceLanguage: 'ko' }).success);
    assert.equal(getPendingPostTranslation().id, 'separate');
    const script = 'process.stdout.write(String(require(process.argv[1]).getPostById("ambiguous")));';
    assert.equal(execFileSync(process.execPath, ['-r', require.resolve('./helpers/register-tsx.cjs'), '-e',
      script, require.resolve('../lib/posts.ts')], { encoding: 'utf8' }), 'null');
    assert.equal(fs.readFileSync(originalFile, 'utf8'), original);
  } finally {
    fs.unlinkSync(duplicateFile);
    assert.equal(getPostById(id).content.trim(), source.content);
    assert.ok(deletePost(id).success);
    assert.ok(deletePost('separate').success);
  }
});

test('filename and Markdown body outrank front matter; edit revisions bind to the target ID', () => {
  const id = 'canonical-fixture';
  fs.writeFileSync(path.join(folder, id + '.md'),
    '---\nid: different-fixture\ntitle: Canonical fixture\ncontent: Ignored decoy\ndate: "2026-12-14"\n---\nCanonical markdown\n');
  try {
    const post = getPostById(id);
    assert.equal(post.id, id);
    assert.equal(post.content.trim(), 'Canonical markdown');
    assert.equal(getPostById('different-fixture'), null);
    assert.deepEqual(getPublicPostPage({ q: 'Canonical markdown' }).posts.map(p => p.id), [id]);
    assert.equal(getPublicPostPage({ q: 'Ignored decoy' }).totalPosts, 0);
    const wrongRevision = postEditRevision({ ...post, id: 'different-fixture' });
    assert.notEqual(wrongRevision, postEditRevision(post));
    assert.equal(updatePost(id, { ...input(id), authorEmail: post.authorEmail }, { expected: wrongRevision }).error, 'POST_CHANGED');
  } finally {
    assert.ok(deletePost(id).success);
  }
});
