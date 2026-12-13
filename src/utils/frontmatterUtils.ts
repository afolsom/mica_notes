export interface ParsedFrontmatter {
  hasFrontmatter: boolean;
  labels: string[];
  body: string;
  /** Start and end offset of `--- ... ---` (up to end of closing `---` line, before trailing newline) */
  frontmatterRange: { from: number; to: number } | null;
}

const FRONTMATTER_REGEX = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const EMPTY_FRONTMATTER_REGEX = /^---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)/;

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    if (trimmed.startsWith('"')) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return trimmed.slice(1, -1);
      }
    }
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function formatYamlLabel(label: string): string {
  const lower = label.toLowerCase();
  const reserved = new Set(['true', 'false', 'null', 'yes', 'no', 'on', 'off', '~']);
  const isSimpleSafe =
    /^[a-zA-Z0-9_.\-/ ]+$/.test(label) &&
    label.trim() === label &&
    !label.startsWith('-') &&
    !reserved.has(lower);
  if (isSimpleSafe) {
    return label;
  }
  return JSON.stringify(label);
}

export function normalizeLabelsList(labels: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of labels) {
    const clean = raw.trim().replace(/\r?\n+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

function findLabelsBlockBounds(yamlLines: string[]): { start: number; end: number } | null {
  for (let i = 0; i < yamlLines.length; i++) {
    if (/^labels[ \t]*:/.test(yamlLines[i])) {
      let end = i + 1;
      const inlineRest = yamlLines[i].replace(/^labels[ \t]*:/, '').trim();
      if (!inlineRest) {
        while (end < yamlLines.length) {
          const line = yamlLines[end];
          if (/^[ \t]*-[ \t]*/.test(line)) {
            end++;
          } else if (line.trim() === '' && end + 1 < yamlLines.length && /^[ \t]*-[ \t]*/.test(yamlLines[end + 1])) {
            end++;
          } else {
            break;
          }
        }
      }
      return { start: i, end };
    }
  }
  return null;
}

function extractLabelsFromYamlLines(yamlLines: string[]): string[] {
  const bounds = findLabelsBlockBounds(yamlLines);
  if (!bounds) return [];

  const headerLine = yamlLines[bounds.start];
  const inlineRest = headerLine.replace(/^labels[ \t]*:/, '').trim();

  if (inlineRest) {
    if (inlineRest.startsWith('[') && inlineRest.endsWith(']')) {
      const inner = inlineRest.slice(1, -1).trim();
      if (!inner) return [];
      return normalizeLabelsList(inner.split(',').map((item) => unquoteYamlScalar(item)));
    }
    if (inlineRest === 'null' || inlineRest === '~') return [];
    return normalizeLabelsList([unquoteYamlScalar(inlineRest)]);
  }

  const collected: string[] = [];
  for (let i = bounds.start + 1; i < bounds.end; i++) {
    const match = yamlLines[i].match(/^[ \t]*-[ \t]*(.*)$/);
    if (match) {
      const val = unquoteYamlScalar(match[1]);
      if (val) collected.push(val);
    }
  }
  return normalizeLabelsList(collected);
}

const FRONTMATTER_CACHE = new Map<string, ParsedFrontmatter>();
const MAX_FRONTMATTER_CACHE = 300;

function parseFrontmatterUncached(markdown: string): ParsedFrontmatter {
  if (!markdown) {
    return {
      hasFrontmatter: false,
      labels: [],
      body: '',
      frontmatterRange: null,
    };
  }

  const emptyMatch = markdown.match(EMPTY_FRONTMATTER_REGEX);
  if (emptyMatch) {
    const fullLen = emptyMatch[0].length;
    const closingLineEnd = emptyMatch[0].replace(/\r?\n$/, '').length;
    return {
      hasFrontmatter: true,
      labels: [],
      body: markdown.slice(fullLen),
      frontmatterRange: { from: 0, to: closingLineEnd },
    };
  }

  const match = markdown.match(FRONTMATTER_REGEX);
  if (!match) {
    return {
      hasFrontmatter: false,
      labels: [],
      body: markdown,
      frontmatterRange: null,
    };
  }

  const fullLen = match[0].length;
  const closingLineEnd = match[0].replace(/\r?\n$/, '').length;
  const yamlLines = match[1].split(/\r?\n/);

  return {
    hasFrontmatter: true,
    labels: extractLabelsFromYamlLines(yamlLines),
    body: markdown.slice(fullLen),
    frontmatterRange: { from: 0, to: closingLineEnd },
  };
}

export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  if (!markdown || !markdown.startsWith('---')) {
    return {
      hasFrontmatter: false,
      labels: [],
      body: markdown || '',
      frontmatterRange: null,
    };
  }

  const cached = FRONTMATTER_CACHE.get(markdown);
  if (cached) {
    return cached;
  }

  const parsed = parseFrontmatterUncached(markdown);
  if (FRONTMATTER_CACHE.size >= MAX_FRONTMATTER_CACHE) {
    const oldestKey = FRONTMATTER_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      FRONTMATTER_CACHE.delete(oldestKey);
    }
  }
  FRONTMATTER_CACHE.set(markdown, parsed);
  return parsed;
}

export function extractNoteLabels(markdown: string): string[] {
  return parseFrontmatter(markdown).labels;
}

export function stripYamlFrontmatter(markdown: string): string {
  return parseFrontmatter(markdown).body;
}

export function setMarkdownLabels(markdown: string, nextLabels: string[]): string {
  const cleanLabels = normalizeLabelsList(nextLabels);
  const parsed = parseFrontmatter(markdown);

  if (!parsed.hasFrontmatter) {
    if (cleanLabels.length === 0) return markdown;
    const block = [
      '---',
      'labels:',
      ...cleanLabels.map((l) => `  - ${formatYamlLabel(l)}`),
      '---',
    ].join('\n');
    return markdown ? `${block}\n${markdown}` : `${block}\n`;
  }

  const match = markdown.match(FRONTMATTER_REGEX);
  const yamlLines = match ? match[1].split(/\r?\n/) : [];
  const bounds = findLabelsBlockBounds(yamlLines);

  const labelBlockLines =
    cleanLabels.length > 0
      ? ['labels:', ...cleanLabels.map((l) => `  - ${formatYamlLabel(l)}`)]
      : [];

  let nextYamlLines: string[];
  if (bounds) {
    nextYamlLines = [
      ...yamlLines.slice(0, bounds.start),
      ...labelBlockLines,
      ...yamlLines.slice(bounds.end),
    ];
  } else {
    nextYamlLines = [...yamlLines, ...labelBlockLines];
  }

  const hasRemainingContent = nextYamlLines.some((l) => l.trim().length > 0);
  if (!hasRemainingContent) {
    return parsed.body;
  }

  const block = ['---', ...nextYamlLines, '---'].join('\n');
  return parsed.body ? `${block}\n${parsed.body}` : `${block}\n`;
}
