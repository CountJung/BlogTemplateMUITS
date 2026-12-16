import { isValidElement, type ComponentPropsWithoutRef, type ReactNode, useEffect, useId, useState } from 'react';
import { Box, Table, TableCell, TableContainer, TableHead, TableBody, TableRow } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ReactMarkdown, { type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { useLanguage } from '../contexts/LanguageContext';

type Outcome = { source: string; image?: string };
let mermaidLoader: Promise<typeof import('mermaid')['default']> | undefined;

function getMermaid() {
  return mermaidLoader ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      suppressErrorRendering: true,
      maxTextSize: 8192,
      maxEdges: 150,
      theme: 'default',
    });
    return mermaid;
  });
}

// Keep author-controlled configuration and HTML/interactive diagrams outside this surface.
const supportedHeader = /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram)(?:\s|$)/;

function Diagram({ source }: { source: string }) {
  const { language } = useLanguage();
  const id = 'blog-mermaid-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [result, setResult] = useState<Outcome>();
  const input = source.trim();
  const allowed = input.length <= 8192 && supportedHeader.test(input) && !input.includes('%%{');
  const current = result?.source === source ? result : undefined;

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    void getMermaid().then(async (mermaid) => {
      if (!active) return;
      const { svg } = await mermaid.render(id, input);
      if (active) setResult({ source, image: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) });
    }).catch(() => { if (active) setResult({ source }); });
    return () => { active = false; };
  }, [allowed, id, input, source]);

  if (!current?.image) {
    const failed = !allowed || Boolean(current);
    return <Box component="figure" data-mermaid-state={failed ? 'fallback' : 'loading'} sx={{ mx: 0, my: 2, minWidth: 0 }}>
      {failed && <Box component="figcaption" sx={{ fontSize: '0.875rem', color: 'text.secondary', mb: 1, overflowWrap: 'anywhere' }}>
        {language === 'ko' ? 'Mermaid 도식을 표시할 수 없어 원문 코드를 보여줍니다.' : 'This Mermaid diagram could not be rendered. The original code is shown below.'}
      </Box>}
      <Box component="pre" sx={{ overflowX: 'auto', maxWidth: '100%', m: 0 }}><code>{source}</code></Box>
    </Box>;
  }
  return <figure data-mermaid-state="rendered" style={{ margin: '1rem 0', padding: '0.75rem', borderRadius: '0.5rem', background: '#fff', overflow: 'auto' }}>
    {/* SVG remains an image: no DOM injection, script execution, or Mermaid mouse bindings. */}
    <img src={current.image} alt={language === 'ko' ? 'Mermaid 도식' : 'Mermaid diagram'} style={{ display: 'block', maxWidth: '100%', height: 'auto', margin: 'auto' }} />
  </figure>;
}

function MarkdownPre({ children, node, ...props }: ComponentPropsWithoutRef<'pre'> & ExtraProps) {
  void node;
  if (isValidElement<{ className?: string; children?: ReactNode }>(children) &&
      children.type === 'code' &&
      children.props.className?.split(/\s+/).some(name => /^language-mermaid$/i.test(name)) &&
      typeof children.props.children === 'string') {
    return <Diagram source={children.props.children} />;
  }
  return <pre {...props}>{children}</pre>;
}

const components = {
  pre: MarkdownPre,
  table: ({ children }: ComponentPropsWithoutRef<'table'> & ExtraProps) => (
    <TableContainer component={Box} sx={{ my: 2, maxWidth: '100%' }}>
      <Table size="small" sx={theme => ({ width: 'auto', minWidth: { xs: '100%', sm: 0 }, '& .MuiTableCell-root': {
        border: 1, borderColor: alpha(theme.palette.text.primary, 0.28), verticalAlign: 'top', overflowWrap: 'anywhere',
      }, '& .MuiTableCell-head': { bgcolor: 'action.hover', fontWeight: 700 } })}>
        {children}
      </Table>
    </TableContainer>
  ),
  thead: ({ children }: ComponentPropsWithoutRef<'thead'>) => <TableHead>{children}</TableHead>,
  tbody: ({ children }: ComponentPropsWithoutRef<'tbody'>) => <TableBody>{children}</TableBody>,
  tr: ({ children }: ComponentPropsWithoutRef<'tr'>) => <TableRow>{children}</TableRow>,
  th: ({ children, style }: ComponentPropsWithoutRef<'th'>) => <TableCell scope="col" style={style}>{children}</TableCell>,
  td: ({ children, style }: ComponentPropsWithoutRef<'td'>) => <TableCell style={style}>{children}</TableCell>,
};
export default function BlogMarkdown({ children }: { children: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { plainText: ['mermaid', 'Mermaid', 'MERMAID'] }]]} components={components}>
    {children}
  </ReactMarkdown>;
}
