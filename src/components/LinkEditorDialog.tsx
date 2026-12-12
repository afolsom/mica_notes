import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link2, X } from 'lucide-react';
import { sanitizeSafeHref } from '../utils/urlUtils';

export interface LinkInsertPayload {
  title: string;
  url: string;
}

interface LinkEditorDialogProps {
  initialTitle?: string;
  initialUrl?: string;
  isEditingExisting?: boolean;
  onInsert: (payload: LinkInsertPayload) => void;
  onCancel: () => void;
}

export const LinkEditorDialog: React.FC<LinkEditorDialogProps> = ({
  initialTitle = '',
  initialUrl = '',
  isEditingExisting = false,
  onInsert,
  onCancel,
}) => {
  const [title, setTitle] = useState(initialTitle);
  const [url, setUrl] = useState(initialUrl);
  const [touchedSubmit, setTouchedSubmit] = useState(false);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialTitle.trim() && !initialUrl.trim()) {
      urlInputRef.current?.focus();
    } else {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [initialTitle, initialUrl]);

  const normalizedUrl = useMemo(() => sanitizeSafeHref(url), [url]);
  const hasUrlInput = url.trim().length > 0;
  const isUrlInvalid = hasUrlInput && !normalizedUrl;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouchedSubmit(true);
    if (!normalizedUrl) {
      urlInputRef.current?.focus();
      return;
    }
    const cleanTitle = title.trim() || normalizedUrl;
    onInsert({ title: cleanTitle, url: normalizedUrl });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-editor-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full max-w-md rounded-xl bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-black/[0.07] dark:border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4" />
            </div>
            <h2
              id="link-editor-title"
              className="text-[15px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]"
            >
              {isEditingExisting ? 'Edit Link' : 'Insert Link'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close insert link dialog"
            className="p-1.5 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inputs */}
        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="link-title-input"
              className="block text-[12.5px] font-medium text-[#333333] dark:text-[#DCDCDC]"
            >
              Link Title
            </label>
            <input
              id="link-title-input"
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Project Documentation"
              className="w-full h-9 px-3 rounded-lg text-[13.5px] bg-[#F9F9FB] dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="link-url-input"
              className="block text-[12.5px] font-medium text-[#333333] dark:text-[#DCDCDC]"
            >
              Link URL
            </label>
            <input
              id="link-url-input"
              ref={urlInputRef}
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className={`w-full h-9 px-3 rounded-lg text-[13.5px] font-mono bg-[#F9F9FB] dark:bg-[#1E1E20] border text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none ${
                (touchedSubmit && !normalizedUrl) || isUrlInvalid
                  ? 'border-[#C42B1C] dark:border-[#FF99A4]'
                  : 'border-black/[0.1] dark:border-white/[0.1] focus:border-[#0067C0] dark:focus:border-[#60CDFF]'
              }`}
            />
            {touchedSubmit && !hasUrlInput ? (
              <p className="text-[11.5px] text-[#C42B1C] dark:text-[#FF99A4]">
                Enter a web address, mailto: link, or #heading anchor.
              </p>
            ) : isUrlInvalid ? (
              <p className="text-[11.5px] text-[#C42B1C] dark:text-[#FF99A4]">
                Please enter a valid web address (e.g. https://example.com).
              </p>
            ) : (
              <p className="text-[11.5px] text-[#767676] dark:text-[#8A8A8A]">
                Click the inserted link anytime to open it.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-[#F9F9FB] dark:bg-[#232325] border-t border-black/[0.07] dark:border-white/[0.07]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-4 rounded-md text-[13px] font-medium text-[#333333] dark:text-[#E2E2E2] bg-white dark:bg-[#333336] border border-black/[0.1] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!normalizedUrl}
            className={`h-8 px-4 rounded-md text-[13px] font-medium transition-colors ${
              normalizedUrl
                ? 'bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] cursor-pointer'
                : 'bg-[#0067C0]/40 dark:bg-[#60CDFF]/35 text-white/80 dark:text-[#141414]/60 cursor-not-allowed'
            }`}
          >
            {isEditingExisting ? 'Update Link' : 'Insert Link'}
          </button>
        </div>
      </form>
    </div>
  );
};
