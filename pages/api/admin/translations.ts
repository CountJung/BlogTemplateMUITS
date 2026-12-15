import type { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]';
import { getUserPermissions } from '../../../lib/admin';
import { isAllowedMutation } from '../../../lib/request-security';
import { isValidPostId } from '../../../lib/validation';
import { isPostLanguage, validTranslationText } from '../../../lib/translation-state';
import { discardTranslationDraft, getTranslationDraft, getTranslationReviews, publishTranslationDraft, queueTranslationDraft } from '../../../lib/posts';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  if (req.method === 'POST' && !isAllowedMutation(req)) return res.status(403).end();
  const session = await getServerSession(req, res, authOptions);
  if (!session?.user?.email) return res.status(401).end();
  if (!getUserPermissions(session.user.email).canDelete) return res.status(403).end();

  if (req.method === 'GET') {
    if (req.query.id !== undefined) {
      if (!isValidPostId(req.query.id)) return res.status(400).end();
      const draft = getTranslationDraft(req.query.id);
      return draft ? res.status(200).json(draft) : res.status(409).end();
    }
    return res.status(200).json({ rows: getTranslationReviews(), enabled: process.env.BLOG_LOCAL_TRANSLATION === '1' });
  }

  const { action, jobs, id, token, text } = req.body || {};
  if (action === 'queue') {
    if (process.env.BLOG_LOCAL_TRANSLATION !== '1') return res.status(503).end();
    if (!Array.isArray(jobs) || jobs.length < 1 || jobs.length > 20 ||
      !jobs.every(job => job && isValidPostId(job.id) && isPostLanguage(job.source)) ||
      new Set(jobs.map(job => job.id)).size !== jobs.length) return res.status(400).end();
    const queued: string[] = [];
    const skipped: string[] = [];
    for (const job of jobs) {
      (queueTranslationDraft(job.id, job.source) ? queued : skipped).push(job.id);
    }
    return res.status(200).json({ queued, skipped });
  }
  if (action === 'discard') {
    if (!isValidPostId(id) || typeof token !== 'string') return res.status(400).end();
    return discardTranslationDraft(id, token) ? res.status(200).json({ discarded: true }) : res.status(409).end();
  }
  if (action !== 'publish' || !isValidPostId(id) || typeof token !== 'string' || !validTranslationText(text)) {
    return res.status(400).end();
  }
  if (!publishTranslationDraft(id, token, text)) return res.status(409).end();
  try {
    await res.revalidate(`/blog/${encodeURIComponent(id)}`);
  } catch {
    console.warn('[blog-translation] Detail refresh deferred.');
  }
  return res.status(200).json({ published: true });
}
