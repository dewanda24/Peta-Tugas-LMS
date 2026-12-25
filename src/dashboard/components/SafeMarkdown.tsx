import React from 'react';
import { safeHttpUrl } from './uiHelpers';

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={`${keyPrefix}-l-${idx++}`}
            href={safeHttpUrl(linkMatch[2])}
            target="_blank"
            rel="noreferrer"
            className="text-indigo-600 underline hover:text-indigo-800"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-bold text-slate-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="px-1 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}-i-${idx++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Pure React Markdown renderer (zero dangerouslySetInnerHTML) for safe draft preview.
 */
export function SafeMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let bIdx = 0;

  const isTableSep = (line: string) =>
    /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const cls =
        level === 1
          ? 'text-base font-bold text-slate-900 mt-3 mb-1'
          : level === 2
            ? 'text-sm font-bold text-indigo-900 mt-2.5 mb-1'
            : 'text-xs font-bold text-slate-800 mt-2 mb-0.5';
      blocks.push(
        <div key={`h-${bIdx++}`} className={cls}>
          {renderInline(hMatch[2], `h${bIdx}`)}
        </div>,
      );
      i++;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const splitRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${bIdx++}`} className="overflow-x-auto my-2">
          <table className="w-full text-xs border-collapse border border-slate-300">
            <thead>
              <tr className="bg-slate-100">
                {headers.map((h, ci) => (
                  <th key={ci} className="border border-slate-300 px-2.5 py-1.5 text-left font-bold">
                    {renderInline(h, `th-${bIdx}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="even:bg-slate-50">
                  {row.map((cell, ci) => (
                    <td key={ci} className="border border-slate-300 px-2.5 py-1.5 align-top">
                      {renderInline(cell, `td-${bIdx}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (line.startsWith('> ')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        qLines.push(lines[i].slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={`q-${bIdx++}`}
          className="border-l-4 border-indigo-300 bg-indigo-50/50 pl-3 py-1.5 my-1.5 text-xs text-slate-700"
        >
          {qLines.map((ql, qi) => (
            <div key={qi}>{renderInline(ql, `q-${bIdx}-${qi}`)}</div>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${bIdx++}`} className="list-disc pl-5 my-1.5 space-y-1 text-xs text-slate-800">
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, `ul-${bIdx}-${ii}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${bIdx++}`} className="list-decimal pl-5 my-1.5 space-y-1 text-xs text-slate-800">
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, `ol-${bIdx}-${ii}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !lines[i].startsWith('> ')
    ) {
      pLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${bIdx++}`} className="text-xs text-slate-800 leading-relaxed my-1.5">
        {pLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${bIdx}-${pi}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return <div className="space-y-1">{blocks}</div>;
}
