const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const STATE_FILE = () => path.join(app.getPath('userData'), 'mica-desktop-state.json');
const ALLOWED_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.flow', '.pdf']);
const IGNORED_FOLDERS = new Set(['.git', 'node_modules', '.obsidian', '.vscode', 'dist', 'release']);

let mainWindow = null;
let authorizedRootPath = null;
let pendingLaunchFilePath = null;
let isClosingConfirmed = false;

function isSupportedMarkdownFile(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.flow.json')) return true;
  return ALLOWED_EXTENSIONS.has(path.extname(lower));
}

function extractMarkdownArg(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = 1; i < argv.length; i++) {
    const candidate = argv[i];
    if (!candidate || candidate.startsWith('-')) continue;
    try {
      const resolved = path.resolve(candidate);
      if (isSupportedMarkdownFile(resolved) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {
      // Ignore invalid CLI arguments
    }
  }
  return null;
}

function loadDesktopState() {
  try {
    const raw = fs.readFileSync(STATE_FILE(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function saveDesktopState(partial) {
  try {
    const current = loadDesktopState();
    const next = { ...current, ...partial };
    fs.mkdirSync(path.dirname(STATE_FILE()), { recursive: true });
    fs.writeFileSync(STATE_FILE(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Ignore disk state write failure gracefully
  }
}

// Strict path confinement check preventing traversal outside the active authorized folder
function resolveConfinedPath(relativePath) {
  if (!authorizedRootPath) {
    throw new Error('No local folder is currently open.');
  }
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new Error('Invalid file path.');
  }
  const normalizedBase = path.resolve(authorizedRootPath);
  const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(normalizedBase, cleanRel);

  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Access outside the selected workspace folder is blocked.');
  }
  return resolved;
}

async function readDirectoryRecursive(dirPath, parentRel = null) {
  const nodes = [];
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;

    if (entry.isDirectory()) {
      if (IGNORED_FOLDERS.has(entry.name)) continue;
      const relPath = parentRel ? `${parentRel}/${entry.name}` : entry.name;
      const fullPath = path.join(dirPath, entry.name);
      let updatedAt = Date.now();
      try {
        const stat = await fsp.stat(fullPath);
        updatedAt = stat.mtimeMs;
      } catch {
        // fallback timestamp
      }
      nodes.push({
        id: relPath,
        name: entry.name,
        type: 'folder',
        parentId: parentRel,
        updatedAt,
      });
      const children = await readDirectoryRecursive(fullPath, relPath);
      nodes.push(...children);
    } else if (entry.isFile() && isSupportedMarkdownFile(entry.name)) {
      const relPath = parentRel ? `${parentRel}/${entry.name}` : entry.name;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const isPdf = entry.name.toLowerCase().endsWith('.pdf');
        const stat = await fsp.stat(fullPath);
        const content = isPdf ? '' : await fsp.readFile(fullPath, 'utf8');
        nodes.push({
          id: relPath,
          name: entry.name,
          type: 'file',
          parentId: parentRel,
          content,
          updatedAt: stat.mtimeMs || Date.now(),
        });
      } catch {
        // Skip unreadable files
      }
    }
  }

  return nodes;
}

async function loadFolderWorkspace(folderPath, activeRelativeFile = null) {
  const resolvedFolder = path.resolve(folderPath);
  if (!fs.existsSync(resolvedFolder) || !fs.statSync(resolvedFolder).isDirectory()) {
    return null;
  }
  authorizedRootPath = resolvedFolder;
  saveDesktopState({ lastFolderPath: resolvedFolder });
  const nodes = await readDirectoryRecursive(resolvedFolder);
  return {
    folderPath: resolvedFolder,
    folderName: path.basename(resolvedFolder) || resolvedFolder,
    nodes,
    activeFileId: activeRelativeFile,
  };
}

async function openExternalMarkdownFile(filePath) {
  const resolvedFile = path.resolve(filePath);
  if (!fs.existsSync(resolvedFile) || !isSupportedMarkdownFile(resolvedFile)) {
    return null;
  }
  const parentDir = path.dirname(resolvedFile);
  const fileName = path.basename(resolvedFile);
  const payload = await loadFolderWorkspace(parentDir, fileName);
  if (payload && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:open-file-workspace', payload);
  }
  return payload;
}

// Single-instance lock so double-clicking .md files opens inside the existing Mica Notes window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  pendingLaunchFilePath = extractMarkdownArg(process.argv);

  app.on('second-instance', (_event, commandLine) => {
    const filePath = extractMarkdownArg(commandLine);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (filePath) {
        openExternalMarkdownFile(filePath);
      }
    }
  });

  app.whenReady().then(() => {
    createWindow();
    registerIpcHandlers();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}

function createWindow() {
  const saved = loadDesktopState();
  const bounds = saved.windowBounds || {};

  mainWindow = new BrowserWindow({
    width: bounds.width || 1360,
    height: bounds.height || 860,
    x: typeof bounds.x === 'number' ? bounds.x : undefined,
    y: typeof bounds.y === 'number' ? bounds.y : undefined,
    minWidth: 920,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    backgroundColor: '#F3F3F3',
    ...(process.platform === 'win32' ? { backgroundMaterial: 'mica' } : {}),
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (bounds.maximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window:maximized-changed', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window:maximized-changed', false);
  });

  // Safe external link navigation
  const openSafeExternal = (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
        shell.openExternal(url);
      }
    } catch {
      // Block invalid URLs
    }
  };

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isDev = Boolean(
      process.env.VITE_DEV_SERVER_URL && url.startsWith(process.env.VITE_DEV_SERVER_URL)
    );
    const isLocalFile = url.startsWith('file://');
    if (isDev || isLocalFile) return;

    event.preventDefault();
    openSafeExternal(url);
  });

  // Auto-save flush handshake on window close
  mainWindow.on('close', (event) => {
    if (!isClosingConfirmed && mainWindow && !mainWindow.isDestroyed()) {
      event.preventDefault();

      const isMax = mainWindow.isMaximized();
      const normalBounds = mainWindow.getNormalBounds();
      saveDesktopState({
        windowBounds: {
          width: normalBounds.width,
          height: normalBounds.height,
          x: normalBounds.x,
          y: normalBounds.y,
          maximized: isMax,
        },
      });

      let finished = false;
      const finishClose = () => {
        if (finished) return;
        finished = true;
        isClosingConfirmed = true;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.close();
        }
      };

      ipcMain.once('app:ready-to-close', finishClose);
      mainWindow.webContents.send('app:before-close');
      // Safety fallback timeout so window never hangs on close
      setTimeout(finishClose, 2200);
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function registerIpcHandlers() {
  // Window control commands
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('window:isMaximized', () => {
    return mainWindow ? mainWindow.isMaximized() : false;
  });

  // Initial desktop workspace restore (Explorer-opened file or last opened folder)
  ipcMain.handle('desktop:getInitialWorkspace', async () => {
    if (pendingLaunchFilePath) {
      const targetFile = pendingLaunchFilePath;
      pendingLaunchFilePath = null;
      const parentDir = path.dirname(targetFile);
      const fileName = path.basename(targetFile);
      return loadFolderWorkspace(parentDir, fileName);
    }

    const saved = loadDesktopState();
    if (saved.lastFolderPath && fs.existsSync(saved.lastFolderPath)) {
      return loadFolderWorkspace(saved.lastFolderPath, null);
    }
    return null;
  });

  // Native OS folder picker
  ipcMain.handle('desktop:pickFolder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Open Local Notes Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) {
      return null;
    }
    return loadFolderWorkspace(result.filePaths[0], null);
  });

  // Refresh active authorized folder from disk
  ipcMain.handle('desktop:refreshWorkspace', async () => {
    if (!authorizedRootPath) return null;
    return loadFolderWorkspace(authorizedRootPath, null);
  });

  // Clear remembered folder when user explicitly disconnects
  ipcMain.handle('desktop:disconnectFolder', async () => {
    authorizedRootPath = null;
    saveDesktopState({ lastFolderPath: null });
    return true;
  });

  // Confined disk mutations
  ipcMain.handle('desktop:writeFile', async (_event, relativePath, content) => {
    const target = resolveConfinedPath(relativePath);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, String(content ?? ''), 'utf8');
    return true;
  });

  ipcMain.handle('desktop:readBinaryFile', async (_event, relativePath) => {
    const target = resolveConfinedPath(relativePath);
    try {
      const buf = await fsp.readFile(target);
      return buf.toString('base64');
    } catch {
      return null;
    }
  });

  ipcMain.handle('desktop:writeBinaryFile', async (_event, relativePath, base64Data) => {
    const target = resolveConfinedPath(relativePath);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const buf = Buffer.from(String(base64Data ?? ''), 'base64');
    await fsp.writeFile(target, buf);
    return true;
  });

  ipcMain.handle('desktop:createFolder', async (_event, relativePath) => {
    const target = resolveConfinedPath(relativePath);
    await fsp.mkdir(target, { recursive: true });
    return true;
  });

  ipcMain.handle('desktop:deleteEntry', async (_event, relativePath) => {
    const target = resolveConfinedPath(relativePath);
    if (target === path.resolve(authorizedRootPath)) {
      throw new Error('Cannot delete the workspace root directory.');
    }
    await fsp.rm(target, { recursive: true, force: true });
    return true;
  });

  ipcMain.handle('desktop:moveEntry', async (_event, oldRelativePath, newRelativePath) => {
    const oldTarget = resolveConfinedPath(oldRelativePath);
    const newTarget = resolveConfinedPath(newRelativePath);
    await fsp.mkdir(path.dirname(newTarget), { recursive: true });
    await fsp.rename(oldTarget, newTarget);
    return true;
  });
}
