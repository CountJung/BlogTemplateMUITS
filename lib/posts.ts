import fs from 'fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'path';
import matter from 'gray-matter';
import { atomicWriteText, withStoreLock } from './storage';
import { isValidPostId, validatePostInput } from './validation';
import { BlogPost, PostFormData, PostSaveResult, PostLanguage, PostTranslationText, ReviewStatus, TranslationReviewRow } from '../types/blog';
import { isPostLanguage, oppositeLanguage, publishedTranslation, suggestPostLanguage, validTranslationText } from './translation-state';

const postsDirectory = path.join(process.cwd(), 'content', 'posts');

// 날짜 기반 폴더 경로 생성 (YYYY/MM/DD)
function getDateBasedPath(date: string): string {
  const [year, month, day] = date.split('-');
  return path.join(postsDirectory, year, month, day);
}

type PostFile = { fullPath: string; signature: string };
type Draft = { token: string; key: string; source: PostLanguage; text?: PostTranslationText };
type TranslationFields = { translationReviewOnly?: true; translationDraft?: Draft; translationKey?: string; translationFailure?: { key: string; attempts: number; retryAt: number } };
type StoredPost = BlogPost & TranslationFields;
type PostMeta = Omit<BlogPost, 'content' | 'attachments' | 'translation'>;
type SearchEntry = PostMeta & {
  terms: string[];
  localized?: { title: string; excerpt: string; language: 'en' | 'ko' };
  translateAfter?: number;
  review: TranslationReviewRow;
};
function revision(post: Pick<BlogPost, 'sourceLanguage' | 'title' | 'excerpt' | 'content'>, exactBody = false): string {
  return createHash('sha256').update(JSON.stringify([post.sourceLanguage, post.title, post.excerpt, exactBody ? post.content : post.content.trim()])).digest('hex');
}
export function postEditRevision(post: BlogPost): string {
  return createHash('sha256').update(JSON.stringify([
    post.id, post.sourceLanguage, post.title, post.excerpt, post.content, publishedTranslation(post) ?? null,
    post.tags, post.attachments ?? [], post.authorEmail ?? null,
  ])).digest('hex');
}

function reviewedTranslation(text: PostTranslationText, source: PostLanguage) {
  return { title: text.title, excerpt: text.excerpt, content: text.content,
    language: oppositeLanguage(source), manual: true };
}

const maxMachineLength = 40_000;

function reviewStatus(post: StoredPost): ReviewStatus {
  const tr = publishedTranslation(post);
  if (tr) {
    // A published translation records the original revision it was written from.
    // Manual translations saved before that record existed cannot be compared.
    if (post.translationKey) return post.translationKey === revision(post, tr.manual === true) ? 'published' : 'outdated';
    return tr.manual ? 'unverified' : 'published';
  }
  if (post.content.length > maxMachineLength) return 'limit';
  const draft = post.translationDraft;
  if (!draft) return 'missing';
  if (draft.key !== revision(post)) return 'stale';
  if (validTranslationText(draft.text)) return 'ready';
  if (post.translationFailure?.key === draft.token && post.translationFailure.attempts >= 3) return 'failed';
  return 'pending';
}

function nextTranslation(post: StoredPost): number | undefined {
  if (post.content.length > maxMachineLength) return;
  const tr = publishedTranslation(post);
  const draft = post.translationDraft;
  let key: string;
  if (draft) {
    if (tr || reviewStatus(post) !== 'pending') return;
    key = draft.token;
  } else {
    if (post.translationReviewOnly || !isPostLanguage(post.sourceLanguage)) return;
    key = revision(post);
    if (tr && (tr.manual || post.translationKey === key)) return;
  }
  if (post.translationFailure?.key === key) {
    if (post.translationFailure.attempts >= 3) return;
    return post.translationFailure.retryAt;
  }
  return 0;
}

// Duplicate basenames have no canonical target. Retain their keys to reject creation as well.
let paths = new Map<string, string | null>();
let directories = new Map<string, { signature: string; entries: fs.Dirent[] }>();
let searchIndex = new Map<string, { signature: string; entry: SearchEntry }>();

function inspect(file: string) {
  return fs.lstatSync(/* turbopackIgnore: true */ file, { bigint: true, throwIfNoEntry: false });
}

function signature(stat: fs.BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

// Check ancestors from the top down, before following any cached or new path.
function safeDirectory(dir: string, allowMissing = false): boolean {
  let current = process.cwd();
  for (const part of path.relative(current, dir).split(path.sep)) {
    current = path.join(/* turbopackIgnore: true */ current, part);
    const stat = inspect(current);
    if (!stat) return allowMissing;
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
  }
  return true;
}

function scanPosts(collectSignatures = true): PostFile[] {
  const files: PostFile[] = [];
  const next = new Map<string, string | null>();
  const scanned = new Map<string, { signature: string; entries: fs.Dirent[] }>();
  function visit(dir: string) {
    const stat = inspect(dir);
    if (!stat?.isDirectory()) return;
    const stamp = signature(stat);
    const cached = directories.get(dir);
    const snapshot = cached?.signature === stamp ? cached : {
      signature: stamp,
      entries: fs.readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true }),
    };
    scanned.set(dir, snapshot);
    for (const entry of snapshot.entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        const file = collectSignatures ? inspect(fullPath) : null;
        if (collectSignatures && !file?.isFile()) continue;
        const id = entry.name.slice(0, -3);
        next.set(id, next.has(id) ? null : fullPath);
        if (file) files.push({ fullPath, signature: signature(file) });
      }
    }
  }
  if (safeDirectory(postsDirectory)) visit(postsDirectory);
  paths = next;
  directories = scanned;
  return files;
}

function findPostPath(id: string): string | null {
  if (!isValidPostId(id)) return null;
  // Check directory membership, not only the cached target. Re-list changed directories
  // without reading every Markdown file after a view-count or translation write.
  let refresh = !safeDirectory(postsDirectory) || !directories.size;
  if (!refresh) for (const [dir, previous] of directories) {
    const stat = inspect(dir);
    if (!stat?.isDirectory() || signature(stat) !== previous.signature) { refresh = true; break; }
  }
  const cached = paths.get(id);
  if (refresh || (cached && !inspect(cached)?.isFile())) scanPosts(false);
  return paths.get(id) ?? null;
}

function readPost(fullPath: string, fallbackDate = new Date().toISOString().slice(0, 10)): StoredPost {
  return parsePost(fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8'), path.basename(fullPath, '.md'), fallbackDate);
}

function parsePost(raw: string, id: string, fallbackDate = new Date().toISOString().slice(0, 10)): StoredPost {
  // Disable gray-matter's global cache of mutable front matter and old revisions.
  const { data, content } = matter(raw, {});
  return {
    title: data.title || '',
    author: data.author || 'Unknown',
    date: data.date || fallbackDate,
    tags: data.tags || [],
    views: data.views || 0,
    excerpt: data.excerpt || content.substring(0, 200) + '...',
    ...data,
    id,
    content,
  };
}

// Record the original revision a reviewed translation matches, as the stored file will read it back.
function withTranslationSource(raw: string, id: string): string {
  const { data, content } = matter(raw, {});
  return matter.stringify({ content }, { ...data, translationKey: revision(parsePost(raw, id), true) }, {});
}

function newestFirst(a: PostMeta, b: PostMeta): number {
  const timestamp = (id: string) => parseInt(id.slice(id.lastIndexOf('-') + 1)) || 0;
  return b.date.localeCompare(a.date) || timestamp(b.id) - timestamp(a.id);
}

function isUniquePostFile(file: PostFile): boolean {
  return paths.get(path.basename(file.fullPath, '.md')) === file.fullPath;
}

export function getAllPosts({ includeAmbiguous = false } = {}): BlogPost[] {
  const files = scanPosts();
  return (includeAmbiguous ? files : files.filter(isUniquePostFile)).map(file => readPost(file.fullPath)).sort(newestFirst);
}

// Process-local only. Never store a session, effective permissions or attachments here.
export function getPostSearchEntries(): SearchEntry[] {
  const next = new Map<string, { signature: string; entry: SearchEntry }>();
  const today = new Date().toISOString().slice(0, 10);
  const entries = scanPosts().filter(isUniquePostFile).map(({ fullPath, signature }) => {
    let item = searchIndex.get(fullPath);
    if (item?.signature !== signature) {
      const post = readPost(fullPath, '');
      const { id, title, author, authorEmail, date, tags, views, excerpt, content, sourceLanguage } = post;
      const tr = publishedTranslation(post);
      const terms = [title, author, content, tr?.title, tr?.content].filter(Boolean).map(value => String(value).toLocaleLowerCase());
      const localized = tr && { title: tr.title, excerpt: tr.excerpt, language: tr.language };
      item = { signature, entry: { id, title, author, authorEmail, date, tags, views, excerpt, sourceLanguage, localized, terms, translateAfter: nextTranslation(post),
        review: { id, title, date, source: post.translationDraft?.source ?? sourceLanguage ?? suggestPostLanguage(title, content, 'ko'), status: reviewStatus(post) } } };
    }
    next.set(fullPath, item);
    const { entry } = item;
    return { ...entry, date: entry.date || today, tags: [...entry.tags], terms: [...entry.terms], localized: entry.localized && { ...entry.localized } };
  });
  searchIndex = next;
  return entries.sort(newestFirst);
}

// Always re-read the source for details and ownership checks.
export function getPostById(id: string): BlogPost | null {
  try {
    const fullPath = findPostPath(id);
    return fullPath ? readPost(fullPath) : null;
  } catch (error) {
    console.error('Error reading post:', error);
    return null;
  }
}

function writePost(fullPath: string, contents: string) {
  atomicWriteText(fullPath, contents);
  searchIndex.delete(fullPath);
}

// 조회수 증가
export function incrementViews(id: string): PostSaveResult {
  try {
    return withStoreLock(() => {
      const fullPath = findPostPath(id);
      if (!fullPath) {
        return { success: false, error: 'Post file not found' };
      }

      const fileContents = fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8');
      const matterResult = matter(fileContents, {});

      // 조회수 증가
      const newViews = (matterResult.data.views || 0) + 1;
      matterResult.data.views = newViews;

      // 파일 저장
      const fileContent = matter.stringify({ content: matterResult.content }, matterResult.data, {});
      writePost(fullPath, fileContent);

      return { success: true, id };
    });
  } catch (error) {
    console.error('Error incrementing views:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

// 게시글 검색
export function searchPosts(query: string): BlogPost[] {
  const allPosts = getAllPosts();
  
  if (!query) {
    return allPosts;
  }

  const searchQuery = query.toLowerCase();
  
  return allPosts.filter(post => {
    const title = post.title?.toLowerCase() || '';
    const excerpt = post.excerpt?.toLowerCase() || '';
    const tags = post.tags?.join(' ').toLowerCase() || '';
    const content = post.content?.toLowerCase() || '';
    
    return title.includes(searchQuery) || 
           excerpt.includes(searchQuery) || 
           tags.includes(searchQuery) ||
           content.includes(searchQuery);
  });
}

// 태그별 게시글 필터링
export function getPostsByTag(tag: string): BlogPost[] {
  const allPosts = getAllPosts();
  
  if (!tag) {
    return allPosts;
  }
  
  return allPosts.filter(post => 
    post.tags && post.tags.includes(tag)
  );
}

// 게시글 저장 (새 게시글 작성) - 날짜 기반 폴더 구조
export function savePost(postData: PostFormData): PostSaveResult {
  try {
    return withStoreLock(() => {
      const invalid = validatePostInput(postData);
      if (invalid) return { success: false, error: invalid };
      const { id, content, date, manualTranslation, sourceLanguage, ...frontmatter } = postData;
      if (manualTranslation && !sourceLanguage) return { success: false, error: 'Select the source language first' };
      findPostPath(id); // Refresh membership before checking unique or ambiguous IDs.
      if (paths.has(id)) return { success: false, error: 'Post already exists' };
    
      // 날짜가 없으면 현재 날짜 사용
      const postDate = date || new Date().toISOString().split('T')[0];
    
      // 날짜 기반 폴더 경로 생성 (YYYY/MM/DD)
      const datePath = getDateBasedPath(postDate);
    
      if (!safeDirectory(datePath, true)) return { success: false, error: 'Unsafe post directory' };
      const fullPath = path.join(datePath, `${id}.md`);
      if (inspect(fullPath)) return { success: false, error: 'Post already exists' };
    
      // Front matter와 content를 결합 (date 포함)
      const fileContent = matter.stringify({ content }, { ...frontmatter, date: postDate,
      ...(sourceLanguage ? { sourceLanguage } : {}),
      ...(manualTranslation && sourceLanguage ? { translation: reviewedTranslation(manualTranslation, sourceLanguage) } : {}),
    }, {});
    
      writePost(fullPath, manualTranslation ? withTranslationSource(fileContent, id) : fileContent);
    
      return { success: true, id };
    });
  } catch (error) {
    console.error('Error saving post:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

// 게시글 수정
export function updatePost(id: string, postData: PostFormData, options: { expected?: string; preserveTranslation?: boolean } = {}): PostSaveResult {
  try {
    return withStoreLock(() => {
      const invalid = validatePostInput({ ...postData, id });
      if (invalid) return { success: false, error: invalid };
      const fullPath = findPostPath(id);
    
      // 기존 게시글이 존재하는지 확인
      if (!fullPath || !fs.existsSync(/* turbopackIgnore: true */ fullPath)) {
        return { success: false, error: 'Post not found' };
      }

      const current = readPost(fullPath);
      if (options.expected !== undefined && postEditRevision(current) !== options.expected) return { success: false, error: 'POST_CHANGED' };
      if (current.authorEmail !== postData.authorEmail) return { success: false, error: 'Post owner changed' };
      const { content, manualTranslation, sourceLanguage: selectedLanguage, ...frontmatter } = postData;
      const sourceLanguage = selectedLanguage ?? current.sourceLanguage;
      const tr = publishedTranslation(current);
      if (tr?.manual && sourceLanguage !== current.sourceLanguage) return { success: false, error: 'Cannot change the source language of a manually translated post' };
      if (manualTranslation && !isPostLanguage(sourceLanguage)) return { success: false, error: 'Select the source language first' };
      const sameLanguage = sourceLanguage === current.sourceLanguage;
      const retain = options.preserveTranslation && sameLanguage && tr;
      // Original-only editor must not invalidate or silently replace the other published language.
      const protectMachine = Boolean(retain && !tr.manual);
      const sameRevision = revision({ ...postData, sourceLanguage }) === revision(current);
      const fileContent = matter.stringify({ content }, {
        ...frontmatter, id, author: current.author, ...(current.authorEmail ? { authorEmail: current.authorEmail } : {}),
        date: current.date, views: current.views,
        ...(sourceLanguage ? { sourceLanguage } : {}),
        ...(manualTranslation && sourceLanguage ? { translation: reviewedTranslation(manualTranslation, sourceLanguage) } :
          sameLanguage && tr && (tr.manual || sameRevision || retain) ? { translation: tr, ...(current.translationKey ? { translationKey: current.translationKey } : {}) } : {}),
        ...((current.translationReviewOnly || !current.sourceLanguage || protectMachine) && !manualTranslation ? { translationReviewOnly: true } : {}),
        ...(current.translationDraft && !manualTranslation ? { translationDraft: current.translationDraft } : {}),
        ...(sameRevision && current.translationFailure && !manualTranslation ? { translationFailure: current.translationFailure } : {}),
      }, {});

      writePost(fullPath, manualTranslation ? withTranslationSource(fileContent, id) : fileContent);
      return { success: true, id, revision: postEditRevision(readPost(fullPath)) };
    });
  } catch (error) {
    console.error('Error updating post:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

export function updatePostTranslation(id: string, expectedOwner: string | undefined, expected: string,
  source: PostLanguage, text: PostTranslationText): PostSaveResult {
  return withStoreLock(() => {
    const fullPath = findPostPath(id);
    if (!fullPath || !validTranslationText(text) || !isPostLanguage(source)) return { success: false, error: 'INVALID_TRANSLATION' };
    const post = readPost(fullPath);
    if (post.authorEmail !== expectedOwner || postEditRevision(post) !== expected ||
      (isPostLanguage(post.sourceLanguage) && post.sourceLanguage !== source)) return { success: false, error: 'POST_CHANGED' };
    const { data, content } = matter(fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8'), {});
    data.sourceLanguage = source;
    data.translation = reviewedTranslation(text, source);
    delete data.translationDraft;
    delete data.translationFailure;
    delete data.translationKey;
    writePost(fullPath, withTranslationSource(matter.stringify({ content }, data, {}), id));
    return { success: true, id, revision: postEditRevision(readPost(fullPath)) };
  });
}

export function getPendingPostTranslation(now = Date.now()) {
  for (const candidate of getPostSearchEntries().reverse()) {
    if (candidate.translateAfter === undefined || candidate.translateAfter > now) continue;
    const fullPath = findPostPath(candidate.id);
    if (!fullPath) continue;
    const post = readPost(fullPath);
    const next = nextTranslation(post);
    const locale = post.translationDraft?.source ?? post.sourceLanguage;
    if (!isPostLanguage(locale) || next === undefined || next > now) continue;
    return { id: candidate.id, key: post.translationDraft?.token ?? revision(post), locale, title: post.title, excerpt: post.excerpt, content: post.content };
  }
  return null;
}

export function postTranslationStatus(id: string): 'review' | 'pending' | 'failed' | 'disabled' | 'limit' | null {
  const fullPath = findPostPath(id);
  if (!fullPath) return null;
  const post = readPost(fullPath);
  if (publishedTranslation(post)) return null;
  if (post.translationDraft || post.translationReviewOnly || !isPostLanguage(post.sourceLanguage)) return 'review';
  if (process.env.BLOG_LOCAL_TRANSLATION !== '1') return 'disabled';
  if (post.content.length > 40000) return 'limit';
  return nextTranslation(post) === undefined ? 'failed' : 'pending';
}

// Use the existing store lock so translation can never race an author edit, deletion or view write.
export function finishPostTranslation(id: string, key: string, result: PostTranslationText | null, now = Date.now()) {
  return withStoreLock(() => {
    const fullPath = findPostPath(id);
    if (!fullPath) return false;
    const post = readPost(fullPath);
    const draft = post.translationDraft;
    const locale = draft?.source ?? post.sourceLanguage;
    if (!isPostLanguage(locale) || (draft?.token ?? revision(post)) !== key || nextTranslation(post) === undefined) return false;
    const { data, content } = matter(fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8'), {});
    if (result && validTranslationText(result)) {
      if (draft) data.translationDraft = { ...draft, text: result };
      else {
        data.translation = { ...result, language: oppositeLanguage(locale), manual: false };
        data.translationKey = key;
      }
      delete data.translationFailure;
    } else {
      const attempts = (post.translationFailure?.key === key ? post.translationFailure.attempts : 0) + 1;
      data.translationFailure = { key, attempts, retryAt: now + 60_000 * 2 ** (attempts - 1) };
    }
    writePost(fullPath, matter.stringify({ content }, data, {}));
    return true;
  });
}

export function getTranslationReviews() {
  return getPostSearchEntries().map(({ review, date }) => ({ ...review, date }));
}

export function getTranslationDraft(id: string) {
  const fullPath = findPostPath(id);
  if (!fullPath) return null;
  const post = readPost(fullPath);
  const draft = post.translationDraft;
  if (reviewStatus(post) !== 'ready' || !draft?.text) return null;
  return { token: draft.token, source: draft.source, text: draft.text,
    original: { title: post.title, excerpt: post.excerpt, content: post.content } };
}

export function queueTranslationDraft(id: string, source: PostLanguage): boolean {
  if (!isPostLanguage(source)) return false;
  return withStoreLock(() => {
    const fullPath = findPostPath(id);
    if (!fullPath) return false;
    const post = readPost(fullPath);
    if (!['missing', 'failed', 'stale'].includes(reviewStatus(post))) return false;
    const { data, content } = matter(fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8'), {});
    data.translationDraft = { token: randomUUID(), key: revision(post), source };
    delete data.translationFailure;
    writePost(fullPath, matter.stringify({ content }, data, {}));
    return true;
  });
}

export function discardTranslationDraft(id: string, token: string): boolean {
  return withStoreLock(() => {
    const fullPath = findPostPath(id);
    if (!fullPath) return false;
    const post = readPost(fullPath);
    if (post.translationDraft?.token !== token || publishedTranslation(post)) return false;
    const { data, content } = matter(fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8'), {});
    delete data.translationDraft;
    delete data.translationFailure;
    data.translationReviewOnly = true;
    writePost(fullPath, matter.stringify({ content }, data, {}));
    return true;
  });
}

export function publishTranslationDraft(id: string, token: string, text: PostTranslationText): boolean {
  if (!validTranslationText(text)) return false;
  return withStoreLock(() => {
    const fullPath = findPostPath(id);
    if (!fullPath) return false;
    const post = readPost(fullPath);
    const draft = post.translationDraft;
    if (!draft || draft.token !== token || reviewStatus(post) !== 'ready') return false;
    const { data, content } = matter(fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8'), {});
    data.sourceLanguage = draft.source;
    data.translation = { title: text.title, excerpt: text.excerpt, content: text.content,
      language: oppositeLanguage(draft.source), manual: true };
    delete data.translationDraft;
    delete data.translationReviewOnly;
    delete data.translationKey;
    delete data.translationFailure;
    writePost(fullPath, withTranslationSource(matter.stringify({ content }, data, {}), id));
    return true;
  });
}

// 게시글 삭제
export function deletePost(id: string, expectedOwnerEmail?: string): PostSaveResult {
  try {
    return withStoreLock(() => {
      const fullPath = findPostPath(id);
    
      if (!fullPath || !fs.existsSync(/* turbopackIgnore: true */ fullPath)) {
        return { success: false, error: 'Post not found' };
      }

      if (expectedOwnerEmail !== undefined && getPostById(id)?.authorEmail !== expectedOwnerEmail) {
        return { success: false, error: 'Post owner changed' };
      }

      // Attachments may be shared or client-referenced. Delete only the owned post;
      // file reclamation requires a separate reference/ownership check.

      // 게시글 파일 삭제
      fs.unlinkSync(/* turbopackIgnore: true */ fullPath);
      paths.delete(id);
      searchIndex.delete(fullPath);
      return { success: true };
    });
  } catch (error) {
    console.error('Error deleting post:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

// 페이지네이션을 위한 게시글 가져오기
export function getPaginatedPosts(page: number = 1, postsPerPage: number = 5) {
  const allPosts = getAllPosts();
  const totalPosts = allPosts.length;
  const totalPages = Math.ceil(totalPosts / postsPerPage);
  const startIndex = (page - 1) * postsPerPage;
  const endIndex = startIndex + postsPerPage;
  const posts = allPosts.slice(startIndex, endIndex);

  return {
    posts,
    currentPage: page,
    totalPages,
    totalPosts,
    postsPerPage,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}
