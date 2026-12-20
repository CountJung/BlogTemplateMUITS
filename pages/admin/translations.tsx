import { useCallback, useEffect, useState } from 'react';
import type { GetServerSideProps } from 'next';
import Link from 'next/link';
import { getServerSession } from 'next-auth';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, Paper, Stack, TextField, Typography, Pagination,
} from '@mui/material';
import { getUserPermissions } from '../../lib/admin';
import { authOptions } from '../api/auth/[...nextauth]';
import { useLanguage } from '../../contexts/LanguageContext';
import { oppositeLanguage } from '../../lib/translation-state';
import type { PostLanguage, PostTranslationText, ReviewStatus, TranslationReviewRow } from '../../types/blog';
import BlogMarkdown from '../../components/BlogMarkdown';

type Draft = { token: string; source: PostLanguage; original: PostTranslationText; text: PostTranslationText };
const endpoint = '/api/admin/translations';
const statuses: ReviewStatus[] = ['missing', 'pending', 'ready', 'failed', 'stale', 'outdated', 'unverified', 'published', 'limit'];
const published = (status: ReviewStatus) => ['published', 'outdated', 'unverified'].includes(status);
const needsCheck = (status: ReviewStatus) => status === 'outdated' || status === 'unverified';
const eligible = (status: ReviewStatus) => ['missing', 'failed', 'stale'].includes(status);
const pageSize = 20;

export const getServerSideProps: GetServerSideProps = async ({ req, res }) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getServerSession(req, res, authOptions);
  if (!session?.user?.email) return { redirect: { destination: '/auth/login', permanent: false } };
  if (!getUserPermissions(session.user.email).canDelete) return { notFound: true };
  return { props: {} };
};

export default function AdminTranslations() {
  const { t } = useLanguage();
  const tr = (key: string, values?: Record<string, string | number>) => t('translationAdmin.' + key, values);
  const [rows, setRows] = useState<TranslationReviewRow[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [selection, select] = useState<string[]>([]);
  const [sources, setSources] = useState<Record<string, PostLanguage>>({});
  const [filter, setFilter] = useState<ReviewStatus | 'active' | 'check' | 'all'>('active');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState<{ key: string; count: number; skipped: number }>();
  const [review, setReview] = useState<{ id: string; draft: Draft }>();
  const [showOriginal, showSource] = useState(false);
  const [showPreview, preview] = useState(true);
  const [reviewError, setReviewError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch(endpoint, { cache: 'no-store' });
    if (!res.ok) throw new Error();
    const data: { rows: TranslationReviewRow[]; enabled: boolean } = await res.json();
    setRows(data.rows);
    setEnabled(data.enabled);
    setLoaded(true);
    select(previous => previous.filter(id => data.rows.some(row => row.id === id && eligible(row.status))));
  }, []);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => void refresh().catch(() => { if (active) setError('loadError'); }), 0);
    return () => { active = false; clearTimeout(timer); };
  }, [refresh]);

  const hasPending = rows.some(row => row.status === 'pending');
  useEffect(() => {
    if (!hasPending || busy || review) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh().catch(() => { /* Manual refresh remains available. */ });
    }, 15_000);
    return () => clearInterval(timer);
  }, [hasPending, busy, review, refresh]);

  async function action(run: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await run(); } catch { setError('actionError'); }
    finally { setBusy(false); }
  }
  async function send(body: unknown) {
    return fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  const queue = (items: TranslationReviewRow[]) => action(async () => {
    const res = await send({ action: 'queue', jobs: items.map(row => ({ id: row.id, source: sources[row.id] ?? row.source })) });
    if (!res.ok) throw new Error();
    const { queued, skipped } = await res.json();
    setMessage({ key: 'queued', count: queued.length, skipped: skipped.length });
    select(previous => previous.filter(id => !items.some(row => row.id === id)));
    await refresh();
  });
  const open = (id: string) => action(async () => {
    const res = await fetch(endpoint + '?id=' + encodeURIComponent(id));
    if (!res.ok) { await refresh(); throw new Error(); }
    showSource(false);
    preview(true);
    setReviewError('');
    setConfirmDiscard(false);
    setReview({ id, draft: await res.json() });
  });

  async function finish(kind: 'publish' | 'discard') {
    if (!review) return;
    setReviewError('');
    setBusy(true);
    try {
      const res = await send({ action: kind, id: review.id, token: review.draft.token, ...(kind === 'publish' ? { text: review.draft.text } : {}) });
      if (!res.ok) { setReviewError(res.status === 409 ? 'conflict' : 'actionError'); return; }
      setReview(undefined);
      setMessage({ key: kind === 'publish' ? 'publishedNotice' : 'discardNotice', count: 1, skipped: 0 });
      await refresh();
    } catch {
      setReviewError('actionError');
    } finally { setBusy(false); }
  }
  function revise(key: keyof PostTranslationText, value: string) {
    setReview(previous => previous && ({ ...previous, draft: { ...previous.draft, text: { ...previous.draft.text, [key]: value } } }));
  }
  const filtered = rows.filter(row => (filter === 'all' || (filter === 'active' ? !published(row.status) : filter === 'check' ? needsCheck(row.status) : filter === row.status)) &&
    row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const selectable = visible.filter(row => eligible(row.status)).map(row => row.id);

  return (
    <Stack spacing={2}>
      <Box><Button component={Link} href="/admin">{t('admin')}</Button>
        <Typography component="h1" variant="h4">{tr('title')}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>{tr('intro')}</Typography>
      </Box>
      {error && <Alert severity="error">{tr(error)}</Alert>}
      {message && <Alert severity="success" onClose={() => setMessage(undefined)}>{tr(message.key, message)}</Alert>}
      {loaded && !enabled && <Alert severity="info">{t('translationDisabled')}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} label={t('search')} size="small" sx={{ flex: 1 }} />
        <TextField select size="small" label={tr('status')} value={filter} onChange={e => { setFilter(e.target.value as typeof filter); setPage(1); }} sx={{ minWidth: 168 }}>
          {(['active', 'check', 'all', ...statuses] as const).map(value => <MenuItem key={value} value={value}>{tr(value)}</MenuItem>)}
        </TextField>
        <Button variant="outlined" disabled={busy} onClick={() => void action(refresh)}>{t('refresh')}</Button>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <Button disabled={!enabled || !selectable.length || busy} onClick={() => select(previous =>
          selectable.every(id => previous.includes(id)) ? previous.filter(id => !selectable.includes(id)) :
            Array.from(new Set([...previous, ...selectable])).slice(0, 20))}>{tr('togglePage')}</Button>
        <Button variant="contained" disabled={!enabled || !selection.length || busy}
          onClick={() => void queue(rows.filter(row => selection.includes(row.id)))}>{tr('queueSelected', { count: selection.length })}</Button>
        {selection.length > 0 && <Button onClick={() => select([])}>{tr('clear')}</Button>}
      </Stack>
      {(filter === 'check' || (filter !== 'all' && filter !== 'active' && needsCheck(filter))) && <Alert severity="info">{tr('checkNote')}</Alert>}
      {loaded && !visible.length && <Alert severity="info">{tr('empty')}</Alert>}
      {!loaded && !error && <Typography role="status">{t('loading')}</Typography>}
      {visible.map(row => {
        const source = sources[row.id] ?? row.source;
        return (
          <Paper key={row.id} variant="outlined" sx={{ p: 1.5 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ alignItems: { md: 'center' } }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flex: 1, minWidth: 0 }}>
                {eligible(row.status) && <Checkbox checked={selection.includes(row.id)}
                  disabled={busy || !enabled || (!selection.includes(row.id) && selection.length >= 20)}
                  slotProps={{ input: { 'aria-label': tr('select', { title: row.title }) } }}
                  onChange={(_e, checked) => select(previous => checked ? [...previous, row.id] : previous.filter(id => id !== row.id))} />}
                <Box sx={{ minWidth: 0 }}>
                  <Typography component={Link} href={'/blog/' + encodeURIComponent(row.id)} sx={{ color: 'primary.main', overflowWrap: 'anywhere' }}>{row.title}</Typography>
                  <Typography variant="body2" color="text.secondary">{row.date}</Typography>
                </Box>
              </Stack>
              <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip size="small" color={row.status === 'ready' ? 'success' : row.status === 'failed' || row.status === 'outdated' ? 'warning' : 'default'} label={tr(row.status)} />
                {eligible(row.status) && <>
                  <TextField select size="small" label={t('originalLanguage')} value={source} sx={{ minWidth: 140 }}
                    disabled={busy || !enabled} onChange={e => setSources(previous => ({ ...previous, [row.id]: e.target.value as PostLanguage }))}>
                    <MenuItem value="ko">한국어</MenuItem><MenuItem value="en">English</MenuItem>
                  </TextField>
                  <Button variant="outlined" disabled={!enabled || busy} onClick={() => void queue([row])}>{tr(row.status === 'missing' ? 'queue' : 'retry')}</Button>
                </>}
                {row.status === 'ready' && <Button variant="contained" disabled={busy} onClick={() => void open(row.id)}>{tr('review')}</Button>}
                {needsCheck(row.status) && <Button variant="outlined" component={Link} href={'/blog/edit/' + encodeURIComponent(row.id)}>{tr('fixInEditor')}</Button>}
              </Stack>
            </Stack>
          </Paper>
        );
      })}
      {pages > 1 && <Pagination page={current} count={pages} onChange={(_e, value) => setPage(value)} />}
      <Dialog open={!!review} onClose={() => { if (!busy) setReview(undefined); }} fullWidth maxWidth="md"
        slotProps={{ paper: { sx: { mx: { xs: 1.5, sm: 4 }, width: { xs: 'calc(100% - 24px)', sm: 'calc(100% - 64px)' } } } }}>
        {review && <>
          <DialogTitle>{tr('review')} · {review.draft.source.toUpperCase()} → {oppositeLanguage(review.draft.source).toUpperCase()}</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2} sx={{ minWidth: 0 }}>
              <Alert severity="info">{tr('reviewNote')}</Alert>
              {confirmDiscard && <Alert severity="warning">{tr('discardWarning')}</Alert>}
              {reviewError && <Alert severity="error">{tr(reviewError)}</Alert>}
              <Box><Button onClick={() => showSource(!showOriginal)} aria-expanded={showOriginal}>{tr(showOriginal ? 'hideOriginal' : 'showOriginal')}</Button></Box>
              {showOriginal && <Paper variant="outlined" lang={review.draft.source} sx={{ p: 2, overflowWrap: 'anywhere' }}>
                <Typography variant="h6">{review.draft.original.title}</Typography>
                <Typography>{review.draft.original.excerpt}</Typography>
                <BlogMarkdown>{review.draft.original.content}</BlogMarkdown>
              </Paper>}
              {(['title', 'excerpt', 'content'] as const).map(field => <TextField key={field} size="small"
                label={t({ title: 'translationTitle', excerpt: 'translationExcerpt', content: 'translationContent' }[field])}
                value={review.draft.text[field]} onChange={e => revise(field, e.target.value)}
                multiline={field === 'content'} minRows={field === 'content' ? 5 : undefined} maxRows={field === 'content' ? 12 : undefined}
                slotProps={{ htmlInput: { maxLength: { title: 300, excerpt: 1000, content: 500000 }[field] } }} />)}
              <Box><Button onClick={() => preview(!showPreview)} aria-expanded={showPreview}>{tr(showPreview ? 'hidePreview' : 'showPreview')}</Button></Box>
              {showPreview && <Paper variant="outlined" lang={oppositeLanguage(review.draft.source)} sx={{ p: 2, overflowWrap: 'anywhere' }}>
                <Typography variant="h6">{review.draft.text.title}</Typography>
                <Typography>{review.draft.text.excerpt}</Typography>
                <BlogMarkdown>{review.draft.text.content}</BlogMarkdown>
              </Paper>}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ flexWrap: 'wrap' }}>
            <Button color="error" disabled={busy || reviewError === 'conflict'} onClick={() => {
              if (confirmDiscard) void finish('discard'); else setConfirmDiscard(true);
            }}>{tr(confirmDiscard ? 'confirmDiscard' : 'discard')}</Button>
            <Button disabled={busy} onClick={() => confirmDiscard ? setConfirmDiscard(false) : setReview(undefined)}>{t('cancel')}</Button>
            {!confirmDiscard && <Button variant="contained" disabled={busy || reviewError === 'conflict' || !review.draft.text.title.trim() || !review.draft.text.content.trim()}
              onClick={() => void finish('publish')}>{tr('publish')}</Button>}
          </DialogActions>
        </>}
      </Dialog>
    </Stack>
  );
}
