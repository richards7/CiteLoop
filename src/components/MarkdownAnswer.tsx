import type { ReactNode } from 'react';
import type { CitationItem } from '../shared/types.ts';

interface MarkdownAnswerProps {
  content: string;
  citations: CitationItem[];
  onSelectCitation: (index: number) => void;
}

function renderInlineFormatting(
  text: string,
  citations: CitationItem[],
  onSelectCitation: (index: number) => void,
  keyPrefix: string
): ReactNode[] {
  // Tokenize bold (**...**), inline code (`...`), italic (*...*), and citations ([1])
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[\d+\])/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (!part) return null;

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-slate-900">
          {renderInlineFormatting(
            part.slice(2, -2),
            citations,
            onSelectCitation,
            `${key}-b`
          )}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.85em] text-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="italic text-slate-700">
          {part.slice(1, -1)}
        </em>
      );
    }

    const citationMatch = /^\[(\d+)\]$/.exec(part);
    if (citationMatch) {
      const citationNumber = Number(citationMatch[1]);
      const found = citations.find((c) => c.index === citationNumber);
      if (found) {
        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelectCitation(citationNumber)}
            title={`${found.title} (${found.domain})`}
            className="mx-0.5 inline-flex items-center justify-center rounded px-1 py-0.5 align-baseline font-mono text-[11px] font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 transition-colors hover:bg-blue-50 hover:text-blue-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            [{citationNumber}]
          </button>
        );
      }
      return null;
    }

    return <span key={key}>{part}</span>;
  });
}

export function MarkdownAnswer({
  content,
  citations,
  onSelectCitation,
}: MarkdownAnswerProps) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-5 border-slate-200" />);
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const headingClass =
        level === 1
          ? 'mt-5 mb-2 text-lg font-semibold text-slate-900 first:mt-0'
          : level === 2
            ? 'mt-5 mb-2 text-base font-semibold text-slate-900 first:mt-0'
            : 'mt-4 mb-1.5 text-sm font-semibold text-slate-900 first:mt-0';
      blocks.push(
        <h3 key={`h-${i}`} className={headingClass}>
          {renderInlineFormatting(headingText, citations, onSelectCitation, `h-${i}`)}
        </h3>
      );
      i += 1;
      continue;
    }

    // Unordered list block
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${startIdx}`}
          className="my-3 space-y-2 pl-5 list-disc text-[15px] leading-relaxed text-slate-700"
        >
          {items.map((item, itemIdx) => (
            <li key={`li-${startIdx}-${itemIdx}`}>
              {renderInlineFormatting(
                item,
                citations,
                onSelectCitation,
                `li-${startIdx}-${itemIdx}`
              )}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list block
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${startIdx}`}
          className="my-3 space-y-2 pl-5 list-decimal text-[15px] leading-relaxed text-slate-700"
        >
          {items.map((item, itemIdx) => (
            <li key={`oli-${startIdx}-${itemIdx}`}>
              {renderInlineFormatting(
                item,
                citations,
                onSelectCitation,
                `oli-${startIdx}-${itemIdx}`
              )}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (group adjacent non-special lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p
        key={`p-${startIdx}`}
        className="my-3 text-[15px] leading-relaxed text-slate-700 first:mt-0"
      >
        {renderInlineFormatting(
          paraLines.join(' '),
          citations,
          onSelectCitation,
          `p-${startIdx}`
        )}
      </p>
    );
  }

  return <div className="max-w-[72ch]">{blocks}</div>;
}
