import { isPostLanguage, oppositeLanguage, suggestPostLanguage, validTranslationText } from '../../../lib/translation-state';
import PostLanguageTabs, { editorTabId, editorPanelId, postLanguageLabel } from '../../../components/PostLanguageTabs';
import BlogMarkdown from '../../../components/BlogMarkdown';
import { canManagePost, toPublicPost } from '../../../lib/public-posts';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../api/auth/[...nextauth]';
import React, { useState, useEffect } from 'react';
import type { NextPage, GetServerSideProps } from 'next';
import {
  Box,
  Paper,
  Typography,
  TextField,
  MenuItem,
  Button,
  Chip,
  Alert,
  CircularProgress,
} from '@mui/material';
import {
  Save as SaveIcon,
  Preview as PreviewIcon,
  Add as AddIcon,
  ArrowBack as BackIcon,
} from '@mui/icons-material';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { getPostById, postEditRevision, postTranslationStatus } from '../../../lib/posts';
import { BlogPost, FileAttachment, PostLanguage, PostTranslationText } from '../../../types/blog';
import FileUploader from '../../../components/FileUploader';
import { useLanguage } from '../../../contexts/LanguageContext';
import ScrollToTop from '../../../components/ScrollToTop';
import 'highlight.js/styles/github-dark.css';

interface EditPostPageProps {
  post: BlogPost | null;
  translationStatus: ReturnType<typeof postTranslationStatus>;
  initialRevision: string;
  initialLanguage: PostLanguage | null;
}

const emptyText = { title: '', excerpt: '', content: '' };
const editorForm = (post: BlogPost | null) => ({
  title: post?.title ?? '', content: post?.content ?? '', excerpt: post?.excerpt ?? '',
  tags: post?.tags ?? [], attachments: post?.attachments ?? [],
});

const EditPostPage: NextPage<EditPostPageProps> = ({ post, translationStatus, initialRevision, initialLanguage }) => {
  const { t, language } = useLanguage();
  const { data: session, status } = useSession();
  const router = useRouter();
  const sourceSuggestion = post?.sourceLanguage ?? suggestPostLanguage(post?.title ?? '', post?.content ?? '', 'ko');
  const [formData, setFormData] = useState(() => editorForm(post));
  const [savedForm, setSavedForm] = useState(() => editorForm(post));
  const [source, setSource] = useState<PostLanguage>(sourceSuggestion);
  const [selection, setSelection] = useState<PostLanguage | null>(initialLanguage);
  const [revision, setRevision] = useState(initialRevision);
  const [knownSource, setKnownSource] = useState(!!post?.sourceLanguage);
  const [savedTranslation, setSavedTranslation] = useState<PostTranslationText | null>(post?.translation ?? null);
  const [manual, setManual] = useState<PostTranslationText | null>(null);
  const [newTag, setNewTag] = useState<string>('');
  const [isPreview, setIsPreview] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [leaving, setLeaving] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');
  const active = selection ?? language;
  const editingOriginal = active === source;
  const editingText = editingOriginal ? formData : manual ?? savedTranslation ?? emptyText;
  const editorBusy = isLoading || leaving;

  // 로그인 및 권한 확인
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/auth/login');
    } else if (status === 'authenticated' && session?.user?.email && post) {
      const isAdmin = (session as any).isAdmin || false;
      const isAuthor = session.permissions?.canWrite === true;

      if (!isAdmin && !isAuthor) {
        router.push('/');
      }
    }
  }, [status, session, post, router]);

  if (!post) {
    return (
      <Box sx={{ textAlign: 'center', py: 8 }}>
        <Alert severity="error" sx={{ mb: 2 }}>
          {t('postNotFound')}
        </Alert>
        <Button
          component={Link}
          href="/"
          variant="outlined"
          startIcon={<BackIcon />}
        >
          {t('backToHome')}
        </Button>
      </Box>
    );
  }

  const handleInputChange = (field: keyof typeof formData, value: string | string[]) => {
    setFormData(prev => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleAddTag = () => {
    if (newTag.trim() && !formData.tags.includes(newTag.trim())) {
      setFormData(prev => ({
        ...prev,
        tags: [...prev.tags, newTag.trim()],
      }));
      setNewTag('');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setFormData(prev => ({
      ...prev,
      tags: prev.tags.filter(tag => tag !== tagToRemove),
    }));
  };

  const handleSubmit = async () => {
    if (!validTranslationText(editingText) || editorBusy || uploadBusy) return;
    setIsLoading(true);
    setError('');
    setSuccess('');

    try {
      const next = editingOriginal ? {
        ...formData, excerpt: formData.excerpt || formData.content.substring(0, 200) + '...',
        revision, sourceLanguage: source, preserveTranslation: true,
      } : {
        revision, sourceLanguage: source,
        manualTranslation: { title: editingText.title, excerpt: editingText.excerpt, content: editingText.content },
      };
      const response = await fetch(`/api/posts/${encodeURIComponent(post.id)}`, {
        method: editingOriginal ? 'PUT' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (response.status === 413) { setError(t('postLanguages.tooLarge')); return; }
      const data = await response.json();
      if (!response.ok) {
        setError(response.status === 409 ? t('postLanguages.conflict') : data.message || t('errorUpdatingPost'));
        return;
      }
      setRevision(data.revision);
      setKnownSource(true);
      const keepEditing = editingOriginal ? manual !== null : JSON.stringify(formData) !== JSON.stringify(savedForm);
      if (editingOriginal) {
        const saved = { ...formData, excerpt: formData.excerpt || formData.content.substring(0, 200) + '...' };
        setFormData(saved);
        setSavedForm(saved);
      } else {
        setSavedTranslation({ title: editingText.title, excerpt: editingText.excerpt, content: editingText.content });
        setManual(null);
      }
      setSuccess(t('postLanguages.saved', { language: postLanguageLabel(active, language) }));
      if (!keepEditing) {
        setLeaving(true);
        window.location.assign(`/blog/${encodeURIComponent(post.id)}`);
      }
    } catch (error) {
      setLeaving(false);
      setError(t('networkError'));
      console.error('Update post error:', error);
    } finally {
      setIsLoading(false);
    }
  };

  if (status === 'loading') {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!session) {
    return null;
  }

  return (
    <Box>
      <Box sx={{ mb: 3, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h4" component="h1">
          {t('editPost')}
        </Typography>
        <Button
          component={Link}
          href={`/blog/${post.id}`}
          startIcon={<BackIcon />}
        >
          {t('back')}
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {success && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>
          {success}
        </Alert>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: isPreview ? { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) minmax(0,1fr)' } : 'minmax(0,1fr)', gap: 3 }}>
        <Paper sx={{ p: 3 }}>
            <PostLanguageTabs active={active} onChange={setSelection} disabled={editorBusy || uploadBusy} />
            {!knownSource && <TextField select fullWidth label={t('originalLanguage')} size="small" sx={{ mb: 2 }}
              value={source} onChange={e => { const next=e.target.value as PostLanguage; setSource(next); setSelection(next); }}
              disabled={editorBusy || uploadBusy || Boolean(manual)}>
              <MenuItem value="ko">한국어</MenuItem>
              <MenuItem value="en">English</MenuItem>
            </TextField>}
            <Box role="tabpanel" id={editorPanelId(active)} aria-labelledby={editorTabId(active)} lang={active}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {t(editingOriginal ? 'postLanguages.originalNote' : 'postLanguages.translationNote',
                  { language: postLanguageLabel(active, language) })}
              </Typography>
              {!editingOriginal && translationStatus && !savedTranslation && <Alert severity="info" sx={{ mb: 2 }}>
                {t({ review: 'translationAdmin.editorNote', pending: 'translationPending', failed: 'translationFailed',
                  disabled: 'translationDisabled', limit: 'translationLimit' }[translationStatus])}
              </Alert>}
              {(['title', 'excerpt', 'content'] as const).map((field) => (
                <TextField key={field} fullWidth margin="normal" disabled={editorBusy} multiline={field !== 'title'}
                  minRows={field === 'content' ? 9 : field === 'excerpt' ? 2 : undefined}
                  maxRows={field === 'content' ? 18 : field === 'excerpt' ? 5 : undefined}
                  required={field !== 'excerpt'}
                  value={editingText[field]}
                  placeholder={field === 'content' ? t('markdownHelper') : undefined}
                  label={field === 'title' ? t('title') : field === 'content' ? t('content') : `${t('excerpt')} (${t('optional')})`}
                  slotProps={{ htmlInput: { maxLength: { title: 300, excerpt: 1000, content: 500000 }[field] } }}
                  onChange={e => {
                    const value = e.target.value;
                    if (editingOriginal) handleInputChange(field, value);
                    else setManual(previous => ({ ...emptyText, ...savedTranslation, ...previous, [field]: value }));
                  }} />
              ))}
            </Box>
            {editingOriginal && <>
              <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>{t('postLanguages.shared')}</Typography>
            <Box sx={{ mb: 3 }}>
              <Typography variant="subtitle2" gutterBottom>
                {t('tags')}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, mb: 1, flexWrap: 'wrap' }}>
                {formData.tags.map((tag) => (
                  <Chip
                    key={tag}
                    label={tag}
                    onDelete={() => handleRemoveTag(tag)}
                    color="primary"
                    disabled={editorBusy}
                  />
                ))}
              </Box>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <TextField
                  size="small"
                  label={t('tagPlaceholder')}
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  disabled={editorBusy}
                />
                <Button
                  variant="outlined"
                  startIcon={<AddIcon />}
                  onClick={handleAddTag}
                  disabled={editorBusy}
                >
                  {t('add')}
                </Button>
              </Box>
            </Box>

            {/* 파일 업로더 */}
            <FileUploader
              attachments={formData.attachments}
              onAttachmentsChange={(attachments: FileAttachment[]) => 
                setFormData(prev => ({ ...prev, attachments }))
              }
              postDate={post.date}
              maxFiles={1000}
              disabled={editorBusy}
              onUploadBusy={setUploadBusy}
            />

            </>}
            <Box sx={{ display: 'flex', gap: 2, mt: 3, flexWrap: 'wrap' }}>
              <Button
                variant="contained"
                sx={{ textTransform: 'none' }}
                startIcon={editorBusy ? <CircularProgress size={20} /> : <SaveIcon />}
                onClick={handleSubmit}
                disabled={editorBusy || uploadBusy || !validTranslationText(editingText)}
              >
                {editorBusy ? t('saving') : t(editingOriginal || savedTranslation ? 'postLanguages.saveOne' : 'postLanguages.publishOne',
                  { language: postLanguageLabel(active, language) })}
              </Button>
              <Button
                variant="outlined"
                startIcon={<PreviewIcon />}
                onClick={() => setIsPreview(!isPreview)}
                disabled={editorBusy}
              >
                {isPreview ? t('edit') : t('preview')}
              </Button>
            </Box>
          </Paper>

        {isPreview && (
          <Paper lang={active} sx={{ p: 3, position: 'sticky', top: 20, minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography variant="h5" gutterBottom>
                {t('preview')} · {postLanguageLabel(active, language)}
              </Typography>
              <Typography variant="h4" gutterBottom sx={{ mt: 2 }}>
                {editingText.title || t('noTitle')}
              </Typography>
              <Box sx={{ mb: 2 }}>
                {formData.tags.map((tag) => (
                  <Chip key={tag} label={tag} size="small" sx={{ mr: 1 }} />
                ))}
              </Box>
              <Box
                sx={{
                  '& h1': { fontSize: '2rem', fontWeight: 'bold', mt: 4, mb: 2, color: 'primary.main' },
                  '& h2': { fontSize: '1.5rem', fontWeight: 'bold', mt: 3, mb: 2 },
                  '& h3': { fontSize: '1.25rem', fontWeight: 'bold', mt: 2, mb: 1 },
                  '& p': { mb: 2, lineHeight: 1.8 },
                  '& ul, & ol': { pl: 3, mb: 2 },
                  '& li': { mb: 1 },
                  '& code': {
                    backgroundColor: 'rgba(255, 255, 255, 0.1)',
                    padding: '2px 6px',
                    borderRadius: 1,
                    fontFamily: 'Consolas, Monaco, monospace',
                    fontSize: '0.875em',
                  },
                  '& pre': {
                    backgroundColor: '#0d1117',
                    color: '#f0f6fc',
                    p: 2,
                    borderRadius: 1,
                    overflow: 'auto',
                    mb: 2,
                    border: '1px solid #30363d',
                    '& code': {
                      backgroundColor: 'transparent',
                      padding: 0,
                    },
                  },
                  '& blockquote': {
                    borderLeft: '4px solid #1976d2',
                    pl: 2,
                    ml: 0,
                    fontStyle: 'italic',
                    color: 'text.secondary',
                  },
                }}
              >
                <BlogMarkdown>
                  {editingText.content || `*${t('contentPlaceholder')}*`}
                </BlogMarkdown>
              </Box>
            </Paper>
        )}
      </Box>

      {/* 맨 위로 가기 버튼 */}
      <ScrollToTop />
    </Box>
  );
};

export const getServerSideProps: GetServerSideProps<EditPostPageProps> = async (context) => {
  const { id } = context.params as { id: string };
  const session = await getServerSession(context.req, context.res, authOptions);
  const post = getPostById(id);
  context.res.setHeader('Cache-Control', 'private, no-store');
  if (!session?.user?.email) return { redirect: { destination: '/auth/login', permanent: false } };
  if (post && !canManagePost(post, session.user.email)) return { notFound: true };

  if (!post) {
    return {
      notFound: true,
    };
  }

  return {
    props: {
      post: toPublicPost(post),
      translationStatus: postTranslationStatus(id),
      initialRevision: postEditRevision(post),
      initialLanguage: isPostLanguage(context.query.lang) ? context.query.lang : null,
    },
  };
};

export default function EditPostRoute(props: EditPostPageProps) {
  return <EditPostPage key={props.post?.id} {...props} />;
}
