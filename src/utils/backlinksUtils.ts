import { WorkspaceNode } from '../types/notes';
import { parseFrontmatter } from './frontmatterUtils';
import { isFlowchartFile, isPdfFile } from './localFs';

export interface WikiLinkMatch {
  from: number;
  to: number;
  raw: string;
  target: string;
  heading?: string;
  alias?: string;
  displayLabel: string;
}

export interface BacklinkOccurrence {
  line: number;
  snippet: string;
  raw: string;
}

export interface BacklinkEntry {
  sourceFile: WorkspaceNode;
  occurrences: BacklinkOccurrence[];
}

export interface OutgoingWikiLinkEntry {
  target: string;
  heading?: string;
  displayLabel: string;
  line: number;
  resolvedNode: WorkspaceNode | null;
}

export interface UnlinkedMentionEntry {
  sourceFile: WorkspaceNode;
  line: number;
  from: number;
  to: number;
  matchedText: string;
  snippet: string;
}

interface TextRange {
  from: number;
  to: number;
}

export function getNoteStem(fileNameOrPath: string): string {
  const base = fileNameOrPath.split('/').pop() ?? fileNameOrPath;
  return base.replace(/\.(md|markdown|txt)$/i, '');
}

export function getRelativeNoteStem(relativePath: string): string {
  return relativePath.replace(/\.(md|markdown|txt)$/i, '');
}

function isEscaped(text: string, idx: number): boolean {
  let bs = 0;
  for (let i = idx - 1; i >= 0 && text[i] === '\\'; i--) {
    bs++;
  }
  return bs % 2 === 1;
}

/**
 * Computes byte/char ranges in markdown that should NOT be parsed as prose links:
 * - Leading YAML frontmatter
 * - Fenced code blocks (``` or ~~~)
 * - Inline code spans (`...`)
 */
export function computeNonProseRanges(markdown: string): TextRange[] {
  const ranges: TextRange[] = [];
  if (!markdown) return ranges;

  const fm = parseFrontmatter(markdown);
  if (fm.frontmatterRange) {
    ranges.push({ from: fm.frontmatterRange.from, to: fm.frontmatterRange.to });
  }

  const lines = markdown.split('\n');
  let offset = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1;

    if (fm.frontmatterRange && lineStart < fm.frontmatterRange.to) {
      continue;
    }

    const trimmed = line.trim();
    if (!inFence) {
      const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        fenceStart = lineStart;
        continue;
      }

      // Scan inline backtick code spans on non-fenced lines
      let pos = 0;
      while (pos < line.length) {
        if (line[pos] === '`' && !isEscaped(line, pos)) {
          let tickLen = 1;
          while (pos + tickLen < line.length && line[pos + tickLen] === '`') {
            tickLen++;
          }
          const ticks = '`'.repeat(tickLen);
          const closeIdx = line.indexOf(ticks, pos + tickLen);
          if (closeIdx !== -1) {
            ranges.push({
              from: lineStart + pos,
              to: lineStart + closeIdx + tickLen,
            });
            pos = closeIdx + tickLen;
            continue;
          }
          pos += tickLen;
          continue;
        }
        pos++;
      }
    } else {
      const closeRegex = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRegex.test(trimmed)) {
        ranges.push({ from: fenceStart, to: lineEnd });
        inFence = false;
      }
    }
  }

  if (inFence) {
    ranges.push({ from: fenceStart, to: markdown.length });
  }

  return ranges.sort((a, b) => a.from - b.from);
}

function insideRanges(pos: number, ranges: TextRange[]): boolean {
  for (const r of ranges) {
    if (pos >= r.from && pos < r.to) return true;
    if (r.from > pos) break;
  }
  return false;
}

export function parseWikiLinkInner(inner: string): {
  target: string;
  heading?: string;
  alias?: string;
  displayLabel: string;
} | null {
  const pipeIdx = inner.indexOf('|');
  const rawLeft = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
  const rawAlias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;

  const hashIdx = rawLeft.indexOf('#');
  const rawTarget = (hashIdx >= 0 ? rawLeft.slice(0, hashIdx) : rawLeft).trim();
  const rawHeading = hashIdx >= 0 ? rawLeft.slice(hashIdx + 1).trim() : undefined;

  if (!rawTarget) return null;

  const heading = rawHeading || undefined;
  const alias = rawAlias || undefined;
  const displayLabel = alias ?? (heading ? `${rawTarget}#${heading}` : rawTarget);

  return {
    target: rawTarget,
    heading,
    alias,
    displayLabel,
  };
}

const WIKILINK_CACHE = new Map<string, WikiLinkMatch[]>();
const MAX_WIKILINK_CACHE = 300;
const EMPTY_WIKILINKS: WikiLinkMatch[] = [];

export function findWikiLinks(markdown: string): WikiLinkMatch[] {
  if (!markdown || !markdown.includes('[[')) return EMPTY_WIKILINKS;

  const cached = WIKILINK_CACHE.get(markdown);
  if (cached) return cached;

  const excluded = computeNonProseRanges(markdown);
  const results: WikiLinkMatch[] = [];

  let i = 0;
  while (i < markdown.length - 3) {
    if (insideRanges(i, excluded)) {
      i++;
      continue;
    }

    if (markdown[i] === '[' && markdown[i + 1] === '[' && !isEscaped(markdown, i)) {
      const closeIdx = markdown.indexOf(']]', i + 2);
      if (closeIdx !== -1) {
        const inner = markdown.slice(i + 2, closeIdx);
        // Reject multi-line or nested brackets
        if (!inner.includes('\n') && !inner.includes('\r') && !inner.includes('[[')) {
          const parsed = parseWikiLinkInner(inner);
          if (parsed) {
            results.push({
              from: i,
              to: closeIdx + 2,
              raw: markdown.slice(i, closeIdx + 2),
              target: parsed.target,
              heading: parsed.heading,
              alias: parsed.alias,
              displayLabel: parsed.displayLabel,
            });
          }
          i = closeIdx + 2;
          continue;
        }
      }
    }
    i++;
  }

  if (WIKILINK_CACHE.size >= MAX_WIKILINK_CACHE) {
    const oldestKey = WIKILINK_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      WIKILINK_CACHE.delete(oldestKey);
    }
  }
  WIKILINK_CACHE.set(markdown, results);

  return results;
}

export function normalizeWikiTarget(rawTarget: string): string {
  return rawTarget
    .trim()
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/#.*$/, '')
    .replace(/\.(md|markdown|txt)$/i, '')
    .trim();
}

export function resolveWikiLinkTarget(
  rawTarget: string,
  nodes: WorkspaceNode[],
  activeFileParentId?: string | null
): WorkspaceNode | null {
  const cleanTarget = normalizeWikiTarget(rawTarget);
  if (!cleanTarget) return null;
  const needle = cleanTarget.toLowerCase();
  const files = nodes.filter((n) => n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name));

  // 1. Exact relative path stem match (e.g., "Projects/Launch Plan")
  const exactRelMatch = files.find(
    (f) => getRelativeNoteStem(f.id).toLowerCase() === needle
  );
  if (exactRelMatch) return exactRelMatch;

  // 2. Bare stem match (no folder slash specified)
  if (!cleanTarget.includes('/')) {
    if (activeFileParentId) {
      const sameFolderMatch = files.find(
        (f) =>
          f.parentId === activeFileParentId &&
          getNoteStem(f.name).toLowerCase() === needle
      );
      if (sameFolderMatch) return sameFolderMatch;
    }

    const rootMatch = files.find(
      (f) => f.parentId === null && getNoteStem(f.name).toLowerCase() === needle
    );
    if (rootMatch) return rootMatch;

    const globalStemMatch = files.find(
      (f) => getNoteStem(f.name).toLowerCase() === needle
    );
    if (globalStemMatch) return globalStemMatch;
  }

  return null;
}

function getLineInfoAtOffset(text: string, offset: number): { line: number; snippet: string } {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const nextNl = text.indexOf('\n', offset);
  const lineEnd = nextNl === -1 ? text.length : nextNl;
  const rawLine = text.slice(lineStart, lineEnd).trim();
  const snippet = rawLine.length > 140 ? `${rawLine.slice(0, 137)}...` : rawLine;
  return { line, snippet };
}

function createWikiResolver(nodes: WorkspaceNode[]) {
  const byRelStem = new Map<string, WorkspaceNode>();
  const byFolderStem = new Map<string, WorkspaceNode>();
  const byRootStem = new Map<string, WorkspaceNode>();
  const byGlobalStem = new Map<string, WorkspaceNode>();

  for (const n of nodes) {
    if (n.type !== 'file' || isFlowchartFile(n.name) || isPdfFile(n.name)) continue;
    const relKey = getRelativeNoteStem(n.id).toLowerCase();
    if (!byRelStem.has(relKey)) {
      byRelStem.set(relKey, n);
    }
    const stemKey = getNoteStem(n.name).toLowerCase();
    if (!byGlobalStem.has(stemKey)) {
      byGlobalStem.set(stemKey, n);
    }
    if (n.parentId === null) {
      if (!byRootStem.has(stemKey)) {
        byRootStem.set(stemKey, n);
      }
    } else {
      const folderStemKey = `${n.parentId}\u0000${stemKey}`;
      if (!byFolderStem.has(folderStemKey)) {
        byFolderStem.set(folderStemKey, n);
      }
    }
  }

  return (rawTarget: string, activeFileParentId?: string | null): WorkspaceNode | null => {
    const cleanTarget = normalizeWikiTarget(rawTarget);
    if (!cleanTarget) return null;
    const needle = cleanTarget.toLowerCase();

    const relMatch = byRelStem.get(needle);
    if (relMatch) return relMatch;

    if (!cleanTarget.includes('/')) {
      if (activeFileParentId) {
        const sameFolder = byFolderStem.get(`${activeFileParentId}\u0000${needle}`);
        if (sameFolder) return sameFolder;
      }
      const rootMatch = byRootStem.get(needle);
      if (rootMatch) return rootMatch;

      return byGlobalStem.get(needle) ?? null;
    }

    return null;
  };
}

export function computeBacklinks(
  activeFile: WorkspaceNode | null,
  nodes: WorkspaceNode[]
): BacklinkEntry[] {
  if (!activeFile || activeFile.type !== 'file' || isFlowchartFile(activeFile.name) || isPdfFile(activeFile.name)) return [];

  const resolve = createWikiResolver(nodes);
  const entries: BacklinkEntry[] = [];

  for (const node of nodes) {
    if (node.type !== 'file' || isFlowchartFile(node.name) || isPdfFile(node.name) || node.id === activeFile.id) continue;
    const text = node.content ?? '';
    if (!text.includes('[[')) continue;
    const links = findWikiLinks(text);
    const occurrences: BacklinkOccurrence[] = [];

    for (const link of links) {
      const resolved = resolve(link.target, node.parentId);
      if (resolved && resolved.id === activeFile.id) {
        const info = getLineInfoAtOffset(text, link.from);
        occurrences.push({
          line: info.line,
          snippet: info.snippet,
          raw: link.raw,
        });
      }
    }

    if (occurrences.length > 0) {
      entries.push({ sourceFile: node, occurrences });
    }
  }

  return entries.sort((a, b) =>
    a.sourceFile.name.localeCompare(b.sourceFile.name, undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );
}

export function computeOutgoingWikiLinks(
  activeFile: WorkspaceNode | null,
  nodes: WorkspaceNode[]
): OutgoingWikiLinkEntry[] {
  if (!activeFile || activeFile.type !== 'file' || isFlowchartFile(activeFile.name) || isPdfFile(activeFile.name)) return [];
  const text = activeFile.content ?? '';
  const links = findWikiLinks(text);
  const seen = new Set<string>();
  const results: OutgoingWikiLinkEntry[] = [];

  for (const link of links) {
    const resolved = resolveWikiLinkTarget(link.target, nodes, activeFile.parentId);
    const key = resolved
      ? `id:${resolved.id}#${(link.heading ?? '').toLowerCase()}`
      : `raw:${normalizeWikiTarget(link.target).toLowerCase()}#${(link.heading ?? '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const info = getLineInfoAtOffset(text, link.from);
    results.push({
      target: link.target,
      heading: link.heading,
      displayLabel: link.displayLabel,
      line: info.line,
      resolvedNode: resolved,
    });
  }

  return results;
}

export function computeUnlinkedMentions(
  activeFile: WorkspaceNode | null,
  nodes: WorkspaceNode[]
): UnlinkedMentionEntry[] {
  if (!activeFile || activeFile.type !== 'file' || isFlowchartFile(activeFile.name) || isPdfFile(activeFile.name)) return [];
  const stem = getNoteStem(activeFile.name).trim();
  if (stem.length < 3) return [];

  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mentionRegex = new RegExp(`(?<![\\w/\\[\\-])${escaped}(?![\\w\\]])`, 'gi');
  const results: UnlinkedMentionEntry[] = [];

  for (const node of nodes) {
    if (node.type !== 'file' || isFlowchartFile(node.name) || isPdfFile(node.name) || node.id === activeFile.id) continue;
    const text = node.content ?? '';
    if (!text) continue;

    const nonProse = computeNonProseRanges(text);
    const existingWikiLinks = findWikiLinks(text).map((w) => ({ from: w.from, to: w.to }));
    const mdLinks: TextRange[] = [];
    const mdLinkRegex = /!?\[[^\]]*\]\([^)]*\)/g;
    let mdMatch: RegExpExecArray | null;
    while ((mdMatch = mdLinkRegex.exec(text)) !== null) {
      mdLinks.push({ from: mdMatch.index, to: mdMatch.index + mdMatch[0].length });
    }

    const skipRanges = [...nonProse, ...existingWikiLinks, ...mdLinks].sort(
      (a, b) => a.from - b.from
    );

    mentionRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = mentionRegex.exec(text)) !== null) {
      const from = m.index;
      const to = from + m[0].length;
      if (insideRanges(from, skipRanges)) continue;

      const info = getLineInfoAtOffset(text, from);
      results.push({
        sourceFile: node,
        line: info.line,
        from,
        to,
        matchedText: m[0],
        snippet: info.snippet,
      });
    }
  }

  return results;
}

export function rewriteWikiLinksForRename(
  markdown: string,
  oldNode: WorkspaceNode,
  newNodeName: string,
  newNodeId: string,
  allNodes: WorkspaceNode[],
  sourceParentId: string | null
): string {
  const links = findWikiLinks(markdown);
  if (links.length === 0) return markdown;

  const newStem = getNoteStem(newNodeName);
  const newRelStem = getRelativeNoteStem(newNodeId);

  let updated = markdown;
  // Apply from back to front so offsets stay valid
  for (let i = links.length - 1; i >= 0; i--) {
    const link = links[i];
    const resolved = resolveWikiLinkTarget(link.target, allNodes, sourceParentId);
    if (!resolved || resolved.id !== oldNode.id) continue;

    const usedPath = link.target.includes('/');
    const nextTarget = usedPath ? newRelStem : newStem;
    const headingPart = link.heading ? `#${link.heading}` : '';
    const aliasPart = link.alias ? `|${link.alias}` : '';
    const replacement = `[[${nextTarget}${headingPart}${aliasPart}]]`;

    updated = updated.slice(0, link.from) + replacement + updated.slice(link.to);
  }

  return updated;
}

export const WIKILINK_HREF_PREFIX = '#wikilink:';

export function preprocessWikiLinksForPreview(markdown: string): string {
  const links = findWikiLinks(markdown);
  if (links.length === 0) return markdown;

  let out = '';
  let cursor = 0;

  for (const link of links) {
    out += markdown.slice(cursor, link.from);
    const safeLabel = link.displayLabel.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
    const encodedTarget = encodeURIComponent(link.target);
    const encodedHeading = link.heading ? `#${encodeURIComponent(link.heading)}` : '';
    out += `[${safeLabel}](${WIKILINK_HREF_PREFIX}${encodedTarget}${encodedHeading})`;
    cursor = link.to;
  }

  out += markdown.slice(cursor);
  return out;
}

export function parseWikiLinkHref(
  href: string
): { target: string; heading?: string } | null {
  if (!href.startsWith(WIKILINK_HREF_PREFIX)) return null;
  const rest = href.slice(WIKILINK_HREF_PREFIX.length);
  const hashIdx = rest.indexOf('#');
  try {
    if (hashIdx === -1) {
      const target = decodeURIComponent(rest);
      return target ? { target } : null;
    }
    const target = decodeURIComponent(rest.slice(0, hashIdx));
    const heading = decodeURIComponent(rest.slice(hashIdx + 1));
    return target ? { target, heading: heading || undefined } : null;
  } catch {
    return null;
  }
}
