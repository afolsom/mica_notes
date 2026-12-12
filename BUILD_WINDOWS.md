# Building Mica Notes as Standalone Windows 11 Software (.exe)

Mica Notes can run offline on Windows 11 either as an installed **Windows `.exe` application** (via Electron) or as an **offline Progressive Web App (PWA)** installed through Edge or Chrome.

## Option 1: Build the Standalone Windows `.exe` Installer

1. Download or clone this project folder onto your Windows 11 PC (requires [Node.js 20+](https://nodejs.org/)).
2. Open PowerShell or Windows Terminal inside the project folder and install dependencies:

```powershell
npm install
```

3. Build the Windows installer (`.exe`) and portable executable:

```powershell
npm run build:win
```

4. Open the generated `release/` folder and run `Mica Notes-1.0.0-x64-nsis.exe` to install Mica Notes into your Start Menu, Desktop, and Windows File Explorer `.md` file associations.

### Running Desktop Mode During Local Development

```powershell
npm run electron:dev
```

## Included Windows 11 Desktop Features

- **Native Window Controls**: Frameless Windows 11 Mica title bar with Minimize, Maximize/Restore, and Close buttons.
- **Persistent Local Folders**: Remembers your last opened local folder automatically on launch with direct disk read/write (no browser permission prompts).
- **Windows File Explorer Integration**: Double-click any `.md` or `.markdown` file in Windows Explorer to open it directly in Mica Notes.
- **Auto-Save on Exit**: Automatically flushes any unsaved notes to disk before closing the window.

## Option 2: Instant Offline Windows Install (PWA)

When opened in Microsoft Edge or Google Chrome, click the **Install App** button in the top title bar to install Mica Notes directly to your Windows 11 Start Menu and Taskbar with full offline caching.
