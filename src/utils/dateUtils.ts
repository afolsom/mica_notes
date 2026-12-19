import { computeNonProseRanges, findWikiLinks } from './backlinksUtils';
import { parseFrontmatter } from './frontmatterUtils';

export type DateFormatStyle = 'at-iso' | 'iso' | 'short' | 'long';

export interface DateMatch {
  from: number;
  to: number;
  raw: string;
  isoDate: string; // YYYY-MM-DD
  format: DateFormatStyle;
}

export interface CalendarDayCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export const DATE_HREF_PREFIX = '#micadate:';
const DATE_FORMAT_STORAGE_KEY = 'mica-notes-date-format-v2';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_NAME_TO_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function isValidCalendarDate(year: number, month1To12: number, day: number): boolean {
  if (year < 1900 || year > 2199) return false;
  if (month1To12 < 1 || month1To12 > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(year, month1To12 - 1, day);
  return d.getFullYear() === year && d.getMonth() === month1To12 - 1 && d.getDate() === day;
}

export function toIsoDate(year: number, month1To12: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month1To12)}-${pad2(day)}`;
}

export function parseIsoDate(
  isoDate: string
): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  if (!isValidCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

export function getTodayIsoDate(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addDaysIso(isoDate: string, days: number): string {
  const parsed = parseIsoDate(isoDate);
  const base = parsed
    ? new Date(parsed.year, parsed.month - 1, parsed.day)
    : new Date();
  base.setDate(base.getDate() + days);
  return toIsoDate(base.getFullYear(), base.getMonth() + 1, base.getDate());
}

export function formatIsoDate(isoDate: string, format: DateFormatStyle): string {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) return isoDate;
  const { year, month, day } = parsed;
  if (format === 'at-iso') {
    return `@${toIsoDate(year, month, day)}`;
  }
  if (format === 'iso') {
    return toIsoDate(year, month, day);
  }
  if (format === 'short') {
    return `${SHORT_MONTHS[month - 1]} ${day}, ${year}`;
  }
  return `${LONG_MONTHS[month - 1]} ${day}, ${year}`;
}

export function getMonthYearLabel(year: number, month1To12: number): string {
  return `${LONG_MONTHS[Math.max(0, Math.min(11, month1To12 - 1))]} ${year}`;
}

export function getShortMonthLabel(month1To12: number): string {
  return SHORT_MONTHS[Math.max(0, Math.min(11, month1To12 - 1))];
}

export function buildCalendarMonthGrid(year: number, month1To12: number): CalendarDayCell[] {
  const todayIso = getTodayIsoDate();
  const firstOfMonth = new Date(year, month1To12 - 1, 1);
  const startDayOfWeek = firstOfMonth.getDay(); // 0 = Sunday
  const gridStart = new Date(year, month1To12 - 1, 1 - startDayOfWeek);

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cur = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const curYear = cur.getFullYear();
    const curMonth = cur.getMonth() + 1;
    const curDay = cur.getDate();
    const iso = toIsoDate(curYear, curMonth, curDay);
    cells.push({
      iso,
      day: curDay,
      inCurrentMonth: curYear === year && curMonth === month1To12,
      isToday: iso === todayIso,
    });
  }
  return cells;
}

export function loadPreferredDateFormat(): DateFormatStyle {
  try {
    const raw = localStorage.getItem(DATE_FORMAT_STORAGE_KEY);
    if (raw === 'at-iso' || raw === 'iso' || raw === 'short' || raw === 'long') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'at-iso';
}

export function savePreferredDateFormat(format: DateFormatStyle): void {
  try {
    localStorage.setItem(DATE_FORMAT_STORAGE_KEY, format);
  } catch {
    // Ignore storage errors
  }
}

interface TextRange {
  from: number;
  to: number;
}

function overlapsAny(from: number, to: number, ranges: TextRange[]): boolean {
  for (const r of ranges) {
    if (from < r.to && to > r.from) return true;
  }
  return false;
}

function collectLinkAndUrlRanges(markdown: string): TextRange[] {
  const ranges: TextRange[] = [];
  const patterns = [
    /!?\[[^\]]*\]\([^)]*\)/g,
    /<https?:\/\/[^>\s]+>/gi,
    /https?:\/\/[^\s<>\[\]()]+/gi,
  ];
  for (const regex of patterns) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(markdown)) !== null) {
      ranges.push({ from: m.index, to: m.index + m[0].length });
    }
  }
  return ranges;
}

const AT_ISO_DATE_REGEX =
  /(^|[^A-Za-z0-9_@/-])@(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![A-Za-z0-9_/-])/g;

const ISO_DATE_REGEX =
  /(^|[^A-Za-z0-9_/-])(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![A-Za-z0-9_/-])/g;

const MONTH_DATE_REGEX =
  /(^|[^A-Za-z0-9_])(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{1,2}),\s*(\d{4})(?![A-Za-z0-9_])/g;

export interface FindDatesOptions {
  includeFrontmatter?: boolean;
}

export function findDatesInMarkdown(
  markdown: string,
  extraSkipRanges: TextRange[] = [],
  options?: FindDatesOptions
): DateMatch[] {
  if (!markdown) return [];

  const fmRange = options?.includeFrontmatter
    ? parseFrontmatter(markdown).frontmatterRange
    : null;
  const nonProse = computeNonProseRanges(markdown).filter(
    (r) => !(fmRange && r.from === fmRange.from && r.to === fmRange.to)
  );
  const wikiLinks = findWikiLinks(markdown).map((w) => ({ from: w.from, to: w.to }));
  const linkAndUrl = collectLinkAndUrlRanges(markdown);
  const skipRanges = [...nonProse, ...wikiLinks, ...linkAndUrl, ...extraSkipRanges];

  const matches: DateMatch[] = [];

  AT_ISO_DATE_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = AT_ISO_DATE_REGEX.exec(markdown)) !== null) {
    const prefixLen = m[1].length;
    const from = m.index + prefixLen;
    const raw = `@${m[2]}-${m[3]}-${m[4]}`;
    const to = from + raw.length;
    if (overlapsAny(from, to, skipRanges)) continue;

    const year = parseInt(m[2], 10);
    const month = parseInt(m[3], 10);
    const day = parseInt(m[4], 10);
    if (!isValidCalendarDate(year, month, day)) continue;

    matches.push({
      from,
      to,
      raw,
      isoDate: toIsoDate(year, month, day),
      format: 'at-iso',
    });
  }

  ISO_DATE_REGEX.lastIndex = 0;
  while ((m = ISO_DATE_REGEX.exec(markdown)) !== null) {
    const prefixLen = m[1].length;
    const from = m.index + prefixLen;
    const raw = `${m[2]}-${m[3]}-${m[4]}`;
    const to = from + raw.length;
    if (overlapsAny(from, to, skipRanges) || overlapsAny(from, to, matches)) continue;

    const year = parseInt(m[2], 10);
    const month = parseInt(m[3], 10);
    const day = parseInt(m[4], 10);
    if (!isValidCalendarDate(year, month, day)) continue;

    matches.push({
      from,
      to,
      raw,
      isoDate: toIsoDate(year, month, day),
      format: 'iso',
    });
  }

  MONTH_DATE_REGEX.lastIndex = 0;
  while ((m = MONTH_DATE_REGEX.exec(markdown)) !== null) {
    const prefixLen = m[1].length;
    const monthToken = m[2];
    const dayStr = m[3];
    const yearStr = m[4];
    const from = m.index + prefixLen;
    const raw = m[0].slice(prefixLen);
    const to = from + raw.length;

    if (overlapsAny(from, to, skipRanges) || overlapsAny(from, to, matches)) continue;

    const monthIdx = MONTH_NAME_TO_INDEX[monthToken.toLowerCase()];
    if (monthIdx === undefined) continue;
    const day = parseInt(dayStr, 10);
    const year = parseInt(yearStr, 10);
    if (!isValidCalendarDate(year, monthIdx + 1, day)) continue;

    const format: DateFormatStyle =
      monthToken.length > 4 || monthToken === 'June' || monthToken === 'July' ? 'long' : 'short';

    matches.push({
      from,
      to,
      raw,
      isoDate: toIsoDate(year, monthIdx + 1, day),
      format,
    });
  }

  matches.sort((a, b) => a.from - b.from);
  return matches;
}

export function preprocessDatesForPreview(markdown: string): string {
  const dates = findDatesInMarkdown(markdown);
  if (dates.length === 0) return markdown;

  let out = '';
  let cursor = 0;
  dates.forEach((d, idx) => {
    out += markdown.slice(cursor, d.from);
    out += `[${d.raw}](${DATE_HREF_PREFIX}${d.isoDate}:${d.format}:${idx})`;
    cursor = d.to;
  });
  out += markdown.slice(cursor);
  return out;
}

export function parseDateHref(
  href: string
): { isoDate: string; format: DateFormatStyle; index: number } | null {
  if (!href.startsWith(DATE_HREF_PREFIX)) return null;
  const rest = href.slice(DATE_HREF_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) return null;
  const [isoDate, format, idxStr] = parts;
  if (!parseIsoDate(isoDate)) return null;
  if (format !== 'at-iso' && format !== 'iso' && format !== 'short' && format !== 'long') return null;
  const index = parseInt(idxStr, 10);
  if (!Number.isFinite(index) || index < 0) return null;
  return { isoDate, format, index };
}

export function replaceDateAtIndex(
  markdown: string,
  index: number,
  nextIsoDate: string,
  nextFormat: DateFormatStyle
): string | null {
  const matches = findDatesInMarkdown(markdown);
  const target = matches[index];
  if (!target) return null;
  const replacement = formatIsoDate(nextIsoDate, nextFormat);
  return markdown.slice(0, target.from) + replacement + markdown.slice(target.to);
}
