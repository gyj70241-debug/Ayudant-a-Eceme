import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { Check, KeyRound, Pencil, Plus, Trash2, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { hashPasscode } from '../lib/passcode';
import {
  APP_CONFIG_LIMITS,
  APP_USER_LIMITS,
  formatCurrentMilitaryDate,
  type ActivityLogRecord,
  type AppConfigData,
  type AppUserRecord,
  type AppUserRole,
  type RequerimientoRecord,
} from '../types/requerimiento';

interface AdminControlPanelProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: AppUserRecord;
  onCurrentUserUpdated: (user: AppUserRecord) => void;
  users: AppUserRecord[];
  appConfig: AppConfigData;
  records: RequerimientoRecord[];
  activityLogs: ActivityLogRecord[];
}

type AdminTab = 'USUARIOS' | 'HISTORIAL' | 'SECCIONES' | 'ENCABEZADO' | 'REGISTROS';

function formatLogTimestamp(ms: number): string {
  if (!ms) return 'RECIENTE';
  const date = new Date(ms);
  const datePart = formatCurrentMilitaryDate(date);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${datePart} ${hh}:${mm}:${ss}`;
}

export function AdminControlPanel({
  isOpen,
  onClose,
  currentUser,
  onCurrentUserUpdated,
  users,
  appConfig,
  records,
  activityLogs,
}: AdminControlPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('USUARIOS');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [fatalError, setFatalError] = useState<Error | null>(null);

  // Actualización del nombre del Administrador actual (sin clave)
  const [selfUsername, setSelfUsername] = useState(currentUser.username);
  const [isSavingSelfAdmin, setIsSavingSelfAdmin] = useState(false);
  const selfUsernameInputRef = useRef<HTMLInputElement | null>(null);

  // Gestión de Usuarios state
  const [newUsername, setNewUsername] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [newRole, setNewRole] = useState<AppUserRole>('USUARIO');
  const [newSection, setNewSection] = useState('');
  const [isSavingUser, setIsSavingUser] = useState(false);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Secciones y Destinatarios state
  const [newSectionName, setNewSectionName] = useState('');
  const [editingSectionIdx, setEditingSectionIdx] = useState<number | null>(null);
  const [editingSectionValue, setEditingSectionValue] = useState('');

  const [newDestinatarioName, setNewDestinatarioName] = useState('');
  const [editingDestIdx, setEditingDestIdx] = useState<number | null>(null);
  const [editingDestValue, setEditingDestValue] = useState('');
  const [isSavingConfig, setIsSavingConfig] = useState(false);

  // Encabezado Institucional state
  const [headerDraft, setHeaderDraft] = useState(appConfig.encabezadoInstitucional);

  // Gestión / Limpieza de Registros state
  const [confirmDeleteRecordId, setConfirmDeleteRecordId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [isClearingRecords, setIsClearingRecords] = useState(false);

  // Historial de Cambios de Usuarios state
  const [historyRoleFilter, setHistoryRoleFilter] = useState<'TODOS' | 'USUARIO'>('TODOS');
  const [historyUserFilter, setHistoryUserFilter] = useState<string>('TODOS');
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [isClearingHistory, setIsClearingHistory] = useState(false);

  useEffect(() => {
    setHeaderDraft(appConfig.encabezadoInstitucional);
  }, [appConfig.encabezadoInstitucional]);

  useEffect(() => {
    setSelfUsername(currentUser.username);
  }, [currentUser.username]);

  if (fatalError) {
    throw fatalError;
  }

  if (!isOpen) {
    return null;
  }

  const persistAppConfig = async (nextConfig: AppConfigData, successMessage: string) => {
    setFeedback(null);
    setIsSavingConfig(true);
    try {
      await setDoc(doc(db, 'app_config', 'main'), {
        encabezadoInstitucional: nextConfig.encabezadoInstitucional
          .trim()
          .toUpperCase()
          .slice(0, APP_CONFIG_LIMITS.encabezadoInstitucional.max),
        seccionesPlanaMayor: nextConfig.seccionesPlanaMayor.slice(
          0,
          APP_CONFIG_LIMITS.maxSecciones,
        ),
        destinatarios: nextConfig.destinatarios.slice(
          0,
          APP_CONFIG_LIMITS.maxDestinatarios,
        ),
        updatedAt: serverTimestamp(),
      });
      setFeedback({ type: 'ok', text: successMessage });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, 'app_config/main');
      } catch (wrapped) {
        setFatalError(
          wrapped instanceof Error
            ? wrapped
            : new Error('NO SE PUDO GUARDAR LA CONFIGURACIÓN EN FIRESTORE.'),
        );
      }
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleUpdateSelfAdmin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);

    const normalizedUsername = selfUsername.trim().toUpperCase();

    if (
      normalizedUsername.length < APP_USER_LIMITS.username.min ||
      normalizedUsername.length > APP_USER_LIMITS.username.max
    ) {
      setFeedback({
        type: 'err',
        text: `EL NOMBRE DE ADMINISTRADOR DEBE TENER ENTRE ${APP_USER_LIMITS.username.min} Y ${APP_USER_LIMITS.username.max} CARACTERES.`,
      });
      return;
    }

    if (normalizedUsername === currentUser.username.trim().toUpperCase()) {
      setFeedback({
        type: 'err',
        text: 'INGRESE UN NUEVO NOMBRE DE ADMINISTRADOR PARA ACTUALIZAR.',
      });
      return;
    }

    const duplicate = users.some(
      (u) =>
        u.id !== currentUser.id &&
        u.username.trim().toUpperCase() === normalizedUsername,
    );
    if (duplicate) {
      setFeedback({
        type: 'err',
        text: `YA EXISTE OTRA CUENTA CON EL IDENTIFICADOR "${normalizedUsername}".`,
      });
      return;
    }

    setIsSavingSelfAdmin(true);
    try {
      try {
        await updateDoc(doc(db, 'app_users', currentUser.id), {
          username: normalizedUsername,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `app_users/${currentUser.id}`);
      }

      onCurrentUserUpdated({
        ...currentUser,
        username: normalizedUsername,
      });

      setFeedback({
        type: 'ok',
        text: `NOMBRE DE ADMINISTRADOR ACTUALIZADO A "${normalizedUsername}".`,
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('"operationType"')) {
        setFatalError(error);
      } else {
        setFeedback({
          type: 'err',
          text:
            error instanceof Error
              ? error.message.toUpperCase()
              : 'NO SE PUDO ACTUALIZAR LA CUENTA DE ADMINISTRADOR.',
        });
      }
    } finally {
      setIsSavingSelfAdmin(false);
    }
  };

  const handleAddUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);

    const normalizedUser = newUsername.trim().toUpperCase();
    const cleanPass = newPasscode.trim();
    const normalizedSection =
      newRole === 'USUARIO' ? newSection.trim().toUpperCase() : '';

    if (
      normalizedUser.length < APP_USER_LIMITS.username.min ||
      normalizedUser.length > APP_USER_LIMITS.username.max
    ) {
      setFeedback({
        type: 'err',
        text: `EL IDENTIFICADOR DEBE TENER ENTRE ${APP_USER_LIMITS.username.min} Y ${APP_USER_LIMITS.username.max} CARACTERES.`,
      });
      return;
    }

    if (
      newRole === 'USUARIO' &&
      (cleanPass.length < APP_USER_LIMITS.passcode.min ||
        cleanPass.length > APP_USER_LIMITS.passcode.max)
    ) {
      setFeedback({
        type: 'err',
        text: `LA CLAVE DE ACCESO DEBE TENER AL MENOS ${APP_USER_LIMITS.passcode.min} CARACTERES.`,
      });
      return;
    }

    const exists = users.some(
      (u) => u.username.trim().toUpperCase() === normalizedUser,
    );
    if (exists) {
      setFeedback({
        type: 'err',
        text: `YA EXISTE UN USUARIO CON EL IDENTIFICADOR "${normalizedUser}".`,
      });
      return;
    }

    setIsSavingUser(true);
    try {
      const secretToHash =
        newRole === 'ADMINISTRADOR'
          ? typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`
          : cleanPass;
      const passcodeHash = await hashPasscode(secretToHash);
      await addDoc(collection(db, 'app_users'), {
        username: normalizedUser,
        passcodeHash,
        role: newRole,
        seccionAsignada: normalizedSection,
        createdAt: serverTimestamp(),
      });
      setNewUsername('');
      setNewPasscode('');
      setNewSection('');
      setFeedback({
        type: 'ok',
        text: `CUENTA "${normalizedUser}" (${newRole}) REGISTRADA CORRECTAMENTE.`,
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, 'app_users');
      } catch (wrapped) {
        setFatalError(
          wrapped instanceof Error
            ? wrapped
            : new Error('NO SE PUDO CREAR EL USUARIO EN FIRESTORE.'),
        );
      }
    } finally {
      setIsSavingUser(false);
    }
  };

  const handleDeleteUser = async (user: AppUserRecord) => {
    setFeedback(null);
    if (user.id === currentUser.id) {
      setFeedback({
        type: 'err',
        text: 'NO PUEDE ELIMINAR SU PROPIA CUENTA MIENTRAS TIENE LA SESIÓN ACTIVA.',
      });
      setConfirmDeleteUserId(null);
      return;
    }

    const adminCount = users.filter((u) => u.role === 'ADMINISTRADOR').length;
    if (user.role === 'ADMINISTRADOR' && adminCount <= 1) {
      setFeedback({
        type: 'err',
        text: 'DEBE PERMANECER AL MENOS UN ADMINISTRADOR ACTIVO EN EL SISTEMA.',
      });
      setConfirmDeleteUserId(null);
      return;
    }

    try {
      await deleteDoc(doc(db, 'app_users', user.id));
      setConfirmDeleteUserId(null);
      setFeedback({
        type: 'ok',
        text: `CUENTA "${user.username}" ELIMINADA DE FIRESTORE.`,
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, `app_users/${user.id}`);
      } catch (wrapped) {
        setFatalError(
          wrapped instanceof Error
            ? wrapped
            : new Error('NO SE PUDO ELIMINAR EL USUARIO EN FIRESTORE.'),
        );
      }
    }
  };

  const handleAddSection = () => {
    const clean = newSectionName
      .trim()
      .toUpperCase()
      .slice(0, APP_CONFIG_LIMITS.seccionMaxLen);
    if (!clean) return;

    if (appConfig.seccionesPlanaMayor.includes(clean)) {
      setFeedback({ type: 'err', text: `LA SECCIÓN "${clean}" YA EXISTE.` });
      return;
    }

    if (appConfig.seccionesPlanaMayor.length >= APP_CONFIG_LIMITS.maxSecciones) {
      setFeedback({
        type: 'err',
        text: `LÍMITE MÁXIMO DE ${APP_CONFIG_LIMITS.maxSecciones} SECCIONES ALCANZADO.`,
      });
      return;
    }

    setNewSectionName('');
    void persistAppConfig(
      {
        ...appConfig,
        seccionesPlanaMayor: [...appConfig.seccionesPlanaMayor, clean],
      },
      `SECCIÓN "${clean}" AGREGADA.`,
    );
  };

  const handleSaveEditedSection = (index: number) => {
    const clean = editingSectionValue
      .trim()
      .toUpperCase()
      .slice(0, APP_CONFIG_LIMITS.seccionMaxLen);
    if (!clean) return;

    const duplicate = appConfig.seccionesPlanaMayor.some(
      (item, idx) => idx !== index && item === clean,
    );
    if (duplicate) {
      setFeedback({ type: 'err', text: `LA SECCIÓN "${clean}" YA EXISTE.` });
      return;
    }

    const updated = appConfig.seccionesPlanaMayor.map((item, idx) =>
      idx === index ? clean : item,
    );
    setEditingSectionIdx(null);
    setEditingSectionValue('');
    void persistAppConfig(
      { ...appConfig, seccionesPlanaMayor: updated },
      `SECCIÓN ACTUALIZADA A "${clean}".`,
    );
  };

  const handleDeleteSection = (index: number) => {
    const removed = appConfig.seccionesPlanaMayor[index];
    const updated = appConfig.seccionesPlanaMayor.filter((_, idx) => idx !== index);
    void persistAppConfig(
      { ...appConfig, seccionesPlanaMayor: updated },
      `SECCIÓN "${removed}" ELIMINADA.`,
    );
  };

  const handleAddDestinatario = () => {
    const clean = newDestinatarioName
      .trim()
      .toUpperCase()
      .slice(0, APP_CONFIG_LIMITS.destinatarioMaxLen);
    if (!clean) return;

    if (appConfig.destinatarios.includes(clean)) {
      setFeedback({ type: 'err', text: `EL DESTINATARIO "${clean}" YA EXISTE.` });
      return;
    }

    if (appConfig.destinatarios.length >= APP_CONFIG_LIMITS.maxDestinatarios) {
      setFeedback({
        type: 'err',
        text: `LÍMITE MÁXIMO DE ${APP_CONFIG_LIMITS.maxDestinatarios} DESTINATARIOS ALCANZADO.`,
      });
      return;
    }

    setNewDestinatarioName('');
    void persistAppConfig(
      {
        ...appConfig,
        destinatarios: [...appConfig.destinatarios, clean],
      },
      `DESTINATARIO "${clean}" AGREGADO.`,
    );
  };

  const handleSaveEditedDestinatario = (index: number) => {
    const clean = editingDestValue
      .trim()
      .toUpperCase()
      .slice(0, APP_CONFIG_LIMITS.destinatarioMaxLen);
    if (!clean) return;

    const duplicate = appConfig.destinatarios.some(
      (item, idx) => idx !== index && item === clean,
    );
    if (duplicate) {
      setFeedback({ type: 'err', text: `EL DESTINATARIO "${clean}" YA EXISTE.` });
      return;
    }

    const updated = appConfig.destinatarios.map((item, idx) =>
      idx === index ? clean : item,
    );
    setEditingDestIdx(null);
    setEditingDestValue('');
    void persistAppConfig(
      { ...appConfig, destinatarios: updated },
      `DESTINATARIO ACTUALIZADO A "${clean}".`,
    );
  };

  const handleDeleteDestinatario = (index: number) => {
    const removed = appConfig.destinatarios[index];
    const updated = appConfig.destinatarios.filter((_, idx) => idx !== index);
    void persistAppConfig(
      { ...appConfig, destinatarios: updated },
      `DESTINATARIO "${removed}" ELIMINADO.`,
    );
  };

  const handleSaveHeader = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void persistAppConfig(
      {
        ...appConfig,
        encabezadoInstitucional: headerDraft.trim().toUpperCase(),
      },
      'ENCABEZADO INSTITUCIONAL ACTUALIZADO EN TIEMPO REAL.',
    );
  };

  const handleDeleteSingleRecord = async (record: RequerimientoRecord) => {
    setFeedback(null);
    try {
      await deleteDoc(doc(db, 'requerimientos', record.id));
      setConfirmDeleteRecordId(null);
      setFeedback({
        type: 'ok',
        text: `REGISTRO N° ${record.nroRegistro} ELIMINADO DE LA MATRIZ.`,
      });
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          OperationType.DELETE,
          `requerimientos/${record.id}`,
        );
      } catch (wrapped) {
        setFatalError(
          wrapped instanceof Error
            ? wrapped
            : new Error('NO SE PUDO ELIMINAR EL REGISTRO DE FIRESTORE.'),
        );
      }
    }
  };

  const handleClearAllRecords = async () => {
    if (records.length === 0) return;
    setFeedback(null);
    setIsClearingRecords(true);

    try {
      const chunkSize = 400;
      for (let i = 0; i < records.length; i += chunkSize) {
        const chunk = records.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const row of chunk) {
          batch.delete(doc(db, 'requerimientos', row.id));
        }
        await batch.commit();
      }
      setConfirmClearAll(false);
      setFeedback({
        type: 'ok',
        text: `LIMPIEZA COMPLETADA: SE ELIMINARON ${records.length} REGISTROS DE LA MATRIZ.`,
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, 'requerimientos');
      } catch (wrapped) {
        setFatalError(
          wrapped instanceof Error
            ? wrapped
            : new Error('NO SE PUDO COMPLETAR LA LIMPIEZA DE REGISTROS.'),
        );
      }
    } finally {
      setIsClearingRecords(false);
    }
  };

  const handleClearActivityLogs = async () => {
    if (activityLogs.length === 0) return;
    setFeedback(null);
    setIsClearingHistory(true);

    try {
      const chunkSize = 400;
      for (let i = 0; i < activityLogs.length; i += chunkSize) {
        const chunk = activityLogs.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.delete(doc(db, 'activity_logs', item.id));
        }
        await batch.commit();
      }
      setConfirmClearHistory(false);
      setFeedback({
        type: 'ok',
        text: `HISTORIAL DE CAMBIOS DEPURADO (${activityLogs.length} EVENTOS ELIMINADOS).`,
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, 'activity_logs');
      } catch (wrapped) {
        setFatalError(
          wrapped instanceof Error
            ? wrapped
            : new Error('NO SE PUDO LIMPIAR EL HISTORIAL DE CAMBIOS.'),
        );
      }
    } finally {
      setIsClearingHistory(false);
    }
  };

  const filteredActivityLogs = activityLogs.filter((log) => {
    const matchesRole =
      historyRoleFilter === 'TODOS' || log.actorRole === historyRoleFilter;
    const matchesUser =
      historyUserFilter === 'TODOS' || log.actorUsername === historyUserFilter;
    return matchesRole && matchesUser;
  });

  const uniqueLogActors = Array.from(
    new Set(activityLogs.map((log) => log.actorUsername).filter(Boolean)),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PANEL DE CONTROL DEL ADMINISTRADOR"
      className="no-print fixed inset-0 z-50 bg-[#0F172A]/65 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 uppercase"
    >
      <div className="panel-relief w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden text-[#0F172A]">
        {/* Header del Panel */}
        <div className="hero-relief-plate px-5 py-3.5 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-display text-xl font-extrabold uppercase tracking-widest text-[#0B192C] text-relief-hero">
              PANEL DE CONTROL DEL ADMINISTRADOR
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="CERRAR PANEL DE CONTROL"
            className="btn-relief-slate px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-extrabold uppercase cursor-pointer active:translate-y-0.5"
          >
            <X className="w-4 h-4" aria-hidden="true" />
            CERRAR
          </button>
        </div>

        {/* Pestañas */}
        <div className="px-5 py-3 border-b border-[#CBD5E1] bg-[#E8F0FA] flex flex-wrap gap-2 shrink-0">
          {(
            [
              { id: 'USUARIOS', label: 'GESTIÓN DE USUARIOS' },
              { id: 'HISTORIAL', label: `CAMBIOS DE USUARIOS (${activityLogs.length})` },
              { id: 'SECCIONES', label: 'PLANA MAYOR Y DESTINATARIOS' },
              { id: 'ENCABEZADO', label: 'ENCABEZADO INSTITUCIONAL' },
              { id: 'REGISTROS', label: `GESTIÓN DE REGISTROS (${records.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setFeedback(null);
              }}
              className={`px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5 ${
                activeTab === tab.id
                  ? 'btn-relief-cyan text-relief-dark'
                  : 'btn-relief-slate text-[#0F172A] text-relief-light'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Cuerpo con scroll */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 bg-[#F7FAFF]">
          {feedback && (
            <div
              role="alert"
              className={`border px-3.5 py-2.5 text-xs font-extrabold uppercase tracking-wide ${
                feedback.type === 'ok'
                  ? 'status-cell-cumplio text-relief-neon-lime'
                  : 'status-cell-nocumplio text-relief-neon-red'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* TAB 1: GESTIÓN DE USUARIOS */}
          {activeTab === 'USUARIOS' && (
            <div className="space-y-5">
              {/* Formulario para que el Administrador modifique su propio nombre (sin clave) */}
              <form
                onSubmit={handleUpdateSelfAdmin}
                className="panel-relief p-4 space-y-3 border-t-2 border-t-[#00B4D8]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#0369A1] text-relief-neon-cyan inline-flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                    MI CUENTA DE ADMINISTRADOR (ACCESO SIN CLAVE)
                  </h3>
                  <span className="text-[11px] font-extrabold uppercase text-[#0E7490]">
                    SESIÓN ACTUAL: {currentUser.username}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="flex-1">
                    <label
                      htmlFor="admin-self-username"
                      className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
                    >
                      NOMBRE DE ADMINISTRADOR
                    </label>
                    <input
                      ref={selfUsernameInputRef}
                      id="admin-self-username"
                      type="text"
                      value={selfUsername}
                      maxLength={APP_USER_LIMITS.username.max}
                      onChange={(e) => setSelfUsername(e.target.value.toUpperCase())}
                      placeholder="EJ. ADMIN PRINCIPAL"
                      className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSavingSelfAdmin}
                    className="btn-relief-cyan text-relief-dark inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-extrabold uppercase tracking-wider cursor-pointer active:translate-y-0.5 disabled:opacity-60 shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    {isSavingSelfAdmin ? 'ACTUALIZANDO...' : 'ACTUALIZAR NOMBRE'}
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleAddUser}
                className="panel-relief p-4 space-y-3"
              >
                <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#0369A1] text-relief-neon-cyan">
                  AGREGAR NUEVA CUENTA DE ACCESO
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                  <div className="lg:col-span-3">
                    <label
                      htmlFor="admin-new-username"
                      className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
                    >
                      IDENTIFICADOR / USUARIO
                    </label>
                    <input
                      id="admin-new-username"
                      type="text"
                      value={newUsername}
                      maxLength={APP_USER_LIMITS.username.max}
                      onChange={(e) => setNewUsername(e.target.value.toUpperCase())}
                      placeholder="EJ. CAP. CUEVAS O G-1"
                      className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] focus:outline-none"
                    />
                  </div>

                  <div className="lg:col-span-3">
                    <label
                      htmlFor="admin-new-passcode"
                      className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
                    >
                      CLAVE DE ACCESO
                    </label>
                    <input
                      id="admin-new-passcode"
                      type="password"
                      value={newRole === 'ADMINISTRADOR' ? '' : newPasscode}
                      disabled={newRole === 'ADMINISTRADOR'}
                      maxLength={APP_USER_LIMITS.passcode.max}
                      onChange={(e) => setNewPasscode(e.target.value)}
                      placeholder={
                        newRole === 'ADMINISTRADOR'
                          ? 'NO REQUIERE CLAVE'
                          : 'MÍN. 4 CARACTERES'
                      }
                      className="input-relief normal-case w-full px-2.5 py-1.5 text-xs font-bold text-[#0F172A] placeholder:uppercase disabled:opacity-55 focus:outline-none"
                    />
                  </div>

                  <div className="lg:col-span-3">
                    <label
                      htmlFor="admin-new-role"
                      className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
                    >
                      ROL DEL SISTEMA
                    </label>
                    <select
                      id="admin-new-role"
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as AppUserRole)}
                      className="input-relief w-full px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0F172A] focus:outline-none"
                    >
                      <option value="USUARIO">USUARIO</option>
                      <option value="ADMINISTRADOR">ADMINISTRADOR</option>
                    </select>
                  </div>

                  <div className="lg:col-span-3">
                    <label
                      htmlFor="admin-new-section"
                      className="block text-[11px] font-extrabold uppercase text-[#0369A1] mb-1"
                    >
                      SECCIÓN VINCULADA
                    </label>
                    <select
                      id="admin-new-section"
                      value={newRole === 'ADMINISTRADOR' ? '' : newSection}
                      disabled={newRole === 'ADMINISTRADOR'}
                      onChange={(e) => setNewSection(e.target.value)}
                      className="input-relief w-full px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0F172A] disabled:opacity-55 focus:outline-none"
                    >
                      <option value="">SIN VINCULACIÓN</option>
                      {appConfig.seccionesPlanaMayor.map((sec) => (
                        <option key={sec} value={sec}>
                          {sec}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSavingUser}
                    className="btn-relief-lime text-relief-dark inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold uppercase tracking-wider cursor-pointer active:translate-y-0.5 disabled:opacity-60"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    {isSavingUser ? 'GUARDANDO...' : 'AGREGAR USUARIO'}
                  </button>
                </div>
              </form>

              <div className="matrix-frame-relief overflow-x-auto">
                <table className="w-full border-collapse text-xs uppercase">
                  <thead>
                    <tr>
                      <th className="matrix-th-relief px-3 py-2.5 text-left font-display font-extrabold">
                        IDENTIFICADOR
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-center font-display font-extrabold">
                        ROL
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-center font-display font-extrabold">
                        SECCIÓN VINCULADA
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-center font-display font-extrabold">
                        ACCIONES
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => {
                      const isSelf = user.id === currentUser.id;
                      const isConfirming = confirmDeleteUserId === user.id;

                      return (
                        <tr key={user.id} className="bg-white hover:bg-[#E0F7FA]">
                          <td className="matrix-td-relief px-3 py-2 font-extrabold text-[#0F172A]">
                            {user.username}{' '}
                            {isSelf && (
                              <span className="ml-1 text-[10px] text-[#0369A1]">
                                (SESIÓN ACTUAL)
                              </span>
                            )}
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-center font-extrabold">
                            <span
                              className={
                                user.role === 'ADMINISTRADOR'
                                  ? 'text-[#0369A1]'
                                  : 'text-[#15803D]'
                              }
                            >
                              {user.role}
                            </span>
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-center font-bold text-[#334155]">
                            {user.seccionAsignada || 'SIN VINCULACIÓN'}
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-center whitespace-nowrap">
                            {isSelf ? (
                              <button
                                type="button"
                                onClick={() => {
                                  selfUsernameInputRef.current?.scrollIntoView({
                                    behavior: 'smooth',
                                    block: 'center',
                                  });
                                  selfUsernameInputRef.current?.focus();
                                }}
                                className="btn-relief-slate inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" aria-hidden="true" />
                                EDITAR MIS DATOS
                              </button>
                            ) : isConfirming ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteUser(user)}
                                  className="px-2.5 py-1 bg-[#E11D48] text-white text-[11px] font-extrabold uppercase cursor-pointer"
                                >
                                  CONFIRMAR
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(null)}
                                  className="btn-relief-slate px-2 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                                >
                                  CANCELAR
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(user.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] text-[11px] font-extrabold uppercase cursor-pointer hover:bg-[#FFB3CA]"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                ELIMINAR
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: SECCIONES DE LA PLANA MAYOR Y DESTINATARIOS */}
          {activeTab === 'SECCIONES' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Secciones de la Plana Mayor */}
              <div className="panel-relief p-4 space-y-3">
                <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#0369A1] text-relief-neon-cyan">
                  SECCIONES DE LA PLANA MAYOR
                </h3>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newSectionName}
                    maxLength={APP_CONFIG_LIMITS.seccionMaxLen}
                    onChange={(e) => setNewSectionName(e.target.value.toUpperCase())}
                    placeholder="NUEVA SECCIÓN (EJ. G-5)"
                    className="input-relief flex-1 px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0F172A] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isSavingConfig || !newSectionName.trim()}
                    onClick={handleAddSection}
                    className="btn-relief-cyan text-relief-dark inline-flex items-center gap-1 px-3 py-1.5 text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    AGREGAR
                  </button>
                </div>

                <div className="divide-y divide-[#CBD5E1] border border-[#CBD5E1] bg-white">
                  {appConfig.seccionesPlanaMayor.map((sec, idx) => (
                    <div
                      key={`${sec}-${idx}`}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      {editingSectionIdx === idx ? (
                        <div className="flex-1 flex items-center gap-2">
                          <input
                            type="text"
                            value={editingSectionValue}
                            maxLength={APP_CONFIG_LIMITS.seccionMaxLen}
                            onChange={(e) =>
                              setEditingSectionValue(e.target.value.toUpperCase())
                            }
                            className="input-relief flex-1 px-2 py-1 text-xs font-extrabold uppercase text-[#0F172A]"
                          />
                          <button
                            type="button"
                            disabled={isSavingConfig}
                            onClick={() => handleSaveEditedSection(idx)}
                            className="btn-relief-lime px-2.5 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSectionIdx(null);
                              setEditingSectionValue('');
                            }}
                            className="btn-relief-slate px-2 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="text-xs font-extrabold text-[#0E7490]">
                            {sec}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSectionIdx(idx);
                                setEditingSectionValue(sec);
                              }}
                              aria-label={`EDITAR SECCIÓN ${sec}`}
                              className="btn-relief-slate p-1.5 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={isSavingConfig}
                              onClick={() => handleDeleteSection(idx)}
                              aria-label={`ELIMINAR SECCIÓN ${sec}`}
                              className="p-1.5 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] hover:bg-[#FFB3CA] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Destinatarios / Responsables */}
              <div className="panel-relief p-4 space-y-3">
                <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#15803D] text-relief-neon-lime">
                  DESTINATARIOS / RESPONSABLES DE PLANA MAYOR
                </h3>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newDestinatarioName}
                    maxLength={APP_CONFIG_LIMITS.destinatarioMaxLen}
                    onChange={(e) =>
                      setNewDestinatarioName(e.target.value.toUpperCase())
                    }
                    placeholder="EJ. CAP. CUEVAS"
                    className="input-relief flex-1 px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0F172A] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isSavingConfig || !newDestinatarioName.trim()}
                    onClick={handleAddDestinatario}
                    className="btn-relief-lime text-relief-dark inline-flex items-center gap-1 px-3 py-1.5 text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    AGREGAR
                  </button>
                </div>

                <div className="divide-y divide-[#CBD5E1] border border-[#CBD5E1] bg-white">
                  {appConfig.destinatarios.length === 0 ? (
                    <p className="px-3 py-4 text-center text-[11px] font-bold text-[#64748B]">
                      NO HAY DESTINATARIOS PRECONFIGURADOS. AGREGUE UNO ARRIBA.
                    </p>
                  ) : (
                    appConfig.destinatarios.map((dest, idx) => (
                      <div
                        key={`${dest}-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2"
                      >
                        {editingDestIdx === idx ? (
                          <div className="flex-1 flex items-center gap-2">
                            <input
                              type="text"
                              value={editingDestValue}
                              maxLength={APP_CONFIG_LIMITS.destinatarioMaxLen}
                              onChange={(e) =>
                                setEditingDestValue(e.target.value.toUpperCase())
                              }
                              className="input-relief flex-1 px-2 py-1 text-xs font-extrabold uppercase text-[#0F172A]"
                            />
                            <button
                              type="button"
                              disabled={isSavingConfig}
                              onClick={() => handleSaveEditedDestinatario(idx)}
                              className="btn-relief-lime px-2.5 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDestIdx(null);
                                setEditingDestValue('');
                              }}
                              className="btn-relief-slate px-2 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="text-xs font-extrabold text-[#14532D]">
                              {dest}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDestIdx(idx);
                                  setEditingDestValue(dest);
                                }}
                                aria-label={`EDITAR DESTINATARIO ${dest}`}
                                className="btn-relief-slate p-1.5 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                disabled={isSavingConfig}
                                onClick={() => handleDeleteDestinatario(idx)}
                                aria-label={`ELIMINAR DESTINATARIO ${dest}`}
                                className="p-1.5 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] hover:bg-[#FFB3CA] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: ENCABEZADO INSTITUCIONAL */}
          {activeTab === 'ENCABEZADO' && (
            <form onSubmit={handleSaveHeader} className="panel-relief p-4 space-y-3">
              <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#0369A1] text-relief-neon-cyan">
                ENCABEZADO INSTITUCIONAL DE LA UNIDAD / GRAN UNIDAD
              </h3>

              <div>
                <label
                  htmlFor="admin-institutional-header"
                  className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1.5"
                >
                  TEXTO DEL ENCABEZADO INSTITUCIONAL
                </label>
                <input
                  id="admin-institutional-header"
                  type="text"
                  value={headerDraft}
                  maxLength={APP_CONFIG_LIMITS.encabezadoInstitucional.max}
                  onChange={(e) => setHeaderDraft(e.target.value.toUpperCase())}
                  placeholder="EJ. PRIMERA DIVISIÓN DE EJÉRCITO — REGIMIENTO DE INFANTERÍA"
                  className="input-relief w-full px-3 py-2 text-sm font-extrabold uppercase text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSavingConfig}
                  className="btn-relief-cyan text-relief-dark px-5 py-2 text-xs font-extrabold uppercase tracking-wider cursor-pointer active:translate-y-0.5 disabled:opacity-55"
                >
                  {isSavingConfig ? 'GUARDANDO...' : 'GUARDAR ENCABEZADO'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 4: GESTIÓN / LIMPIEZA DE REGISTROS */}
          {activeTab === 'REGISTROS' && (
            <div className="space-y-4">
              <div className="panel-relief p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#881337]">
                    LIMPIEZA DE REGISTROS DE LA MATRIZ
                  </h3>
                  <p className="mt-1 text-xs font-bold text-[#334155]">
                    TOTAL DE REGISTROS ALMACENADOS EN FIRESTORE: {records.length}
                  </p>
                </div>

                {records.length > 0 && !confirmClearAll && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="px-4 py-2 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] text-xs font-extrabold uppercase tracking-wider hover:bg-[#FFB3CA] cursor-pointer shrink-0"
                  >
                    LIMPIAR TODOS LOS REGISTROS
                  </button>
                )}

                {confirmClearAll && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold text-[#9F1239]">
                      ¿ELIMINAR DEFINITIVAMENTE LOS {records.length} REGISTROS?
                    </span>
                    <button
                      type="button"
                      disabled={isClearingRecords}
                      onClick={() => void handleClearAllRecords()}
                      className="px-3.5 py-2 bg-[#E11D48] text-white text-xs font-extrabold uppercase cursor-pointer disabled:opacity-60"
                    >
                      {isClearingRecords ? 'ELIMINANDO...' : 'SÍ, ELIMINAR TODO'}
                    </button>
                    <button
                      type="button"
                      disabled={isClearingRecords}
                      onClick={() => setConfirmClearAll(false)}
                      className="btn-relief-slate px-3.5 py-2 text-xs font-extrabold uppercase cursor-pointer"
                    >
                      CANCELAR
                    </button>
                  </div>
                )}
              </div>

              <div className="matrix-frame-relief overflow-x-auto">
                <table className="w-full border-collapse text-xs uppercase">
                  <thead>
                    <tr>
                      <th className="matrix-th-relief px-3 py-2 text-center font-display font-extrabold">
                        N° REGISTRO
                      </th>
                      <th className="matrix-th-relief px-3 py-2 text-center font-display font-extrabold">
                        TIPO DOC.
                      </th>
                      <th className="matrix-th-relief px-3 py-2 text-center font-display font-extrabold">
                        SECCIÓN RESP.
                      </th>
                      <th className="matrix-th-relief px-3 py-2 text-left font-display font-extrabold">
                        SÍNTESIS
                      </th>
                      <th className="matrix-th-relief px-3 py-2 text-center font-display font-extrabold">
                        ELIMINAR
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="matrix-td-relief bg-white px-4 py-6 text-center font-bold text-[#64748B]"
                        >
                          NO EXISTEN REGISTROS EN LA MATRIZ.
                        </td>
                      </tr>
                    ) : (
                      records.map((row) => {
                        const isConfirming = confirmDeleteRecordId === row.id;
                        return (
                          <tr key={row.id} className="bg-white hover:bg-[#E0F7FA]">
                            <td className="matrix-td-relief px-3 py-2 text-center font-mono font-extrabold text-[#0369A1] whitespace-nowrap">
                              {row.nroRegistro}
                            </td>
                            <td className="matrix-td-relief px-3 py-2 text-center font-bold whitespace-nowrap">
                              {row.tipoDoc}
                            </td>
                            <td className="matrix-td-relief px-3 py-2 text-center font-extrabold text-[#0E7490] whitespace-nowrap">
                              {row.seccionResp}
                            </td>
                            <td className="matrix-td-relief px-3 py-2 text-left font-semibold max-w-md truncate">
                              {row.sintesis}
                            </td>
                            <td className="matrix-td-relief px-3 py-2 text-center whitespace-nowrap">
                              {isConfirming ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSingleRecord(row)}
                                    className="px-2.5 py-1 bg-[#E11D48] text-white text-[11px] font-extrabold uppercase cursor-pointer"
                                  >
                                    CONFIRMAR
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteRecordId(null)}
                                    className="btn-relief-slate px-2 py-1 text-[11px] font-extrabold uppercase cursor-pointer"
                                  >
                                    CANCELAR
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteRecordId(row.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] text-[11px] font-extrabold uppercase cursor-pointer hover:bg-[#FFB3CA]"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  ELIMINAR
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {/* TAB: HISTORIAL DE CAMBIOS DE USUARIOS */}
          {activeTab === 'HISTORIAL' && (
            <div className="space-y-4">
              <div className="panel-relief p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#0369A1] text-relief-neon-cyan">
                    BITÁCORA EN TIEMPO REAL DE CAMBIOS DE USUARIOS
                  </h3>
                  <p className="mt-1 text-xs font-bold text-[#334155]">
                    REGISTRA AUTOMÁTICAMENTE CAMBIOS DE ESTADO DE CUMPLIMIENTO Y CONTRASEÑAS ({filteredActivityLogs.length} VISIBLES).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="FILTRAR HISTORIAL POR ROL"
                    value={historyRoleFilter}
                    onChange={(e) =>
                      setHistoryRoleFilter(e.target.value as 'TODOS' | 'USUARIO')
                    }
                    className="input-relief px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0F172A] focus:outline-none"
                  >
                    <option value="TODOS">TODOS LOS ROLES</option>
                    <option value="USUARIO">SOLO USUARIOS</option>
                  </select>

                  <select
                    aria-label="FILTRAR HISTORIAL POR USUARIO"
                    value={historyUserFilter}
                    onChange={(e) => setHistoryUserFilter(e.target.value)}
                    className="input-relief px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0F172A] focus:outline-none"
                  >
                    <option value="TODOS">TODOS LOS USUARIOS</option>
                    {uniqueLogActors.map((actor) => (
                      <option key={actor} value={actor}>
                        {actor}
                      </option>
                    ))}
                  </select>

                  {activityLogs.length > 0 && !confirmClearHistory && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearHistory(true)}
                      className="px-3 py-1.5 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] text-xs font-extrabold uppercase hover:bg-[#FFB3CA] cursor-pointer"
                    >
                      LIMPIAR HISTORIAL
                    </button>
                  )}

                  {confirmClearHistory && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isClearingHistory}
                        onClick={() => void handleClearActivityLogs()}
                        className="px-3 py-1.5 bg-[#E11D48] text-white text-xs font-extrabold uppercase cursor-pointer disabled:opacity-60"
                      >
                        {isClearingHistory ? 'LIMPIANDO...' : 'CONFIRMAR LIMPIEZA'}
                      </button>
                      <button
                        type="button"
                        disabled={isClearingHistory}
                        onClick={() => setConfirmClearHistory(false)}
                        className="btn-relief-slate px-2.5 py-1.5 text-xs font-extrabold uppercase cursor-pointer"
                      >
                        CANCELAR
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="matrix-frame-relief overflow-x-auto">
                <table className="w-full border-collapse text-xs uppercase">
                  <thead>
                    <tr>
                      <th className="matrix-th-relief px-3 py-2.5 text-center font-display font-extrabold whitespace-nowrap">
                        FECHA / HORA
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-left font-display font-extrabold whitespace-nowrap">
                        USUARIO
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-center font-display font-extrabold whitespace-nowrap">
                        ROL
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-center font-display font-extrabold whitespace-nowrap">
                        ACCIÓN
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-left font-display font-extrabold whitespace-nowrap">
                        REFERENCIA
                      </th>
                      <th className="matrix-th-relief px-3 py-2.5 text-left font-display font-extrabold">
                        DETALLE DEL CAMBIO
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredActivityLogs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="matrix-td-relief bg-white px-4 py-8 text-center font-bold text-[#64748B]"
                        >
                          NO SE REGISTRAN CAMBIOS DE USUARIOS PARA LOS FILTROS SELECCIONADOS.
                        </td>
                      </tr>
                    ) : (
                      filteredActivityLogs.map((log) => (
                        <tr key={log.id} className="bg-white hover:bg-[#E0F7FA]">
                          <td className="matrix-td-relief px-3 py-2 text-center font-mono font-bold tabular-nums text-[#334155] whitespace-nowrap">
                            {formatLogTimestamp(log.createdAtMs)}
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-left font-extrabold text-[#0F172A] whitespace-nowrap">
                            {log.actorUsername}
                            {log.actorSeccion && (
                              <span className="ml-1.5 text-[10px] font-bold text-[#0E7490]">
                                ({log.actorSeccion})
                              </span>
                            )}
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-center font-extrabold whitespace-nowrap">
                            <span
                              className={
                                log.actorRole === 'ADMINISTRADOR'
                                  ? 'text-[#0369A1]'
                                  : 'text-[#15803D]'
                              }
                            >
                              {log.actorRole}
                            </span>
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-center font-extrabold whitespace-nowrap">
                            <span
                              className={
                                log.actionType === 'CAMBIO_CONTRASENA'
                                  ? 'text-[#B45309]'
                                  : 'text-[#0369A1]'
                              }
                            >
                              {log.actionType === 'CAMBIO_CONTRASENA'
                                ? 'CAMBIO DE CONTRASEÑA'
                                : 'CAMBIO DE CUMPLIMIENTO'}
                            </span>
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-left font-mono font-bold text-[#0E7490] whitespace-nowrap">
                            {log.targetRef}
                          </td>
                          <td className="matrix-td-relief px-3 py-2 text-left font-bold text-[#0F172A]">
                            {log.detail}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
