import { memo, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Check, Copy } from 'lucide-react';
import 'katex/dist/katex.min.css';

interface ChatMarkdownContentProps {
  readonly content: string;
  readonly isUser?: boolean;
}

/**
 * 将模型常见的 LaTeX 定界符 `\[ ... \]` 与 `\( ... \)` 规范化为 `remark-math` 原生支持的 `$$ ... $$` 与 `$ ... $`，
 * 同时严格跳过围栏代码块（```...```）与行内代码（`...`），防止误伤普通代码。
 */
function normalizeMathDelimiters(raw: string): string {
  if (!raw.includes('\\(') && !raw.includes('\\[')) {
    return raw;
  }

  // 按围栏代码块切分，奇数段为代码块内部，原样保留
  const fenceParts = raw.split(/(```[\s\S]*?```)/g);
  return fenceParts
    .map((segment, segIdx) => {
      if (segIdx % 2 === 1) return segment;
      // 再按行内反引号切分，奇数段为行内代码，原样保留
      const inlineParts = segment.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((part, partIdx) => {
          if (partIdx % 2 === 1) return part;
          // 块级公式 \[ ... \] -> $$ ... $$
          const withDisplay = part.replace(
            /\\\[([\s\S]+?)\\\]/g,
            (_m, expr: string) => `\n$$\n${expr.trim()}\n$$\n`,
          );
          // 行内公式 \( ... \) -> $ ... $
          return withDisplay.replace(
            /\\\((.+?)\\\)/g,
            (_m, expr: string) => `$${expr.trim()}$`,
          );
        })
        .join('');
    })
    .join('');
}

function extractCodeText(children: ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractCodeText).join('');
  if (children && typeof children === 'object' && 'props' in children) {
    const props = (children as { props?: { children?: ReactNode } }).props;
    return extractCodeText(props?.children);
  }
  return '';
}

function CodeBlockPre({ children }: { readonly children?: ReactNode }) {
  const [copied, setCopied] = useState(false);

  const langMatch = (() => {
    if (children && typeof children === 'object' && 'props' in children) {
      const className = (children as { props?: { className?: string } }).props?.className ?? '';
      const m = /language-([\w+-]+)/i.exec(className);
      return m?.[1] ?? '';
    }
    return '';
  })();

  const handleCopy = () => {
    const text = extractCodeText(children).replace(/\n$/, '');
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-[#F4EFE6]/14 bg-[#060A14]">
      <div className="flex items-center justify-between border-b border-[#F4EFE6]/10 bg-white/[0.03] px-2.5 py-1 text-[10px] text-[#94A3B8]">
        <span className="font-mono uppercase tracking-wider">{langMatch || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[#CBD5E1] transition hover:bg-white/10 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-2.5 w-2.5 text-emerald-400" />
              <span className="text-emerald-300">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-2.5 w-2.5" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-[#E2E8F0]">
        {children}
      </pre>
    </div>
  );
}

export const ChatMarkdownContent = memo(function ChatMarkdownContent({
  content,
  isUser = false,
}: ChatMarkdownContentProps) {
  const normalized = useMemo(() => normalizeMathDelimiters(content), [content]);

  return (
    <div
      className={`terra-chat-md break-words text-[12px] leading-relaxed ${
        isUser ? 'text-[#E0F2FE]' : 'text-[#F4EFE6]'
      }`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        components={{
          h1: ({ children }) => (
            <h1 className="mb-1.5 mt-2.5 border-b border-[#F4EFE6]/12 pb-1 text-[14px] font-bold text-white first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-1.5 mt-2.5 text-[13px] font-bold text-[#FEF3C7] first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-1 mt-2 text-[12.5px] font-bold text-[#BAE6FD] first:mt-0">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="mb-1 mt-1.5 text-[12px] font-semibold text-[#E2E8F0] first:mt-0">
              {children}
            </h4>
          ),
          p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-4 first:mt-0 last:mb-0">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 list-decimal space-y-1 pl-4 first:mt-0 last:mb-0">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 rounded-r-lg border-l-2 border-[#38BDF8]/70 bg-[#38BDF8]/8 px-2.5 py-1.5 text-[#CBD5E1]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-2.5 border-[#F4EFE6]/14" />,
          strong: ({ children }) => <strong className="font-bold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-[#E2E8F0]">{children}</em>,
          del: ({ children }) => <del className="text-[#94A3B8] line-through">{children}</del>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#7DD3FC] underline decoration-[#38BDF8]/50 underline-offset-2 hover:text-[#BAE6FD]"
            >
              {children}
            </a>
          ),
          pre: ({ children }) => <CodeBlockPre>{children}</CodeBlockPre>,
          code: ({ className, children, ...rest }) => {
            const isBlock = Boolean(className && /language-|math-/.test(className));
            if (isBlock) {
              return (
                <code className={className} {...rest}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="rounded bg-[#060A14]/90 px-1.5 py-0.5 font-mono text-[11px] text-[#FDE68A] ring-1 ring-[#F4EFE6]/10"
                {...rest}
              >
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-xl border border-[#F4EFE6]/14 bg-[#070C18]/90">
              <table className="w-full border-collapse text-left text-[11px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-[#F4EFE6]/14 bg-white/[0.04] text-[#BAE6FD]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-[#F4EFE6]/8">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-white/[0.02]">{children}</tr>,
          th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold">{children}</th>,
          td: ({ children }) => <td className="px-2.5 py-1.5 text-[#E2E8F0]">{children}</td>,
          input: ({ type, checked }) =>
            type === 'checkbox' ? (
              <input
                type="checkbox"
                checked={Boolean(checked)}
                readOnly
                className="mr-1.5 align-middle accent-[#38BDF8]"
              />
            ) : null,
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
});
