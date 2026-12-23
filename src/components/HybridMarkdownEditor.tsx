import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  EditorSelection,
  EditorState,
  Prec,
  Range,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  WidgetType,
} from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { GFM } from '@lezer/markdown';
import {
  ensureSyntaxTree,
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
} from '@codemirror/language';
import { SUPPORTED_CODE_LANGUAGES } from '../utils/cmCodeLanguages';
import { tags } from '@lezer/highlight';
import { defaultKeymap } from '@codemirror/commands';
import katex from 'katex';
import { EditorHandle, WorkspaceNode } from '../types/notes';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';
import {
  findWikiLinks,
  getNoteStem,
  getRelativeNoteStem,
  resolveWikiLinkTarget,
} from '../utils/backlinksUtils';
import { CODE_LANGUAGES, normalizeLanguageId } from '../utils/codeLanguages';
import { extractHeadings, FormatAction, slugifyHeading } from '../utils/markdownUtils';
import { parseFrontmatter } from '../utils/frontmatterUtils';
import {
  insertTableColumn,
  insertTableRow,
  ParsedMarkdownTable,
  parseMarkdownTable,
  removeTableColumn,
  removeTableRow,
  serializeMarkdownTable,
  setTableColumnAlignment,
  TableAlign,
  updateTableCell,
} from '../utils/tableUtils';
import { sanitizeSafeHref } from '../utils/urlUtils';
import { DateFormatStyle, findDatesInMarkdown, formatIsoDate } from '../utils/dateUtils';
import { AnchorRectLike, DatePickerPopover } from './DatePickerPopover';

interface InlineDateEditState {
  from: number;
  to: number;
  isoDate: string;
  format: DateFormatStyle;
  anchorRect: AnchorRectLike;
}

interface WikiContextState {
  nodes: WorkspaceNode[];
  activeParentId: string | null;
  onOpenWikiLink?: (target: string, heading?: string) => void;
  onOpenDatePicker?: (payload: InlineDateEditState) => void;
}

const setWikiContextEffect = StateEffect.define<WikiContextState>();

const wikiContextField = StateField.define<WikiContextState>({
  create: () => ({ nodes: [], activeParentId: null }),
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setWikiContextEffect)) {
        return eff.value;
      }
    }
    return value;
  },
});

interface HybridMarkdownEditorProps {
  value: string;
  docId: string;
  workspaceNodes?: WorkspaceNode[];
  activeParentId?: string | null;
  onOpenWikiLink?: (target: string, heading?: string) => void;
  onChange: (nextValue: string) => void;
  onCursorChange: (pos: number) => void;
  onFormatShortcut: (action: FormatAction) => void;
  onSaveShortcut: () => void;
  onUndoShortcut: () => void;
  onRedoShortcut: () => void;
  compact?: boolean;
}

// Inline interactive checkbox widget for `- [ ]` / `- [x]`
class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly markerFrom: number,
    readonly markerTo: number
  ) {
    super();
  }

  eq(other: CheckboxWidget) {
    return (
      other.checked === this.checked &&
      other.markerFrom === this.markerFrom &&
      other.markerTo === this.markerTo
    );
  }

  toDOM(view: EditorView) {
    const wrapper = document.createElement('span');
    wrapper.className = 'cm-live-checkbox-wrap';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'cm-live-checkbox';
    input.setAttribute('aria-label', this.checked ? 'Mark task incomplete' : 'Mark task complete');

    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    input.addEventListener('change', (e) => {
      e.stopPropagation();
      const replacement = this.checked ? '[ ]' : '[x]';
      view.dispatch({
        changes: { from: this.markerFrom, to: this.markerTo, insert: replacement },
      });
    });

    wrapper.appendChild(input);
    return wrapper;
  }

  ignoreEvent() {
    return true;
  }
}

// Clean typographic bullet widget for `- ` / `* ` when cursor is not editing the marker
class BulletWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-live-bullet';
    span.textContent = '•';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
}

// Horizontal rule widget for `---`
class HorizontalRuleWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const div = document.createElement('div');
    div.className = 'cm-live-hr';
    return div;
  }
}

// Collapsed placeholder for YAML frontmatter block when cursor is outside frontmatter
class FrontmatterSpacerWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const div = document.createElement('div');
    div.className = 'cm-live-frontmatter-collapsed';
    div.setAttribute('aria-hidden', 'true');
    return div;
  }
}

// Interactive header bar for fenced code blocks with language dropdown + Copy button
class CodeFenceHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly fenceLineFrom: number,
    readonly fenceLineTo: number,
    readonly codeText: string
  ) {
    super();
  }

  eq(other: CodeFenceHeaderWidget) {
    return (
      other.lang === this.lang &&
      other.fenceLineFrom === this.fenceLineFrom &&
      other.fenceLineTo === this.fenceLineTo &&
      other.codeText === this.codeText
    );
  }

  toDOM(view: EditorView) {
    const bar = document.createElement('div');
    bar.className = 'cm-live-code-header';

    const select = document.createElement('select');
    select.className = 'cm-live-code-select';
    select.setAttribute('aria-label', 'Code block language');

    const normalized = normalizeLanguageId(this.lang);
    const hasKnown = CODE_LANGUAGES.some((l) => l.id === normalized);

    if (!hasKnown && this.lang.trim()) {
      const customOpt = document.createElement('option');
      customOpt.value = this.lang.trim();
      customOpt.textContent = this.lang.trim();
      select.appendChild(customOpt);
    }

    for (const item of CODE_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.label;
      select.appendChild(opt);
    }

    select.value = hasKnown ? normalized : this.lang.trim() || 'text';

    select.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    select.addEventListener('change', (e) => {
      e.stopPropagation();
      const chosen = select.value;
      const lineText = view.state.doc.sliceString(this.fenceLineFrom, this.fenceLineTo);
      const fenceMatch = lineText.match(/^(\s*`{3,}|~{3,})/);
      const fencePrefix = fenceMatch ? fenceMatch[1] : '```';
      const replacement = chosen === 'text' ? fencePrefix : `${fencePrefix}${chosen}`;
      view.dispatch({
        changes: {
          from: this.fenceLineFrom,
          to: this.fenceLineTo,
          insert: replacement,
        },
      });
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'cm-live-code-copy';
    copyBtn.textContent = 'Copy';

    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    copyBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(this.codeText);
        copyBtn.textContent = 'Copied';
        copyBtn.classList.add('is-copied');
        window.setTimeout(() => {
          copyBtn.textContent = 'Copy';
          copyBtn.classList.remove('is-copied');
        }, 1500);
      } catch {
        // Ignore clipboard errors in restricted contexts
      }
    });

    bar.appendChild(select);
    bar.appendChild(copyBtn);
    return bar;
  }

  ignoreEvent() {
    return true;
  }
}

interface TableController {
  blockFrom: number;
  blockTo: number;
  rawMarkdown: string;
  table: ParsedMarkdownTable;
  renderedCols: number;
  renderedRows: number;
  activeCell: { row: number; col: number } | null;
  pendingFocus: { row: number; col: number } | null;
  view: EditorView;
  dom: HTMLElement;
  tableEl: HTMLTableElement;
  cellMap: Map<string, HTMLDivElement>;
  btnDelRow: HTMLButtonElement;
  btnDelCol: HTMLButtonElement;
  alignBtns: Record<TableAlign, HTMLButtonElement>;
  renderGrid: () => void;
  updateToolbarState: () => void;
  commitTable: (nextTable: ParsedMarkdownTable, nextFocus: { row: number; col: number } | null) => void;
}

const tableControllers = new WeakMap<HTMLElement, TableController>();

function createSvgIcon(paths: string[], size = 13): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function focusEditableCell(el: HTMLElement, placeAtEnd = true) {
  el.focus();
  if (!placeAtEnd) return;
  try {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Ignore selection errors in detached nodes
  }
}

// Interactive visual GFM table widget with inline cell editing & row/column management
class TableWidget extends WidgetType {
  constructor(
    readonly rawMarkdown: string,
    readonly blockFrom: number,
    readonly blockTo: number
  ) {
    super();
  }

  eq(other: TableWidget) {
    return (
      other.rawMarkdown === this.rawMarkdown &&
      other.blockFrom === this.blockFrom &&
      other.blockTo === this.blockTo
    );
  }

  toDOM(view: EditorView) {
    const container = document.createElement('div');
    container.className = 'cm-live-table-wrap';

    const toolbar = document.createElement('div');
    toolbar.className = 'cm-live-table-toolbar';

    const leftActions = document.createElement('div');
    leftActions.className = 'cm-live-table-actions';

    const makeActionBtn = (
      label: string,
      iconPaths: string[],
      title: string,
      onAction: () => void
    ) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-live-table-btn';
      btn.title = title;
      btn.appendChild(createSvgIcon(iconPaths, 12));
      const span = document.createElement('span');
      span.textContent = label;
      btn.appendChild(span);
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onAction();
      });
      return btn;
    };

    const btnAddRow = makeActionBtn('Row', ['M12 5v14', 'M5 12h14'], 'Add row below', () => {
      const ctrl = tableControllers.get(container);
      if (!ctrl) return;
      const active = ctrl.activeCell;
      const insertIdx = active
        ? active.row === -1
          ? 0
          : active.row + 1
        : ctrl.table.rows.length;
      const { table: nextTable, insertedRowIndex } = insertTableRow(ctrl.table, insertIdx);
      ctrl.commitTable(nextTable, { row: insertedRowIndex, col: active?.col ?? 0 });
    });

    const btnDelRow = makeActionBtn('Row', ['M5 12h14'], 'Remove selected row', () => {
      const ctrl = tableControllers.get(container);
      if (!ctrl || ctrl.table.rows.length === 0) return;
      if (ctrl.activeCell && ctrl.activeCell.row === -1) return;
      const targetRow =
        ctrl.activeCell && ctrl.activeCell.row >= 0
          ? ctrl.activeCell.row
          : ctrl.table.rows.length - 1;
      const { table: nextTable, nextFocusRow } = removeTableRow(ctrl.table, targetRow);
      ctrl.commitTable(
        nextTable,
        ctrl.activeCell ? { row: nextFocusRow, col: ctrl.activeCell.col } : null
      );
    });

    const btnAddCol = makeActionBtn('Col', ['M12 5v14', 'M5 12h14'], 'Add column to the right', () => {
      const ctrl = tableControllers.get(container);
      if (!ctrl) return;
      const active = ctrl.activeCell;
      const insertIdx = active ? active.col + 1 : ctrl.table.headers.length;
      const { table: nextTable, insertedColIndex } = insertTableColumn(ctrl.table, insertIdx);
      ctrl.commitTable(nextTable, {
        row: active ? active.row : -1,
        col: insertedColIndex,
      });
    });

    const btnDelCol = makeActionBtn('Col', ['M5 12h14'], 'Remove selected column', () => {
      const ctrl = tableControllers.get(container);
      if (!ctrl || ctrl.table.headers.length <= 1) return;
      const targetCol = ctrl.activeCell ? ctrl.activeCell.col : ctrl.table.headers.length - 1;
      const { table: nextTable, nextFocusCol } = removeTableColumn(ctrl.table, targetCol);
      ctrl.commitTable(
        nextTable,
        ctrl.activeCell ? { row: ctrl.activeCell.row, col: nextFocusCol } : null
      );
    });

    leftActions.appendChild(btnAddRow);
    leftActions.appendChild(btnDelRow);

    const sep1 = document.createElement('span');
    sep1.className = 'cm-live-table-sep';
    sep1.setAttribute('aria-hidden', 'true');
    leftActions.appendChild(sep1);

    leftActions.appendChild(btnAddCol);
    leftActions.appendChild(btnDelCol);

    const sep2 = document.createElement('span');
    sep2.className = 'cm-live-table-sep';
    sep2.setAttribute('aria-hidden', 'true');
    leftActions.appendChild(sep2);

    const makeAlignBtn = (align: TableAlign, paths: string[], title: string) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-live-table-icon-btn';
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.appendChild(createSvgIcon(paths, 13));
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const ctrl = tableControllers.get(container);
        if (!ctrl) return;
        const colIdx = ctrl.activeCell?.col ?? 0;
        const nextTable = setTableColumnAlignment(ctrl.table, colIdx, align);
        ctrl.commitTable(nextTable, ctrl.activeCell);
      });
      return btn;
    };

    const alignBtns: Record<TableAlign, HTMLButtonElement> = {
      left: makeAlignBtn(
        'left',
        ['M3 6h18', 'M3 12h12', 'M3 18h16'],
        'Align column left'
      ),
      center: makeAlignBtn(
        'center',
        ['M3 6h18', 'M6 12h12', 'M4 18h16'],
        'Align column center'
      ),
      right: makeAlignBtn(
        'right',
        ['M3 6h18', 'M9 12h12', 'M5 18h16'],
        'Align column right'
      ),
    };

    leftActions.appendChild(alignBtns.left);
    leftActions.appendChild(alignBtns.center);
    leftActions.appendChild(alignBtns.right);

    const rightActions = document.createElement('div');
    rightActions.className = 'cm-live-table-actions';

    const btnSource = makeActionBtn(
      'Markdown',
      ['M16 18l6-6-6-6', 'M8 6l-6 6 6 6'],
      'Switch to raw Markdown table syntax',
      () => {
        const ctrl = tableControllers.get(container);
        if (!ctrl) return;
        ctrl.view.dispatch({
          selection: EditorSelection.cursor(ctrl.blockFrom),
        });
        ctrl.view.focus();
      }
    );
    rightActions.appendChild(btnSource);

    toolbar.appendChild(leftActions);
    toolbar.appendChild(rightActions);

    const scrollBox = document.createElement('div');
    scrollBox.className = 'cm-live-table-scroll';

    const tableEl = document.createElement('table');
    tableEl.className = 'cm-live-table';
    scrollBox.appendChild(tableEl);

    container.appendChild(toolbar);
    container.appendChild(scrollBox);

    const initialParsed: ParsedMarkdownTable = parseMarkdownTable(this.rawMarkdown) ?? {
      headers: ['Column 1'],
      alignments: ['left'],
      rows: [['']],
    };

    const controller: TableController = {
      blockFrom: this.blockFrom,
      blockTo: this.blockTo,
      rawMarkdown: this.rawMarkdown,
      table: initialParsed,
      renderedCols: 0,
      renderedRows: 0,
      activeCell: null,
      pendingFocus: null,
      view,
      dom: container,
      tableEl,
      cellMap: new Map(),
      btnDelRow,
      btnDelCol,
      alignBtns,
      updateToolbarState: () => {
        const canDelRow =
          controller.table.rows.length > 0 &&
          !(controller.activeCell && controller.activeCell.row === -1);
        controller.btnDelRow.disabled = !canDelRow;
        controller.btnDelRow.title =
          controller.activeCell?.row === -1
            ? 'Header row cannot be deleted (click a body row to remove it)'
            : controller.activeCell
            ? 'Remove selected row'
            : 'Remove last row';

        const canDelCol = controller.table.headers.length > 1;
        controller.btnDelCol.disabled = !canDelCol;
        controller.btnDelCol.title = !canDelCol
          ? 'Table must have at least one column'
          : controller.activeCell
          ? 'Remove selected column'
          : 'Remove last column';

        const activeCol = controller.activeCell?.col ?? 0;
        const activeAlign = controller.table.alignments[activeCol] ?? 'left';
        (['left', 'center', 'right'] as const).forEach((a) => {
          controller.alignBtns[a].classList.toggle('is-active', a === activeAlign);
        });
      },
      commitTable: (nextTable, nextFocus) => {
        controller.pendingFocus = nextFocus;
        controller.table = nextTable;
        const nextMd = serializeMarkdownTable(nextTable);
        if (nextMd === controller.rawMarkdown) {
          if (nextFocus) {
            const target = controller.cellMap.get(`${nextFocus.row}:${nextFocus.col}`);
            if (target) focusEditableCell(target);
            controller.pendingFocus = null;
          }
          return;
        }
        controller.view.dispatch({
          changes: {
            from: controller.blockFrom,
            to: controller.blockTo,
            insert: nextMd,
          },
        });
      },
      renderGrid: () => {
        controller.tableEl.textContent = '';
        controller.cellMap.clear();
        const { headers, alignments, rows } = controller.table;
        controller.renderedCols = headers.length;
        controller.renderedRows = rows.length;

        const createCellEditor = (
          rowIdx: number,
          colIdx: number,
          initialText: string,
          cellTag: HTMLTableCellElement
        ) => {
          const editor = document.createElement('div');
          editor.className = 'cm-live-table-cell-editor';
          editor.contentEditable = 'true';
          editor.spellcheck = true;
          editor.textContent = initialText;
          editor.setAttribute(
            'aria-label',
            rowIdx === -1
              ? `Header column ${colIdx + 1}`
              : `Row ${rowIdx + 1}, column ${colIdx + 1}`
          );
          if (rowIdx >= 0) {
            editor.dataset.placeholder = 'Empty';
          }
          controller.cellMap.set(`${rowIdx}:${colIdx}`, editor);

          cellTag.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            if (e.target === cellTag) {
              e.preventDefault();
              focusEditableCell(editor, true);
            }
          });

          editor.addEventListener('mousedown', (e) => {
            e.stopPropagation();
          });

          editor.addEventListener('click', (e) => {
            e.stopPropagation();
          });

          editor.addEventListener('focus', () => {
            controller.activeCell = { row: rowIdx, col: colIdx };
            container.classList.add('is-table-editing');
            controller.tableEl
              .querySelectorAll('.is-active-cell, .is-active-col')
              .forEach((el) => el.classList.remove('is-active-cell', 'is-active-col'));
            cellTag.classList.add('is-active-cell');
            controller.tableEl
              .querySelectorAll(`[data-col-idx="${colIdx}"]`)
              .forEach((el) => el.classList.add('is-active-col'));
            controller.updateToolbarState();
          });

          editor.addEventListener('blur', () => {
            const cleaned = (editor.textContent ?? '').replace(/\r?\n+/g, ' ').trim();
            if (editor.textContent !== cleaned) {
              editor.textContent = cleaned;
            }
            window.requestAnimationFrame(() => {
              if (!container.contains(document.activeElement)) {
                controller.activeCell = null;
                container.classList.remove('is-table-editing');
                controller.tableEl
                  .querySelectorAll('.is-active-cell, .is-active-col')
                  .forEach((el) => el.classList.remove('is-active-cell', 'is-active-col'));
                controller.updateToolbarState();
              }
            });
          });

          editor.addEventListener('input', (e) => {
            e.stopPropagation();
            const rawVal = (editor.textContent ?? '').replace(/\r?\n+/g, ' ');
            const updatedTable = updateTableCell(controller.table, rowIdx, colIdx, rawVal);
            controller.table = updatedTable;
            const nextMd = serializeMarkdownTable(updatedTable);
            if (nextMd !== controller.rawMarkdown) {
              controller.view.dispatch({
                changes: {
                  from: controller.blockFrom,
                  to: controller.blockTo,
                  insert: nextMd,
                },
              });
            }
          });

          editor.addEventListener('paste', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const plain = (e.clipboardData?.getData('text/plain') ?? '')
              .replace(/\r?\n+/g, ' ')
              .trim();
            if (!plain) return;
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
              const range = sel.getRangeAt(0);
              range.deleteContents();
              const textNode = document.createTextNode(plain);
              range.insertNode(textNode);
              range.setStartAfter(textNode);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
            } else {
              editor.textContent = (editor.textContent ?? '') + plain;
            }
            editor.dispatchEvent(new Event('input', { bubbles: false }));
          });

          editor.addEventListener('keydown', (e) => {
            const mod = e.ctrlKey || e.metaKey;
            if (mod && e.key.toLowerCase() === 's') {
              return;
            }
            e.stopPropagation();

            const colCount = controller.table.headers.length;
            const rowCount = controller.table.rows.length;

            if (e.key === 'Escape') {
              e.preventDefault();
              editor.blur();
              const afterPos = Math.min(controller.view.state.doc.length, controller.blockTo + 1);
              controller.view.dispatch({
                selection: EditorSelection.cursor(afterPos),
              });
              controller.view.focus();
              return;
            }

            if (e.key === 'Tab') {
              e.preventDefault();
              if (e.shiftKey) {
                if (colIdx > 0) {
                  const prev = controller.cellMap.get(`${rowIdx}:${colIdx - 1}`);
                  if (prev) focusEditableCell(prev);
                } else if (rowIdx > -1) {
                  const prev = controller.cellMap.get(`${rowIdx - 1}:${colCount - 1}`);
                  if (prev) focusEditableCell(prev);
                }
              } else {
                if (colIdx < colCount - 1) {
                  const next = controller.cellMap.get(`${rowIdx}:${colIdx + 1}`);
                  if (next) focusEditableCell(next);
                } else if (rowIdx < rowCount - 1) {
                  const next = controller.cellMap.get(`${rowIdx + 1}:0`);
                  if (next) focusEditableCell(next);
                } else {
                  const { table: nextTable, insertedRowIndex } = insertTableRow(
                    controller.table,
                    rowCount
                  );
                  controller.commitTable(nextTable, { row: insertedRowIndex, col: 0 });
                }
              }
              return;
            }

            if (e.key === 'Enter') {
              e.preventDefault();
              if (rowIdx < rowCount - 1) {
                const below = controller.cellMap.get(`${rowIdx + 1}:${colIdx}`);
                if (below) focusEditableCell(below);
              } else {
                const { table: nextTable, insertedRowIndex } = insertTableRow(
                  controller.table,
                  rowCount
                );
                controller.commitTable(nextTable, { row: insertedRowIndex, col: colIdx });
              }
            }
          });

          return editor;
        };

        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        headers.forEach((cellText, colIdx) => {
          const th = document.createElement('th');
          th.dataset.colIdx = String(colIdx);
          th.style.textAlign = alignments[colIdx] || 'left';
          th.appendChild(createCellEditor(-1, colIdx, cellText, th));
          headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        controller.tableEl.appendChild(thead);

        const tbody = document.createElement('tbody');
        rows.forEach((rowCells, rowIdx) => {
          const tr = document.createElement('tr');
          headers.forEach((_, colIdx) => {
            const td = document.createElement('td');
            td.dataset.colIdx = String(colIdx);
            td.style.textAlign = alignments[colIdx] || 'left';
            td.appendChild(createCellEditor(rowIdx, colIdx, rowCells[colIdx] ?? '', td));
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        controller.tableEl.appendChild(tbody);
      },
    };

    tableControllers.set(container, controller);
    controller.renderGrid();
    controller.updateToolbarState();

    return container;
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const ctrl = tableControllers.get(dom);
    if (!ctrl) return false;

    const nextParsed = parseMarkdownTable(this.rawMarkdown);
    if (!nextParsed) return false;

    const nextCols = nextParsed.headers.length;
    const nextRows = nextParsed.rows.length;

    ctrl.blockFrom = this.blockFrom;
    ctrl.blockTo = this.blockTo;
    ctrl.rawMarkdown = this.rawMarkdown;
    ctrl.view = view;
    ctrl.table = nextParsed;

    if (
      ctrl.activeCell &&
      (ctrl.activeCell.col >= nextCols || ctrl.activeCell.row >= nextRows)
    ) {
      ctrl.activeCell = null;
    }

    const structureChanged = ctrl.renderedCols !== nextCols || ctrl.renderedRows !== nextRows;
    if (structureChanged) {
      ctrl.renderGrid();
    } else {
      // Update alignment and non-focused cells in-place without disrupting active typing
      nextParsed.headers.forEach((val, colIdx) => {
        const editor = ctrl.cellMap.get(`-1:${colIdx}`);
        if (editor) {
          const th = editor.parentElement as HTMLElement | null;
          if (th) th.style.textAlign = nextParsed.alignments[colIdx] || 'left';
          if (document.activeElement !== editor && editor.textContent !== val) {
            editor.textContent = val;
          }
        }
      });

      nextParsed.rows.forEach((rowCells, rowIdx) => {
        rowCells.forEach((val, colIdx) => {
          const editor = ctrl.cellMap.get(`${rowIdx}:${colIdx}`);
          if (editor) {
            const td = editor.parentElement as HTMLElement | null;
            if (td) td.style.textAlign = nextParsed.alignments[colIdx] || 'left';
            if (document.activeElement !== editor && editor.textContent !== val) {
              editor.textContent = val;
            }
          }
        });
      });
    }

    if (ctrl.pendingFocus) {
      const target = ctrl.cellMap.get(`${ctrl.pendingFocus.row}:${ctrl.pendingFocus.col}`);
      ctrl.pendingFocus = null;
      if (target) {
        focusEditableCell(target, true);
      }
    }

    ctrl.updateToolbarState();
    return true;
  }

  ignoreEvent() {
    return true;
  }
}

// Inline image preview widget when cursor is outside `![alt](url)`
class ImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly src: string,
    readonly from: number
  ) {
    super();
  }

  eq(other: ImageWidget) {
    return other.alt === this.alt && other.src === this.src && other.from === this.from;
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-live-image-wrap';
    wrap.title = 'Click to edit image Markdown';

    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    img.referrerPolicy = 'no-referrer';
    img.className = 'cm-live-image';

    const fallback = document.createElement('div');
    fallback.className = 'cm-live-image-fallback';
    fallback.textContent = this.alt ? `Image: ${this.alt}` : 'Image preview unavailable';
    fallback.style.display = 'none';

    img.onerror = () => {
      img.style.display = 'none';
      fallback.style.display = 'block';
    };

    wrap.appendChild(img);
    wrap.appendChild(fallback);

    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: EditorSelection.cursor(this.from) });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

// Inline and block LaTeX math widget rendered safely with KaTeX
class MathWidget extends WidgetType {
  constructor(
    readonly latex: string,
    readonly displayMode: boolean,
    readonly from: number,
    readonly to: number
  ) {
    super();
  }

  eq(other: MathWidget) {
    return (
      other.latex === this.latex &&
      other.displayMode === this.displayMode &&
      other.from === this.from &&
      other.to === this.to
    );
  }

  toDOM(view: EditorView) {
    const el = document.createElement(this.displayMode ? 'div' : 'span');
    el.className = this.displayMode ? 'cm-live-math-block' : 'cm-live-math-inline';
    el.title = 'Click to edit LaTeX';

    try {
      katex.render(this.latex.trim(), el, {
        displayMode: this.displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      el.textContent = this.latex;
    }

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const targetPos = Math.min(this.to, this.from + (this.displayMode ? 2 : 1));
      view.dispatch({ selection: EditorSelection.cursor(targetPos) });
      view.focus();
    });

    return el;
  }

  ignoreEvent() {
    return true;
  }
}

// Clickable inline link widget for Live Hybrid mode
class LinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly url: string,
    readonly labelStart: number
  ) {
    super();
  }

  eq(other: LinkWidget) {
    return (
      other.label === this.label &&
      other.url === this.url &&
      other.labelStart === this.labelStart
    );
  }

  toDOM(view: EditorView) {
    const safeHref = sanitizeSafeHref(this.url);
    if (!safeHref) {
      const span = document.createElement('span');
      span.className = 'cm-live-link-invalid';
      span.textContent = this.label;
      span.title = 'Invalid or blocked URL · Click to edit';
      span.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: EditorSelection.cursor(this.labelStart) });
        view.focus();
      });
      return span;
    }

    const a = document.createElement('a');
    a.className = 'cm-live-link';
    a.textContent = this.label;
    a.href = safeHref;
    a.contentEditable = 'false';

    if (safeHref.startsWith('#')) {
      a.title = `Jump to ${safeHref} · Alt+Click to edit`;
    } else {
      if (!safeHref.startsWith('mailto:')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.title = `${safeHref} · Click to open · Alt+Click to edit`;
    }

    a.addEventListener('mousedown', (e) => {
      if (e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: EditorSelection.cursor(this.labelStart) });
        view.focus();
        return;
      }
      e.stopPropagation();
    });

    a.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.altKey) {
        e.preventDefault();
        return;
      }
      if (safeHref.startsWith('#')) {
        e.preventDefault();
        const targetSlug = safeHref.slice(1).toLowerCase();
        const headings = extractHeadings(view.state.doc.toString());
        const match = headings.find((h) => slugifyHeading(h.text) === targetSlug);
        if (match) {
          const line = view.state.doc.line(Math.min(match.line, view.state.doc.lines));
          view.dispatch({
            selection: EditorSelection.cursor(line.from),
            effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 48 }),
          });
          view.focus();
        }
      }
    });

    return a;
  }

  ignoreEvent() {
    return true;
  }
}

// Clickable [[WikiLink]] backlink widget for Live Hybrid mode
class WikiLinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly heading: string | undefined,
    readonly displayLabel: string,
    readonly resolvedName: string | null,
    readonly from: number,
    readonly innerFrom: number
  ) {
    super();
  }

  eq(other: WikiLinkWidget) {
    return (
      other.target === this.target &&
      other.heading === this.heading &&
      other.displayLabel === this.displayLabel &&
      other.resolvedName === this.resolvedName &&
      other.from === this.from &&
      other.innerFrom === this.innerFrom
    );
  }

  toDOM(view: EditorView) {
    const a = document.createElement('a');
    a.className = this.resolvedName
      ? 'cm-live-wikilink'
      : 'cm-live-wikilink cm-live-wikilink-unresolved';
    a.href = '#wikilink';
    a.contentEditable = 'false';

    const icon = createSvgIcon(
      this.resolvedName
        ? [
            'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
            'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
          ]
        : ['M12 5v14', 'M5 12h14'],
      12
    );
    icon.classList.add('cm-live-wikilink-icon');
    a.appendChild(icon);

    const textSpan = document.createElement('span');
    textSpan.textContent = this.displayLabel;
    a.appendChild(textSpan);

    a.title = this.resolvedName
      ? `Open "${this.resolvedName}"${this.heading ? ` › ${this.heading}` : ''} · Alt+Click to edit`
      : `Create & open "${this.target}.md" · Alt+Click to edit`;

    a.addEventListener('mousedown', (e) => {
      if (e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: EditorSelection.cursor(this.innerFrom) });
        view.focus();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    });

    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) return;
      const ctx = view.state.field(wikiContextField, false);
      ctx?.onOpenWikiLink?.(this.target, this.heading);
    });

    return a;
  }

  ignoreEvent() {
    return true;
  }
}

// Interactive clickable inline date widget for Live Hybrid mode
class DateWidget extends WidgetType {
  constructor(
    readonly raw: string,
    readonly isoDate: string,
    readonly format: DateFormatStyle,
    readonly from: number,
    readonly to: number
  ) {
    super();
  }

  eq(other: DateWidget) {
    return (
      other.raw === this.raw &&
      other.isoDate === this.isoDate &&
      other.format === this.format &&
      other.from === this.from &&
      other.to === this.to
    );
  }

  toDOM(view: EditorView) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cm-live-date';
    btn.contentEditable = 'false';
    btn.title = 'Click to choose a different date · Alt+Click to edit text';
    btn.setAttribute('aria-label', `Date ${this.raw}, click to change`);

    const icon = createSvgIcon(
      [
        'M8 2v4',
        'M16 2v4',
        'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
        'M3 10h18',
      ],
      12
    );
    icon.classList.add('cm-live-date-icon');
    btn.appendChild(icon);

    const textSpan = document.createElement('span');
    textSpan.textContent = this.raw;
    btn.appendChild(textSpan);

    btn.addEventListener('mousedown', (e) => {
      if (e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const innerPos = Math.min(this.to, this.from + 1);
        view.dispatch({ selection: EditorSelection.cursor(innerPos) });
        view.focus();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) return;
      const rect = btn.getBoundingClientRect();
      const ctx = view.state.field(wikiContextField, false);
      ctx?.onOpenDatePicker?.({
        from: this.from,
        to: this.to,
        isoDate: this.isoDate,
        format: this.format,
        anchorRect: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        },
      });
    });

    return btn;
  }

  ignoreEvent() {
    return true;
  }
}

function selectionTouchesRange(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function selectionInsideRange(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty) {
      if (range.from > from && range.from < to) {
        return true;
      }
    } else if (range.from < to && range.to > from) {
      return true;
    }
  }
  return false;
}

function selectionOnSameLine(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  return selectionTouchesRange(state, line.from, line.to);
}

interface MathSpan {
  from: number;
  to: number;
  expr: string;
  displayMode: boolean;
  openLen: number;
  closeLen: number;
}

function findMathSpans(
  text: string,
  codeRanges: Array<{ from: number; to: number }>
): MathSpan[] {
  const spans: MathSpan[] = [];
  const inCode = (pos: number) => codeRanges.some((r) => pos >= r.from && pos < r.to);
  const overlapsBlock = (from: number, to: number) =>
    spans.some((s) => from < s.to && to > s.from);
  const isEscaped = (idx: number) => {
    let bs = 0;
    for (let k = idx - 1; k >= 0 && text[k] === '\\'; k--) bs++;
    return bs % 2 === 1;
  };

  // Pass 1: Display / Block math ($$...$$)
  let i = 0;
  while (i < text.length - 1) {
    if (inCode(i)) {
      i++;
      continue;
    }
    if (text[i] === '$' && text[i + 1] === '$' && !isEscaped(i)) {
      const openFrom = i;
      let j = i + 2;
      let closeAt = -1;
      while (j < text.length - 1) {
        if (!inCode(j) && text[j] === '$' && text[j + 1] === '$' && !isEscaped(j)) {
          closeAt = j;
          break;
        }
        j++;
      }
      if (closeAt !== -1) {
        const expr = text.slice(openFrom + 2, closeAt);
        if (expr.trim().length > 0) {
          spans.push({
            from: openFrom,
            to: closeAt + 2,
            expr,
            displayMode: true,
            openLen: 2,
            closeLen: 2,
          });
        }
        i = closeAt + 2;
        continue;
      }
    }
    i++;
  }

  // Pass 2: Inline math ($...$) on single lines
  i = 0;
  while (i < text.length) {
    if (inCode(i) || overlapsBlock(i, i + 1)) {
      i++;
      continue;
    }
    if (text[i] === '$' && text[i + 1] !== '$' && !isEscaped(i)) {
      const nextChar = text[i + 1];
      if (!nextChar || nextChar === '\n' || /\s/.test(nextChar)) {
        i++;
        continue;
      }
      let j = i + 1;
      let closeAt = -1;
      while (j < text.length && text[j] !== '\n') {
        if (inCode(j) || overlapsBlock(j, j + 1)) {
          closeAt = -1;
          break;
        }
        if (text[j] === '$' && text[j + 1] !== '$' && !isEscaped(j)) {
          const prevChar = text[j - 1];
          const afterClose = text[j + 1];
          if (prevChar && !/\s/.test(prevChar) && !(afterClose && /\d/.test(afterClose))) {
            closeAt = j;
            break;
          }
        }
        j++;
      }
      if (closeAt !== -1) {
        const expr = text.slice(i + 1, closeAt);
        if (expr.trim().length > 0) {
          spans.push({
            from: i,
            to: closeAt + 1,
            expr,
            displayMode: false,
            openLen: 1,
            closeLen: 1,
          });
        }
        i = closeAt + 1;
        continue;
      }
    }
    i++;
  }

  spans.sort((a, b) => a.from - b.from);
  return spans;
}

// Compute live preview decorations across the entire document cleanly in a StateField
function buildLivePreviewDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const doc = state.doc;
  const coveredReplaces: Array<{ from: number; to: number }> = [];

  const isCovered = (from: number, to: number) =>
    coveredReplaces.some((r) => from < r.to && to > r.from);

  const addReplace = (from: number, to: number, deco: Decoration) => {
    if (from >= to || isCovered(from, to)) return;
    coveredReplaces.push({ from, to });
    ranges.push(deco.range(from, to));
  };

  // Detect leading YAML frontmatter (`---\nlabels:\n  - name\n---`) so it stays clean in Live mode
  const docText = doc.toString();
  const parsedFm = parseFrontmatter(docText);
  const fmRange = parsedFm.frontmatterRange;

  if (fmRange && fmRange.to < doc.length) {
    const fmFocused = selectionTouchesRange(state, fmRange.from, fmRange.to);
    if (!fmFocused) {
      addReplace(
        fmRange.from,
        fmRange.to,
        Decoration.replace({ widget: new FrontmatterSpacerWidget(), block: true })
      );
    } else {
      const startLine = doc.lineAt(fmRange.from).number;
      const endLine = doc.lineAt(fmRange.to).number;
      for (let l = startLine; l <= endLine; l++) {
        const line = doc.line(l);
        const cls = [
          'cm-live-frontmatter-line',
          l === startLine ? 'cm-live-codeblock-start' : '',
          l === endLine ? 'cm-live-codeblock-end' : '',
        ]
          .filter(Boolean)
          .join(' ');
        ranges.push(Decoration.line({ class: cls }).range(line.from));
      }
    }
  }

  // First collect code regions so `$` inside code blocks/inline code is never treated as math
  const codeRanges: Array<{ from: number; to: number }> = [];
  const tree = ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state);
  tree.iterate({
    enter: (node) => {
      if (fmRange && node.from < fmRange.to) return false;
      if (node.name === 'FencedCode' || node.name === 'InlineCode') {
        codeRanges.push({ from: node.from, to: node.to });
      }
    },
  });

  // Detect and decorate LaTeX inline & block math expressions
  const mathSpans = findMathSpans(docText, codeRanges);
  const insideMath = (from: number, to: number) =>
    mathSpans.some((m) => from < m.to && to > m.from);

  for (const m of mathSpans) {
    if (fmRange && m.from < fmRange.to) continue;
    const focused = selectionTouchesRange(state, m.from, m.to);
    if (!focused) {
      const startLine = doc.lineAt(m.from);
      const endLine = doc.lineAt(m.to);
      const isFullLineSpan =
        m.displayMode && m.from === startLine.from && m.to === endLine.to;

      addReplace(
        m.from,
        m.to,
        Decoration.replace({
          widget: new MathWidget(m.expr, m.displayMode, m.from, m.to),
          block: isFullLineSpan,
        })
      );
    } else {
      ranges.push(
        Decoration.mark({ class: 'cm-live-syntax-muted' }).range(m.from, m.from + m.openLen)
      );
      if (m.to - m.closeLen > m.from + m.openLen) {
        ranges.push(
          Decoration.mark({ class: 'cm-live-math-source' }).range(
            m.from + m.openLen,
            m.to - m.closeLen
          )
        );
      }
      ranges.push(
        Decoration.mark({ class: 'cm-live-syntax-muted' }).range(m.to - m.closeLen, m.to)
      );

      if (m.displayMode) {
        const startLine = doc.lineAt(m.from).number;
        const endLine = doc.lineAt(m.to).number;
        for (let l = startLine; l <= endLine; l++) {
          const line = doc.line(l);
          const cls = [
            'cm-live-math-block-line',
            l === startLine ? 'cm-live-codeblock-start' : '',
            l === endLine ? 'cm-live-codeblock-end' : '',
          ]
            .filter(Boolean)
            .join(' ');
          ranges.push(Decoration.line({ class: cls }).range(line.from));
        }
      }
    }
  }

  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node;

      if (fmRange && from < fmRange.to && name !== 'Document') {
        return false;
      }

      // Prevent Markdown emphasis/links from mangling LaTeX math symbols like `*` or `_`
      if (
        (name === 'Emphasis' ||
          name === 'StrongEmphasis' ||
          name === 'Strikethrough' ||
          name === 'Link' ||
          name === 'Image') &&
        insideMath(from, to)
      ) {
        return false;
      }

      // 1. Multi-line GFM Table: render as interactive visual spreadsheet widget when cursor is outside
      if (name === 'Table') {
        if (!selectionTouchesRange(state, from, to)) {
          const raw = doc.sliceString(from, to);
          addReplace(
            from,
            to,
            Decoration.replace({
              widget: new TableWidget(raw, from, to),
              block: true,
            })
          );
          return false; // Skip children when table is replaced
        } else {
          // Editing raw table: give monospace alignment to all table lines
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(to).number;
          for (let l = startLine; l <= endLine; l++) {
            const line = doc.line(l);
            ranges.push(Decoration.line({ class: 'cm-live-table-source-line' }).range(line.from));
          }
        }
        return;
      }

      // 2. Headings (ATXHeading1..6): always styled visually; hide `# ` when cursor leaves line
      if (name.startsWith('ATXHeading')) {
        const level = Math.min(4, Math.max(1, parseInt(name.replace('ATXHeading', ''), 10) || 1));
        const line = doc.lineAt(from);
        ranges.push(Decoration.line({ class: `cm-live-h${level}` }).range(line.from));
        return;
      }

      if (name === 'HeaderMark') {
        const line = doc.lineAt(from);
        // Include trailing space after `###`
        const afterSpace = doc.sliceString(to, Math.min(to + 1, line.to)) === ' ' ? to + 1 : to;
        if (!selectionOnSameLine(state, from)) {
          addReplace(from, afterSpace, Decoration.replace({}));
        } else {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, afterSpace));
        }
        return;
      }

      // 3. Fenced Code Blocks: syntax-highlighted card + interactive language dropdown on top bar
      if (name === 'FencedCode') {
        const startLine = doc.lineAt(from).number;
        const endLine = doc.lineAt(to).number;
        const firstLine = doc.line(startLine);
        const lastLine = doc.line(endLine);
        const hasClosingFence = endLine > startLine && /^\s*(`{3,}|~{3,})\s*$/.test(lastLine.text);
        const cursorOnOpeningFence = selectionTouchesRange(state, firstLine.from, firstLine.to);
        const cursorOnClosingFence =
          hasClosingFence && selectionTouchesRange(state, lastLine.from, lastLine.to);

        for (let l = startLine; l <= endLine; l++) {
          const line = doc.line(l);
          const cls = [
            'cm-live-codeblock-line',
            l === startLine ? 'cm-live-codeblock-start' : '',
            l === endLine ? 'cm-live-codeblock-end' : '',
          ]
            .filter(Boolean)
            .join(' ');
          ranges.push(Decoration.line({ class: cls }).range(line.from));
        }

        // Keep the interactive language picker & Copy button visible whenever cursor isn't editing the ``` line itself
        if (!cursorOnOpeningFence) {
          const langMatch = firstLine.text.trim().match(/^(?:`{3,}|~{3,})\s*(\S*)/);
          const lang = langMatch ? langMatch[1] : '';
          const codeStartLine = Math.min(startLine + 1, endLine);
          const codeEndLine = hasClosingFence ? Math.max(codeStartLine, endLine - 1) : endLine;
          const codeFrom = startLine < endLine ? doc.line(codeStartLine).from : firstLine.to;
          const codeTo =
            startLine < endLine && (endLine > startLine + 1 || !hasClosingFence)
              ? doc.line(codeEndLine).to
              : codeFrom;
          const codeText = codeTo > codeFrom ? doc.sliceString(codeFrom, codeTo) : '';

          addReplace(
            firstLine.from,
            firstLine.to,
            Decoration.replace({
              widget: new CodeFenceHeaderWidget(lang, firstLine.from, firstLine.to, codeText),
            })
          );
        }

        if (hasClosingFence && !cursorOnClosingFence) {
          ranges.push(
            Decoration.line({ class: 'cm-live-codeblock-closing-hidden' }).range(lastLine.from)
          );
          addReplace(lastLine.from, lastLine.to, Decoration.replace({}));
        }
        return;
      }

      if (name === 'CodeMark') {
        // Handled cleanly inside InlineCode below; for fence marks keep subtle muted color when focused
        const parentName = node.node.parent?.name;
        if (parentName === 'FencedCode') {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, to));
        }
        return;
      }

      // 4. Blockquote: subtle clean card surface, hide `> ` when cursor is not on that line
      if (name === 'Blockquote') {
        const startLine = doc.lineAt(from).number;
        const endLine = doc.lineAt(to).number;
        for (let l = startLine; l <= endLine; l++) {
          const line = doc.line(l);
          const cls = [
            'cm-live-quote-line',
            l === startLine ? 'cm-live-quote-start' : '',
            l === endLine ? 'cm-live-quote-end' : '',
          ]
            .filter(Boolean)
            .join(' ');
          ranges.push(Decoration.line({ class: cls }).range(line.from));
        }
        return;
      }

      if (name === 'QuoteMark') {
        const line = doc.lineAt(from);
        const afterSpace = doc.sliceString(to, Math.min(to + 1, line.to)) === ' ' ? to + 1 : to;
        if (!selectionOnSameLine(state, from)) {
          addReplace(from, afterSpace, Decoration.replace({}));
        } else {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, afterSpace));
        }
        return;
      }

      // 5. Horizontal Rule (`---` / `***`)
      if (name === 'HorizontalRule') {
        if (!selectionOnSameLine(state, from)) {
          addReplace(from, to, Decoration.replace({ widget: new HorizontalRuleWidget() }));
        } else {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, to));
        }
        return;
      }

      // 6. Task Lists (`- [ ]` / `- [x]`) -> real clickable inline checkboxes!
      if (name === 'TaskMarker') {
        const markerText = doc.sliceString(from, to);
        const checked = markerText.toLowerCase() === '[x]';
        const line = doc.lineAt(from);

        // Hide preceding `- ` list marker before `[ ]` so only the neat checkbox renders
        const beforeText = doc.sliceString(line.from, from);
        const bulletPrefixMatch = beforeText.match(/^(\s*)([-*+]\s+)$/);
        if (bulletPrefixMatch && !selectionTouchesRange(state, line.from, to)) {
          const bulletStart = line.from + bulletPrefixMatch[1].length;
          addReplace(
            bulletStart,
            to,
            Decoration.replace({ widget: new CheckboxWidget(checked, from, to) })
          );
        } else if (!selectionTouchesRange(state, from, to)) {
          addReplace(from, to, Decoration.replace({ widget: new CheckboxWidget(checked, from, to) }));
        } else {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, to));
        }

        if (checked && to + 1 < line.to) {
          ranges.push(Decoration.mark({ class: 'cm-live-task-done' }).range(to + 1, line.to));
        }
        return;
      }

      // 7. Unordered list bullet markers (`- `, `* `, `+ `) when NOT a task item
      if (name === 'ListMark') {
        const markerText = doc.sliceString(from, to);
        const isUnordered = markerText === '-' || markerText === '*' || markerText === '+';
        if (isUnordered) {
          const line = doc.lineAt(from);
          const restOfLine = doc.sliceString(to, line.to);
          const isTaskLine = /^\s+\[[ xX]\]/.test(restOfLine);
          if (!isTaskLine && !selectionTouchesRange(state, from, to + 1)) {
            addReplace(from, to, Decoration.replace({ widget: new BulletWidget() }));
          } else {
            ranges.push(Decoration.mark({ class: 'cm-live-list-mark' }).range(from, to));
          }
        } else {
          ranges.push(Decoration.mark({ class: 'cm-live-list-mark' }).range(from, to));
        }
        return;
      }

      // 8. Inline Bold (`**text**`)
      if (name === 'StrongEmphasis') {
        const focused = selectionTouchesRange(state, from, to);
        ranges.push(Decoration.mark({ class: 'cm-live-strong' }).range(from, to));
        if (!focused && to - from > 4) {
          const openLen = doc.sliceString(from, from + 2) === '**' || doc.sliceString(from, from + 2) === '__' ? 2 : 0;
          if (openLen === 2) {
            addReplace(from, from + 2, Decoration.replace({}));
            addReplace(to - 2, to, Decoration.replace({}));
          }
        } else if (focused && to - from > 4) {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, from + 2));
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(to - 2, to));
        }
        return;
      }

      // 9. Inline Italic (`*text*`)
      if (name === 'Emphasis') {
        const focused = selectionTouchesRange(state, from, to);
        ranges.push(Decoration.mark({ class: 'cm-live-em' }).range(from, to));
        if (!focused && to - from > 2) {
          addReplace(from, from + 1, Decoration.replace({}));
          addReplace(to - 1, to, Decoration.replace({}));
        } else if (focused && to - from > 2) {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, from + 1));
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(to - 1, to));
        }
        return;
      }

      // 10. Strikethrough (`~~text~~`)
      if (name === 'Strikethrough') {
        const focused = selectionTouchesRange(state, from, to);
        ranges.push(Decoration.mark({ class: 'cm-live-strike' }).range(from, to));
        if (!focused && to - from > 4) {
          addReplace(from, from + 2, Decoration.replace({}));
          addReplace(to - 2, to, Decoration.replace({}));
        } else if (focused && to - from > 4) {
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, from + 2));
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(to - 2, to));
        }
        return;
      }

      // 11. Inline Code (`` `code` ``)
      if (name === 'InlineCode') {
        const focused = selectionTouchesRange(state, from, to);
        const raw = doc.sliceString(from, to);
        const tickMatch = raw.match(/^(`+)/);
        const tickLen = tickMatch ? tickMatch[1].length : 1;

        if (!focused && to - from > tickLen * 2) {
          ranges.push(
            Decoration.mark({ class: 'cm-live-inline-code' }).range(from + tickLen, to - tickLen)
          );
          addReplace(from, from + tickLen, Decoration.replace({}));
          addReplace(to - tickLen, to, Decoration.replace({}));
        } else {
          ranges.push(Decoration.mark({ class: 'cm-live-inline-code' }).range(from, to));
          if (to - from > tickLen * 2) {
            ranges.push(
              Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, from + tickLen)
            );
            ranges.push(
              Decoration.mark({ class: 'cm-live-syntax-muted' }).range(to - tickLen, to)
            );
          }
        }
        return;
      }

      // 12. Links (`[label](url)`) & bare URLs / Autolinks
      if (name === 'Link') {
        const focused = selectionInsideRange(state, from, to);
        const raw = doc.sliceString(from, to);
        const linkMarks = node.node.getChildren('LinkMark');
        const urlNode = node.node.getChild('URL');

        let label = '';
        let url = '';
        let labelStart = from + 1;
        let labelEnd = from + 1;

        if (linkMarks.length >= 4 && urlNode) {
          labelStart = linkMarks[0].to;
          labelEnd = linkMarks[1].from;
          label = doc.sliceString(labelStart, labelEnd);
          url = doc.sliceString(urlNode.from, urlNode.to).trim().replace(/^<|>$/g, '');
        } else {
          const linkMatch = raw.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
          if (linkMatch) {
            label = linkMatch[1];
            url = linkMatch[2];
            labelStart = from + 1;
            labelEnd = labelStart + label.length;
          }
        }

        if (label && url) {
          if (!focused) {
            addReplace(
              from,
              to,
              Decoration.replace({ widget: new LinkWidget(label, url, labelStart) })
            );
            return false;
          }
          ranges.push(
            Decoration.mark({
              class: 'cm-live-link',
              attributes: { title: url },
            }).range(labelStart, labelEnd)
          );
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(from, labelStart));
          ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(labelEnd, to));
        }
        return;
      }

      if (name === 'Autolink') {
        const raw = doc.sliceString(from, to);
        const url = raw.replace(/^<|>$/g, '').trim();
        if (url && !selectionTouchesRange(state, from, to)) {
          addReplace(
            from,
            to,
            Decoration.replace({ widget: new LinkWidget(url, url, from + 1) })
          );
          return false;
        }
        return;
      }

      if (name === 'URL') {
        const parentName = node.node.parent?.name;
        if (parentName !== 'Link' && parentName !== 'Image' && parentName !== 'Autolink') {
          const url = doc.sliceString(from, to).trim();
          if (url && !selectionTouchesRange(state, from, to)) {
            addReplace(
              from,
              to,
              Decoration.replace({ widget: new LinkWidget(url, url, from) })
            );
            return false;
          }
        }
        return;
      }

      // 13. Inline Image (`![alt](url)`)
      if (name === 'Image') {
        const focused = selectionTouchesRange(state, from, to);
        const raw = doc.sliceString(from, to);
        const imgMatch = raw.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
        if (imgMatch && !focused) {
          addReplace(
            from,
            to,
            Decoration.replace({ widget: new ImageWidget(imgMatch[1], imgMatch[2], from) })
          );
        }
      }
    },
  });

  // 14. [[WikiLinks]] across prose (skipping code blocks, math, frontmatter, and collapsed tables)
  const wikiCtx = state.field(wikiContextField, false);
  const wikiLinks = findWikiLinks(docText);
  for (const w of wikiLinks) {
    if (fmRange && w.from < fmRange.to) continue;
    if (insideMath(w.from, w.to)) continue;
    if (isCovered(w.from, w.to)) continue;

    const resolved = wikiCtx
      ? resolveWikiLinkTarget(w.target, wikiCtx.nodes, wikiCtx.activeParentId)
      : null;

    const focused = selectionInsideRange(state, w.from, w.to);
    if (!focused) {
      addReplace(
        w.from,
        w.to,
        Decoration.replace({
          widget: new WikiLinkWidget(
            w.target,
            w.heading,
            w.displayLabel,
            resolved ? resolved.name : null,
            w.from,
            w.from + 2
          ),
        })
      );
    } else {
      ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(w.from, w.from + 2));
      if (w.to - 2 > w.from + 2) {
        ranges.push(
          Decoration.mark({
            class: resolved
              ? 'cm-live-wikilink-source'
              : 'cm-live-wikilink-source is-unresolved',
          }).range(w.from + 2, w.to - 2)
        );
      }
      ranges.push(Decoration.mark({ class: 'cm-live-syntax-muted' }).range(w.to - 2, w.to));
    }
  }

  // 15. Interactive clickable dates (YYYY-MM-DD, MMM D, YYYY, MMMM D, YYYY)
  const extraSkip = [...mathSpans, ...coveredReplaces];
  const dates = findDatesInMarkdown(docText, extraSkip);
  for (const d of dates) {
    if (fmRange && d.from < fmRange.to) continue;
    if (isCovered(d.from, d.to)) continue;

    const focused = selectionInsideRange(state, d.from, d.to);
    if (!focused) {
      addReplace(
        d.from,
        d.to,
        Decoration.replace({
          widget: new DateWidget(d.raw, d.isoDate, d.format, d.from, d.to),
        })
      );
    } else {
      ranges.push(Decoration.mark({ class: 'cm-live-date-source' }).range(d.from, d.to));
    }
  }

  return Decoration.set(ranges, true);
}

const livePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildLivePreviewDecorations(state);
  },
  update(decorations, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.effects.some((e) => e.is(setWikiContextEffect))
    ) {
      return buildLivePreviewDecorations(tr.state);
    }
    return decorations;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Smart Enter list continuation command for CodeMirror
function handleSmartEnter(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;

  const line = state.doc.lineAt(sel.from);
  const beforeCursor = line.text.slice(0, sel.from - line.from);

  const taskMatch = beforeCursor.match(/^(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/);
  if (taskMatch) {
    if (!taskMatch[3].trim()) {
      view.dispatch({
        changes: { from: line.from, to: sel.from, insert: '' },
        selection: EditorSelection.cursor(line.from),
      });
    } else {
      const insert = `\n${taskMatch[1]}${taskMatch[2]} [ ] `;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
      });
    }
    return true;
  }

  const bulletMatch = beforeCursor.match(/^(\s*)([-*+])\s+(.*)$/);
  if (bulletMatch) {
    if (!bulletMatch[3].trim()) {
      view.dispatch({
        changes: { from: line.from, to: sel.from, insert: '' },
        selection: EditorSelection.cursor(line.from),
      });
    } else {
      const insert = `\n${bulletMatch[1]}${bulletMatch[2]} `;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
      });
    }
    return true;
  }

  const numMatch = beforeCursor.match(/^(\s*)(\d+)\.\s+(.*)$/);
  if (numMatch) {
    if (!numMatch[3].trim()) {
      view.dispatch({
        changes: { from: line.from, to: sel.from, insert: '' },
        selection: EditorSelection.cursor(line.from),
      });
    } else {
      const nextNum = parseInt(numMatch[2], 10) + 1;
      const insert = `\n${numMatch[1]}${nextNum}. `;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: EditorSelection.cursor(sel.from + insert.length),
      });
    }
    return true;
  }

  return false;
}

function handleSmartTab(view: EditorView, unindent: boolean): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (unindent) {
    const line = state.doc.lineAt(sel.from);
    if (line.text.startsWith('  ')) {
      view.dispatch({
        changes: { from: line.from, to: line.from + 2, insert: '' },
      });
    }
    return true;
  }

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: '  ' },
    selection: EditorSelection.cursor(sel.from + 2),
  });
  return true;
}

const micaCodeHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword], color: 'var(--hl-keyword)', fontWeight: '500' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--hl-string)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom], color: 'var(--hl-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--hl-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--hl-type)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--hl-property)' },
  { tag: [tags.tagName], color: 'var(--hl-tag)' },
  { tag: [tags.operator], color: 'var(--hl-operator)' },
  { tag: [tags.meta, tags.macroName], color: 'var(--hl-meta)' },
]);

interface WikiSuggestItem {
  key: string;
  label: string;
  sublabel?: string;
  insertTarget: string;
  isCreate?: boolean;
}

interface WikiSuggestState {
  query: string;
  from: number;
  to: number;
  hasClosingBrackets: boolean;
  coords: { top: number; left: number };
  selectedIndex: number;
}

export const HybridMarkdownEditor = React.forwardRef<EditorHandle, HybridMarkdownEditorProps>(
  (
    {
      value,
      docId,
      workspaceNodes = [],
      activeParentId = null,
      onOpenWikiLink,
      onChange,
      onCursorChange,
      onFormatShortcut,
      onSaveShortcut,
      onUndoShortcut,
      onRedoShortcut,
      compact = false,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const [wikiSuggest, setWikiSuggest] = useState<WikiSuggestState | null>(null);
    const [inlineDateEdit, setInlineDateEdit] = useState<InlineDateEditState | null>(null);

    const openDatePickerRef = useRef<(payload: InlineDateEditState) => void>(() => {});
    openDatePickerRef.current = (payload) => {
      setWikiSuggest(null);
      setInlineDateEdit(payload);
    };

    const callbacksRef = useRef({
      onChange,
      onCursorChange,
      onFormatShortcut,
      onSaveShortcut,
      onUndoShortcut,
      onRedoShortcut,
      onOpenWikiLink,
    });

    callbacksRef.current = {
      onChange,
      onCursorChange,
      onFormatShortcut,
      onSaveShortcut,
      onUndoShortcut,
      onRedoShortcut,
      onOpenWikiLink,
    };

    const wikiFiles = useMemo(
      () => workspaceNodes.filter((n) => n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name)),
      [workspaceNodes]
    );

    const wikiMetadataKey = useMemo(
      () =>
        `${activeParentId ?? ''}\u0000` +
        wikiFiles.map((n) => `${n.id}\u0001${n.name}\u0001${n.parentId ?? ''}`).join('\u0002'),
      [wikiFiles, activeParentId]
    );
    const latestWikiFilesRef = useRef<WorkspaceNode[]>(wikiFiles);
    latestWikiFilesRef.current = wikiFiles;
    const lastDispatchedWikiKeyRef = useRef<string>('');

    const stemCounts = useMemo(() => {
      const counts = new Map<string, number>();
      for (const f of wikiFiles) {
        const key = getNoteStem(f.name).toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    }, [wikiFiles]);

    const wikiSuggestItems: WikiSuggestItem[] = useMemo(() => {
      if (!wikiSuggest) return [];
      const q = wikiSuggest.query.trim().toLowerCase();
      const matched: WikiSuggestItem[] = wikiFiles
        .filter((f) => {
          if (f.id === docId) return false;
          if (!q) return true;
          return (
            getNoteStem(f.name).toLowerCase().includes(q) ||
            getRelativeNoteStem(f.id).toLowerCase().includes(q)
          );
        })
        .sort((a, b) => {
          const aStem = getNoteStem(a.name).toLowerCase();
          const bStem = getNoteStem(b.name).toLowerCase();
          const aStarts = q ? (aStem.startsWith(q) ? 0 : 1) : 0;
          const bStarts = q ? (bStem.startsWith(q) ? 0 : 1) : 0;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return aStem.localeCompare(bStem, undefined, { numeric: true, sensitivity: 'base' });
        })
        .slice(0, 8)
        .map((f) => {
          const stem = getNoteStem(f.name);
          const duplicateStem = (stemCounts.get(stem.toLowerCase()) ?? 0) > 1;
          return {
            key: f.id,
            label: stem,
            sublabel: f.parentId ?? undefined,
            insertTarget: duplicateStem ? getRelativeNoteStem(f.id) : stem,
          };
        });

      const trimmedQuery = wikiSuggest.query.trim();
      if (trimmedQuery) {
        const exactExists = wikiFiles.some(
          (f) =>
            getNoteStem(f.name).toLowerCase() === trimmedQuery.toLowerCase() ||
            getRelativeNoteStem(f.id).toLowerCase() === trimmedQuery.toLowerCase()
        );
        if (!exactExists) {
          matched.push({
            key: `__create__:${trimmedQuery}`,
            label: `Create note "${trimmedQuery}"`,
            insertTarget: trimmedQuery,
            isCreate: true,
          });
        }
      }

      return matched;
    }, [wikiSuggest, wikiFiles, docId, stemCounts]);

    const applyWikiSuggestItem = useCallback((item: WikiSuggestItem, suggestState: WikiSuggestState) => {
      const view = viewRef.current;
      if (!view) return;
      const suffix = suggestState.hasClosingBrackets ? '' : ']]';
      const insertText = `${item.insertTarget}${suffix}`;
      const nextCursor = suggestState.from + item.insertTarget.length + 2;
      view.dispatch({
        changes: {
          from: suggestState.from,
          to: suggestState.to,
          insert: insertText,
        },
        selection: EditorSelection.cursor(
          Math.min(nextCursor, view.state.doc.length - (suggestState.to - suggestState.from) + insertText.length)
        ),
      });
      setWikiSuggest(null);
      view.focus();
    }, []);

    const wikiSuggestRef = useRef<{
      state: WikiSuggestState | null;
      items: WikiSuggestItem[];
      apply: (item: WikiSuggestItem, s: WikiSuggestState) => void;
    }>({
      state: null,
      items: [],
      apply: applyWikiSuggestItem,
    });
    wikiSuggestRef.current = {
      state: wikiSuggest,
      items: wikiSuggestItems,
      apply: applyWikiSuggestItem,
    };

    useImperativeHandle(ref, () => ({
      focus: () => {
        viewRef.current?.focus();
      },
      getSelection: () => {
        const view = viewRef.current;
        if (!view) return { start: 0, end: 0 };
        const main = view.state.selection.main;
        return { start: main.from, end: main.to };
      },
      setSelection: (start: number, end: number) => {
        const view = viewRef.current;
        if (!view) return;
        const max = view.state.doc.length;
        const safeStart = Math.max(0, Math.min(start, max));
        const safeEnd = Math.max(0, Math.min(end, max));
        view.dispatch({
          selection: EditorSelection.range(safeStart, safeEnd),
          scrollIntoView: true,
        });
        view.focus();
      },
      scrollToLine: (lineNum: number) => {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(lineNum, view.state.doc.lines));
        const line = view.state.doc.line(clamped);
        view.dispatch({
          selection: EditorSelection.cursor(line.from),
          effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 48 }),
        });
        view.focus();
      },
    }));

    // Mount CodeMirror instance once (and recreate cleanly when switching documents)
    useEffect(() => {
      if (!hostRef.current) return;
      setWikiSuggest(null);
      setInlineDateEdit(null);

      const customShortcuts = Prec.highest(
        keymap.of([
          {
            key: 'ArrowDown',
            run: () => {
              const cur = wikiSuggestRef.current;
              if (!cur.state || cur.items.length === 0) return false;
              setWikiSuggest((prev) =>
                prev
                  ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % cur.items.length }
                  : null
              );
              return true;
            },
          },
          {
            key: 'ArrowUp',
            run: () => {
              const cur = wikiSuggestRef.current;
              if (!cur.state || cur.items.length === 0) return false;
              setWikiSuggest((prev) =>
                prev
                  ? {
                      ...prev,
                      selectedIndex:
                        (prev.selectedIndex - 1 + cur.items.length) % cur.items.length,
                    }
                  : null
              );
              return true;
            },
          },
          {
            key: 'Escape',
            run: () => {
              if (!wikiSuggestRef.current.state) return false;
              setWikiSuggest(null);
              return true;
            },
          },
          {
            key: 'Mod-b',
            run: () => {
              callbacksRef.current.onFormatShortcut('bold');
              return true;
            },
          },
          {
            key: 'Mod-i',
            run: () => {
              callbacksRef.current.onFormatShortcut('italic');
              return true;
            },
          },
          {
            key: 'Mod-k',
            run: () => {
              callbacksRef.current.onFormatShortcut('link');
              return true;
            },
          },
          {
            key: 'Mod-s',
            run: () => {
              callbacksRef.current.onSaveShortcut();
              return true;
            },
          },
          {
            key: 'Mod-z',
            run: () => {
              callbacksRef.current.onUndoShortcut();
              return true;
            },
          },
          {
            key: 'Mod-y',
            run: () => {
              callbacksRef.current.onRedoShortcut();
              return true;
            },
          },
          {
            key: 'Mod-Shift-z',
            run: () => {
              callbacksRef.current.onRedoShortcut();
              return true;
            },
          },
          {
            key: 'Enter',
            run: (v) => {
              const cur = wikiSuggestRef.current;
              if (cur.state && cur.items.length > 0) {
                const chosen = cur.items[Math.min(cur.state.selectedIndex, cur.items.length - 1)];
                if (chosen) {
                  cur.apply(chosen, cur.state);
                  return true;
                }
              }
              return handleSmartEnter(v);
            },
          },
          {
            key: 'Tab',
            run: (v) => {
              const cur = wikiSuggestRef.current;
              if (cur.state && cur.items.length > 0) {
                const chosen = cur.items[Math.min(cur.state.selectedIndex, cur.items.length - 1)];
                if (chosen) {
                  cur.apply(chosen, cur.state);
                  return true;
                }
              }
              return handleSmartTab(v, false);
            },
          },
          {
            key: 'Shift-Tab',
            run: (v) => handleSmartTab(v, true),
          },
        ])
      );

      const state = EditorState.create({
        doc: value,
        extensions: [
          wikiContextField.init(() => {
            lastDispatchedWikiKeyRef.current = wikiMetadataKey;
            return {
              nodes: latestWikiFilesRef.current,
              activeParentId,
              onOpenWikiLink: (target, heading) =>
                callbacksRef.current.onOpenWikiLink?.(target, heading),
              onOpenDatePicker: (payload) => openDatePickerRef.current(payload),
            };
          }),
          markdown({ extensions: GFM, codeLanguages: SUPPORTED_CODE_LANGUAGES }),
          syntaxHighlighting(micaCodeHighlightStyle),
          livePreviewField,
          EditorView.lineWrapping,
          cmPlaceholder('Start writing in Markdown — formatting previews live as you type...'),
          customShortcuts,
          keymap.of(defaultKeymap),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const nextDoc = update.state.doc.toString();
              callbacksRef.current.onChange(nextDoc);
            }
            if (update.selectionSet || update.docChanged) {
              const head = update.state.selection.main.head;
              callbacksRef.current.onCursorChange(head);

              // Detect `[[query` trigger for inline WikiLink note autocomplete
              const sel = update.state.selection.main;
              if (sel.empty) {
                const line = update.state.doc.lineAt(head);
                const beforeCursor = line.text.slice(0, head - line.from);
                const afterCursor = line.text.slice(head - line.from);
                const match = beforeCursor.match(/\[\[([^\[\]\n|]*)$/);
                if (match && !beforeCursor.endsWith('\\[[')) {
                  const fullDoc = update.state.doc.toString();
                  const fm = parseFrontmatter(fullDoc).frontmatterRange;
                  const inFm = Boolean(fm && head <= fm.to);
                  let inCode = false;
                  syntaxTree(update.state).iterate({
                    from: head,
                    to: head,
                    enter: (n) => {
                      if (n.name === 'FencedCode' || n.name === 'InlineCode') {
                        inCode = true;
                      }
                    },
                  });

                  if (!inFm && !inCode) {
                    const coords = update.view.coordsAtPos(head);
                    if (coords) {
                      const query = match[1];
                      const from = head - query.length;
                      setWikiSuggest((prev) => ({
                        query,
                        from,
                        to: head,
                        hasClosingBrackets: afterCursor.startsWith(']]'),
                        coords: {
                          top: Math.min(coords.bottom + 6, window.innerHeight - 250),
                          left: Math.min(coords.left, window.innerWidth - 280),
                        },
                        selectedIndex: prev && prev.from === from ? prev.selectedIndex : 0,
                      }));
                      return;
                    }
                  }
                }
              }
              setWikiSuggest(null);
            }
          }),
          EditorView.contentAttributes.of({
            spellcheck: 'true',
            'aria-label': 'Hybrid Live Preview Markdown editor',
          }),
        ],
      });

      const view = new EditorView({
        state,
        parent: hostRef.current,
      });

      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // Re-initialize cleanly when switching active file ID
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docId]);

    // Sync WikiLink resolution metadata only when file list / paths change (never on prose keystrokes)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      if (lastDispatchedWikiKeyRef.current === wikiMetadataKey) return;
      lastDispatchedWikiKeyRef.current = wikiMetadataKey;
      view.dispatch({
        effects: setWikiContextEffect.of({
          nodes: latestWikiFilesRef.current,
          activeParentId,
          onOpenWikiLink: (target, heading) =>
            callbacksRef.current.onOpenWikiLink?.(target, heading),
          onOpenDatePicker: (payload) => openDatePickerRef.current(payload),
        }),
      });
    }, [wikiMetadataKey, activeParentId]);

    // Sync external value updates (e.g., toolbar formatting button, undo/redo, disk refresh)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        const prevAnchor = Math.min(view.state.selection.main.anchor, value.length);
        const prevHead = Math.min(view.state.selection.main.head, value.length);
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
          selection: EditorSelection.range(prevAnchor, prevHead),
        });
      }
    }, [value]);

    return (
      <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-[#272727] relative">
        {!compact && (
          <div className="flex items-center justify-between px-6 py-1.5 border-b border-black/[0.045] dark:border-white/[0.045] text-[11.5px] text-[#767676] dark:text-[#8E8E8E] bg-[#FAFAFC] dark:bg-[#242426] shrink-0">
            <span>Live Hybrid Editor</span>
            <span>Type [[ to link notes · Click any formatted element to edit</span>
          </div>
        )}
        <div
          ref={hostRef}
          className={`cm-hybrid-host flex-1 min-h-0 overflow-y-auto cursor-text ${
            compact ? 'is-compact' : ''
          }`}
          onClick={(e) => {
            if (e.target === hostRef.current) {
              viewRef.current?.focus();
            }
          }}
        />

        {/* Inline [[WikiLink]] Autocomplete Menu */}
        {wikiSuggest && wikiSuggestItems.length > 0 && (
          <div
            style={{ top: wikiSuggest.coords.top, left: wikiSuggest.coords.left }}
            role="listbox"
            aria-label="Link to note"
            className="fixed z-50 w-68 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl py-1 overflow-hidden"
          >
            <div className="px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A] border-b border-black/[0.05] dark:border-white/[0.05]">
              Link to note
            </div>
            <div className="max-h-56 overflow-y-auto py-0.5">
              {wikiSuggestItems.map((item, idx) => {
                const active =
                  idx === Math.min(wikiSuggest.selectedIndex, wikiSuggestItems.length - 1);
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      applyWikiSuggestItem(item, wikiSuggest);
                    }}
                    onMouseEnter={() =>
                      setWikiSuggest((prev) => (prev ? { ...prev, selectedIndex: idx } : null))
                    }
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12.5px] cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/16 text-[#0067C0] dark:text-[#60CDFF]'
                        : 'text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="truncate font-medium">
                      {item.isCreate ? item.label : item.label}
                    </span>
                    {item.sublabel && (
                      <span className="text-[11px] text-[#767676] dark:text-[#8A8A8A] truncate shrink-0 max-w-[110px]">
                        {item.sublabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Inline Date Picker Popover when clicking an existing date in Live mode */}
        {inlineDateEdit && (
          <DatePickerPopover
            mode="edit"
            initialIsoDate={inlineDateEdit.isoDate}
            initialFormat={inlineDateEdit.format}
            anchorRect={inlineDateEdit.anchorRect}
            onSelectDate={(nextIso, nextFormat) => {
              const view = viewRef.current;
              const target = inlineDateEdit;
              setInlineDateEdit(null);
              if (!view) return;
              const docLen = view.state.doc.length;
              const safeFrom = Math.max(0, Math.min(target.from, docLen));
              const safeTo = Math.max(safeFrom, Math.min(target.to, docLen));
              const replacement = formatIsoDate(nextIso, nextFormat);
              view.dispatch({
                changes: { from: safeFrom, to: safeTo, insert: replacement },
                selection: EditorSelection.cursor(safeFrom + replacement.length),
              });
              view.focus();
            }}
            onEditAsText={() => {
              const view = viewRef.current;
              const target = inlineDateEdit;
              setInlineDateEdit(null);
              if (!view) return;
              const innerPos = Math.min(view.state.doc.length, target.from + 1);
              view.dispatch({ selection: EditorSelection.cursor(innerPos) });
              view.focus();
            }}
            onClose={() => setInlineDateEdit(null)}
          />
        )}
      </div>
    );
  }
);

HybridMarkdownEditor.displayName = 'HybridMarkdownEditor';
