export type TableAlign = 'left' | 'center' | 'right';

export interface ParsedMarkdownTable {
  headers: string[];
  alignments: TableAlign[];
  rows: string[][];
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim();
  const withoutEdges = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  let inCode = false;

  for (let i = 0; i < withoutEdges.length; i++) {
    const ch = withoutEdges[i];
    if (ch === '\\' && i + 1 < withoutEdges.length && withoutEdges[i + 1] === '|') {
      current += '|';
      i++;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignmentCell(cell: string): TableAlign {
  const sep = cell.trim();
  if (sep.startsWith(':') && sep.endsWith(':')) return 'center';
  if (sep.endsWith(':')) return 'right';
  return 'left';
}

function sanitizeCellForMarkdown(text: string): string {
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/(?<!\\)\|/g, '\\|')
    .trim();
}

export function parseMarkdownTable(rawMarkdown: string): ParsedMarkdownTable | null {
  const lines = rawMarkdown
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return null;

  const headers = splitMarkdownTableRow(lines[0]);
  if (headers.length === 0) return null;

  const sepCells = splitMarkdownTableRow(lines[1]);
  const alignments: TableAlign[] = headers.map((_, idx) =>
    parseAlignmentCell(sepCells[idx] ?? '---')
  );

  const rows: string[][] = [];
  for (let r = 2; r < lines.length; r++) {
    const parsedCells = splitMarkdownTableRow(lines[r]);
    rows.push(headers.map((_, idx) => parsedCells[idx] ?? ''));
  }

  return { headers, alignments, rows };
}

export function serializeMarkdownTable(table: ParsedMarkdownTable): string {
  const colCount = Math.max(1, table.headers.length);
  const safeHeaders = Array.from({ length: colCount }, (_, i) =>
    sanitizeCellForMarkdown(table.headers[i] ?? '')
  );
  const safeRows = table.rows.map((row) =>
    Array.from({ length: colCount }, (_, i) => sanitizeCellForMarkdown(row[i] ?? ''))
  );

  // Compute readable padded column widths for Source mode cleanliness
  const colWidths = safeHeaders.map((h, colIdx) => {
    const minWidth = 5;
    const rowMax = safeRows.reduce((max, r) => Math.max(max, r[colIdx].length), 0);
    return Math.max(minWidth, h.length, rowMax);
  });

  const formatRow = (cells: string[]) =>
    `| ${cells.map((c, i) => c.padEnd(colWidths[i], ' ')).join(' | ')} |`;

  const formatSeparator = (align: TableAlign, width: number) => {
    if (align === 'center') {
      return `:${'-'.repeat(Math.max(3, width - 2))}:`;
    }
    if (align === 'right') {
      return `${'-'.repeat(Math.max(3, width - 1))}:`;
    }
    return `:${'-'.repeat(Math.max(3, width - 1))}`;
  };

  const sepRow = `| ${colWidths
    .map((w, i) => formatSeparator(table.alignments[i] ?? 'left', w))
    .join(' | ')} |`;

  return [formatRow(safeHeaders), sepRow, ...safeRows.map(formatRow)].join('\n');
}

export function updateTableCell(
  table: ParsedMarkdownTable,
  rowIndex: number,
  colIndex: number,
  nextValue: string
): ParsedMarkdownTable {
  if (rowIndex === -1) {
    const headers = table.headers.map((h, i) => (i === colIndex ? nextValue : h));
    return { ...table, headers };
  }
  const rows = table.rows.map((row, r) =>
    r === rowIndex ? row.map((c, i) => (i === colIndex ? nextValue : c)) : row
  );
  return { ...table, rows };
}

export function insertTableRow(
  table: ParsedMarkdownTable,
  insertIndex?: number
): { table: ParsedMarkdownTable; insertedRowIndex: number } {
  const emptyRow = Array.from({ length: table.headers.length }, () => '');
  const idx =
    typeof insertIndex === 'number'
      ? Math.max(0, Math.min(insertIndex, table.rows.length))
      : table.rows.length;
  const rows = [...table.rows.slice(0, idx), emptyRow, ...table.rows.slice(idx)];
  return {
    table: { ...table, rows },
    insertedRowIndex: idx,
  };
}

export function removeTableRow(
  table: ParsedMarkdownTable,
  rowIndex: number
): { table: ParsedMarkdownTable; nextFocusRow: number } {
  if (table.rows.length === 0) {
    return { table, nextFocusRow: -1 };
  }
  const clampedIdx = Math.max(0, Math.min(rowIndex, table.rows.length - 1));
  const rows = table.rows.filter((_, idx) => idx !== clampedIdx);
  const nextFocusRow = rows.length === 0 ? -1 : Math.min(clampedIdx, rows.length - 1);
  return {
    table: { ...table, rows },
    nextFocusRow,
  };
}

export function insertTableColumn(
  table: ParsedMarkdownTable,
  insertIndex?: number
): { table: ParsedMarkdownTable; insertedColIndex: number } {
  const idx =
    typeof insertIndex === 'number'
      ? Math.max(0, Math.min(insertIndex, table.headers.length))
      : table.headers.length;

  const newHeader = `Column ${table.headers.length + 1}`;
  const headers = [...table.headers.slice(0, idx), newHeader, ...table.headers.slice(idx)];
  const alignments: TableAlign[] = [
    ...table.alignments.slice(0, idx),
    'left',
    ...table.alignments.slice(idx),
  ];
  const rows = table.rows.map((row) => [...row.slice(0, idx), '', ...row.slice(idx)]);

  return {
    table: { headers, alignments, rows },
    insertedColIndex: idx,
  };
}

export function removeTableColumn(
  table: ParsedMarkdownTable,
  colIndex: number
): { table: ParsedMarkdownTable; nextFocusCol: number } {
  if (table.headers.length <= 1) {
    return { table, nextFocusCol: 0 };
  }
  const clampedIdx = Math.max(0, Math.min(colIndex, table.headers.length - 1));
  const headers = table.headers.filter((_, idx) => idx !== clampedIdx);
  const alignments = table.alignments.filter((_, idx) => idx !== clampedIdx);
  const rows = table.rows.map((row) => row.filter((_, idx) => idx !== clampedIdx));
  const nextFocusCol = Math.min(clampedIdx, headers.length - 1);

  return {
    table: { headers, alignments, rows },
    nextFocusCol,
  };
}

export function setTableColumnAlignment(
  table: ParsedMarkdownTable,
  colIndex: number,
  align: TableAlign
): ParsedMarkdownTable {
  const alignments = table.alignments.map((a, idx) => (idx === colIndex ? align : a));
  return { ...table, alignments };
}
