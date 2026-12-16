import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { PostLanguage, PostTranslationText } from '../types/blog';
import { finishPostTranslation, getPendingPostTranslation } from './posts';
import { validTranslationText } from './translation-state';

type Span = { start: number; end: number; value: string; diagram?: 'node' | 'message' };
type SyntaxNode = { type: string; lang?: string | null; value?: string; position?: { start: { offset?: number }; end: { offset?: number } }; children?: SyntaxNode[] };
const markdownOptions = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

// Recognize only unambiguous text slots in supported diagrams. Leave unknown Mermaid syntax intact.
function diagramSpans(raw: string, start: number, spans: Span[], needsTranslation: RegExp) {
  const lines = raw.split('\n');
  if (!/^ {0,3}[`~]{3,}mermaid\s*$/i.test(lines[0])) return;
  const header = lines[1]?.trim() ?? '';
  const flow = /^(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)$/.test(header);
  const sequence = header === 'sequenceDiagram';
  if ((!flow && !sequence) || raw.length > 8192 || raw.includes('%%{')) return;
  const id = '[A-Za-z_][A-Za-z0-9_]*';
  const label = '[^\\[\\]"<>|#`]+';
  const node = id + '(?:\\[(?:"' + label + '"|' + label + ')\\])?';
  const flowLine = new RegExp('^\\s*' + node +
    '(?:\\s*(?:-->|---|==>|-\\.->)(?:\\s*\\|' + label + '\\|)?\\s*' + node + ')*\\s*$');
  const sequenceLine = new RegExp('^(\\s*(?:' + id + '\\s*(?:-->>|->>|-->|->|--x|-x|--\\)|-\\))\\s*' + id +
    '\\s*:\\s*|(?:participant|actor)\\s+' + id + '\\s+as\\s+|Note\\s+(?:left of|right of|over)\\s+' +
    id + '(?:\\s*,\\s*' + id + ')?\\s*:\\s*))([^<>#;`]+?)\\s*$');
  let offset = start;
  for (const [index, line] of lines.entries()) {
    if (index > 1 && flow && flowLine.test(line)) {
      for (const match of line.matchAll(/\[("[^"\]]+"|[^"\]]+)\]|\|([^|]+)\|/g)) {
        const source = match[1] ?? match[2];
        const value = source.replace(/^"|"$/g, '').trim();
        const from = offset + match.index + 1;
        if (needsTranslation.test(value)) spans.push({ start: from, end: from + source.length, value, diagram: match[1] ? 'node' : 'message' });
      }
    } else if (index > 1 && sequence) {
      const match = sequenceLine.exec(line);
      if (match && needsTranslation.test(match[2])) {
        const from = offset + match[1].length;
        spans.push({ start: from, end: from + match[2].length, value: match[2], diagram: 'message' });
      }
    }
    offset += line.length + 1;
  }
}

function proseSpans(markdown: string, locale: PostLanguage): Span[] {
  const spans: Span[] = [];
  const needsTranslation = locale === 'ko' ? /\p{Script=Hangul}/u : /[a-zA-Z]/;
  function visit(node: SyntaxNode) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (node.type === 'code' && node.lang?.toLowerCase() === 'mermaid' && start !== undefined && end !== undefined) {
      diagramSpans(markdown.slice(start, end), start, spans, needsTranslation);
      return;
    }
    if (['code', 'inlineCode', 'html', 'image', 'imageReference', 'definition', 'linkReference'].includes(node.type)) return;
    if (node.type === 'text' && node.value && start !== undefined && end !== undefined &&
      needsTranslation.test(node.value) && !/^(?:https?:\/\/|mailto:|www\.)/.test(node.value.trim()) &&
      !/^[\w./-]+@[\w.-]+\.[a-z]{2,}$/i.test(node.value.trim())) {
      spans.push({ start, end, value: node.value });
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(fromMarkdown(markdown, markdownOptions));
  return spans;
}

// Preserve links, ordinary code and Markdown structure; translate only recognized Mermaid labels.
export async function translatePostText(locale: PostLanguage, post: PostTranslationText,
  translate: (values: string[]) => Promise<string[]>): Promise<PostTranslationText> {
  const spans = proseSpans(post.content, locale);
  const fields = [post.title, post.excerpt, ...spans.map(s => s.value.trim())];
  if (fields.length > 800) throw Error('too_many_fragments');
  const translated: string[] = [];
  for (let offset = 0; offset < fields.length; offset += 12) {
    const values = fields.slice(offset, offset + 12);
    const result = await translate(values);
    if (!Array.isArray(result) || result.length !== values.length ||
      result.some((v, i) => typeof v !== 'string' || (values[i].trim() && !v.trim()))) throw Error('invalid_translation');
    translated.push(...result.map(v => v.replace(/\s+/g, ' ').trim()));
  }
  let content = post.content;
  for (let i = spans.length - 1; i >= 0; i--) {
    const { start, end, value, diagram } = spans[i];
    const localized = translated[i + 2];
    if (diagram) {
      // Skip ambiguous output instead of letting it become diagram syntax.
      if (/^[\p{L}\p{M}\p{N}\p{Zs}.,?!+/_’'·:()–—-]+$/u.test(localized)) {
        const label = diagram === 'node' ? '"' + localized + '"' : localized;
        content = content.slice(0, start) + label + content.slice(end);
      }
      continue;
    }
    const safe = localized.replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-]/g, '\\$&');
    content = content.slice(0, start) + (value.match(/^\s+/)?.[0] ?? '') + safe + (value.match(/\s+$/)?.[0] ?? '') + content.slice(end);
  }
  const result = { title: translated[0], excerpt: translated[1], content };
  if (!validTranslationText(result)) throw Error('invalid_translation_length');
  return result;
}

export class TranslationUnavailable extends Error {}

type BatchTranslator = (locale: PostLanguage, text: string[]) => Promise<string[]>;

export async function processPendingTranslation(translate: BatchTranslator) {
  const post = getPendingPostTranslation();
  if (!post) return 'idle';
  let result = null;
  try {
    result = await translatePostText(post.locale, post, text => translate(post.locale, text));
  } catch (error) {
    if (error instanceof TranslationUnavailable) return 'deferred';
    // No post content or upstream response in logs.
    console.warn('[blog-translation] Job failed; see translation status in the editor.');
  }
  return finishPostTranslation(post.id, post.key, result) ? (result ? 'translated' : 'retry') : 'superseded';
}

let initialized = false;
export function initTranslationWorker() {
  if (initialized || process.env.BLOG_LOCAL_TRANSLATION !== '1' || process.env.NEXT_PHASE === 'phase-production-build') return;
  initialized = true;
  let active = false;
  async function tick() {
    if (active) return;
    active = true;
    try {
      await processPendingTranslation(async (source, text) => {
        let response: Response;
        try {
          response = await fetch('http://translator:5000/translate', {
            method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source, text }), signal: AbortSignal.timeout(180_000),
          });
        } catch {
          // DNS/startup/connection failures do not make a post revision invalid.
          throw new TranslationUnavailable('translation_transport_unavailable');
        }
        if ([502, 504].includes(response.status)) throw new TranslationUnavailable('translation_gateway_unavailable');
        if (!response.ok) throw Error('translation_service_rejected_batch');
        return await response.json();
      });
    } catch {
      console.warn('[blog-translation] Translation storage temporarily unavailable.');
    } finally {
      active = false;
    }
  }
  setInterval(() => { void tick(); }, 15_000).unref();
}
