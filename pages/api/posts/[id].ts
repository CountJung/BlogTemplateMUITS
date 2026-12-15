import { allowRequest } from '../../../lib/rate-limit';
import { canAttachFiles } from '../../../lib/attachments';
import { canManagePost } from '../../../lib/public-posts';
import { isValidPostId, validatePostInput } from '../../../lib/validation';
import { getUserPermissions } from '../../../lib/admin';
import { isAllowedMutation } from '../../../lib/request-security';
import type { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]';
import { getPostById, updatePost, updatePostTranslation } from '../../../lib/posts';
import { isPostLanguage, validTranslationText } from '../../../lib/translation-state';
import { getClientIp, logAction } from '../../../lib/logger';

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method || '') && !isAllowedMutation(req)) {
    return res.status(403).json({ message: 'Forbidden origin' });
  }

  const { id } = req.query;
  const ip = getClientIp(req);
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;

  if (!isValidPostId(id)) {
    return res.status(400).json({ message: '유효하지 않은 게시글 ID입니다.' });
  }

  // 세션 확인
  const session = await getServerSession(req, res, authOptions);

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'private, no-store');
    const post = getPostById(id);
    if (!post) return res.status(404).json({ message: '게시글을 찾을 수 없습니다.' });
    return res.status(200).json({ canManage: canManagePost(post, session?.user?.email) });
  }

  if (!session?.user?.email) {
    logAction({
      action: 'post.update',
      outcome: 'denied',
      ip,
      userAgent,
      target: { type: 'post', id },
      error: 'unauthenticated',
    });
    return res.status(401).json({ message: '로그인이 필요합니다.' });
  }

  // 게시글 존재 여부 확인
  const post = getPostById(id);
  if (!post) {
    return res.status(404).json({ message: '게시글을 찾을 수 없습니다.' });
  }

  switch (req.method) {
    case 'PATCH':
    case 'PUT': {
      // 게시글 수정 권한 확인
      const permissions = getUserPermissions(session.user.email);
      const isAdmin = permissions.canDelete;
      const isAuthor = post.authorEmail === session.user.email;

      if (!isAdmin && !(permissions.canWrite && isAuthor)) {
        logAction({
          action: 'post.update',
          outcome: 'denied',
          actor: { email: session.user.email, name: session.user.name || null, role: String((session as any).userRole || '') },
          ip,
          userAgent,
          target: { type: 'post', id },
          error: 'forbidden',
        });
        return res.status(403).json({ message: '게시글을 수정할 권한이 없습니다.' });
      }

      if (!allowRequest(req, res, 'POST_WRITE', session.user.email)) return;

      try {
        const expected = req.body?.revision;
        if (expected !== undefined && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected))) {
          return res.status(400).json({ message: 'Invalid revision' });
        }
        if (req.method === 'PATCH') {
          const { sourceLanguage, manualTranslation } = req.body || {};
          if (!expected || !isPostLanguage(sourceLanguage) || !validTranslationText(manualTranslation)) {
            return res.status(400).json({ message: 'Invalid translation' });
          }
          const result = updatePostTranslation(id, post.authorEmail, expected, sourceLanguage, manualTranslation);
          if (!result.success) return res.status(409).json({ message: result.error });
          try { await res.revalidate(`/blog/${encodeURIComponent(id)}`); }
          catch { console.warn('[blog-posts] Detail refresh deferred.'); }
          logAction({ action: 'post.update', outcome: 'success', actor: { email: session.user.email },
            ip, userAgent, target: { type: 'post', id }, meta: { translationOnly: true } });
          return res.status(200).json({ id, revision: result.revision });
        }
        const invalid = validatePostInput({ ...req.body, id });
        if (invalid) return res.status(400).json({ message: invalid });
        const { title, content, tags, excerpt, attachments, sourceLanguage, manualTranslation } = req.body;

        // 유효성 검사
        if (!title || !content) {
          return res.status(400).json({ message: '제목과 내용은 필수입니다.' });
        }

        const postData = {
          id,
          title,
          content,
          ...(sourceLanguage ? { sourceLanguage } : {}),
          ...(manualTranslation ? { manualTranslation } : {}),
          author: post.author, // 기존 작성자 유지
          authorEmail: post.authorEmail, // 기존 작성자 이메일 유지
          date: post.date, // 기존 작성일 유지
          tags: tags || [],
          views: post.views || 0, // 기존 조회수 유지
          excerpt: excerpt || content.substring(0, 200) + '...',
          attachments: attachments || [], // 첨부파일 업데이트
        };

        if (!canAttachFiles(postData.attachments, session.user.email, post.attachments)) return res.status(403).json({ message: '첨부파일을 사용할 권한이 없습니다.' });
        const result = updatePost(id, postData, { expected, preserveTranslation: req.body?.preserveTranslation === true });
        if (result.error === 'POST_CHANGED') return res.status(409).json({ message: result.error });

        if (result.success) {
          // An editor expects the original or manually corrected translation after saving.
          // If revalidation fails, the existing time-based refresh still applies.
          try {
            await res.revalidate(`/blog/${encodeURIComponent(id)}`);
          } catch {
            console.warn('[blog-posts] Detail refresh deferred.');
          }
          logAction({
            action: 'post.update',
            outcome: 'success',
            actor: { email: session.user.email, name: session.user.name || null, role: String((session as any).userRole || '') },
            ip,
            userAgent,
            target: { type: 'post', id },
            meta: {
              title,
              attachmentsCount: Array.isArray(attachments) ? attachments.length : 0,
            },
          });
          return res.status(200).json({ 
            message: '게시글이 수정되었습니다.',
            id: result.id, revision: result.revision
          });
        } else {
          logAction({
            action: 'post.update',
            outcome: 'error',
            actor: { email: session.user.email, name: session.user.name || null },
            ip,
            userAgent,
            target: { type: 'post', id },
            error: result.error || 'update_failed',
          });
          return res.status(500).json({ message: result.error || '게시글 수정에 실패했습니다.' });
        }
      } catch (error) {
        console.error('Post update error:', error);
        try {
          logAction({
            action: 'post.update',
            outcome: 'error',
            actor: { email: session.user.email, name: session.user.name || null },
            ip,
            userAgent,
            target: { type: 'post', id },
            error: error instanceof Error ? error.message : 'Unknown error',
          });
        } catch {
          // no-op
        }
        return res.status(500).json({ message: '서버 오류가 발생했습니다.' });
      }

    }
    default:
      res.setHeader('Allow', ['GET', 'PUT', 'PATCH']);
      return res.status(405).json({ message: `Method ${req.method} Not Allowed` });
  }
}
