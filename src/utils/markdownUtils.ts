import { HeadingItem } from '../types/notes';

export type FormatAction =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'inlineCode'
  | 'codeBlock'
  | 'quote'
  | 'bulletList'
  | 'numberedList'
  | 'taskList'
  | 'link'
  | 'image'
  | 'table'
  | 'hr'
  | 'inlineMath'
  | 'mathBlock';

export interface TextEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export function applyMarkdownFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  action: FormatAction,
  option?: string
): TextEditResult {
  const before = value.slice(0, selectionStart);
  const selected = value.slice(selectionStart, selectionEnd);
  const after = value.slice(selectionEnd);

  const wrapInline = (prefix: string, suffix: string, placeholder: string): TextEditResult => {
    // Toggle off if already wrapped
    if (
      before.endsWith(prefix) &&
      after.startsWith(suffix) &&
      selectionStart >= prefix.length
    ) {
      const nextVal =
        before.slice(0, before.length - prefix.length) +
        selected +
        after.slice(suffix.length);
      return {
        value: nextVal,
        selectionStart: selectionStart - prefix.length,
        selectionEnd: selectionEnd - prefix.length,
      };
    }

    const inner = selected || placeholder;
    const nextVal = before + prefix + inner + suffix + after;
    const start = selectionStart + prefix.length;
    return {
      value: nextVal,
      selectionStart: start,
      selectionEnd: start + inner.length,
    };
  };

  const prefixSelectedLines = (
    prefixFn: (line: string, idx: number) => string,
    placeholder: string
  ): TextEditResult => {
    const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
    const nextNewline = value.indexOf('\n', selectionEnd);
    const lineEnd = nextNewline === -1 ? value.length : nextNewline;

    const block = value.slice(lineStart, lineEnd);
    const lines = block ? block.split('\n') : [placeholder];
    const transformed = lines.map((line, idx) => prefixFn(line, idx)).join('\n');
    const nextVal = value.slice(0, lineStart) + transformed + value.slice(lineEnd);

    return {
      value: nextVal,
      selectionStart: lineStart,
      selectionEnd: lineStart + transformed.length,
    };
  };

  const setHeading = (level: 1 | 2 | 3): TextEditResult => {
    const hashes = '#'.repeat(level) + ' ';
    return prefixSelectedLines((line) => {
      const trimmed = line.replace(/^#{1,6}\s+/, '');
      if (line.startsWith(hashes)) {
        return trimmed;
      }
      return hashes + (trimmed || 'Heading');
    }, 'Heading');
  };

  switch (action) {
    case 'h1':
      return setHeading(1);
    case 'h2':
      return setHeading(2);
    case 'h3':
      return setHeading(3);
    case 'bold':
      return wrapInline('**', '**', 'bold text');
    case 'italic':
      return wrapInline('*', '*', 'italic text');
    case 'strikethrough':
      return wrapInline('~~', '~~', 'strikethrough');
    case 'inlineCode':
      return wrapInline('`', '`', 'code');
    case 'codeBlock': {
      const lang = (option ?? 'ts').trim();
      const fenceLang = lang === 'text' ? '' : lang;
      const defaultSnippet =
        lang === 'python'
          ? '# Write Python code here'
          : lang === 'html'
          ? '<div>Hello world</div>'
          : lang === 'css'
          ? '.card {\n  padding: 1rem;\n}'
          : lang === 'json'
          ? '{\n  "name": "Mica Notes"\n}'
          : lang === 'sql'
          ? 'SELECT id, title FROM notes;'
          : lang === 'bash'
          ? 'echo "Hello from Mica Notes"'
          : '// Write code here';
      const inner = selected || defaultSnippet;
      const needsLeadBreak = before.length > 0 && !before.endsWith('\n');
      const lead = needsLeadBreak ? '\n\n' : '';
      const snippet = `${lead}\`\`\`${fenceLang}\n${inner}\n\`\`\`\n`;
      const nextVal = before + snippet + after;
      const codeStart = before.length + lead.length + 3 + fenceLang.length + 1;
      return {
        value: nextVal,
        selectionStart: codeStart,
        selectionEnd: codeStart + inner.length,
      };
    }
    case 'quote':
      return prefixSelectedLines(
        (line) => (line.startsWith('> ') ? line.slice(2) : `> ${line}`),
        'Quoted note'
      );
    case 'bulletList':
      return prefixSelectedLines(
        (line) => (line.startsWith('- ') ? line.slice(2) : `- ${line}`),
        'List item'
      );
    case 'numberedList':
      return prefixSelectedLines((line, idx) => {
        const cleaned = line.replace(/^\d+\.\s+/, '');
        return `${idx + 1}. ${cleaned}`;
      }, 'First item');
    case 'taskList':
      return prefixSelectedLines((line) => {
        if (/^- \[[ xX]\] /.test(line)) {
          return line.replace(/^- \[[ xX]\] /, '');
        }
        return `- [ ] ${line}`;
      }, 'Task item');
    case 'link': {
      const label = selected || 'Link text';
      const insertion = `[${label}](https://example.com)`;
      const nextVal = before + insertion + after;
      const urlStart = selectionStart + label.length + 3;
      return {
        value: nextVal,
        selectionStart: urlStart,
        selectionEnd: urlStart + 'https://example.com'.length,
      };
    }
    case 'image': {
      const alt = selected || 'Image description';
      const insertion = `![${alt}](https://example.com/image.png)`;
      const nextVal = before + insertion + after;
      const urlStart = selectionStart + alt.length + 4;
      return {
        value: nextVal,
        selectionStart: urlStart,
        selectionEnd: urlStart + 'https://example.com/image.png'.length,
      };
    }
    case 'table': {
      const needsBreak = before.length > 0 && !before.endsWith('\n');
      const lead = needsBreak ? '\n\n' : '';
      const tableText =
        `${lead}| Column 1 | Column 2 | Column 3 |\n` +
        `| :--- | :--- | :--- |\n` +
        `| Cell 1 | Cell 2 | Cell 3 |\n` +
        `| Cell 4 | Cell 5 | Cell 6 |\n`;
      const nextVal = before + tableText + after;
      const start = before.length + lead.length + 2;
      return {
        value: nextVal,
        selectionStart: start,
        selectionEnd: start + 8,
      };
    }
    case 'hr': {
      const needsBreak = before.length > 0 && !before.endsWith('\n');
      const lead = needsBreak ? '\n\n' : '';
      const insertion = `${lead}---\n\n`;
      const nextVal = before + insertion + after;
      const cursor = before.length + insertion.length;
      return {
        value: nextVal,
        selectionStart: cursor,
        selectionEnd: cursor,
      };
    }
    case 'inlineMath':
      return wrapInline('$', '$', 'E = mc^2');
    case 'mathBlock': {
      const inner = selected || '\\sum_{i=1}^{n} x_i = \\frac{n(n+1)}{2}';
      const needsLeadBreak = before.length > 0 && !before.endsWith('\n');
      const lead = needsLeadBreak ? '\n\n' : '';
      const snippet = `${lead}$$\n${inner}\n$$\n`;
      const nextVal = before + snippet + after;
      const exprStart = before.length + lead.length + 3;
      return {
        value: nextVal,
        selectionStart: exprStart,
        selectionEnd: exprStart + inner.length,
      };
    }
  }
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

export function extractHeadings(markdown: string): HeadingItem[] {
  const lines = markdown.split('\n');
  const headings: HeadingItem[] = [];
  let inCodeFence = false;
  let startLineIdx = 0;

  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        startLineIdx = i + 1;
        break;
      }
    }
  }

  lines.forEach((rawLine, idx) => {
    if (idx < startLineIdx) return;
    const line = rawLine.trim();
    if (line.startsWith('```') || line.startsWith('~~~')) {
      inCodeFence = !inCodeFence;
      return;
    }
    if (inCodeFence) return;

    const match = rawLine.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (match) {
      const text = match[2].replace(/[*_`~]/g, '').trim();
      headings.push({
        id: `${slugifyHeading(text)}-${idx}`,
        level: match[1].length,
        text,
        line: idx + 1,
      });
    }
  });

  return headings;
}

export function toggleTaskCheckboxAtIndex(markdown: string, targetIndex: number): string {
  const lines = markdown.split('\n');
  let inCodeFence = false;
  let taskCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const match = lines[i].match(/^(\s*[-*+]\s+\[)([ xX])(\]\s+.*)$/);
    if (match) {
      if (taskCount === targetIndex) {
        const nextCheck = match[2] === ' ' ? 'x' : ' ';
        lines[i] = `${match[1]}${nextCheck}${match[3]}`;
        break;
      }
      taskCount++;
    }
  }

  return lines.join('\n');
}

export function computeDocumentStats(content: string, cursorPos: number) {
  const trimmed = content.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = content.length;
  const readingMinutes = Math.max(1, Math.ceil(words / 220));

  const clampedPos = Math.max(0, Math.min(cursorPos, content.length));
  const beforeCursor = content.slice(0, clampedPos);
  const linesBefore = beforeCursor.split('\n');
  const line = linesBefore.length;
  const col = linesBefore[linesBefore.length - 1].length + 1;

  return { words, chars, readingMinutes, line, col };
}
