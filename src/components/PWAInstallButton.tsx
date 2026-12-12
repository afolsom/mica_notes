import React, { useState } from 'react';
import { Download, MonitorDown, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Automatically hide when running as installed Windows .exe (Electron) or standalone PWA
  if (isInstalled) {
    return null;
  }

  // Native Chromium / Microsoft Edge one-click install prompt
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="Install Mica Notes as an offline desktop app"
        className="desktop-no-drag flex items-center gap-1.5 h-8 px-3 rounded-md text-[12.5px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] bg-white/80 dark:bg-[#2F2F32] hover:bg-white dark:hover:bg-[#3A3A3E] border border-black/[0.1] dark:border-white/[0.1] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF]"
      >
        <MonitorDown className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  // Helpful fallback guide for iOS Safari or browsers where ambient prompt hasn't fired yet
  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        title="Install Mica Notes on Windows 11"
        className="desktop-no-drag flex items-center gap-1.5 h-8 px-3 rounded-md text-[12.5px] font-medium text-[#333333] dark:text-[#E2E2E2] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF]"
      >
        <Download className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
        <span className="hidden xl:inline">Install on Windows</span>
      </button>

      {showGuide && (
        <div
          className="desktop-no-drag fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-2xl overflow-hidden text-left"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.07] dark:border-white/[0.07]">
              <h2
                id="install-guide-title"
                className="text-[15px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]"
              >
                {isIOS ? 'Install Mica Notes on iOS' : 'Install Mica Notes on Windows 11'}
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="p-1 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="p-5 space-y-3 text-[13px] leading-relaxed text-[#444444] dark:text-[#CCCCCC]">
                <p>1. Tap the <strong>Share</strong> button in Safari.</p>
                <p>2. Scroll down and select <strong>Add to Home Screen</strong>.</p>
              </div>
            ) : (
              <div className="p-5 space-y-4 text-[13px] leading-relaxed text-[#444444] dark:text-[#CCCCCC]">
                <div className="space-y-1.5">
                  <p className="font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
                    Standalone Windows .exe Installer (Electron)
                  </p>
                  <p>
                    Export this project to your Windows PC and run two commands in PowerShell to build a standalone installer with native window controls and Windows Explorer <code>.md</code> file associations:
                  </p>
                  <pre className="p-2.5 rounded-lg bg-[#F5F5F7] dark:bg-[#1E1E20] border border-black/[0.07] dark:border-white/[0.07] font-mono text-[12px] text-[#1A1A1A] dark:text-[#EAEAEA] overflow-x-auto">
{`npm install
npm run build:win`}
                  </pre>
                  <p className="text-[12px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                    The generated Windows setup installer appears in the <code>release/</code> folder.
                  </p>
                </div>

                <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] space-y-1">
                  <p className="font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
                    Quick Offline Install via Edge or Chrome
                  </p>
                  <p>
                    Open this app in a standalone Microsoft Edge or Chrome tab and click the install icon in the address bar (or the <strong>Install App</strong> button here) to pin it offline to your Windows Start Menu.
                  </p>
                </div>
              </div>
            )}

            <div className="flex justify-end px-5 py-3 bg-[#F9F9FB] dark:bg-[#232325] border-t border-black/[0.07] dark:border-white/[0.07]">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="h-8 px-4 rounded-md text-[13px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414]"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
