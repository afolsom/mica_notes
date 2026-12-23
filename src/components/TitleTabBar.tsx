import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Copy,
  FileText,
  FolderOpen,
  Minus,
  Moon,
  PanelLeft,
  Plus,
  Square,
  Sun,
  Workflow,
  X,
} from 'lucide-react';
import { StorageSource, WorkspaceNode } from '../types/notes';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';
import { PWAInstallButton } from './PWAInstallButton';

interface TitleTabBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  openTabIds: string[];
  activeFileId: string | null;
  nodesMap: Map<string, WorkspaceNode>;
  dirtyFileIds: Set<string>;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewNote: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  storageSource: StorageSource;
  localFolderName: string | null;
  onOpenLocalFolder: () => void;
}

export const TitleTabBar: React.FC<TitleTabBarProps> = ({
  sidebarOpen,
  onToggleSidebar,
  openTabIds,
  activeFileId,
  nodesMap,
  dirtyFileIds,
  onSelectTab,
  onCloseTab,
  onNewNote,
  theme,
  onToggleTheme,
  storageSource,
  localFolderName,
  onOpenLocalFolder,
}) => {
  const isElectronDesktop =
    typeof window !== 'undefined' && Boolean(window.micaDesktop?.isDesktop);
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const api = window.micaDesktop;
    if (!api) return;
    api.isMaximized().then(setIsMaximized).catch(() => {});
    return api.onMaximizedChanged(setIsMaximized);
  }, []);

  const isLocalDiskConnected =
    (storageSource === 'disk' || storageSource === 'electron') && Boolean(localFolderName);

  return (
    <header
      className={`desktop-drag-region flex items-end justify-between gap-4 h-12 pl-3 ${
        isElectronDesktop ? 'pr-0' : 'pr-3'
      } pt-1.5 select-none shrink-0 border-b border-black/[0.07] dark:border-white/[0.07]`}
    >
      {/* Zone 1: Brand & Sidebar Toggle */}
      <div className="desktop-no-drag flex items-center gap-2 pb-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          title={sidebarOpen ? 'Hide Explorer (Ctrl+\\)' : 'Show Explorer (Ctrl+\\)'}
          aria-label={sidebarOpen ? 'Hide Explorer sidebar' : 'Show Explorer sidebar'}
          className="flex items-center justify-center w-8 h-8 rounded-md text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] active:scale-[0.97] transition-all focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF]"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 pr-1">
          <div className="w-5 h-5 rounded-[5px] bg-[#0067C0] dark:bg-[#60CDFF] flex items-center justify-center shrink-0">
            <FileText className="w-3 h-3 text-white dark:text-[#1A1A1A]" strokeWidth={2.4} />
          </div>
          <span className="text-[14px] font-semibold tracking-tight text-[#1A1A1A] dark:text-[#F3F3F3] whitespace-nowrap shrink-0">
            Mica Notes
          </span>
        </div>
      </div>

      {/* Zone 2: Windows 11 Style Document Tabs */}
      <div
        role="tablist"
        aria-label="Open Markdown notes"
        className="flex items-end gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar h-full"
      >
        {openTabIds.map((id) => {
          const node = nodesMap.get(id);
          if (!node) return null;
          const isActive = id === activeFileId;
          const isDirty = dirtyFileIds.has(id);

          return (
            <div
              key={id}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              onClick={() => onSelectTab(id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectTab(id);
                }
              }}
              title={node.id}
              className={`desktop-no-drag group relative flex items-center gap-2 h-9 px-3 max-w-[210px] min-w-[116px] rounded-t-lg text-[13px] cursor-pointer transition-colors shrink-0 ${
                isActive
                  ? 'bg-white dark:bg-[#272727] text-[#1A1A1A] dark:text-[#F3F3F3] font-medium border-t border-x border-black/[0.08] dark:border-white/[0.08] -mb-px z-10'
                  : 'text-[#5C5C5C] dark:text-[#A8A8A8] hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] mb-0.5 rounded-lg h-8'
              }`}
            >
              {isFlowchartFile(node.name) ? (
                <Workflow
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive
                      ? 'text-[#0067C0] dark:text-[#60CDFF]'
                      : 'text-[#767676] dark:text-[#8A8A8A]'
                  }`}
                />
              ) : isPdfFile(node.name) ? (
                <BookOpen
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive
                      ? 'text-[#C2410C] dark:text-[#FB923C]'
                      : 'text-[#9A5B40] dark:text-[#B98569]'
                  }`}
                />
              ) : (
                <FileText
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive
                      ? 'text-[#0067C0] dark:text-[#60CDFF]'
                      : 'text-[#767676] dark:text-[#8A8A8A]'
                  }`}
                />
              )}
              <span className="truncate flex-1">{node.name}</span>
              {isDirty && (
                <span
                  title="Unsaved changes"
                  className="text-[11px] font-semibold text-[#0067C0] dark:text-[#60CDFF] shrink-0"
                >
                  •
                </span>
              )}
              <button
                type="button"
                aria-label={`Close ${node.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(id);
                }}
                className={`flex items-center justify-center w-5 h-5 rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-opacity shrink-0 ${
                  isActive
                    ? 'opacity-70 hover:opacity-100'
                    : 'opacity-0 group-hover:opacity-80 hover:opacity-100'
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onNewNote}
          title="New Note"
          aria-label="Create new note"
          className="desktop-no-drag flex items-center justify-center w-8 h-8 mb-1 ml-0.5 rounded-md text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF]"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Zone 3: Install Prompt + Theme Switch + Local Folder CTA + Native Windows 11 Controls */}
      <div className="desktop-no-drag flex items-center gap-1.5 h-full shrink-0">
        <div className="flex items-center gap-1.5 pb-1.5">
          <PWAInstallButton />

          <button
            type="button"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to Light mode' : 'Switch to Dark mode'}
            aria-label={theme === 'dark' ? 'Switch to Light mode' : 'Switch to Dark mode'}
            className="flex items-center justify-center w-8 h-8 rounded-md text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF]"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenLocalFolder}
            className="flex items-center gap-2 h-8 px-3.5 rounded-md text-[12.5px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF]"
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isLocalDiskConnected ? `Folder: ${localFolderName}` : 'Open Local Folder'}
            </span>
          </button>
        </div>

        {/* Authentic Windows 11 Minimize / Maximize / Close Caption Buttons (Electron Desktop) */}
        {isElectronDesktop && (
          <div className="flex items-stretch h-full ml-2 -mt-1.5">
            <button
              type="button"
              onClick={() => window.micaDesktop?.minimize()}
              title="Minimize"
              aria-label="Minimize window"
              className="flex items-center justify-center w-[46px] h-full text-[#333333] dark:text-[#E2E2E2] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => window.micaDesktop?.toggleMaximize()}
              title={isMaximized ? 'Restore Down' : 'Maximize'}
              aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
              className="flex items-center justify-center w-[46px] h-full text-[#333333] dark:text-[#E2E2E2] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
            >
              {isMaximized ? (
                <Copy className="w-3 h-3 rotate-90" strokeWidth={1.75} />
              ) : (
                <Square className="w-3 h-3" strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              onClick={() => window.micaDesktop?.close()}
              title="Close"
              aria-label="Close window"
              className="flex items-center justify-center w-[46px] h-full text-[#333333] dark:text-[#E2E2E2] hover:bg-[#C42B1C] hover:text-white transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
