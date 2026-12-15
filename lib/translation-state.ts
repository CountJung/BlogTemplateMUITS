import type { BlogPost, PostLanguage, PostTranslation, PostTranslationText } from '../types/blog';

export function isPostLanguage(value: unknown): value is PostLanguage {
  return value === 'ko' || value === 'en';
}

export function oppositeLanguage(value: PostLanguage): PostLanguage {
  return value === 'ko' ? 'en' : 'ko';
}

export function suggestPostLanguage(title: string, content: string, fallback: PostLanguage): PostLanguage {
  const prose = (title + '\n' + content.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '')
    .replace(/`[^`\n]+`|https?:\/\/\S+/g, '')).slice(0, 8000);
  const ko = prose.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  const en = prose.match(/[a-z]/gi)?.length ?? 0;
  return ko >= 3 && ko >= en / 5 ? 'ko' : en >= 3 ? 'en' : fallback;
}

export function validTranslationText(value: unknown): value is PostTranslationText {
  if (!value || typeof value !== 'object') return false;
  const { title, excerpt, content } = value as Partial<PostTranslationText>;
  return typeof title === 'string' && title.trim().length > 0 && title.length <= 300 &&
    typeof excerpt === 'string' && excerpt.length <= 1000 &&
    typeof content === 'string' && content.trim().length > 0 && content.length <= 500000;
}

export function publishedTranslation(post: Pick<BlogPost, 'sourceLanguage' | 'translation'>): PostTranslation | undefined {
  const tr = post.translation;
  if (tr && isPostLanguage(post.sourceLanguage) && tr.language === oppositeLanguage(post.sourceLanguage) &&
    typeof tr.manual === 'boolean' && validTranslationText(tr)) {
    return { language: tr.language, title: tr.title, excerpt: tr.excerpt, content: tr.content, manual: tr.manual };
  }
}
