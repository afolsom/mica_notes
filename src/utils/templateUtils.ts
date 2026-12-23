import { WorkspaceNode } from '../types/notes';
import { extractNoteLabels, parseFrontmatter, stripYamlFrontmatter } from './frontmatterUtils';
import { isFlowchartFile, isPdfFile } from './localFs';

export const TEMPLATE_LABEL = 'template';

export type TemplateApplyMode = 'insert' | 'replace';

export function hasTemplateLabel(markdown: string): boolean {
  return extractNoteLabels(markdown).some((label) => label.toLowerCase() === TEMPLATE_LABEL);
}

export function isTemplateNote(node: WorkspaceNode): boolean {
  return (
    node.type === 'file' &&
    !isFlowchartFile(node.name) &&
    !isPdfFile(node.name) &&
    hasTemplateLabel(node.content ?? '')
  );
}

/**
 * Extracts the reusable Markdown body of a template note, omitting its YAML frontmatter
 * (including the `template` label) so applying a template never turns the target note into a template.
 */
export function getTemplateBody(templateMarkdown: string): string {
  const body = stripYamlFrontmatter(templateMarkdown);
  return body.replace(/^\r?\n/, '');
}

/**
 * Produces a concise single-line preview snippet from a template's body for display in the picker list.
 */
export function getTemplatePreviewSnippet(templateMarkdown: string, maxLength = 96): string {
  const body = getTemplateBody(templateMarkdown);
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s+/, '').trim())
    .filter(Boolean);

  if (lines.length === 0) return 'Empty template';
  const joined = lines.slice(0, 2).join(' · ');
  if (joined.length <= maxLength) return joined;
  return `${joined.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Returns true if a note's body (excluding YAML frontmatter) is empty or only contains
 * a single starter `# Heading` line with no other text yet.
 */
export function isEssentiallyEmptyNoteBody(markdown: string): boolean {
  const body = stripYamlFrontmatter(markdown).trim();
  if (!body) return true;
  const nonEmptyLines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return nonEmptyLines.length === 1 && /^#\s+/.test(nonEmptyLines[0]);
}

/**
 * Applies a template's text into a target Markdown note either by inserting at the active
 * selection/cursor or replacing the note body while preserving any existing YAML frontmatter.
 */
export function applyTemplateToMarkdown(
  currentMarkdown: string,
  templateMarkdown: string,
  mode: TemplateApplyMode,
  selectionStart: number,
  selectionEnd: number
): { value: string; cursorPos: number } {
  const templateBody = getTemplateBody(templateMarkdown);
  const parsed = parseFrontmatter(currentMarkdown);

  if (mode === 'replace') {
    if (parsed.hasFrontmatter && parsed.frontmatterRange) {
      const fmPrefix = currentMarkdown.slice(0, parsed.frontmatterRange.to);
      const value = templateBody ? `${fmPrefix}\n${templateBody}` : `${fmPrefix}\n`;
      return { value, cursorPos: value.length };
    }
    return { value: templateBody, cursorPos: templateBody.length };
  }

  // Insert mode: protect existing YAML frontmatter from being split if cursor is at offset 0
  let minSafeOffset = 0;
  if (parsed.hasFrontmatter && parsed.frontmatterRange) {
    const afterFm = parsed.frontmatterRange.to;
    if (currentMarkdown.slice(afterFm, afterFm + 2) === '\r\n') {
      minSafeOffset = afterFm + 2;
    } else if (currentMarkdown[afterFm] === '\n') {
      minSafeOffset = afterFm + 1;
    } else {
      minSafeOffset = afterFm;
    }
  }

  const clampedStart = Math.max(minSafeOffset, Math.min(selectionStart, currentMarkdown.length));
  const clampedEnd = Math.max(clampedStart, Math.min(selectionEnd, currentMarkdown.length));

  const before = currentMarkdown.slice(0, clampedStart);
  const after = currentMarkdown.slice(clampedEnd);

  const needsLeadingBreak =
    before.length > minSafeOffset && !before.endsWith('\n') && templateBody.length > 0;
  const needsTrailingBreak =
    after.length > 0 && !after.startsWith('\n') && !templateBody.endsWith('\n') && templateBody.length > 0;

  const prefix = needsLeadingBreak ? '\n' : '';
  const suffix = needsTrailingBreak ? '\n' : '';
  const inserted = `${prefix}${templateBody}${suffix}`;
  const value = `${before}${inserted}${after}`;
  const cursorPos = before.length + prefix.length + templateBody.length;

  return { value, cursorPos };
}
