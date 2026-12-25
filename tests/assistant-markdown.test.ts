import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import {
  AssistantMarkdown,
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from '../src/components/AssistantMarkdown.tsx';

describe('AssistantMarkdown — Clean RIVO & RIVA Markdown Rendering', () => {
  it('renders **bold** spans as <strong> elements with zero literal ** asterisks', () => {
    const input =
      "I'm RIVO on RAVION, created and founded by **HR.Himanshu**. Here is how **RIVA** and **RIVO** help you:";
    const html = renderToStaticMarkup(React.createElement(AssistantMarkdown, { content: input }));

    expect(html).toContain('<strong class="font-semibold text-white">HR.Himanshu</strong>');
    expect(html).toContain('<strong class="font-semibold text-white">RIVA</strong>');
    expect(html).toContain('<strong class="font-semibold text-white">RIVO</strong>');
    expect(html).not.toContain('**');
  });

  it('renders * and - bullet lists and numbered lists cleanly without raw leading * characters', () => {
    const bulletInput = [
      'Key highlights:',
      '* **Creator & Founder:** HR.Himanshu built RAVION.',
      '- **Chat & Research:** Ask RIVO or RIVA anything.',
      '  - Nested sub-item detail',
      '',
      'Steps to start:',
      '1. Open Chat',
      '2. Pick a tool via `+`',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(AssistantMarkdown, { content: bulletInput })
    );

    expect(html).toContain('<ul class="list-disc pl-5');
    expect(html).toContain('<ol class="list-decimal pl-5');
    expect(html).toContain('<li class=');
    expect(html).toContain('Creator &amp; Founder:');
    expect(html).toContain('Chat &amp; Research:');
    expect(html).toContain('Nested sub-item detail');
    expect(html).toContain('Open Chat');
    expect(html).toContain('Pick a tool via <code');
    expect(html).not.toMatch(/<li[^>]*>(?:<span>)?\s*[*-]\s+/);
    expect(html).not.toContain('**');
  });

  it('supports headings, fenced code blocks, blockquotes, and strips unsafe link schemes', () => {
    const input = [
      '### Architecture Summary',
      '',
      '> Powered by the RAVION Engine.',
      '',
      '```ts',
      'const founder = "HR.Himanshu";',
      '```',
      '',
      'Visit [RAVION](https://ravion.ai.studio) or [Blocked](javascript:alert(1)).',
    ].join('\n');

    const html = renderToStaticMarkup(React.createElement(AssistantMarkdown, { content: input }));

    expect(html).toContain('role="heading"');
    expect(html).toContain('Architecture Summary');
    expect(html).toContain('<blockquote');
    expect(html).toContain('<pre');
    expect(html).toContain('const founder = &quot;HR.Himanshu&quot;;');
    expect(html).toContain('href="https://ravion.ai.studio/"');
    expect(html).not.toContain('javascript:');
  });

  it('handles mid-stream incomplete Markdown tokens cleanly without throwing', () => {
    const partialTokens = [
      'I am **RIVO',
      '* Item one\n* **Item t',
      '```ts\nconst x = 1;',
    ];

    for (const chunk of partialTokens) {
      const blocks = parseMarkdownBlocks(chunk);
      expect(blocks.length).toBeGreaterThan(0);
      const html = renderToStaticMarkup(React.createElement(AssistantMarkdown, { content: chunk }));
      expect(html.length).toBeGreaterThan(0);
    }

    const inlineUnderscore = parseInlineMarkdown('snake_case_identifier and _italic word_');
    expect(inlineUnderscore.some((n) => n.type === 'italic')).toBe(true);
    expect(inlineUnderscore[0]).toEqual({ type: 'text', value: 'snake_case_identifier and ' });
  });

  it('unwraps nested prompt-library fenced blocks inside lists into clean callouts without raw ### or ** markers', () => {
    const promptLibraryOutput = [
      'Here is your RAVION prompt library:',
      '',
      '1. **Executive Brief Prompt**',
      '   ```markdown',
      '   ### Role',
      '   You are a senior strategist.',
      '',
      '   **Instructions:**',
      '   * Summarize core risks for `[Topic]`',
      '   - Highlight next actions',
      '   ```',
      '',
      '2. **Support Triage Prompt**',
      '',
      '   ```',
      '   ### Objective',
      '   **Tone:** Calm and clear.',
      '   1. Acknowledge the report',
      '   2. Share resolution steps',
      '   ```',
      '',
      '* **Quick CLI Check**',
      '  ```bash',
      '  npm run build',
      '  ```',
    ].join('\n');

    const html = renderToStaticMarkup(
      React.createElement(AssistantMarkdown, { content: promptLibraryOutput })
    );

    // Headings & bold inside list-nested prompt blocks render cleanly without raw markdown syntax
    expect(html).toContain('role="heading"');
    expect(html).toContain('Role');
    expect(html).toContain('Objective');
    expect(html).toContain('<strong class="font-semibold text-white">Instructions:</strong>');
    expect(html).toContain('<strong class="font-semibold text-white">Tone:</strong>');
    expect(html).toContain('<code class="px-1.5 py-0.5 rounded bg-white/10 text-cyan-200 font-mono text-[12px]">[Topic]</code>');
    expect(html).not.toContain('###');
    expect(html).not.toContain('**');
    expect(html).not.toContain('```');

    // Only the legitimate bash code block uses <pre>; the two markdown/prose prompt blocks do not
    const preMatches = html.match(/<pre\b/g) ?? [];
    expect(preMatches).toHaveLength(1);
    expect(html).toContain('npm run build');

    // Standalone multi-line code blocks outside lists remain intact
    const standalone = [
      'Standalone Markdown snippet:',
      '',
      '```markdown',
      '### Literal Heading',
      '**Literal Bold**',
      '```',
    ].join('\n');
    const standaloneHtml = renderToStaticMarkup(
      React.createElement(AssistantMarkdown, { content: standalone })
    );
    expect(standaloneHtml).toContain('<pre');
    expect(standaloneHtml).toContain('### Literal Heading');
    expect(standaloneHtml).toContain('**Literal Bold**');

    // Streaming unclosed nested prose fence inside a list renders cleanly without throwing or leaking markers
    const streamingPartial = [
      '* **Draft Prompt**',
      '  ```markdown',
      '  ### Context',
      '  **Goal:** Draft release notes',
    ].join('\n');
    const streamingHtml = renderToStaticMarkup(
      React.createElement(AssistantMarkdown, { content: streamingPartial })
    );
    expect(streamingHtml).toContain('role="heading"');
    expect(streamingHtml).toContain('Context');
    expect(streamingHtml).toContain('<strong class="font-semibold text-white">Goal:</strong>');
    expect(streamingHtml).not.toContain('###');
    expect(streamingHtml).not.toContain('**');
    expect(streamingHtml).not.toContain('<pre');
  });

  it('uses AssistantMarkdown for assistant turns and streaming bubbles while keeping user turns plain text in ChatWorkspace.tsx', () => {
    const chatSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ChatWorkspace.tsx'),
      'utf8'
    );

    expect(chatSrc).toContain("import { AssistantMarkdown } from './AssistantMarkdown.tsx';");
    expect(chatSrc).toContain('isUser ? (');
    expect(chatSrc).toContain('<AssistantMarkdown content={turn.content} />');
    expect(chatSrc).toContain('activeStreamingDelta || externalStreamingDelta');
  });
});
