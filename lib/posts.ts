import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { atomicWriteText, withStoreLock } from './storage';
import { isValidPostId, validatePostInput } from './validation';
import { BlogPost, PostFormData, PostSaveResult } from '../types/blog';

const postsDirectory = path.join(process.cwd(), 'content', 'posts');

// 날짜 기반 폴더 경로 생성 (YYYY/MM/DD)
function getDateBasedPath(date: string): string {
  const [year, month, day] = date.split('-');
  return path.join(postsDirectory, year, month, day);
}

type PostFile = { fullPath: string; signature: string };
type PostMeta = Omit<BlogPost, 'content' | 'attachments'>;
type SearchEntry = PostMeta & { terms: string[] };

let paths = new Map<string, PostFile>();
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

function scanPosts(): PostFile[] {
  const files: PostFile[] = [];
  const next = new Map<string, PostFile>();
  function visit(dir: string) {
    for (const name of fs.readdirSync(/* turbopackIgnore: true */ dir)) {
      const fullPath = path.join(dir, name);
      const stat = inspect(fullPath);
      if (!stat || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) visit(fullPath);
      else if (stat.isFile() && name.endsWith('.md')) {
        const file = { fullPath, signature: signature(stat) };
        files.push(file);
        const id = name.slice(0, -3);
        if (!next.has(id)) next.set(id, file); // Preserve first-match traversal order.
      }
    }
  }
  if (safeDirectory(postsDirectory)) visit(postsDirectory);
  paths = next;
  return files;
}

function findPostPath(id: string): string | null {
  if (!isValidPostId(id)) return null;
  const cached = paths.get(id);
  if (cached && safeDirectory(path.dirname(cached.fullPath))) {
    const stat = inspect(cached.fullPath);
    if (stat?.isFile() && signature(stat) === cached.signature) return cached.fullPath;
  }
  scanPosts();
  return paths.get(id)?.fullPath ?? null;
}

function readPost(fullPath: string, fallbackDate = new Date().toISOString().slice(0, 10)): BlogPost {
  const raw = fs.readFileSync(/* turbopackIgnore: true */ fullPath, 'utf8');
  // Disable gray-matter's global cache of mutable front matter and old revisions.
  const { data, content } = matter(raw, {});
  return {
    id: path.basename(fullPath, '.md'),
    title: data.title || '',
    author: data.author || 'Unknown',
    date: data.date || fallbackDate,
    tags: data.tags || [],
    views: data.views || 0,
    content,
    excerpt: data.excerpt || content.substring(0, 200) + '...',
    ...data,
  };
}

function newestFirst(a: PostMeta, b: PostMeta): number {
  const timestamp = (id: string) => parseInt(id.slice(id.lastIndexOf('-') + 1)) || 0;
  return b.date.localeCompare(a.date) || timestamp(b.id) - timestamp(a.id);
}

export function getAllPosts(): BlogPost[] {
  return scanPosts().map(file => readPost(file.fullPath)).sort(newestFirst);
}

// Process-local only. Never store a session, effective permissions or attachments here.
export function getPostSearchEntries(): SearchEntry[] {
  const next = new Map<string, { signature: string; entry: SearchEntry }>();
  const today = new Date().toISOString().slice(0, 10);
  const entries = scanPosts().map(({ fullPath, signature }) => {
    let item = searchIndex.get(fullPath);
    if (item?.signature !== signature) {
      const { id, title, author, authorEmail, date, tags, views, excerpt, content } = readPost(fullPath, '');
      const terms = [title, author, content].map(value => String(value).toLocaleLowerCase());
      item = { signature, entry: { id, title, author, authorEmail, date, tags, views, excerpt, terms } };
    }
    next.set(fullPath, item);
    const { entry } = item;
    return { ...entry, date: entry.date || today, tags: [...entry.tags], terms: [...entry.terms] };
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
  const id = path.basename(fullPath, '.md');
  paths.delete(id);
  try {
    const stat = inspect(fullPath);
    if (stat?.isFile()) paths.set(id, { fullPath, signature: signature(stat) });
  } catch {
    // The write is committed. Fall back to a scan on the next lookup.
  }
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
      const fileContent = matter.stringify(matterResult.content, matterResult.data, {});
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
      const { id, content, date, ...frontmatter } = postData;
      if (findPostPath(id)) return { success: false, error: 'Post already exists' };
    
      // 날짜가 없으면 현재 날짜 사용
      const postDate = date || new Date().toISOString().split('T')[0];
    
      // 날짜 기반 폴더 경로 생성 (YYYY/MM/DD)
      const datePath = getDateBasedPath(postDate);
    
      if (!safeDirectory(datePath, true)) return { success: false, error: 'Unsafe post directory' };
      const fullPath = path.join(datePath, `${id}.md`);
      if (inspect(fullPath)) return { success: false, error: 'Post already exists' };
    
      // Front matter와 content를 결합 (date 포함)
      const fileContent = matter.stringify(content, { ...frontmatter, date: postDate }, {});
    
      writePost(fullPath, fileContent);
    
      return { success: true, id };
    });
  } catch (error) {
    console.error('Error saving post:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

// 게시글 수정
export function updatePost(id: string, postData: PostFormData): PostSaveResult {
  try {
    return withStoreLock(() => {
      const invalid = validatePostInput({ ...postData, id });
      if (invalid) return { success: false, error: invalid };
      const fullPath = findPostPath(id);
    
      // 기존 게시글이 존재하는지 확인
      if (!fullPath || !fs.existsSync(/* turbopackIgnore: true */ fullPath)) {
        return { success: false, error: 'Post not found' };
      }

      const current = getPostById(id);
      if (!current || current.authorEmail !== postData.authorEmail) return { success: false, error: 'Post owner changed' };
      const { content, ...frontmatter } = postData;
      Object.assign(frontmatter, { id, author: current.author, ...(current.authorEmail ? { authorEmail: current.authorEmail } : {}), date: current.date, views: current.views });
    
      // Front matter와 content를 결합
      const fileContent = matter.stringify(content, frontmatter, {});
    
      writePost(fullPath, fileContent);
    
      return { success: true, id };
    });
  } catch (error) {
    console.error('Error updating post:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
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
