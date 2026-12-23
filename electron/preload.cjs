const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('micaDesktop', {
  isDesktop: true,
  platform: process.platform,

  // Native window controls
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onMaximizedChanged: (callback) => {
    const listener = (_event, isMax) => callback(Boolean(isMax));
    ipcRenderer.on('window:maximized-changed', listener);
    return () => ipcRenderer.removeListener('window:maximized-changed', listener);
  },

  // Local folder & filesystem bridge
  getInitialWorkspace: () => ipcRenderer.invoke('desktop:getInitialWorkspace'),
  pickFolder: () => ipcRenderer.invoke('desktop:pickFolder'),
  refreshWorkspace: () => ipcRenderer.invoke('desktop:refreshWorkspace'),
  disconnectFolder: () => ipcRenderer.invoke('desktop:disconnectFolder'),
  writeFile: (relativePath, content) =>
    ipcRenderer.invoke('desktop:writeFile', relativePath, content),
  readBinaryFile: (relativePath) =>
    ipcRenderer.invoke('desktop:readBinaryFile', relativePath),
  writeBinaryFile: (relativePath, base64) =>
    ipcRenderer.invoke('desktop:writeBinaryFile', relativePath, base64),
  createFolder: (relativePath) =>
    ipcRenderer.invoke('desktop:createFolder', relativePath),
  deleteEntry: (relativePath) =>
    ipcRenderer.invoke('desktop:deleteEntry', relativePath),
  moveEntry: (oldRelativePath, newRelativePath) =>
    ipcRenderer.invoke('desktop:moveEntry', oldRelativePath, newRelativePath),

  // Windows File Explorer double-click open event
  onOpenFileWorkspace: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('desktop:open-file-workspace', listener);
    return () => ipcRenderer.removeListener('desktop:open-file-workspace', listener);
  },

  // Graceful auto-save handshake before closing window
  onBeforeClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:before-close', listener);
    return () => ipcRenderer.removeListener('app:before-close', listener);
  },
  confirmCloseReady: () => ipcRenderer.send('app:ready-to-close'),
});
