import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-400/50 bg-slate-950/95 px-3.5 py-2 text-[11px] font-black tracking-wide text-amber-300 shadow-xl backdrop-blur-md"
    >
      <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
      <span>MODO SIN CONEXIÓN — USANDO DATOS EN CACHÉ</span>
    </div>
  );
};
