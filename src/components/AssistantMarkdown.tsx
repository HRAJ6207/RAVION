import React from 'react';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'bold'; children: InlineNode[] }
  | { type: 'italic'; children: InlineNode[] }
  | { type: 'boldItalic'; children: InlineNode[] }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string };

export interface ListItemNode {
  content: InlineNode[];
  indent: number;
  sublist?: { ordered: boolean; items: ListItemNode[] };
  blocks?: BlockNode[];
}

export type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; content: InlineNode[] }
  | { type: 'paragraph'; lines: InlineNode[][] }
  | { type: 'list'; ordered: boolean; start?: number; items: ListItemNode[] }
  | { type: 'blockquote'; lines: InlineNode[][] }
  | { type: 'callout'; blocks: BlockNode[] }
  | { type: 'code'; language?: string; value: string }
  | { type: 'hr' };

function sanitizeLinkHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.href;
    }
  } catch {
    // Allow bare ravion.ai.studio-style domain only if safe, otherwise reject non-http schemes
    if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?$/i.test(trimmed)) {
      return `https://${trimmed}`;
    }
  }
  return null;
}

export function parseInlineMarkdown(input: string, depth: number = 0): InlineNode[] {
  if (!input) return [];
  if (depth > 4) return [{ type: 'text', value: input }];

  const nodes: InlineNode[] = [];
  let i = 0;
  let textBuffer = '';

  const flushText = () => {
    if (textBuffer) {
      nodes.push({ type: 'text', value: textBuffer });
      textBuffer = '';
    }
  };

  while (i < input.length) {
    // 1. Escaped markdown character (e.g., \* or \_)
    if (input[i] === '\\' && i + 1 < input.length && /[*_`[\]\\~#>-]/.test(input[i + 1])) {
      textBuffer += input[i + 1];
      i += 2;
      continue;
    }

    // 2. Inline code `...`
    if (input[i] === '`') {
      const closeIdx = input.indexOf('`', i + 1);
      if (closeIdx > i + 1) {
        flushText();
        nodes.push({ type: 'code', value: input.slice(i + 1, closeIdx) });
        i = closeIdx + 1;
        continue;
      }
    }

    // 3. Markdown link [label](url)
    if (input[i] === '[') {
      const labelEnd = input.indexOf(']', i + 1);
      if (labelEnd > i + 1 && input[labelEnd + 1] === '(') {
        const urlEnd = input.indexOf(')', labelEnd + 2);
        if (urlEnd > labelEnd + 2) {
          const label = input.slice(i + 1, labelEnd);
          const rawHref = input.slice(labelEnd + 2, urlEnd);
          const safeHref = sanitizeLinkHref(rawHref);
          flushText();
          if (safeHref) {
            nodes.push({ type: 'link', label, href: safeHref });
          } else {
            nodes.push({ type: 'text', value: label });
          }
          i = urlEnd + 1;
          continue;
        }
      }
    }

    // 4. Bold + Italic ***...*** or ___...___
    if (input.startsWith('***', i) || input.startsWith('___', i)) {
      const delim = input.slice(i, i + 3);
      const closeIdx = input.indexOf(delim, i + 3);
      if (closeIdx > i + 3) {
        flushText();
        nodes.push({
          type: 'boldItalic',
          children: parseInlineMarkdown(input.slice(i + 3, closeIdx), depth + 1),
        });
        i = closeIdx + 3;
        continue;
      }
    }

    // 5. Bold **...** or __...__
    if (input.startsWith('**', i) || input.startsWith('__', i)) {
      const delim = input.slice(i, i + 2);
      const closeIdx = input.indexOf(delim, i + 2);
      if (closeIdx > i + 2) {
        const inner = input.slice(i + 2, closeIdx);
        if (inner.trim().length > 0) {
          flushText();
          nodes.push({
            type: 'bold',
            children: parseInlineMarkdown(inner, depth + 1),
          });
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // 6. Italic *...* or _..._ (avoid breaking snake_case words)
    if (input[i] === '*' || input[i] === '_') {
      const delim = input[i];
      const prevChar = i > 0 ? input[i - 1] : '';
      const nextChar = i + 1 < input.length ? input[i + 1] : '';
      const canOpen =
        nextChar !== '' &&
        nextChar !== ' ' &&
        nextChar !== delim &&
        (delim === '*' || !/[a-zA-Z0-9]/.test(prevChar));

      if (canOpen) {
        let searchFrom = i + 1;
        let closeIdx = -1;
        while (searchFrom < input.length) {
          const candidate = input.indexOf(delim, searchFrom);
          if (candidate === -1) break;
          // Ignore closing marker inside **bold** or preceded by space
          const beforeClose = input[candidate - 1];
          const afterClose = candidate + 1 < input.length ? input[candidate + 1] : '';
          if (
            beforeClose !== ' ' &&
            input[candidate + 1] !== delim &&
            (delim === '*' || !/[a-zA-Z0-9]/.test(afterClose))
          ) {
            closeIdx = candidate;
            break;
          }
          searchFrom = candidate + 1;
        }

        if (closeIdx > i + 1) {
          flushText();
          nodes.push({
            type: 'italic',
            children: parseInlineMarkdown(input.slice(i + 1, closeIdx), depth + 1),
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    textBuffer += input[i];
    i++;
  }

  flushText();
  return nodes;
}

const UNORDERED_LIST_RE = /^(\s*)[*\-+]\s+(.+)$/;
const ORDERED_LIST_RE = /^(\s*)(\d+)\.\s+(.+)$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.+)$/;
const HR_RE = /^\s*(?:---|\*\*\*|___)\s*$/;
const FENCE_OPEN_RE = /^(\s*)```([^\n`]*)$/;
const FENCE_CLOSE_RE = /^\s*```\s*$/;

const SOURCE_CODE_LANGUAGES = new Set([
  'js',
  'javascript',
  'jsx',
  'ts',
  'typescript',
  'tsx',
  'py',
  'python',
  'bash',
  'sh',
  'zsh',
  'shell',
  'powershell',
  'ps1',
  'json',
  'jsonc',
  'yaml',
  'yml',
  'toml',
  'ini',
  'xml',
  'html',
  'css',
  'scss',
  'less',
  'sql',
  'graphql',
  'gql',
  'go',
  'golang',
  'rust',
  'rs',
  'java',
  'kotlin',
  'kt',
  'swift',
  'c',
  'cpp',
  'cc',
  'h',
  'hpp',
  'cs',
  'csharp',
  'php',
  'rb',
  'ruby',
  'dart',
  'scala',
  'r',
  'lua',
  'perl',
  'diff',
  'patch',
  'dockerfile',
  'makefile',
]);

const FENCED_HEADING_MARKER_RE = /^\s{0,3}#{1,6}\s+\S/m;
const FENCED_BOLD_MARKER_RE = /\*\*\S(?:[^*\n]*?\S)?\*\*/;

function getIndentWidth(whitespace: string): number {
  return whitespace.replace(/\t/g, '  ').length;
}

function dedentLines(rawLines: string[]): string[] {
  let minIndent = Infinity;
  for (const line of rawLines) {
    if (!line.trim()) continue;
    const leading = line.match(/^(\s*)/)?.[1] ?? '';
    const width = getIndentWidth(leading);
    if (width < minIndent) {
      minIndent = width;
    }
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return rawLines;
  }
  return rawLines.map((line) => {
    if (!line.trim()) return '';
    let removed = 0;
    let idx = 0;
    while (idx < line.length && removed < minIndent) {
      if (line[idx] === '\t') {
        removed += 2;
        idx++;
      } else if (line[idx] === ' ') {
        removed += 1;
        idx++;
      } else {
        break;
      }
    }
    return line.slice(idx);
  });
}

function isProseMarkdownFence(language: string | undefined, dedentedText: string): boolean {
  const lang = (language || '').trim().toLowerCase().split(/\s+/)[0];
  if (lang && SOURCE_CODE_LANGUAGES.has(lang)) {
    return false;
  }
  return FENCED_HEADING_MARKER_RE.test(dedentedText) || FENCED_BOLD_MARKER_RE.test(dedentedText);
}

function nestListItems(
  flatItems: Array<{
    indent: number;
    ordered: boolean;
    content: InlineNode[];
    blocks?: BlockNode[];
  }>
): ListItemNode[] {
  const roots: ListItemNode[] = [];
  for (const item of flatItems) {
    const lastRoot = roots[roots.length - 1];
    if (lastRoot && item.indent >= lastRoot.indent + 2) {
      if (!lastRoot.sublist) {
        lastRoot.sublist = { ordered: item.ordered, items: [] };
      }
      lastRoot.sublist.items.push({
        content: item.content,
        indent: item.indent,
        blocks: item.blocks,
      });
    } else {
      roots.push({
        content: item.content,
        indent: item.indent,
        blocks: item.blocks,
      });
    }
  }
  return roots;
}

export function parseMarkdownBlocks(markdown: string, depth: number = 0): BlockNode[] {
  const normalized = (markdown || '').replace(/\r\n?/g, '\n');
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank separator lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // 1. Fenced code block ``` (standalone outside list items)
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const language = fenceMatch[2].trim() || undefined;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !FENCE_CLOSE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && FENCE_CLOSE_RE.test(lines[i])) {
        i++;
      }
      blocks.push({ type: 'code', language, value: codeLines.join('\n') });
      continue;
    }

    // 2. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // 3. Heading
    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 4) as 1 | 2 | 3 | 4;
      blocks.push({
        type: 'heading',
        level,
        content: parseInlineMarkdown(headingMatch[2].trim()),
      });
      i++;
      continue;
    }

    // 4. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: InlineNode[][] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        const cleaned = lines[i].replace(/^\s*>\s?/, '');
        if (cleaned.trim()) {
          quoteLines.push(parseInlineMarkdown(cleaned));
        }
        i++;
      }
      if (quoteLines.length > 0) {
        blocks.push({ type: 'blockquote', lines: quoteLines });
      }
      continue;
    }

    // 5. Unordered or Ordered List
    const unorderedStart = line.match(UNORDERED_LIST_RE);
    const orderedStart = line.match(ORDERED_LIST_RE);
    if (unorderedStart || orderedStart) {
      const isOrdered = Boolean(orderedStart);
      const startNum = orderedStart ? parseInt(orderedStart[2], 10) : undefined;
      const baseIndent = getIndentWidth(unorderedStart ? unorderedStart[1] : orderedStart![1]);
      const flatItems: Array<{
        indent: number;
        ordered: boolean;
        content: InlineNode[];
        blocks?: BlockNode[];
      }> = [];
      let justSawBlankLine = false;

      while (i < lines.length) {
        const cur = lines[i];

        // Nested fenced block inside a list item
        const nestedFenceMatch = cur.match(FENCE_OPEN_RE);
        if (nestedFenceMatch && flatItems.length > 0) {
          const fenceIndent = getIndentWidth(nestedFenceMatch[1]);
          const isIndentedFence = fenceIndent > baseIndent;

          if (isIndentedFence || !justSawBlankLine) {
            const fenceLang = nestedFenceMatch[2].trim() || undefined;
            const rawFenceLines: string[] = [];
            let scan = i + 1;
            while (scan < lines.length && !FENCE_CLOSE_RE.test(lines[scan])) {
              rawFenceLines.push(lines[scan]);
              scan++;
            }
            if (scan < lines.length && FENCE_CLOSE_RE.test(lines[scan])) {
              scan++;
            }

            const dedented = dedentLines(rawFenceLines).join('\n');
            const isProse = isProseMarkdownFence(fenceLang, dedented);

            // Unindented source-code fence ends the list so standalone code stays top-level
            if (!isIndentedFence && !isProse) {
              break;
            }

            const prev = flatItems[flatItems.length - 1];
            if (!prev.blocks) prev.blocks = [];

            if (isProse && depth < 3) {
              const innerBlocks = parseMarkdownBlocks(dedented, depth + 1);
              if (innerBlocks.length > 0) {
                prev.blocks.push({ type: 'callout', blocks: innerBlocks });
              }
            } else {
              prev.blocks.push({
                type: 'code',
                language: fenceLang,
                value: dedented,
              });
            }

            i = scan;
            justSawBlankLine = false;
            continue;
          }
        }

        const uMatch = cur.match(UNORDERED_LIST_RE);
        const oMatch = cur.match(ORDERED_LIST_RE);

        if (uMatch && (getIndentWidth(uMatch[1]) > baseIndent || !isOrdered)) {
          flatItems.push({
            indent: getIndentWidth(uMatch[1]),
            ordered: false,
            content: parseInlineMarkdown(uMatch[2].trim()),
          });
          justSawBlankLine = false;
          i++;
          continue;
        }
        if (oMatch && (getIndentWidth(oMatch[1]) > baseIndent || isOrdered)) {
          flatItems.push({
            indent: getIndentWidth(oMatch[1]),
            ordered: true,
            content: parseInlineMarkdown(oMatch[3].trim()),
          });
          justSawBlankLine = false;
          i++;
          continue;
        }

        // Handle blank line(s) between list items or before nested fenced/continuation blocks
        if (!cur.trim()) {
          let lookahead = i + 1;
          while (lookahead < lines.length && !lines[lookahead].trim()) {
            lookahead++;
          }
          const nextLine = lines[lookahead] ?? '';
          const nextIsList = isOrdered
            ? ORDERED_LIST_RE.test(nextLine)
            : UNORDERED_LIST_RE.test(nextLine);
          const nextIsSublist =
            (UNORDERED_LIST_RE.test(nextLine) && /^\s+/.test(nextLine)) ||
            (ORDERED_LIST_RE.test(nextLine) && /^\s+/.test(nextLine));
          const nextFenceMatch = nextLine.match(FENCE_OPEN_RE);
          const nextIsIndentedFence =
            Boolean(nextFenceMatch) && getIndentWidth(nextFenceMatch![1]) > baseIndent;

          // Handle column-0 prose fence sandwiched between two items of the same list
          let nextIsSandwichedProseFence = false;
          if (nextFenceMatch && !nextIsIndentedFence && depth < 3) {
            const fenceLang = nextFenceMatch[2].trim() || undefined;
            const rawFenceLines: string[] = [];
            let scan = lookahead + 1;
            while (scan < lines.length && !FENCE_CLOSE_RE.test(lines[scan])) {
              rawFenceLines.push(lines[scan]);
              scan++;
            }
            if (scan < lines.length && FENCE_CLOSE_RE.test(lines[scan])) {
              scan++;
            }
            while (scan < lines.length && !lines[scan].trim()) {
              scan++;
            }
            const afterFence = lines[scan] ?? '';
            const listContinuesAfter = isOrdered
              ? ORDERED_LIST_RE.test(afterFence)
              : UNORDERED_LIST_RE.test(afterFence);
            if (
              listContinuesAfter &&
              isProseMarkdownFence(fenceLang, dedentLines(rawFenceLines).join('\n'))
            ) {
              nextIsSandwichedProseFence = true;
            }
          }

          const nextIsIndentedContinuation =
            /^\s{2,}\S/.test(nextLine) &&
            !HEADING_RE.test(nextLine) &&
            !HR_RE.test(nextLine);

          if (
            nextIsList ||
            nextIsSublist ||
            nextIsIndentedFence ||
            nextIsSandwichedProseFence ||
            nextIsIndentedContinuation
          ) {
            if (nextIsSandwichedProseFence) {
              const rawFenceLines: string[] = [];
              let scan = lookahead + 1;
              while (scan < lines.length && !FENCE_CLOSE_RE.test(lines[scan])) {
                rawFenceLines.push(lines[scan]);
                scan++;
              }
              if (scan < lines.length && FENCE_CLOSE_RE.test(lines[scan])) {
                scan++;
              }
              const dedented = dedentLines(rawFenceLines).join('\n');
              const prev = flatItems[flatItems.length - 1];
              if (prev) {
                const innerBlocks = parseMarkdownBlocks(dedented, depth + 1);
                if (innerBlocks.length > 0) {
                  if (!prev.blocks) prev.blocks = [];
                  prev.blocks.push({ type: 'callout', blocks: innerBlocks });
                }
              }
              i = scan;
              justSawBlankLine = false;
              continue;
            }
            justSawBlankLine = true;
            i = lookahead;
            continue;
          }
          break;
        }

        // Continuation line indented inside current list item
        if (/^\s{2,}\S/.test(cur) && flatItems.length > 0) {
          const prev = flatItems[flatItems.length - 1];
          if (prev.blocks && prev.blocks.length > 0) {
            prev.blocks.push({
              type: 'paragraph',
              lines: [parseInlineMarkdown(cur.trim())],
            });
          } else {
            prev.content = [
              ...prev.content,
              { type: 'text', value: ' ' },
              ...parseInlineMarkdown(cur.trim()),
            ];
          }
          justSawBlankLine = false;
          i++;
          continue;
        }

        break;
      }

      blocks.push({
        type: 'list',
        ordered: isOrdered,
        start: isOrdered && startNum !== 1 ? startNum : undefined,
        items: nestListItems(flatItems),
      });
      continue;
    }

    // 6. Standard Paragraph (collect contiguous plain lines)
    const paraLines: InlineNode[][] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (
        !cur.trim() ||
        HEADING_RE.test(cur) ||
        UNORDERED_LIST_RE.test(cur) ||
        ORDERED_LIST_RE.test(cur) ||
        HR_RE.test(cur) ||
        /^\s*```/.test(cur) ||
        /^\s*>\s?/.test(cur)
      ) {
        break;
      }
      paraLines.push(parseInlineMarkdown(cur));
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', lines: paraLines });
    }
  }

  return blocks;
}

function renderInlineNodes(nodes: InlineNode[], keyPrefix: string): React.ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}_${idx}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case 'bold':
        return (
          <strong key={key} className="font-semibold text-white">
            {renderInlineNodes(node.children, key)}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic text-slate-200">
            {renderInlineNodes(node.children, key)}
          </em>
        );
      case 'boldItalic':
        return (
          <strong key={key} className="font-semibold italic text-white">
            {renderInlineNodes(node.children, key)}
          </strong>
        );
      case 'code':
        return (
          <code
            key={key}
            className="px-1.5 py-0.5 rounded bg-white/10 text-cyan-200 font-mono text-[12px]"
          >
            {node.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
          >
            {node.label}
          </a>
        );
      default:
        return null;
    }
  });
}

function renderListBlock(
  ordered: boolean,
  items: ListItemNode[],
  keyPrefix: string,
  start?: number,
  nested: boolean = false
): React.ReactNode {
  const Tag = ordered ? 'ol' : 'ul';
  const listClass = ordered
    ? `list-decimal pl-5 space-y-1.5 marker:text-cyan-300/90 marker:font-medium ${nested ? 'mt-1.5' : ''}`
    : `list-disc pl-5 space-y-1.5 marker:text-cyan-400 ${nested ? 'mt-1.5' : ''}`;

  return (
    <Tag key={keyPrefix} start={start} className={listClass}>
      {items.map((item, idx) => (
        <li key={`${keyPrefix}_li_${idx}`} className="leading-relaxed pl-0.5">
          <span>{renderInlineNodes(item.content, `${keyPrefix}_li_${idx}`)}</span>
          {item.blocks && item.blocks.length > 0 && (
            <div className="mt-2 space-y-2">
              {renderBlockNodes(item.blocks, `${keyPrefix}_blk_${idx}`)}
            </div>
          )}
          {item.sublist &&
            renderListBlock(
              item.sublist.ordered,
              item.sublist.items,
              `${keyPrefix}_sub_${idx}`,
              undefined,
              true
            )}
        </li>
      ))}
    </Tag>
  );
}

function renderBlockNodes(blocks: BlockNode[], keyPrefix: string): React.ReactNode {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}_${idx}`;
    switch (block.type) {
      case 'heading': {
        const headingClass =
          block.level === 1
            ? 'text-[15px] font-semibold text-white pt-1'
            : block.level === 2
            ? 'text-[14px] font-semibold text-white pt-0.5'
            : 'text-[13px] font-semibold text-cyan-200 pt-0.5';
        return (
          <div key={key} role="heading" aria-level={block.level} className={headingClass}>
            {renderInlineNodes(block.content, key)}
          </div>
        );
      }
      case 'paragraph':
        return (
          <p key={key} className="leading-relaxed">
            {block.lines.map((lineNodes, lIdx) => (
              <React.Fragment key={`${key}_l_${lIdx}`}>
                {lIdx > 0 && <br />}
                {renderInlineNodes(lineNodes, `${key}_l_${lIdx}`)}
              </React.Fragment>
            ))}
          </p>
        );
      case 'list':
        return renderListBlock(block.ordered, block.items, key, block.start);
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="border-l-2 border-cyan-400/50 pl-3 py-0.5 text-slate-300 italic space-y-1"
          >
            {block.lines.map((lineNodes, lIdx) => (
              <div key={`${key}_q_${lIdx}`}>
                {renderInlineNodes(lineNodes, `${key}_q_${lIdx}`)}
              </div>
            ))}
          </blockquote>
        );
      case 'callout':
        return (
          <div
            key={key}
            className="rounded-xl border border-white/10 border-l-2 border-l-cyan-400/70 bg-white/[0.04] px-3.5 py-2.5 space-y-2"
          >
            {renderBlockNodes(block.blocks, key)}
          </div>
        );
      case 'code':
        return (
          <div key={key} className="rounded-xl bg-black/55 border border-white/10 overflow-hidden">
            {block.language && (
              <div className="px-3 py-1 border-b border-white/10 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                {block.language}
              </div>
            )}
            <pre className="p-3 overflow-x-auto text-xs font-mono text-cyan-100 leading-relaxed">
              <code>{block.value}</code>
            </pre>
          </div>
        );
      case 'hr':
        return <hr key={key} className="border-white/10 my-2" />;
      default:
        return null;
    }
  });
}

interface AssistantMarkdownProps {
  content: string;
  className?: string;
}

export const AssistantMarkdown: React.FC<AssistantMarkdownProps> = React.memo(
  ({ content, className = '' }) => {
    const blocks = React.useMemo(() => parseMarkdownBlocks(content), [content]);

    if (blocks.length === 0) {
      return null;
    }

    return (
      <div className={`space-y-2.5 text-slate-100 break-words select-text ${className}`}>
        {renderBlockNodes(blocks, 'md_blk')}
      </div>
    );
  }
);

AssistantMarkdown.displayName = 'AssistantMarkdown';
