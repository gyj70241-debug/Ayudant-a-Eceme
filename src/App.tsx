import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Timestamp,
} from 'firebase/firestore';
import { KeyRound, LogOut, Settings, ShieldCheck, UserCheck } from 'lucide-react';
import { AdminControlPanel } from './components/AdminControlPanel';
import { BackgroundVideoLayer } from './components/BackgroundVideoLayer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { MatrixToolbar, type StatusFilter } from './components/MatrixToolbar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReceptionModule } from './components/ReceptionModule';
import { RequirementsMatrix } from './components/RequirementsMatrix';
import { UserPasswordModal } from './components/UserPasswordModal';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import {
  DEFAULT_APP_CONFIG,
  evaluateComplianceDeadline,
  formatCurrentMilitaryDate,
  isCircularDocument,
  resolveComplianceState,
  type ActivityActionType,
  type ActivityLogRecord,
  type AppConfigData,
  type AppUserRecord,
  type AppUserRole,
  type RequerimientoRecord,
} from './types/requerimiento';

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

function isTransientFirestoreError(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? '';
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    code === 'deadline-exceeded' ||
    code === 'cancelled'
  );
}

const SESSION_STORAGE_KEY = 'rrp_active_session_v1';

interface StoredSessionUser {
  id: string;
  username: string;
  role: AppUserRole;
  seccionAsignada: string;
  createdAtMs: number;
}

function loadStoredSession(): AppUserRecord | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSessionUser>;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.username !== 'string') {
      return null;
    }
    const role: AppUserRole =
      parsed.role === 'ADMINISTRADOR' ? 'ADMINISTRADOR' : 'USUARIO';
    return {
      id: parsed.id,
      username: parsed.username.toUpperCase(),
      passcodeHash: '',
      role,
      seccionAsignada:
        typeof parsed.seccionAsignada === 'string'
          ? parsed.seccionAsignada.toUpperCase()
          : '',
      createdAtMs: typeof parsed.createdAtMs === 'number' ? parsed.createdAtMs : 0,
    };
  } catch {
    return null;
  }
}

function saveStoredSession(user: AppUserRecord | null): void {
  try {
    if (!user) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    const payload: StoredSessionUser = {
      id: user.id,
      username: user.username,
      role: user.role,
      seccionAsignada: user.seccionAsignada,
      createdAtMs: user.createdAtMs,
    };
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

function RequerimientosApp() {
  const [currentUser, setCurrentUser] = useState<AppUserRecord | null>(() =>
    loadStoredSession(),
  );
  const [appUsers, setAppUsers] = useState<AppUserRecord[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [hasLoadedUsersOnce, setHasLoadedUsersOnce] = useState(false);
  const [usersSyncError, setUsersSyncError] = useState<string | null>(null);
  const [appConfig, setAppConfig] = useState<AppConfigData>(DEFAULT_APP_CONFIG);

  const [records, setRecords] = useState<RequerimientoRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [sectionFilter, setSectionFilter] = useState<string>('TODAS');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('TODOS');
  const [isPrintPreview, setIsPrintPreview] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [isUserPasswordOpen, setIsUserPasswordOpen] = useState(false);

  if (fatalError) {
    throw fatalError;
  }

  // Sincronización en tiempo real de cuentas de acceso (app_users)
  useEffect(() => {
    const usersQuery = query(
      collection(db, 'app_users'),
      orderBy('createdAt', 'asc'),
      limit(100),
    );

    const unsubscribe = onSnapshot(
      usersQuery,
      (snapshot) => {
        const nextUsers: AppUserRecord[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          const createdAt = data.createdAt as Timestamp | null | undefined;
          const rawRole = String(data.role ?? 'USUARIO').toUpperCase();
          const role: AppUserRole =
            rawRole === 'ADMINISTRADOR' ? 'ADMINISTRADOR' : 'USUARIO';
          return {
            id: docSnap.id,
            username: String(data.username ?? '').toUpperCase(),
            passcodeHash: String(data.passcodeHash ?? ''),
            role,
            seccionAsignada: String(data.seccionAsignada ?? '').toUpperCase(),
            createdAtMs: createdAt?.toMillis?.() ?? 0,
          };
        });

        setAppUsers(nextUsers);
        setIsLoadingUsers(false);
        setHasLoadedUsersOnce(true);
        setUsersSyncError(null);
      },
      (error) => {
        setIsLoadingUsers(false);
        if (isTransientFirestoreError(error)) {
          console.warn('Conexión temporalmente restringida con Firestore (app_users):', error);
          setUsersSyncError(
            'NO SE PUDO SINCRONIZAR LA LISTA DE USUARIOS CON LA BASE DE DATOS. VERIFIQUE SU CONEXIÓN A INTERNET E INTENTE NUEVAMENTE.',
          );
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, 'app_users');
        } catch (wrappedError) {
          setFatalError(
            wrappedError instanceof Error
              ? wrappedError
              : new Error('ERROR AL SINCRONIZAR USUARIOS CON FIRESTORE.'),
          );
        }
      },
    );

    return unsubscribe;
  }, []);

  // Reconcilia la sesión restaurada con los datos autoritativos de Firestore
  useEffect(() => {
    if (!hasLoadedUsersOnce || !currentUser) return;
    const matched = appUsers.find((u) => u.id === currentUser.id);
    if (!matched) {
      saveStoredSession(null);
      setCurrentUser(null);
      return;
    }
    if (
      matched.username !== currentUser.username ||
      matched.role !== currentUser.role ||
      matched.seccionAsignada !== currentUser.seccionAsignada ||
      matched.passcodeHash !== currentUser.passcodeHash
    ) {
      setCurrentUser(matched);
      saveStoredSession(matched);
    }
  }, [hasLoadedUsersOnce, appUsers, currentUser]);

  // Sincronización en tiempo real de configuración institucional (app_config/main)
  useEffect(() => {
    const configRef = doc(db, 'app_config', 'main');
    const unsubscribe = onSnapshot(
      configRef,
      (docSnap) => {
        if (!docSnap.exists()) {
          setAppConfig(DEFAULT_APP_CONFIG);
          return;
        }
        const data = docSnap.data();
        const secciones = Array.isArray(data.seccionesPlanaMayor)
          ? data.seccionesPlanaMayor
              .map((s) => String(s ?? '').trim().toUpperCase())
              .filter(Boolean)
          : DEFAULT_APP_CONFIG.seccionesPlanaMayor;
        const destinatarios = Array.isArray(data.destinatarios)
          ? data.destinatarios
              .map((d) => String(d ?? '').trim().toUpperCase())
              .filter(Boolean)
          : [];
        setAppConfig({
          encabezadoInstitucional: String(data.encabezadoInstitucional ?? '')
            .trim()
            .toUpperCase(),
          seccionesPlanaMayor: secciones,
          destinatarios,
        });
      },
      (error) => {
        if (isTransientFirestoreError(error)) {
          console.warn('Conexión temporalmente restringida con Firestore (app_config/main):', error);
          return;
        }
        try {
          handleFirestoreError(error, OperationType.GET, 'app_config/main');
        } catch (wrappedError) {
          setFatalError(
            wrappedError instanceof Error
              ? wrappedError
              : new Error('ERROR AL SINCRONIZAR LA CONFIGURACIÓN CON FIRESTORE.'),
          );
        }
      },
    );

    return unsubscribe;
  }, []);

  // Sincronización de matriz solo cuando hay sesión activa
  useEffect(() => {
    if (!currentUser) {
      setRecords([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const collectionPath = 'requerimientos';
    const liveQuery = query(
      collection(db, collectionPath),
      orderBy('createdAt', 'asc'),
      limit(200),
    );

    const unsubscribe = onSnapshot(
      liveQuery,
      (snapshot) => {
        const nextRecords: RequerimientoRecord[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          const createdAt = data.createdAt as Timestamp | null | undefined;
          const rawEstado = typeof data.estadoCumpl === 'string' ? data.estadoCumpl : '';
          const rawFechaCumpl = String(data.fechaCumpl ?? 'PENDIENTE');
          const resolvedEstado = resolveComplianceState({
            estadoCumpl: rawEstado as RequerimientoRecord['estadoCumpl'],
            fechaCumpl: rawFechaCumpl,
          });
          return {
            id: docSnap.id,
            nroRegistro: String(data.nroRegistro ?? ''),
            tipoDoc: String(data.tipoDoc ?? ''),
            unidad: String(data.unidad ?? ''),
            seccion: String(data.seccion ?? ''),
            nroDoc: String(data.nroDoc ?? ''),
            fecha: String(data.fecha ?? ''),
            sintesis: String(data.sintesis ?? ''),
            seccionResp: String(data.seccionResp ?? ''),
            destinatario: String(data.destinatario ?? ''),
            fechaReq: String(data.fechaReq ?? ''),
            estadoCumpl: resolvedEstado,
            fechaCumpl: rawFechaCumpl,
            createdAtMs: createdAt?.toMillis?.() ?? 0,
          };
        });

        setRecords(nextRecords);
        setIsLoading(false);
      },
      (error) => {
        setIsLoading(false);
        if (isTransientFirestoreError(error)) {
          console.warn('Conexión temporalmente restringida con Firestore (requerimientos):', error);
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, collectionPath);
        } catch (wrappedError) {
          setFatalError(
            wrappedError instanceof Error
              ? wrappedError
              : new Error('ERROR AL SINCRONIZAR LA MATRIZ CON FIRESTORE.'),
          );
        }
      },
    );

    return unsubscribe;
  }, [currentUser]);

  // Sincronización en tiempo real de cambios de usuarios (solo para Administrador)
  useEffect(() => {
    if (!currentUser || currentUser.role !== 'ADMINISTRADOR') {
      setActivityLogs([]);
      return;
    }

    const logsQuery = query(
      collection(db, 'activity_logs'),
      orderBy('createdAt', 'desc'),
      limit(200),
    );

    const unsubscribe = onSnapshot(
      logsQuery,
      (snapshot) => {
        const nextLogs: ActivityLogRecord[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          const createdAt = data.createdAt as Timestamp | null | undefined;
          const rawRole = String(data.actorRole ?? 'USUARIO').toUpperCase();
          const actorRole: AppUserRole =
            rawRole === 'ADMINISTRADOR' ? 'ADMINISTRADOR' : 'USUARIO';
          const rawAction = String(data.actionType ?? 'CAMBIO_ESTADO').toUpperCase();
          const actionType: ActivityActionType =
            rawAction === 'CAMBIO_CONTRASENA'
              ? 'CAMBIO_CONTRASENA'
              : 'CAMBIO_ESTADO';

          return {
            id: docSnap.id,
            actorUsername: String(data.actorUsername ?? '').toUpperCase(),
            actorRole,
            actorSeccion: String(data.actorSeccion ?? '').toUpperCase(),
            actionType,
            targetRef: String(data.targetRef ?? '').toUpperCase(),
            detail: String(data.detail ?? '').toUpperCase(),
            createdAtMs: createdAt?.toMillis?.() ?? 0,
          };
        });

        setActivityLogs(nextLogs);
      },
      (error) => {
        if (isTransientFirestoreError(error)) {
          console.warn('Conexión temporalmente restringida con Firestore (activity_logs):', error);
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, 'activity_logs');
        } catch (wrappedError) {
          setFatalError(
            wrappedError instanceof Error
              ? wrappedError
              : new Error('ERROR AL SINCRONIZAR HISTORIAL DE CAMBIOS CON FIRESTORE.'),
          );
        }
      },
    );

    return unsubscribe;
  }, [currentUser]);

  const isAdmin = currentUser?.role === 'ADMINISTRADOR';
  const lockedSection =
    currentUser &&
    currentUser.role === 'USUARIO' &&
    currentUser.seccionAsignada.trim() !== ''
      ? currentUser.seccionAsignada.trim().toUpperCase()
      : null;

  const effectiveSectionFilter = lockedSection ?? sectionFilter;

  const availableSections = useMemo(() => {
    const set = new Set<string>(appConfig.seccionesPlanaMayor);
    for (const row of records) {
      const normalized = row.seccionResp.trim().toUpperCase();
      if (normalized) {
        set.add(normalized);
      }
    }
    return Array.from(set);
  }, [appConfig.seccionesPlanaMayor, records]);

  const filteredRecords = useMemo(() => {
    return records.filter((row) => {
      const matchesSection =
        effectiveSectionFilter === 'TODAS' ||
        row.seccionResp.trim().toUpperCase() === effectiveSectionFilter ||
        isCircularDocument(row.tipoDoc);

      const status = resolveComplianceState(row);
      const matchesStatus =
        statusFilter === 'TODOS' ||
        (statusFilter === 'PENDIENTE' && status === 'PENDIENTE') ||
        (statusFilter === 'CUMPLIDOS' && status === 'CUMPLIÓ') ||
        (statusFilter === 'NO CUMPLIÓ' && status === 'NO CUMPLIÓ');

      return matchesSection && matchesStatus;
    });
  }, [records, effectiveSectionFilter, statusFilter]);

  const handleLoginSuccess = (user: AppUserRecord) => {
    saveStoredSession(user);
    setCurrentUser(user);
    setStatusFilter('TODOS');
    setIsPrintPreview(false);
    setIsAdminPanelOpen(false);
    setIsUserPasswordOpen(false);
    if (user.role === 'USUARIO' && user.seccionAsignada.trim()) {
      setSectionFilter(user.seccionAsignada.trim().toUpperCase());
    } else {
      setSectionFilter('TODAS');
    }
  };

  const handleLogout = () => {
    saveStoredSession(null);
    setCurrentUser(null);
    setIsAdminPanelOpen(false);
    setIsUserPasswordOpen(false);
    setIsPrintPreview(false);
    setSectionFilter('TODAS');
    setStatusFilter('TODOS');
  };

  if (!currentUser) {
    return (
      <LoginScreen
        users={appUsers}
        isLoadingUsers={isLoadingUsers}
        usersSyncError={usersSyncError}
        appConfig={appConfig}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  const handlePrint = () => {
    window.print();
  };

  const handleExportCsv = () => {
    const headers = [
      'N° REGISTRO',
      'TIPO DOC.',
      'UNIDAD',
      'SECCIÓN',
      'N° DOC.',
      'FECHA',
      'SÍNTESIS',
      'SECCIÓN RESP.',
      'DESTINATARIO',
      'FECHA REQ.',
      'FECHA CUMPL. / ESTADO',
    ];

    const csvRows = [
      headers.map(escapeCsvCell).join(','),
      ...filteredRecords.map((row) => {
        const deadline = evaluateComplianceDeadline(row);
        const statusCell =
          deadline.status === 'CUMPLIÓ' && deadline.complianceDate
            ? `${deadline.statusLabel} (${deadline.complianceDate})`
            : deadline.isOverduePending
              ? `PENDIENTE (PLAZO VENCIDO)`
              : deadline.status;

        return [
          row.nroRegistro,
          row.tipoDoc,
          row.unidad,
          row.seccion,
          row.nroDoc,
          row.fecha,
          row.sintesis,
          row.seccionResp,
          row.destinatario,
          row.fechaReq,
          statusCell,
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];

    const csvContent = `\uFEFF${csvRows.join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const currentDate = formatCurrentMilitaryDate();
    const sectionPart =
      effectiveSectionFilter === 'TODAS'
        ? 'TODAS'
        : effectiveSectionFilter.replace(/[^A-Z0-9_-]/g, '');
    link.href = url;
    link.download = `REPORTE_REQUERIMIENTOS_${sectionPart}_${currentDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const reportDate = formatCurrentMilitaryDate();
  const emptyMessage =
    records.length === 0
      ? 'NO EXISTEN REQUERIMIENTOS REGISTRADOS EN LA MATRIZ.'
      : 'NO EXISTEN REQUERIMIENTOS QUE COINCIDAN CON LOS FILTROS SELECCIONADOS.';

  return (
    <div
      className={`relative min-h-screen uppercase py-6 px-4 sm:px-6 lg:px-8 print:p-0 print:bg-white overflow-x-hidden ${
        isPrintPreview
          ? 'bg-white text-[#111827]'
          : 'tactical-backdrop text-[#0F172A]'
      }`}
    >
      {!isPrintPreview && <BackgroundVideoLayer variant="dashboard" />}

      <div className="relative z-10 max-w-[1440px] mx-auto space-y-5">
        {/* Barra superior de sesión activa y acceso a Panel de Control */}
        <div className="no-print panel-relief px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold uppercase tracking-wide">
            {isAdmin ? (
              <ShieldCheck
                className="w-4 h-4 text-[#0369A1] shrink-0"
                aria-hidden="true"
              />
            ) : (
              <UserCheck
                className="w-4 h-4 text-[#15803D] shrink-0"
                aria-hidden="true"
              />
            )}
            <span className="text-[#0F172A]">{currentUser.username}</span>
            <span aria-hidden="true" className="text-[#94A3B8]">
              ·
            </span>
            <span className={isAdmin ? 'text-[#0369A1]' : 'text-[#15803D]'}>
              ROL: {currentUser.role}
            </span>
            {lockedSection && (
              <>
                <span aria-hidden="true" className="text-[#94A3B8]">
                  ·
                </span>
                <span className="text-[#0E7490]">SECCIÓN: {lockedSection}</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="dashboard" />
            {isAdmin ? (
              <button
                type="button"
                onClick={() => setIsAdminPanelOpen(true)}
                className="btn-relief-cyan text-relief-dark inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                PANEL DE CONTROL
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsUserPasswordOpen(true)}
                className="btn-relief-cyan text-relief-dark inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                CAMBIAR CONTRASEÑA
              </button>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="btn-relief-slate inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              CERRAR SESIÓN
            </button>
          </div>
        </div>

        <header
          className={
            isPrintPreview
              ? 'border-b-2 border-[#111827] pb-3 pt-1'
              : 'hero-relief-plate px-5 py-4 print:border-0 print:border-b-2 print:border-[#111827] print:pb-3 print:pt-1 print:px-0'
          }
        >
          {appConfig.encabezadoInstitucional.trim() && (
            <p
              className={`text-center text-xs sm:text-sm font-extrabold uppercase tracking-[0.18em] mb-1 ${
                isPrintPreview
                  ? 'text-[#374151]'
                  : 'text-[#0369A1] text-relief-neon-cyan print:text-[#374151]'
              }`}
            >
              {appConfig.encabezadoInstitucional}
            </p>
          )}
          <h1
            className={`text-center font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold uppercase tracking-[0.14em] ${
              isPrintPreview
                ? 'text-[#111827]'
                : 'text-[#0B192C] text-relief-hero print:text-[#111827]'
            }`}
          >
            REPORTE DE REQUERIMIENTOS PENDIENTES
          </h1>
          <p
            className={`mt-2 text-center text-xs font-mono font-bold uppercase tracking-widest ${
              isPrintPreview
                ? 'block text-[#374151]'
                : 'hidden print:block text-[#0369A1] text-relief-neon-cyan print:text-[#374151]'
            }`}
          >
            SECCIÓN: {effectiveSectionFilter} · ESTADO: {statusFilter} · FECHA DE
            EMISIÓN: {reportDate} · TOTAL REGISTROS: {filteredRecords.length}
          </p>
        </header>

        <main className="space-y-5">
          {isAdmin && !isPrintPreview && (
            <div className="no-print">
              <ReceptionModule
                existingRecords={records}
                seccionesPlanaMayor={appConfig.seccionesPlanaMayor}
                destinatariosList={appConfig.destinatarios}
              />
            </div>
          )}

          <MatrixToolbar
            availableSections={availableSections}
            sectionFilter={effectiveSectionFilter}
            lockedSection={lockedSection}
            onSectionFilterChange={setSectionFilter}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            filteredCount={filteredRecords.length}
            totalCount={records.length}
            isPrintPreview={isPrintPreview}
            onTogglePrintPreview={() => setIsPrintPreview((prev) => !prev)}
            onPrint={handlePrint}
            onExportCsv={handleExportCsv}
          />

          <RequirementsMatrix
            records={filteredRecords}
            isLoading={isLoading}
            emptyMessage={emptyMessage}
            isPrintPreview={isPrintPreview}
            sectionFilter={effectiveSectionFilter}
            isAdmin={isAdmin}
            currentUser={currentUser}
            seccionesPlanaMayor={appConfig.seccionesPlanaMayor}
            destinatariosList={appConfig.destinatarios}
          />
        </main>
      </div>

      {isAdmin ? (
        <AdminControlPanel
          isOpen={isAdminPanelOpen}
          onClose={() => setIsAdminPanelOpen(false)}
          currentUser={currentUser}
          onCurrentUserUpdated={(updatedUser) => {
            saveStoredSession(updatedUser);
            setCurrentUser(updatedUser);
          }}
          users={appUsers}
          appConfig={appConfig}
          records={records}
          activityLogs={activityLogs}
        />
      ) : (
        <UserPasswordModal
          isOpen={isUserPasswordOpen}
          onClose={() => setIsUserPasswordOpen(false)}
          currentUser={currentUser}
          onPasswordUpdated={(updatedUser) => {
            saveStoredSession(updatedUser);
            setCurrentUser(updatedUser);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RequerimientosApp />
      <OfflineIndicator />
    </ErrorBoundary>
  );
}
