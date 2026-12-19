import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, PenLine } from 'lucide-react';
import {
  addDaysIso,
  buildCalendarMonthGrid,
  DateFormatStyle,
  formatIsoDate,
  getMonthYearLabel,
  getShortMonthLabel,
  getTodayIsoDate,
  parseIsoDate,
  savePreferredDateFormat,
} from '../utils/dateUtils';

export interface AnchorRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface DatePickerPopoverProps {
  mode: 'insert' | 'edit';
  initialIsoDate: string;
  initialFormat: DateFormatStyle;
  anchorRect: AnchorRectLike;
  onSelectDate: (isoDate: string, format: DateFormatStyle) => void;
  onEditAsText?: () => void;
  onClose: () => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

export const DatePickerPopover: React.FC<DatePickerPopoverProps> = ({
  mode,
  initialIsoDate,
  initialFormat,
  anchorRect,
  onSelectDate,
  onEditAsText,
  onClose,
}) => {
  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const parsedInitial = useMemo(
    () => parseIsoDate(initialIsoDate) ?? parseIsoDate(todayIso)!,
    [initialIsoDate, todayIso]
  );

  const [selectedIso, setSelectedIso] = useState<string>(initialIsoDate || todayIso);
  const [format, setFormat] = useState<DateFormatStyle>(initialFormat);
  const [viewYear, setViewYear] = useState<number>(parsedInitial.year);
  const [viewMonth, setViewMonth] = useState<number>(parsedInitial.month);
  const [pickingMonthYear, setPickingMonthYear] = useState(false);

  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const parsed = parseIsoDate(initialIsoDate) ?? parseIsoDate(todayIso)!;
    setSelectedIso(initialIsoDate || todayIso);
    setFormat(initialFormat);
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
    setPickingMonthYear(false);
  }, [initialIsoDate, initialFormat, todayIso]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-date-picker-trigger="true"]')) {
        return;
      }
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [onClose]);

  const positionStyle = useMemo(() => {
    const width = 324;
    const estHeight = 356;
    const margin = 12;
    const left = Math.max(
      margin,
      Math.min(anchorRect.left, window.innerWidth - width - margin)
    );
    const spaceBelow = window.innerHeight - anchorRect.bottom;
    const top =
      spaceBelow >= estHeight + 10 || anchorRect.top < estHeight + 16
        ? Math.min(anchorRect.bottom + 6, window.innerHeight - estHeight - margin)
        : Math.max(margin, anchorRect.top - estHeight - 6);
    return { left, top, width };
  }, [anchorRect]);

  const cells = useMemo(
    () => buildCalendarMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => Math.max(1900, y - 1));
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => Math.min(2199, y + 1));
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const commitSelection = (iso: string, nextFormat: DateFormatStyle = format) => {
    if (mode === 'insert') {
      savePreferredDateFormat(nextFormat);
    }
    onSelectDate(iso, nextFormat);
  };

  const quickPresets = useMemo(
    () => [
      { label: 'Today', iso: todayIso },
      { label: 'Tomorrow', iso: addDaysIso(todayIso, 1) },
      { label: 'Next week', iso: addDaysIso(todayIso, 7) },
    ],
    [todayIso]
  );

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={mode === 'edit' ? 'Change date' : 'Insert date'}
      style={{
        left: positionStyle.left,
        top: positionStyle.top,
        width: positionStyle.width,
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.12] shadow-xl overflow-hidden select-none text-[#1A1A1A] dark:text-[#F3F3F3]"
    >
      {/* Top Quick Presets */}
      <div className="flex items-center justify-between gap-1 px-2.5 py-2 border-b border-black/[0.06] dark:border-white/[0.07] bg-[#FAFAFC] dark:bg-[#252527]">
        <div className="flex items-center gap-1">
          {quickPresets.map((preset) => {
            const isCurrent = selectedIso === preset.iso;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => commitSelection(preset.iso)}
                className={`h-6 px-2 rounded text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isCurrent
                    ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                    : 'text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {mode === 'edit' && onEditAsText && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onEditAsText();
            }}
            title="Edit date as plain text"
            aria-label="Edit date as plain text"
            className="flex items-center gap-1 h-6 px-1.5 rounded text-[11px] text-[#6B6B6B] dark:text-[#9E9E9E] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PenLine className="w-3 h-3" />
            <span>Text</span>
          </button>
        )}
      </div>

      {/* Month & Year Navigation */}
      <div className="flex items-center justify-between px-2.5 pt-2.5 pb-1.5">
        <button
          type="button"
          onClick={() => setPickingMonthYear((prev) => !prev)}
          aria-expanded={pickingMonthYear}
          className="h-7 px-2 rounded-md text-[13px] font-semibold hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer"
        >
          {getMonthYearLabel(viewYear, viewMonth)}
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={pickingMonthYear ? () => setViewYear((y) => Math.max(1900, y - 1)) : goPrevMonth}
            aria-label={pickingMonthYear ? 'Previous year' : 'Previous month'}
            className="flex items-center justify-center w-7 h-7 rounded-md text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={pickingMonthYear ? () => setViewYear((y) => Math.min(2199, y + 1)) : goNextMonth}
            aria-label={pickingMonthYear ? 'Next year' : 'Next month'}
            className="flex items-center justify-center w-7 h-7 rounded-md text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Calendar Body: Month/Year Grid OR Day Grid */}
      {pickingMonthYear ? (
        <div className="px-2.5 pb-2.5 pt-1">
          <div className="flex items-center justify-between px-1 pb-2 text-[12px] text-[#6B6B6B] dark:text-[#9A9A9A]">
            <span>Select month in</span>
            <span className="font-semibold tabular-nums text-[#1A1A1A] dark:text-[#F3F3F3]">
              {viewYear}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 12 }, (_, idx) => {
              const mNum = idx + 1;
              const isCurrent = mNum === viewMonth;
              return (
                <button
                  key={mNum}
                  type="button"
                  onClick={() => {
                    setViewMonth(mNum);
                    setPickingMonthYear(false);
                  }}
                  className={`h-8 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414]'
                      : 'text-[#2B2B2B] dark:text-[#DCDCDC] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  {getShortMonthLabel(mNum)}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="px-2.5 pb-2.5">
          <div className="grid grid-cols-7 mb-1">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="h-6 flex items-center justify-center text-[11px] font-medium text-[#767676] dark:text-[#8E8E8E]"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-y-0.5">
            {cells.map((cell) => {
              const isSelected = cell.iso === selectedIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => commitSelection(cell.iso)}
                  aria-label={formatIsoDate(cell.iso, 'long')}
                  aria-pressed={isSelected}
                  className={`h-8 w-full rounded-md text-[12.5px] tabular-nums flex items-center justify-center transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414] font-semibold'
                      : cell.isToday
                      ? 'ring-1 ring-inset ring-[#0067C0]/60 dark:ring-[#60CDFF]/60 font-semibold text-[#0067C0] dark:text-[#60CDFF] hover:bg-[#0067C0]/10 dark:hover:bg-[#60CDFF]/15'
                      : cell.inCurrentMonth
                      ? 'text-[#1A1A1A] dark:text-[#EFEFEF] hover:bg-black/[0.055] dark:hover:bg-white/[0.08]'
                      : 'text-[#9A9A9A] dark:text-[#6A6A6A] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Format Selector & Direct Insert/Apply */}
      <div className="px-2.5 py-2 border-t border-black/[0.06] dark:border-white/[0.07] bg-[#FAFAFC] dark:bg-[#252527] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A] shrink-0">
            Format
          </span>
          <div
            role="group"
            aria-label="Date display format"
            className="flex items-center p-0.5 rounded-md bg-[#ECECEF] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06] min-w-0"
          >
            {(['at-iso', 'iso', 'short', 'long'] as const).map((fmt) => {
              const active = format === fmt;
              const label =
                fmt === 'at-iso'
                  ? '@YYYY-MM-DD'
                  : fmt === 'iso'
                  ? 'YYYY-MM-DD'
                  : fmt === 'short'
                  ? 'Dec 19'
                  : 'Full';
              return (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setFormat(fmt);
                    savePreferredDateFormat(fmt);
                  }}
                  title={formatIsoDate(selectedIso, fmt)}
                  className={`h-5 px-1.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#343438] text-[#0067C0] dark:text-[#60CDFF] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => commitSelection(selectedIso, format)}
          className="w-full flex items-center justify-center gap-1.5 h-7 px-3 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors whitespace-nowrap cursor-pointer tabular-nums"
        >
          <Calendar className="w-3.5 h-3.5 shrink-0" />
          <span>
            {mode === 'edit' ? 'Update to ' : 'Insert '}
            {formatIsoDate(selectedIso, format)}
          </span>
        </button>
      </div>
    </div>
  );
};
