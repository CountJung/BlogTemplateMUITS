import { Tab, Tabs } from '@mui/material';
import { useLanguage } from '../contexts/LanguageContext';
import type { PostLanguage } from '../types/blog';

export const postLanguageName = (language: PostLanguage) => language === 'ko' ? '한국어' : 'English';
export const postLanguageLabel = (value: PostLanguage, ui: PostLanguage) =>
  ui === 'ko' ? (value === 'ko' ? '한국어' : '영문') : (value === 'ko' ? 'Korean' : 'English');
export const editorTabId = (language: PostLanguage) => 'editor-language-' + language;
export const editorPanelId = (language: PostLanguage) => 'editor-content-' + language;

export default function PostLanguageTabs({ active, onChange, disabled }: {
  active: PostLanguage; onChange: (value: PostLanguage) => void; disabled: boolean;
}) {
  const { t } = useLanguage();
  return <Tabs value={active} onChange={(_event, value: PostLanguage) => onChange(value)}
    variant="fullWidth" aria-label={t('postLanguages.label')}
    sx={{ mb: 2, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', minWidth: 0 } }}>
    {(['ko', 'en'] as const).map(value => <Tab key={value} id={editorTabId(value)}
      aria-controls={editorPanelId(value)} value={value} disabled={disabled} label={postLanguageName(value)} />)}
  </Tabs>;
}
