import { oppositeLanguage, validTranslationText } from '../../lib/translation-state';
import PostLanguageTabs, { editorTabId, editorPanelId, postLanguageLabel } from '../../components/PostLanguageTabs';
import type { PostLanguage, PostTranslationText } from '../../types/blog';
import BlogMarkdown from '../../components/BlogMarkdown';
import React, { useState } from 'react';
import type { NextPage } from 'next';
import {
  Box,
  Paper,
  Typography,
  TextField,
  Button,
  Chip,
  Alert,
  CircularProgress,
} from '@mui/material';
import {
  Save as SaveIcon,
  Preview as PreviewIcon,
  Add as AddIcon,
} from '@mui/icons-material';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import { CreatePostPageState, FileAttachment } from '../../types/blog';
import FileUploader from '../../components/FileUploader';
import { useLanguage } from '../../contexts/LanguageContext';
import ScrollToTop from '../../components/ScrollToTop';

const CreatePostPage: NextPage = () => {
  const { t, language } = useLanguage();
  const { data: session, status } = useSession();
  const router = useRouter();
  
  const [formData, setFormData] = useState<CreatePostPageState['formData']>({
    id: '',
    title: '',
    content: '',
    excerpt: '',
    author: '',
    tags: [],
    attachments: [],
  });
  
  const [selection, setSelection] = useState<PostLanguage>();
  const active = selection ?? language;
  const [localized, setLocalized] = useState<Record<PostLanguage, PostTranslationText>>({
    ko: { title: '', excerpt: '', content: '' }, en: { title: '', excerpt: '', content: '' },
  });
  const activeText = localized[active];
  const otherText = localized[oppositeLanguage(active)];
  const bothValid = validTranslationText(activeText) && validTranslationText(otherText);
  const otherStarted = Object.values(otherText).some(value => value.trim());
  const ready = validTranslationText(activeText) && (!otherStarted || bothValid);
  const [newTag, setNewTag] = useState<string>('');
  const [isPreview, setIsPreview] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');

  // 로그인하지 않은 경우 로그인 페이지로 리디렉션
  // 글쓰기 권한이 없는 경우 메인 페이지로 리디렉션
  React.useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/auth/login');
    } else if (status === 'authenticated' && session?.permissions && !session.permissions.canWrite) {
      router.push('/');
    }
  }, [status, session, router]);

  const handleInputChange = (field: keyof PostTranslationText, value: string) =>
    setLocalized(previous => ({ ...previous, [active]: { ...previous[active], [field]: value } }));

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
    if (!ready || isLoading || success || uploadBusy) return;
    setIsLoading(true);
    setError('');
    setSuccess('');

    try {
      // ID 생성 (제목을 기반으로 URL-safe한 형태로)
      const id = activeText.title
        .toLowerCase()
        .replace(/[^a-z0-9가-힣]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') + '-' + Date.now();

      const postData = {
        id,
        ...activeText,
        sourceLanguage: active,
        ...(bothValid ? { manualTranslation: otherText } : {}),
        excerpt: activeText.excerpt || activeText.content.substring(0, 200) + '...',
        tags: formData.tags,
        author: session?.user?.name || t('anonymous'),
        date: new Date().toISOString().split('T')[0],
        views: 0,
        attachments: formData.attachments || [],
      };

      const response = await fetch('/api/posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(postData),
      });

      if (response.ok) {
        setSuccess(t('postCreated'));
        setTimeout(() => {
          router.push(`/blog/${id}`);
        }, 1500);
      } else {
        if (response.status === 413) { setError(t('postLanguages.tooLarge')); return; }
        const errorData = await response.json();
        setError(errorData.message || t('errorCreatingPost'));
      }
    } catch (error) {
      setError(t('networkError'));
      console.error('Error saving post:', error);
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
    return null; // 리디렉션 중
  }

  // 글쓰기 권한이 없는 경우
  if (session.permissions && !session.permissions.canWrite) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <Alert severity="warning">
          글쓰기 권한이 없습니다. 관리자에게 문의하세요.
        </Alert>
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        {t('createNewPost')}
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {success && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {success}
        </Alert>
      )}

      <Box sx={{
        display: 'grid',
        gridTemplateColumns: isPreview ? { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) minmax(0,1fr)' } : 'minmax(0,1fr)',
        gap: 3
      }}>
        {/* 입력 폼 */}
        <Box>
          <Paper sx={{ p: 3 }}>
            <Typography variant="h6" gutterBottom>
              {t('postInfo')}
            </Typography>

            <PostLanguageTabs active={active} onChange={setSelection} disabled={isLoading || !!success || uploadBusy} />
            <Box role="tabpanel" id={editorPanelId(active)} aria-labelledby={editorTabId(active)} lang={active}>
              <Typography color="text.secondary" variant="body2">
                {t('postLanguages.createNote', { language: postLanguageLabel(active, language) })}
              </Typography>
              <TextField fullWidth required label={t('title')} value={activeText.title} margin="normal"
                onChange={e => handleInputChange('title', e.target.value)} disabled={isLoading || !!success}
                slotProps={{ htmlInput: { maxLength: 300 } }} />
              <TextField fullWidth label={`${t('excerpt')} (${t('optional')})`} value={activeText.excerpt} margin="normal"
                onChange={e => handleInputChange('excerpt', e.target.value)} disabled={isLoading || !!success}
                multiline rows={2} helperText={t('excerptHelper')} slotProps={{ htmlInput: { maxLength: 1000 } }} />
            <TextField
              fullWidth
              label={`${t('content')} (Markdown)`}
              value={activeText.content}
              onChange={(e) => handleInputChange('content', e.target.value)}
              margin="normal"
              multiline
              minRows={9}
              maxRows={18}
              disabled={isLoading || !!success}
              required
              helperText={t('markdownHelper')}
            />

            </Box>
            {otherStarted && !validTranslationText(otherText) && <Alert severity="info" sx={{ my: 2 }}>
              {t('postLanguages.incomplete', { language: postLanguageLabel(oppositeLanguage(active), language) })}
            </Alert>}
            {/* 태그 입력 */}
            <Box sx={{ mt: 2, mb: 2 }}>
              <Typography variant="subtitle2" gutterBottom>
                {t('tags')}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, mb: 1, flexWrap: 'wrap' }}>
                {formData.tags.map((tag: string) => (
                  <Chip
                    key={tag}
                    label={tag}
                    onDelete={() => handleRemoveTag(tag)}
                    color="primary"
                    variant="outlined"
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
                />
                <Button
                  variant="outlined"
                  size="small"
                  onClick={handleAddTag}
                  startIcon={<AddIcon />}
                >
                  {t('add')}
                </Button>
              </Box>
            </Box>

            {/* 파일 업로더 */}
            <FileUploader
              attachments={formData.attachments || []}
              onAttachmentsChange={(attachments: FileAttachment[]) => 
                setFormData(prev => ({ ...prev, attachments }))
              }
              postDate={new Date().toISOString().split('T')[0]}
              maxFiles={1000}
              disabled={isLoading || !!success}
              onUploadBusy={setUploadBusy}
            />

            <Box sx={{ mt: 3, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              <Button
                variant="contained"
                sx={{ textTransform: 'none' }}
                onClick={handleSubmit}
                disabled={!ready || isLoading || !!success || uploadBusy}
                startIcon={isLoading ? <CircularProgress size={20} /> : <SaveIcon />}
              >
                {isLoading ? t('saving') : bothValid ? t('postLanguages.publishBoth') : t('postLanguages.publishOne', { language: postLanguageLabel(active, language) })}
              </Button>
              
              <Button
                variant="outlined"
                onClick={() => setIsPreview(!isPreview)}
                startIcon={<PreviewIcon />}
              >
                {isPreview ? t('hidePreview') : t('preview')}
              </Button>
            </Box>
          </Paper>
        </Box>

        {/* 미리보기 */}
        {isPreview && (
          <Box>
            <Paper lang={active} sx={{ p: 3, minWidth: 0 }}>
              <Typography variant="h6" gutterBottom>
                {t('preview')} · {postLanguageLabel(active, language)}
              </Typography>
              
              <Typography variant="h5" component="h2" gutterBottom>
                {activeText.title || t('titlePlaceholder')}
              </Typography>

              {formData.tags.length > 0 && (
                <Box sx={{ mb: 2, display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {formData.tags.map((tag: string) => (
                    <Chip key={tag} label={tag} size="small" color="primary" />
                  ))}
                </Box>
              )}

              <Box
                sx={{
                  '& h1, & h2, & h3, & h4, & h5, & h6': {
                    mt: 2,
                    mb: 1,
                  },
                  '& p': {
                    mb: 1,
                  },
                  '& pre': {
                    backgroundColor: '#f5f5f5',
                    p: 2,
                    borderRadius: 1,
                    overflow: 'auto',
                  },
                  '& code': {
                    backgroundColor: '#f5f5f5',
                    padding: '2px 4px',
                    borderRadius: 1,
                    fontSize: '0.875em',
                  },
                }}
              >
                <BlogMarkdown>
                  {activeText.content || `*${t('contentPlaceholder')}*`}
                </BlogMarkdown>
              </Box>
            </Paper>
          </Box>
        )}
      </Box>

      {/* 맨 위로 가기 버튼 */}
      <ScrollToTop />
    </Box>
  );
};

export default CreatePostPage;
