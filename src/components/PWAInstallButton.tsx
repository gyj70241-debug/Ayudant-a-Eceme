import React, { useEffect, useState } from 'react';
import { Download, MonitorSmartphone, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'dashboard' | 'login';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'dashboard',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuide(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGuide]);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      setIsInstalling(true);
      try {
        await install();
      } finally {
        setIsInstalling(false);
      }
      return;
    }
    setShowGuide(true);
  };

  const buttonClasses =
    variant === 'login'
      ? 'login-hud-btn-silver inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-[11px] font-bold tracking-wider uppercase cursor-pointer transition-all'
      : 'btn-relief-lime px-3 py-1.5 rounded-lg text-[11px] font-black tracking-wide flex items-center gap-1.5 cursor-pointer';

  const label = isInstalling
    ? 'INSTALANDO...'
    : isIOS
      ? 'INSTALAR EN IOS'
      : 'INSTALAR APP';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={isInstalling}
        title="Instalar aplicación en este dispositivo"
        className={`no-print ${buttonClasses}`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-700 bg-[#192016] text-slate-100 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-lime-500/20 bg-black/30">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-lime-500/15 border border-lime-400/30 text-lime-300">
                  {isIOS ? (
                    <Smartphone className="w-4 h-4" />
                  ) : (
                    <MonitorSmartphone className="w-4 h-4" />
                  )}
                </div>
                <h2
                  id="pwa-install-guide-title"
                  className="text-xs font-black tracking-wider text-white"
                >
                  {isIOS ? 'INSTALAR EN IPHONE / IPAD' : 'INSTALAR APLICACIÓN EN TU DISPOSITIVO'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Cerrar instrucciones"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs leading-relaxed text-slate-200">
              {isIOS ? (
                <ol className="space-y-3 list-decimal list-inside">
                  <li>
                    ABRE ESTA APLICACIÓN EN <strong className="text-lime-300">SAFARI</strong>.
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span>
                      TOCA EL BOTÓN{' '}
                      <strong className="inline-flex items-center gap-1 text-lime-300">
                        <Share className="w-3.5 h-3.5 inline" /> COMPARTIR
                      </strong>{' '}
                      EN LA BARRA DEL NAVEGADOR.
                    </span>
                  </li>
                  <li>
                    SELECCIONA <strong className="text-lime-300">AGREGAR A PANTALLA DE INICIO</strong>{' '}
                    Y CONFIRMA EN <strong className="text-lime-300">AGREGAR</strong>.
                  </li>
                </ol>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-black/30 border border-white/10">
                    <p className="font-black text-lime-300 mb-1">COMPUTADORA (CHROME / EDGE)</p>
                    <p className="text-[11px] text-slate-300">
                      HAZ CLIC EN EL ICONO DE INSTALAR EN LA BARRA DE DIRECCIONES O EN EL MENÚ DEL
                      NAVEGADOR → <strong>INSTALAR REPORTE DE REQUERIMIENTOS PENDIENTES</strong>.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-black/30 border border-white/10">
                    <p className="font-black text-lime-300 mb-1">ANDROID (CHROME / SAMSUNG)</p>
                    <p className="text-[11px] text-slate-300">
                      TOCA EL MENÚ (⋮) DEL NAVEGADOR Y ELIGE <strong>INSTALAR APLICACIÓN</strong> O{' '}
                      <strong>AGREGAR A LA PANTALLA PRINCIPAL</strong>.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-black/30 border border-white/10">
                    <p className="font-black text-lime-300 mb-1">IPHONE / IPAD (SAFARI)</p>
                    <p className="text-[11px] text-slate-300">
                      TOCA <strong>COMPARTIR</strong> Y SELECCIONA{' '}
                      <strong>AGREGAR A PANTALLA DE INICIO</strong>.
                    </p>
                  </div>
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="px-4 py-2 rounded-lg bg-lime-500 hover:bg-lime-400 text-slate-950 font-black text-xs tracking-wider cursor-pointer transition-colors"
                >
                  ENTENDIDO
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
