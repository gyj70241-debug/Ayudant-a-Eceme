import { useEffect, useId, useState, type FormEvent } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { ArrowLeft, Eye, EyeOff, LogIn, ShieldCheck, User } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { hashPasscode, verifyPasscode } from '../lib/passcode';
import {
  APP_USER_LIMITS,
  type AppConfigData,
  type AppUserRecord,
  type AppUserRole,
} from '../types/requerimiento';
import { BackgroundVideoLayer } from './BackgroundVideoLayer';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  users: AppUserRecord[];
  isLoadingUsers: boolean;
  usersSyncError?: string | null;
  appConfig: AppConfigData;
  onLoginSuccess: (user: AppUserRecord) => void;
}

function CrestBadgeFromReference({
  side,
  label,
}: {
  side: 'left' | 'right';
  label: string;
}) {
  const maskId = useId();
  const viewBox = side === 'left' ? '58 78 108 112' : '730 78 108 112';

  return (
    <svg
      viewBox={viewBox}
      className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 select-none pointer-events-none drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
      role="img"
      aria-label={label}
    >
      <defs>
        <radialGradient id={maskId} cx="50%" cy="50%" r="50%">
          <stop offset="68%" stopColor="white" stopOpacity="1" />
          <stop offset="92%" stopColor="white" stopOpacity="0.65" />
          <stop offset="100%" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={`${maskId}-mask`}>
          <rect
            x={side === 'left' ? 58 : 730}
            y={78}
            width="108"
            height="112"
            fill={`url(#${maskId})`}
          />
        </mask>
      </defs>
      <image
        href="/assets/aistudio/image_d5bd73fd.png"
        x="0"
        y="0"
        width="896"
        height="1200"
        mask={`url(#${maskId}-mask)`}
        preserveAspectRatio="none"
      />
    </svg>
  );
}

function TacticalWatermarkCrest() {
  return (
    <svg
      viewBox="0 0 360 360"
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 m-auto w-[84%] max-w-[330px] h-auto opacity-25"
    >
      {/* Espada vertical central */}
      <g fill="none" stroke="#94a3b8" strokeWidth="2.5">
        <line x1="180" y1="24" x2="180" y2="305" strokeWidth="6" stroke="#cbd5e1" />
        <line x1="145" y1="74" x2="215" y2="74" strokeWidth="7" stroke="#d4af37" />
        <circle cx="180" cy="34" r="9" fill="#d4af37" stroke="#facc15" />
      </g>

      {/* Libro abierto central */}
      <path
        d="M84 128 Q132 108 180 128 Q228 108 276 128 L270 218 Q224 198 180 218 Q136 198 90 218 Z"
        fill="rgba(56, 189, 248, 0.14)"
        stroke="#bae6fd"
        strokeWidth="3"
      />
      <line x1="180" y1="128" x2="180" y2="218" stroke="#e0f2fe" strokeWidth="2.5" />

      {/* Corona de laureles izquierda y derecha */}
      <g fill="#4d7c0f" stroke="#a3e635" strokeWidth="1.5">
        <path d="M128 292 C74 265 44 205 56 122 C74 148 82 182 88 214 C98 244 116 268 148 282 Z" />
        <path d="M232 292 C286 265 316 205 304 122 C286 148 278 182 272 214 C262 244 244 268 212 282 Z" />
      </g>

      {/* Cinta tricolor inferior */}
      <path d="M128 278 Q180 310 232 278 L225 294 Q180 326 135 294 Z" fill="#dc2626" />
      <path d="M135 292 Q180 324 225 292 L220 305 Q180 335 140 305 Z" fill="#eab308" />
      <path d="M140 303 Q180 333 220 303 L216 315 Q180 344 144 315 Z" fill="#16a34a" />
    </svg>
  );
}

export function LoginScreen({
  users,
  isLoadingUsers,
  usersSyncError = null,
  appConfig,
  onLoginSuccess,
}: LoginScreenProps) {
  const adminUsers = users.filter((u) => u.role === 'ADMINISTRADOR');
  const defaultAdmin = adminUsers[0] ?? null;
  const hasAnyAdmin = adminUsers.length > 0;
  const isFirstAccessMode = !isLoadingUsers && !usersSyncError && !hasAnyAdmin;

  const [showAccessPanel, setShowAccessPanel] = useState(false);
  const [selectedRole, setSelectedRole] = useState<AppUserRole>('ADMINISTRADOR');
  const [username, setUsername] = useState('ADMIN');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  useEffect(() => {
    if (isLoadingUsers) return;
    if (!hasAnyAdmin) {
      setSelectedRole('ADMINISTRADOR');
      setUsername((prev) => prev || 'ADMIN');
    } else if (defaultAdmin && selectedRole === 'ADMINISTRADOR') {
      setUsername((prev) => (prev === '' || prev === 'ADMIN' ? defaultAdmin.username : prev));
    }
  }, [isLoadingUsers, hasAnyAdmin, defaultAdmin, selectedRole]);

  if (fatalError) {
    throw fatalError;
  }

  const hasAnyUsersForRole = users.some((u) => u.role === selectedRole);

  const handleRoleSwitch = (nextRole: AppUserRole) => {
    setSelectedRole(nextRole);
    setErrorMessage(null);
    setShowPasscode(false);
    if (nextRole === 'ADMINISTRADOR') {
      setPasscode('');
      setUsername(defaultAdmin ? defaultAdmin.username : 'ADMIN');
    } else if (
      nextRole === 'USUARIO' &&
      (username.trim() === 'ADMIN' ||
        (defaultAdmin && username.trim().toUpperCase() === defaultAdmin.username))
    ) {
      setUsername('');
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    if (isFirstAccessMode && selectedRole === 'USUARIO') {
      setErrorMessage(
        'PRIMERO DEBE CONFIGURAR AL ADMINISTRADOR INICIAL PARA HABILITAR LOS USUARIOS DE LA PLANA MAYOR.',
      );
      return;
    }

    const normalizedUser = username.trim().toUpperCase();
    const cleanPasscode = passcode.trim();

    if (
      normalizedUser.length < APP_USER_LIMITS.username.min ||
      normalizedUser.length > APP_USER_LIMITS.username.max
    ) {
      setErrorMessage(
        `EL IDENTIFICADOR DEBE TENER ENTRE ${APP_USER_LIMITS.username.min} Y ${APP_USER_LIMITS.username.max} CARACTERES.`,
      );
      return;
    }

    if (selectedRole === 'USUARIO') {
      if (
        cleanPasscode.length < APP_USER_LIMITS.passcode.min ||
        cleanPasscode.length > APP_USER_LIMITS.passcode.max
      ) {
        setErrorMessage(
          `LA CLAVE DE ACCESO DEBE TENER AL MENOS ${APP_USER_LIMITS.passcode.min} CARACTERES.`,
        );
        return;
      }
    }

    setIsSubmitting(true);

    try {
      if (selectedRole === 'ADMINISTRADOR') {
        if (isFirstAccessMode) {
          const duplicate = users.some(
            (u) => u.username.trim().toUpperCase() === normalizedUser,
          );
          if (duplicate) {
            setErrorMessage('YA EXISTE UNA CUENTA CON ESE IDENTIFICADOR.');
            setIsSubmitting(false);
            return;
          }

          const internalToken =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          const passcodeHash = await hashPasscode(internalToken);

          try {
            const docRef = await addDoc(collection(db, 'app_users'), {
              username: normalizedUser,
              passcodeHash,
              role: 'ADMINISTRADOR',
              seccionAsignada: '',
              createdAt: serverTimestamp(),
            });

            onLoginSuccess({
              id: docRef.id,
              username: normalizedUser,
              passcodeHash,
              role: 'ADMINISTRADOR',
              seccionAsignada: '',
              createdAtMs: Date.now(),
            });
            return;
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, 'app_users');
          }
        }

        const matchedAdmin = adminUsers.find(
          (u) => u.username.trim().toUpperCase() === normalizedUser,
        );
        if (!matchedAdmin) {
          setErrorMessage(
            defaultAdmin
              ? `NO EXISTE UN ADMINISTRADOR CON ESE IDENTIFICADOR. USE: ${defaultAdmin.username}`
              : 'NO EXISTE UN ADMINISTRADOR CON ESE IDENTIFICADOR.',
          );
          return;
        }

        onLoginSuccess(matchedAdmin);
        return;
      }

      const matchingUsers = users.filter(
        (u) =>
          u.username.trim().toUpperCase() === normalizedUser &&
          u.role === 'USUARIO',
      );

      if (matchingUsers.length === 0) {
        setErrorMessage(
          'CREDENCIALES INVÁLIDAS O NO EXISTE UN USUARIO CON ESE IDENTIFICADOR.',
        );
        return;
      }

      let authenticatedUser: AppUserRecord | null = null;
      for (const candidate of matchingUsers) {
        const matches = await verifyPasscode(cleanPasscode, candidate.passcodeHash);
        if (matches) {
          authenticatedUser = candidate;
          break;
        }
      }

      if (!authenticatedUser) {
        setErrorMessage('CLAVE DE ACCESO INCORRECTA. VERIFIQUE E INTENTE NUEVAMENTE.');
        return;
      }

      onLoginSuccess(authenticatedUser);
    } catch (error) {
      if (error instanceof Error && error.message.includes('"operationType"')) {
        setFatalError(error);
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message.toUpperCase()
            : 'NO SE PUDO VALIDAR EL INICIO DE SESIÓN.',
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen login-hud-backdrop uppercase flex flex-col items-center lg:items-end justify-center p-4 sm:p-6 lg:pr-10 xl:pr-16 overflow-x-hidden">
      <BackgroundVideoLayer variant="login" />

      <div className="relative z-10 w-full max-w-[500px] xl:max-w-[520px] space-y-4">
        {/* Placa superior dorada/oliva con escudos SCEME y ECSME */}
        <header className="login-hud-plaque-outer">
          <div className="login-hud-plaque-inner px-4 sm:px-6 py-4">
            {/* Remaches metálicos de esquina */}
            <span aria-hidden="true" className="login-hud-rivet absolute top-2 left-2" />
            <span aria-hidden="true" className="login-hud-rivet absolute top-2 right-2" />
            <span aria-hidden="true" className="login-hud-rivet absolute bottom-2 left-2" />
            <span aria-hidden="true" className="login-hud-rivet absolute bottom-2 right-2" />

            {appConfig.encabezadoInstitucional.trim() && (
              <p className="text-center text-[10px] sm:text-xs font-extrabold uppercase tracking-[0.2em] text-[#e2c985] mb-1.5">
                {appConfig.encabezadoInstitucional}
              </p>
            )}

            <div className="flex items-center justify-between gap-2 sm:gap-4">
              <CrestBadgeFromReference side="left" label="ESCUDO SCEME" />

              <h1 className="flex-1 text-center font-display text-2xl sm:text-[32px] leading-[1.08] font-extrabold uppercase tracking-[0.06em] login-hud-title-metallic text-balance">
                REPORTE DE REQUERIMIENTOS PENDIENTES
              </h1>

              <CrestBadgeFromReference side="right" label="ESCUDO ECSME" />
            </div>
          </div>
        </header>

        {/* Chasis principal de Control de Acceso al Sistema */}
        <div className="relative pb-5">
          {/* Detalle superior trapezoidal dorado */}
          <div
            aria-hidden="true"
            className="mx-auto w-56 h-2 rounded-t-md bg-gradient-to-b from-[#d7b86e] to-[#7a612d] border-x border-t border-[#ebd394]/60 shadow-[0_-2px_8px_rgba(215,184,110,0.3)]"
          />

          <section
            aria-label="CONTROL DE ACCESO AL SISTEMA"
            className="login-hud-chassis-outer"
          >
            {/* Luces tácticas verticales laterales */}
            <span
              aria-hidden="true"
              className="login-hud-side-glow-left absolute -left-[2px] top-16 bottom-16 w-[4px] rounded-full"
            />
            <span
              aria-hidden="true"
              className="login-hud-side-glow-right absolute -right-[2px] top-16 bottom-16 w-[4px] rounded-full"
            />

            <div className="login-hud-chassis-inner px-5 sm:px-7 pt-5 pb-8 overflow-hidden">
              {/* Remaches metálicos */}
              <span aria-hidden="true" className="login-hud-rivet absolute top-2.5 left-2.5 z-10" />
              <span aria-hidden="true" className="login-hud-rivet absolute top-2.5 right-2.5 z-10" />
              <span aria-hidden="true" className="login-hud-rivet absolute bottom-4 left-2.5 z-10" />
              <span aria-hidden="true" className="login-hud-rivet absolute bottom-4 right-2.5 z-10" />

              {/* Emblema institucional sutil de fondo */}
              <TacticalWatermarkCrest />

              <div className="relative z-10 space-y-4">
                <div className="space-y-3">
                  <div className="relative flex items-center justify-center">
                    {showAccessPanel && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowAccessPanel(false);
                          setErrorMessage(null);
                        }}
                        className="absolute left-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-extrabold uppercase tracking-wider text-[#cbd5e1] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label="Volver a la portada"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        VOLVER
                      </button>
                    )}
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold uppercase tracking-[0.08em] login-hud-subtitle-metallic text-center">
                      {showAccessPanel
                        ? 'SELECCIÓN DE PERFIL'
                        : 'SISTEMA DE SEGUIMIENTO DOCUMENTAL'}
                    </h2>
                  </div>
                  <div className="login-hud-divider" />
                </div>

                {!showAccessPanel ? (
                  <div className="space-y-4 py-2">
                    <p className="text-center text-xs sm:text-[13px] font-bold uppercase tracking-wide text-[#e2e8f0] leading-relaxed">
                      PLATAFORMA INSTITUCIONAL PARA RECEPCIÓN DE RADIOGRAMAS Y OFICIOS,
                      CLASIFICACIÓN ASISTIDA POR IA Y CONTROL DE CUMPLIMIENTO EN TIEMPO REAL
                      DE LA PLANA MAYOR.
                    </p>

                    <div className="grid grid-cols-3 gap-2 text-center border-y border-white/10 py-3 text-[11px] font-extrabold uppercase tracking-wider text-[#cbd5e1]">
                      <div>RECEPCIÓN MULTIFORMATO</div>
                      <div>SEGUIMIENTO EN VIVO</div>
                      <div>PARTE DIARIO</div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowAccessPanel(true)}
                      className="login-hud-submit w-full py-3 rounded-[5px] font-display text-base font-extrabold uppercase tracking-[0.08em] inline-flex items-center justify-center gap-2 transition-all cursor-pointer active:translate-y-0.5"
                    >
                      <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                      INGRESAR AL SISTEMA
                    </button>
                  </div>
                ) : isLoadingUsers ? (
                  <p className="py-8 text-center text-xs font-extrabold uppercase tracking-widest text-[#bae6fd]">
                    VERIFICANDO CONEXIÓN CON EL SISTEMA...
                  </p>
                ) : usersSyncError && users.length === 0 ? (
                  <div className="space-y-4 py-3">
                    <div
                      role="alert"
                      className="rounded-[5px] border border-[#f87171] bg-[#450a0a]/90 px-3.5 py-3 text-xs font-extrabold uppercase tracking-wide text-[#fecaca] text-center leading-relaxed"
                    >
                      {usersSyncError}
                    </div>
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="login-hud-submit w-full py-2.5 rounded-[5px] font-display text-sm font-extrabold uppercase tracking-[0.08em] transition-all cursor-pointer active:translate-y-0.5"
                    >
                      REINTENTAR CONEXIÓN
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Selector de Rol */}
                    <div>
                      <span className="block text-xs font-extrabold uppercase tracking-[0.06em] text-[#f1f5f9] drop-shadow mb-2">
                        SELECCIONE ROL DE INGRESO
                      </span>
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => handleRoleSwitch('USUARIO')}
                          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[5px] text-sm font-display font-extrabold uppercase tracking-[0.08em] transition-all cursor-pointer active:translate-y-0.5 ${
                            selectedRole === 'USUARIO'
                              ? 'login-hud-btn-active'
                              : 'login-hud-btn-silver'
                          }`}
                        >
                          <User className="w-4 h-4 shrink-0" aria-hidden="true" />
                          USUARIO
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRoleSwitch('ADMINISTRADOR')}
                          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[5px] text-sm font-display font-extrabold uppercase tracking-[0.08em] transition-all cursor-pointer active:translate-y-0.5 ${
                            selectedRole === 'ADMINISTRADOR'
                              ? 'login-hud-btn-active'
                              : 'login-hud-btn-silver'
                          }`}
                        >
                          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                          ADMINISTRADOR
                        </button>
                      </div>
                    </div>

                    {isFirstAccessMode && selectedRole === 'ADMINISTRADOR' && (
                      <div className="login-hud-notice rounded-[5px] px-3.5 py-2.5 text-[11px] sm:text-xs font-extrabold uppercase tracking-wide leading-snug">
                        CONFIGURACIÓN INICIAL: DEFINA EL IDENTIFICADOR DEL ADMINISTRADOR
                        PARA INGRESAR DIRECTAMENTE (SIN CLAVE DE ACCESO).
                      </div>
                    )}

                    {isFirstAccessMode && selectedRole === 'USUARIO' && (
                      <div className="login-hud-notice-warn rounded-[5px] px-3.5 py-2.5 text-[11px] sm:text-xs font-extrabold uppercase tracking-wide flex flex-col gap-2">
                        <span>
                          AÚN NO SE HA CONFIGURADO EL ADMINISTRADOR DEL SISTEMA. INGRESE
                          PRIMERO COMO ADMINISTRADOR PARA REGISTRAR A LOS USUARIOS.
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRoleSwitch('ADMINISTRADOR')}
                          className="self-start login-hud-btn-active rounded px-3 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                        >
                          CONFIGURAR ADMINISTRADOR
                        </button>
                      </div>
                    )}

                    {!isFirstAccessMode &&
                      selectedRole === 'USUARIO' &&
                      !hasAnyUsersForRole && (
                        <div className="login-hud-notice-warn rounded-[5px] px-3.5 py-2.5 text-[11px] sm:text-xs font-extrabold uppercase tracking-wide">
                          AÚN NO HAY CUENTAS DE USUARIO REGISTRADAS. INGRESE COMO
                          ADMINISTRADOR PARA CREAR USUARIOS EN EL PANEL DE CONTROL.
                        </div>
                      )}

                    <div>
                      <label
                        htmlFor="login-username"
                        className="block text-xs font-extrabold uppercase tracking-[0.06em] text-[#f1f5f9] drop-shadow mb-1.5"
                      >
                        {selectedRole === 'ADMINISTRADOR'
                          ? 'IDENTIFICADOR DE ADMINISTRADOR'
                          : 'IDENTIFICADOR / USUARIO'}
                      </label>
                      <input
                        id="login-username"
                        name="institutional-id"
                        type="text"
                        autoComplete="off"
                        value={username}
                        maxLength={APP_USER_LIMITS.username.max}
                        onChange={(e) => {
                          setErrorMessage(null);
                          setUsername(e.target.value.toUpperCase());
                        }}
                        placeholder={
                          selectedRole === 'ADMINISTRADOR'
                            ? 'EJ. ADMIN'
                            : 'EJ. CAP. CUEVAS O G-1'
                        }
                        className="login-hud-input w-full rounded-[5px] px-3.5 py-2.5 text-sm font-bold uppercase placeholder:text-[#cbd5e1]/75 focus:outline-none"
                      />
                    </div>

                    {selectedRole === 'USUARIO' && (
                      <div>
                        <label
                          htmlFor="login-access-code"
                          className="block text-xs font-extrabold uppercase tracking-[0.06em] text-[#f1f5f9] drop-shadow mb-1.5"
                        >
                          CLAVE DE ACCESO
                        </label>
                        <div className="relative">
                          <input
                            id="login-access-code"
                            name="access-code"
                            type={showPasscode ? 'text' : 'password'}
                            autoComplete="off"
                            spellCheck={false}
                            value={passcode}
                            maxLength={APP_USER_LIMITS.passcode.max}
                            onChange={(e) => {
                              setErrorMessage(null);
                              setPasscode(e.target.value);
                            }}
                            placeholder="INGRESE SU CLAVE DE ACCESO"
                            className="login-hud-input normal-case w-full rounded-[5px] pl-3.5 pr-10 py-2.5 text-sm font-bold placeholder:text-[#cbd5e1]/75 placeholder:uppercase focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPasscode((prev) => !prev)}
                            className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-300 hover:text-white cursor-pointer"
                            aria-label={showPasscode ? 'Ocultar clave' : 'Mostrar clave'}
                          >
                            {showPasscode ? (
                              <EyeOff className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <Eye className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    {errorMessage && (
                      <div
                        role="alert"
                        className="rounded-[5px] border border-[#f87171] bg-[#450a0a]/90 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wide text-[#fecaca]"
                      >
                        {errorMessage}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="login-hud-submit w-full py-2.5 rounded-[5px] font-display text-base font-extrabold uppercase tracking-[0.08em] transition-all cursor-pointer active:translate-y-0.5 disabled:opacity-60"
                    >
                      {isSubmitting
                        ? 'VERIFICANDO ACCESO...'
                        : isFirstAccessMode && selectedRole === 'ADMINISTRADOR'
                          ? 'CREAR ADMINISTRADOR E INGRESAR'
                          : `INGRESAR COMO ${selectedRole}`}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </section>

          {/* Placa inferior roja institucional con lema */}
          <div className="relative z-20 -mt-3.5 mx-auto w-fit max-w-[90%]">
            <div className="login-hud-motto-frame">
              <div className="login-hud-motto-plate px-5 sm:px-7 py-1.5 flex items-center gap-3">
                <span aria-hidden="true" className="login-hud-rivet" />
                <span className="font-display italic text-sm sm:text-base font-extrabold uppercase tracking-[0.08em] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                  &quot;SER ANTES QUE PARECER&quot;
                </span>
                <span aria-hidden="true" className="login-hud-rivet" />
              </div>
            </div>
          </div>

          {/* Botón de instalación PWA en dispositivo */}
          <div className="mt-4 flex justify-center">
            <PWAInstallButton variant="login" />
          </div>
        </div>
      </div>
    </div>
  );
}
