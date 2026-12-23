export type NodeType = 'file' | 'folder';

export interface WorkspaceNode {
  id: string; // Normalized relative path, e.g. "Projects/Launch Plan.md" or "Projects"
  name: string;
  type: NodeType;
  parentId: string | null; // null = root
  content?: string; // only for text/markdown/flowchart files
  binaryUrl?: string; // optional bundled URL for lazy-loaded binary files (e.g. PDFs)
  updatedAt: number;
  pinned?: boolean;
}

export interface TreeNode extends WorkspaceNode {
  children: TreeNode[];
}

export type ViewMode = 'live' | 'editor' | 'split' | 'preview';

export type PaneLayout = 'single' | 'vertical' | 'horizontal' | 'grid';

export interface EditorHandle {
  focus: () => void;
  getSelection: () => { start: number; end: number };
  setSelection: (start: number, end: number) => void;
  scrollToLine: (line: number) => void;
}

export type SortMode = 'name' | 'updated';

export type StorageSource = 'browser' | 'disk' | 'electron';

export interface DesktopWorkspacePayload {
  folderPath: string;
  folderName: string;
  nodes: WorkspaceNode[];
  activeFileId: string | null;
}

export interface MicaDesktopAPI {
  isDesktop: true;
  platform: string;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChanged: (callback: (isMaximized: boolean) => void) => () => void;
  getInitialWorkspace: () => Promise<DesktopWorkspacePayload | null>;
  pickFolder: () => Promise<DesktopWorkspacePayload | null>;
  refreshWorkspace: () => Promise<DesktopWorkspacePayload | null>;
  disconnectFolder: () => Promise<boolean>;
  writeFile: (relativePath: string, content: string) => Promise<boolean>;
  readBinaryFile?: (relativePath: string) => Promise<string | null>;
  writeBinaryFile?: (relativePath: string, base64: string) => Promise<boolean>;
  createFolder: (relativePath: string) => Promise<boolean>;
  deleteEntry: (relativePath: string) => Promise<boolean>;
  moveEntry: (oldRelativePath: string, newRelativePath: string) => Promise<boolean>;
  onOpenFileWorkspace: (callback: (payload: DesktopWorkspacePayload) => void) => () => void;
  onBeforeClose: (callback: () => void) => () => void;
  confirmCloseReady: () => void;
}

export interface HeadingItem {
  id: string;
  level: number;
  text: string;
  line: number;
}

export interface ToastNotice {
  id: string;
  title: string;
  detail?: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

// Browser File System Access API minimal strict typings
export interface FSAFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: string | Blob | BufferSource) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export type FSAPermissionState = 'granted' | 'denied' | 'prompt';

export interface FSADirectoryHandle {
  kind: 'directory';
  name: string;
  entries: () => AsyncIterableIterator<[string, FSAFileHandle | FSADirectoryHandle]>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FSAFileHandle>;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FSADirectoryHandle>;
  removeEntry: (name: string, options?: { recursive?: boolean }) => Promise<void>;
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FSAPermissionState>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FSAPermissionState>;
}

declare global {
  interface Window {
    micaDesktop?: MicaDesktopAPI;
    showDirectoryPicker?: (options?: {
      id?: string;
      mode?: 'read' | 'readwrite';
      startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
    }) => Promise<FSADirectoryHandle>;
  }
}
