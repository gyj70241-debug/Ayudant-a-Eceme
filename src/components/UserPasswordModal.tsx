import { useState, type FormEvent } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { Check, KeyRound, X } from 'lucide-react';
import { recordUserActivity } from '../lib/activityLog';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { hashPasscode, verifyPasscode } from '../lib/passcode';
import { APP_USER_LIMITS, type AppUserRecord } from '../types/requerimiento';

interface UserPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: AppUserRecord;
  onPasswordUpdated: (updatedUser: AppUserRecord) => void;
}

export function UserPasswordModal({
  isOpen,
  onClose,
  currentUser,
  onPasswordUpdated,
}: UserPasswordModalProps) {
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [fatalError, setFatalError] = useState<Error | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  if (!isOpen) {
    return null;
  }

  const handleClose = () => {
    setCurrentPasscode('');
    setNewPasscode('');
    setConfirmPasscode('');
    setFeedback(null);
    onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);

    const cleanCurrent = currentPasscode.trim();
    const cleanNew = newPasscode.trim();
    const cleanConfirm = confirmPasscode.trim();

    if (!cleanCurrent) {
      setFeedback({ type: 'err', text: 'INGRESE SU CONTRASEÑA ACTUAL.' });
      return;
    }

    if (
      cleanNew.length < APP_USER_LIMITS.passcode.min ||
      cleanNew.length > APP_USER_LIMITS.passcode.max
    ) {
      setFeedback({
        type: 'err',
        text: `LA NUEVA CONTRASEÑA DEBE TENER ENTRE ${APP_USER_LIMITS.passcode.min} Y ${APP_USER_LIMITS.passcode.max} CARACTERES.`,
      });
      return;
    }

    if (cleanNew === cleanCurrent) {
      setFeedback({
        type: 'err',
        text: 'LA NUEVA CONTRASEÑA DEBE SER DIFERENTE A LA ACTUAL.',
      });
      return;
    }

    if (cleanNew !== cleanConfirm) {
      setFeedback({
        type: 'err',
        text: 'LA NUEVA CONTRASEÑA Y SU CONFIRMACIÓN NO COINCIDEN.',
      });
      return;
    }

    setIsSaving(true);
    try {
      const currentMatches = await verifyPasscode(
        cleanCurrent,
        currentUser.passcodeHash,
      );
      if (!currentMatches) {
        setFeedback({
          type: 'err',
          text: 'LA CONTRASEÑA ACTUAL INGRESADA ES INCORRECTA.',
        });
        setIsSaving(false);
        return;
      }

      const nextHash = await hashPasscode(cleanNew);

      try {
        await updateDoc(doc(db, 'app_users', currentUser.id), {
          passcodeHash: nextHash,
        });
      } catch (error) {
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          `app_users/${currentUser.id}`,
        );
      }

      try {
        await recordUserActivity({
          actor: currentUser,
          actionType: 'CAMBIO_CONTRASENA',
          targetRef: `CUENTA: ${currentUser.username}`,
          detail: 'EL USUARIO ACTUALIZÓ SU CONTRASEÑA DE ACCESO AL SISTEMA.',
        });
      } catch (logError) {
        console.warn('No se pudo registrar el historial de cambio de contraseña:', logError);
      }

      onPasswordUpdated({
        ...currentUser,
        passcodeHash: nextHash,
      });

      setCurrentPasscode('');
      setNewPasscode('');
      setConfirmPasscode('');
      setFeedback({
        type: 'ok',
        text: 'SU CONTRASEÑA HA SIDO ACTUALIZADA CORRECTAMENTE.',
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
              : 'NO SE PUDO ACTUALIZAR LA CONTRASEÑA.',
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="CAMBIAR CONTRASEÑA DE USUARIO"
      className="no-print fixed inset-0 z-50 bg-[#0F172A]/65 backdrop-blur-[2px] flex items-center justify-center p-4 uppercase"
    >
      <div className="panel-relief w-full max-w-md overflow-hidden text-[#0F172A]">
        <div className="hero-relief-plate px-5 py-3.5 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-extrabold uppercase tracking-widest text-[#0B192C] text-relief-hero inline-flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#0369A1]" aria-hidden="true" />
            CAMBIAR CONTRASEÑA
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label="CERRAR VENTANA"
            className="btn-relief-slate p-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 bg-[#F7FAFF]">
          <div className="border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-extrabold text-[#0E7490] flex flex-wrap items-center justify-between gap-2">
            <span>USUARIO: {currentUser.username}</span>
            {currentUser.seccionAsignada && (
              <span>SECCIÓN: {currentUser.seccionAsignada}</span>
            )}
          </div>

          {feedback && (
            <div
              role="alert"
              className={`border px-3 py-2 text-xs font-extrabold uppercase tracking-wide ${
                feedback.type === 'ok'
                  ? 'status-cell-cumplio text-relief-neon-lime'
                  : 'status-cell-nocumplio text-relief-neon-red'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div>
            <label
              htmlFor="user-current-pass"
              className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
            >
              CONTRASEÑA ACTUAL
            </label>
            <input
              id="user-current-pass"
              type="password"
              autoComplete="current-password"
              value={currentPasscode}
              maxLength={APP_USER_LIMITS.passcode.max}
              onChange={(e) => {
                setFeedback(null);
                setCurrentPasscode(e.target.value);
              }}
              placeholder="INGRESE SU CONTRASEÑA ACTUAL"
              className="input-relief normal-case w-full px-3 py-2 text-xs font-bold text-[#0F172A] placeholder:uppercase focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="user-new-pass"
              className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
            >
              NUEVA CONTRASEÑA
            </label>
            <input
              id="user-new-pass"
              type="password"
              autoComplete="new-password"
              value={newPasscode}
              maxLength={APP_USER_LIMITS.passcode.max}
              onChange={(e) => {
                setFeedback(null);
                setNewPasscode(e.target.value);
              }}
              placeholder="MÍNIMO 4 CARACTERES"
              className="input-relief normal-case w-full px-3 py-2 text-xs font-bold text-[#0F172A] placeholder:uppercase focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="user-confirm-pass"
              className="block text-[11px] font-extrabold uppercase text-[#1E293B] mb-1"
            >
              CONFIRMAR NUEVA CONTRASEÑA
            </label>
            <input
              id="user-confirm-pass"
              type="password"
              autoComplete="new-password"
              value={confirmPasscode}
              maxLength={APP_USER_LIMITS.passcode.max}
              onChange={(e) => {
                setFeedback(null);
                setConfirmPasscode(e.target.value);
              }}
              placeholder="REPITA LA NUEVA CONTRASEÑA"
              className="input-relief normal-case w-full px-3 py-2 text-xs font-bold text-[#0F172A] placeholder:uppercase focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#CBD5E1]">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleClose}
              className="btn-relief-slate px-4 py-2 text-xs font-extrabold uppercase cursor-pointer"
            >
              CERRAR
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="btn-relief-cyan text-relief-dark inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold uppercase cursor-pointer disabled:opacity-60"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              {isSaving ? 'GUARDANDO...' : 'GUARDAR CONTRASEÑA'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
