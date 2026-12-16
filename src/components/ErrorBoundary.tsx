import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        (error.message || 'SE PRODUJO UN ERROR INESPERADO EN LA APLICACIÓN.').toUpperCase(),
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('ErrorBoundary capturó un error:', error, errorInfo);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen tactical-backdrop uppercase flex items-center justify-center p-6">
          <div className="max-w-xl w-full panel-relief p-6">
            <h2 className="font-display text-lg font-extrabold uppercase tracking-wider text-[#9F1239] text-relief-neon-red border-b border-[#CBD5E1] pb-3">
              ERROR DE CONEXIÓN O PERMISOS DEL SISTEMA
            </h2>
            <p className="mt-3 text-sm font-semibold uppercase text-[#1E293B] text-relief-light leading-relaxed">
              NO SE PUDO COMPLETAR LA OPERACIÓN SOLICITADA CON EL SERVIDOR O LA BASE DE DATOS.
              VERIFICA LA CONEXIÓN E INTENTA RECARGAR LA PÁGINA.
            </p>
            <pre className="mt-4 p-3 input-relief text-xs font-mono uppercase text-[#92400E] overflow-x-auto whitespace-pre-wrap break-words">
              {this.state.errorMessage}
            </pre>
            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    if ('serviceWorker' in navigator) {
                      const regs = await navigator.serviceWorker.getRegistrations();
                      await Promise.all(regs.map((r) => r.unregister()));
                    }
                    if ('caches' in window) {
                      const keys = await caches.keys();
                      await Promise.all(keys.map((k) => caches.delete(k)));
                    }
                  } finally {
                    window.location.reload();
                  }
                }}
                className="btn-relief-slate px-4 py-2 text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer active:translate-y-0.5"
              >
                ACTUALIZAR Y LIMPIAR CACHÉ
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="btn-relief-cyan text-relief-dark px-4 py-2 text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer active:translate-y-0.5"
              >
                RECARGAR APLICACIÓN
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
