import {
  FSADirectoryHandle,
  FSAFileHandle,
  FSAPermissionState,
  SortMode,
  TreeNode,
  WorkspaceNode,
} from '../types/notes';

export const ALLOWED_EXTENSIONS = ['.md', '.markdown', '.txt'];
export const FLOWCHART_EXTENSIONS = ['.flow', '.flow.json'];

export function isSupportedMarkdownFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isFlowchartFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return FLOWCHART_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isSupportedWorkspaceFile(filename: string): boolean {
  return isSupportedMarkdownFile(filename) || isFlowchartFile(filename);
}

export function sanitizeName(raw: string): string {
  return raw
    .trim()
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/^\.+/, '');
}

export function ensureMarkdownExtension(raw: string): string {
  const clean = sanitizeName(raw);
  if (!clean) return 'Untitled.md';
  if (isSupportedMarkdownFile(clean)) return clean;
  return `${clean}.md`;
}

export function ensureFlowchartExtension(raw: string): string {
  const clean = sanitizeName(raw);
  if (!clean) return 'Untitled Flowchart.flow';
  if (isFlowchartFile(clean)) return clean;
  return `${clean}.flow`;
}

export function stripFlowchartExtension(filename: string): string {
  return filename.replace(/\.flow(\.json)?$/i, '');
}

export function stripWorkspaceExtension(filename: string): string {
  if (isFlowchartFile(filename)) {
    return stripFlowchartExtension(filename);
  }
  return filename.replace(/\.(md|markdown|txt)$/i, '');
}

export function splitFileNameAndExt(filename: string): { stem: string; ext: string } {
  if (filename.toLowerCase().endsWith('.flow.json')) {
    return {
      stem: filename.slice(0, -'.flow.json'.length),
      ext: filename.slice(-'.flow.json'.length),
    };
  }
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx > 0) {
    return {
      stem: filename.slice(0, dotIdx),
      ext: filename.slice(dotIdx),
    };
  }
  return { stem: filename, ext: '' };
}

export function joinPath(parentId: string | null, name: string): string {
  return parentId ? `${parentId}/${name}` : name;
}

export function getParentPath(path: string): string | null {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? null : path.slice(0, idx);
}

export function getBaseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

export function buildTree(nodes: WorkspaceNode[], sortMode: SortMode): TreeNode[] {
  const map = new Map<string, TreeNode>();
  nodes.forEach((n) => {
    map.set(n.id, { ...n, children: [] });
  });

  const roots: TreeNode[] = [];
  map.forEach((node) => {
    if (node.parentId && map.has(node.parentId)) {
      map.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  });

  const sortList = (items: TreeNode[]) => {
    items.sort((a, b) => {
      // Folders always stay cleanly grouped before files, Windows Explorer style
      if (a.type !== b.type) {
        return a.type === 'folder' ? -1 : 1;
      }
      if (sortMode === 'updated') {
        return b.updatedAt - a.updatedAt;
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
    items.forEach((item) => {
      if (item.children.length > 0) {
        sortList(item.children);
      }
    });
  };

  sortList(roots);
  return roots;
}

export function canPickLocalDirectory(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof window.showDirectoryPicker === 'function';
}

const HANDLE_DB_NAME = 'mica_notes_fs_handles_v1';
const HANDLE_STORE_NAME = 'handles';
const LAST_FOLDER_KEY = 'last_local_folder';

function openHandleDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(HANDLE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
          db.createObjectStore(HANDLE_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLastDirectoryHandle(handle: FSADirectoryHandle): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).put(handle, LAST_FOLDER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadLastDirectoryHandle(): Promise<FSADirectoryHandle | null> {
  const db = await openHandleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(HANDLE_STORE_NAME).get(LAST_FOLDER_KEY);
      req.onsuccess = () => {
        const result = req.result as FSADirectoryHandle | undefined;
        db.close();
        if (result && result.kind === 'directory' && typeof result.entries === 'function') {
          resolve(result);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function clearLastDirectoryHandle(): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).delete(LAST_FOLDER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function queryDirectoryPermission(
  handle: FSADirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<FSAPermissionState> {
  try {
    if (typeof handle.queryPermission === 'function') {
      return await handle.queryPermission({ mode });
    }
    return 'granted';
  } catch {
    return 'denied';
  }
}

export async function requestDirectoryPermission(
  handle: FSADirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<FSAPermissionState> {
  try {
    if (typeof handle.requestPermission === 'function') {
      return await handle.requestPermission({ mode });
    }
    return 'granted';
  } catch {
    return 'denied';
  }
}

// Read all folders and markdown files recursively from a local FileSystemDirectoryHandle
export async function readLocalDirectoryRecursive(
  dirHandle: FSADirectoryHandle,
  parentPath: string | null = null
): Promise<WorkspaceNode[]> {
  const nodes: WorkspaceNode[] = [];
  const ignoredFolders = new Set(['.git', 'node_modules', '.obsidian', '.vscode', 'dist']);

  for await (const [name, handle] of dirHandle.entries()) {
    if (handle.kind === 'directory') {
      if (ignoredFolders.has(name) || name.startsWith('.')) continue;
      const folderPath = joinPath(parentPath, name);
      nodes.push({
        id: folderPath,
        name,
        type: 'folder',
        parentId: parentPath,
        updatedAt: Date.now(),
      });
      const nested = await readLocalDirectoryRecursive(handle, folderPath);
      nodes.push(...nested);
    } else if (handle.kind === 'file') {
      if (!isSupportedWorkspaceFile(name)) continue;
      try {
        const file = await handle.getFile();
        const content = await file.text();
        const filePath = joinPath(parentPath, name);
        nodes.push({
          id: filePath,
          name,
          type: 'file',
          parentId: parentPath,
          content,
          updatedAt: file.lastModified || Date.now(),
        });
      } catch {
        // Skip unreadable files gracefully
      }
    }
  }

  return nodes;
}

// Navigate down to a directory handle from root, optionally creating missing folders
async function resolveDirectoryHandle(
  root: FSADirectoryHandle,
  folderPath: string | null,
  create = false
): Promise<FSADirectoryHandle> {
  if (!folderPath) return root;
  const parts = folderPath.split('/').filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = await current.getDirectoryHandle(part, { create });
  }
  return current;
}

export async function writeFileToDisk(
  root: FSADirectoryHandle,
  filePath: string,
  content: string
): Promise<void> {
  const parentPath = getParentPath(filePath);
  const fileName = getBaseName(filePath);
  const dir = await resolveDirectoryHandle(root, parentPath, true);
  const fileHandle: FSAFileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function createFolderOnDisk(
  root: FSADirectoryHandle,
  folderPath: string
): Promise<void> {
  await resolveDirectoryHandle(root, folderPath, true);
}

export async function deleteEntryOnDisk(
  root: FSADirectoryHandle,
  entryPath: string,
  recursive = true
): Promise<void> {
  const parentPath = getParentPath(entryPath);
  const name = getBaseName(entryPath);
  const dir = await resolveDirectoryHandle(root, parentPath, false);
  await dir.removeEntry(name, { recursive });
}

export async function moveFileOnDisk(
  root: FSADirectoryHandle,
  oldPath: string,
  newPath: string,
  content: string
): Promise<void> {
  if (oldPath === newPath) return;
  await writeFileToDisk(root, newPath, content);
  await deleteEntryOnDisk(root, oldPath, false);
}

export async function moveFolderOnDisk(
  root: FSADirectoryHandle,
  oldFolderPath: string,
  newFolderPath: string,
  allNodes: WorkspaceNode[]
): Promise<void> {
  if (oldFolderPath === newFolderPath) return;
  await createFolderOnDisk(root, newFolderPath);

  const prefix = `${oldFolderPath}/`;
  const descendants = allNodes.filter((n) => n.id.startsWith(prefix));

  // Create subfolders first
  for (const node of descendants.filter((n) => n.type === 'folder')) {
    const targetPath = newFolderPath + node.id.slice(oldFolderPath.length);
    await createFolderOnDisk(root, targetPath);
  }

  // Write files into new paths
  for (const node of descendants.filter((n) => n.type === 'file')) {
    const targetPath = newFolderPath + node.id.slice(oldFolderPath.length);
    await writeFileToDisk(root, targetPath, node.content ?? '');
  }

  // Remove old folder recursively
  await deleteEntryOnDisk(root, oldFolderPath, true);
}

// Download a single workspace file (.md or .flow) to the local machine
export function downloadSingleFile(name: string, content: string): void {
  const mimeType = isFlowchartFile(name)
    ? 'application/json;charset=utf-8'
    : 'text/markdown;charset=utf-8';
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Export entire folder structure as a .zip archive
export async function exportWorkspaceZip(
  nodes: WorkspaceNode[],
  workspaceName: string
): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  nodes.forEach((node) => {
    if (node.type === 'folder') {
      zip.folder(node.id);
    } else {
      zip.file(node.id, node.content ?? '');
    }
  });

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = sanitizeName(workspaceName) || 'mica-notes';
  a.download = `${safeName}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Read files imported from <input type="file" webkitdirectory> or multi-file <input type="file">
export async function parseImportedFileList(
  fileList: FileList,
  targetFolderId: string | null = null
): Promise<WorkspaceNode[]> {
  const imported: WorkspaceNode[] = [];
  const folderSet = new Set<string>();

  const files = Array.from(fileList);
  for (const file of files) {
    if (!isSupportedWorkspaceFile(file.name)) continue;

    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const segments = rawRel.split('/').filter(Boolean);

    // Build folder entries for nested directories
    let currentParent = targetFolderId;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = sanitizeName(segments[i]);
      if (!seg || seg.startsWith('.')) continue;
      const folderPath = joinPath(currentParent, seg);
      if (!folderSet.has(folderPath)) {
        folderSet.add(folderPath);
        imported.push({
          id: folderPath,
          name: seg,
          type: 'folder',
          parentId: currentParent,
          updatedAt: Date.now(),
        });
      }
      currentParent = folderPath;
    }

    const rawLeaf = segments[segments.length - 1] || file.name;
    const fileName = isFlowchartFile(rawLeaf)
      ? ensureFlowchartExtension(rawLeaf)
      : ensureMarkdownExtension(rawLeaf);
    const filePath = joinPath(currentParent, fileName);
    const content = await file.text();
    imported.push({
      id: filePath,
      name: fileName,
      type: 'file',
      parentId: currentParent,
      content,
      updatedAt: file.lastModified || Date.now(),
    });
  }

  return imported;
}
