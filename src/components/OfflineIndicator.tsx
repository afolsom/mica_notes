import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const isElectronDesktop = typeof window !== 'undefined' && Boolean(window.micaDesktop?.isDesktop);

  // Electron desktop runs offline natively; only alert browser/PWA users when connectivity drops
  if (isOnline || isElectronDesktop) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 px-4 py-1.5 bg-[#FFF4CE] dark:bg-[#433519] border-b border-[#9D5D00]/20 text-[12px] font-medium text-[#5C3600] dark:text-[#FCE100] shrink-0"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Your local notes and cached app continue working normally.</span>
    </div>
  );
};
