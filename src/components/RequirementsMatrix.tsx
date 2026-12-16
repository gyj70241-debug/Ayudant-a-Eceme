import { useState, type FormEvent } from 'react';
import { deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { Pencil, Trash2, X } from 'lucide-react';
import { recordUserActivity } from '../lib/activityLog';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  COMPLIANCE_STATUS_OPTIONS,
  evaluateComplianceDeadline,
  formatCurrentMilitaryDate,
  isCircularDocument,
  REQUERIMIENTO_LIMITS,
  resolveComplianceState,
  type AppUserRecord,
  type ComplianceDeadlineInfo,
  type ComplianceStatus,
  type RequerimientoRecord,
} from '../types/requerimiento';

interface RequirementsMatrixProps {
  records: RequerimientoRecord[];
  isLoading: boolean;
  emptyMessage?: string;
  isPrintPreview?: boolean;
  sectionFilter?: string;
  isAdmin?: boolean;
  currentUser?: AppUserRecord;
  seccionesPlanaMayor?: string[];
  destinatariosList?: string[];
}

const COLUMNS = [
  { key: 'nroRegistro', label: 'N° REGISTRO' },
  { key: 'tipoDoc', label: 'TIPO DOC.' },
  { key: 'unidad', label: 'UNIDAD' },
  { key: 'seccion', label: 'SECCIÓN' },
  { key: 'nroDoc', label: 'N° DOC.' },
  { key: 'fecha', label: 'FECHA' },
  { key: 'sintesis', label: 'SÍNTESIS' },
  { key: 'seccionResp', label: 'SECCIÓN RESP.' },
  { key: 'destinatario', label: 'DESTINATARIO' },
  { key: 'fechaReq', label: 'FECHA REQ.' },
  { key: 'fechaCumpl', label: 'FECHA CUMPL. / ESTADO' },
] as const;

function getStatusCellStyle(
  deadline: ComplianceDeadlineInfo,
  isPrintPreview: boolean,
): string {
  if (isPrintPreview) {
    if (deadline.status === 'CUMPLIÓ') {
      return deadline.timing === 'FUERA_DE_PLAZO'
        ? 'bg-[#FFEDD5] text-[#9A3412] border-[#111827]'
        : 'bg-[#DCFCE7] text-[#166534] border-[#111827]';
    }
    if (deadline.status === 'NO CUMPLIÓ' || deadline.isOverduePending) {
      return 'bg-[#FEE2E2] text-[#991B1B] border-[#111827]';
    }
    return 'bg-[#FEF3C7] text-[#92400E] border-[#111827]';
  }

  if (deadline.status === 'CUMPLIÓ') {
    return deadline.timing === 'FUERA_DE_PLAZO'
      ? 'status-cell-cumplio-tarde text-relief-neon-amber'
      : 'status-cell-cumplio text-relief-neon-lime';
  }
  if (deadline.status === 'NO CUMPLIÓ') {
    return 'status-cell-nocumplio text-relief-neon-red';
  }
  if (deadline.isOverduePending) {
    return 'status-cell-vencido text-relief-neon-red';
  }
  return 'status-cell-pendiente text-relief-neon-amber';
}

interface EditDraft {
  id: string;
  nroRegistro: string;
  tipoDoc: string;
  unidad: string;
  seccion: string;
  nroDoc: string;
  fecha: string;
  sintesis: string;
  seccionResp: string;
  destinatario: string;
  fechaReq: string;
  estadoCumpl: ComplianceStatus;
  fechaCumpl: string;
}

export function RequirementsMatrix({
  records,
  isLoading,
  emptyMessage = 'NO EXISTEN REQUERIMIENTOS REGISTRADOS EN LA MATRIZ.',
  isPrintPreview = false,
  sectionFilter = 'TODAS',
  isAdmin = false,
  currentUser,
  seccionesPlanaMayor = [],
  destinatariosList = [],
}: RequirementsMatrixProps) {
  const [updatingIds, setUpdatingIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingRow, setEditingRow] = useState<EditDraft | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  const isSpecificSectionView = sectionFilter !== 'TODAS';
  const showAdminActions = isAdmin && !isPrintPreview;
  const totalColumnCount = showAdminActions ? 12 : 11;

  const handleStatusChange = async (
    row: RequerimientoRecord,
    nextStatus: ComplianceStatus,
  ) => {
    const previousStatus = resolveComplianceState(row);
    if (previousStatus === nextStatus) return;

    const nextFechaCumpl =
      nextStatus === 'CUMPLIÓ' ? formatCurrentMilitaryDate() : '';
    const docPath = `requerimientos/${row.id}`;

    setUpdatingIds((prev) => ({ ...prev, [row.id]: true }));

    try {
      await updateDoc(doc(db, 'requerimientos', row.id), {
        estadoCumpl: nextStatus,
        fechaCumpl: nextFechaCumpl,
      });

      if (currentUser) {
        try {
          await recordUserActivity({
            actor: currentUser,
            actionType: 'CAMBIO_ESTADO',
            targetRef: `REG. ${row.nroRegistro} (${row.seccionResp})`,
            detail: `ESTADO: ${previousStatus} → ${nextStatus}${
              nextFechaCumpl ? ` (${nextFechaCumpl})` : ''
            } · ${row.tipoDoc} ${row.nroDoc}`,
          });
        } catch (logError) {
          console.warn('No se pudo registrar el historial de actividad:', logError);
        }
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      } catch (wrappedError) {
        setFatalError(
          wrappedError instanceof Error
            ? wrappedError
            : new Error('NO SE PUDO ACTUALIZAR EL ESTADO DE CUMPLIMIENTO EN FIRESTORE.'),
        );
      }
    } finally {
      setUpdatingIds((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const handleDeleteRow = async (row: RequerimientoRecord) => {
    const docPath = `requerimientos/${row.id}`;
    setUpdatingIds((prev) => ({ ...prev, [row.id]: true }));
    try {
      await deleteDoc(doc(db, 'requerimientos', row.id));
      setConfirmDeleteId(null);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, docPath);
      } catch (wrappedError) {
        setFatalError(
          wrappedError instanceof Error
            ? wrappedError
            : new Error('NO SE PUDO ELIMINAR EL REGISTRO EN FIRESTORE.'),
        );
      }
    } finally {
      setUpdatingIds((prev) => ({ ...prev, [row.id]: false }));
    }
  };

  const openEditModal = (row: RequerimientoRecord) => {
    const deadline = evaluateComplianceDeadline(row);
    setEditError(null);
    setEditingRow({
      id: row.id,
      nroRegistro: row.nroRegistro,
      tipoDoc: row.tipoDoc,
      unidad: row.unidad,
      seccion: row.seccion,
      nroDoc: row.nroDoc,
      fecha: row.fecha,
      sintesis: row.sintesis,
      seccionResp: row.seccionResp,
      destinatario: row.destinatario,
      fechaReq: row.fechaReq,
      estadoCumpl: deadline.status,
      fechaCumpl: deadline.complianceDate,
    });
  };

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingRow) return;
    setEditError(null);

    const clip = (val: string, max: number) => val.trim().toUpperCase().slice(0, max);

    const payload = {
      nroRegistro: clip(editingRow.nroRegistro, REQUERIMIENTO_LIMITS.nroRegistro.max),
      tipoDoc: clip(editingRow.tipoDoc, REQUERIMIENTO_LIMITS.tipoDoc.max),
      unidad: clip(editingRow.unidad, REQUERIMIENTO_LIMITS.unidad.max),
      seccion: clip(editingRow.seccion, REQUERIMIENTO_LIMITS.seccion.max),
      nroDoc: clip(editingRow.nroDoc, REQUERIMIENTO_LIMITS.nroDoc.max),
      fecha: clip(editingRow.fecha, REQUERIMIENTO_LIMITS.fecha.max),
      sintesis: clip(editingRow.sintesis, REQUERIMIENTO_LIMITS.sintesis.max),
      seccionResp: clip(editingRow.seccionResp, REQUERIMIENTO_LIMITS.seccionResp.max),
      destinatario: clip(editingRow.destinatario, REQUERIMIENTO_LIMITS.destinatario.max),
      fechaReq: clip(editingRow.fechaReq, REQUERIMIENTO_LIMITS.fechaReq.max),
      estadoCumpl: editingRow.estadoCumpl,
      fechaCumpl:
        editingRow.estadoCumpl === 'CUMPLIÓ'
          ? clip(
              editingRow.fechaCumpl || formatCurrentMilitaryDate(),
              REQUERIMIENTO_LIMITS.fechaCumpl.max,
            )
          : '',
    };

    if (
      !payload.nroRegistro ||
      !payload.tipoDoc ||
      !payload.unidad ||
      !payload.seccion ||
      !payload.nroDoc ||
      !payload.fecha ||
      !payload.sintesis ||
      !payload.seccionResp
    ) {
      setEditError('COMPLETE TODOS LOS CAMPOS OBLIGATORIOS ANTES DE GUARDAR.');
      return;
    }

    setIsSavingEdit(true);
    try {
      await updateDoc(doc(db, 'requerimientos', editingRow.id), payload);
      setEditingRow(null);
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          `requerimientos/${editingRow.id}`,
        );
      } catch (wrappedError) {
        setFatalError(
          wrappedError instanceof Error
            ? wrappedError
            : new Error('NO SE PUDO GUARDAR LA EDICIÓN EN FIRESTORE.'),
        );
      }
    } finally {
      setIsSavingEdit(false);
    }
  };

  return (
    <section
      aria-label="MATRIZ DE REQUERIMIENTOS PENDIENTES"
      className={isPrintPreview ? 'bg-white' : 'bg-transparent'}
    >
      <div
        className={`overflow-x-auto print:overflow-visible ${
          isPrintPreview
            ? 'border-2 border-[#111827] bg-white'
            : 'matrix-frame-relief print:border print:border-[#111827]'
        }`}
      >
        <table
          className={`w-full border-collapse text-xs uppercase ${
            isPrintPreview ? 'text-[#111827]' : 'text-[#0F172A] print:text-[#111827]'
          }`}
        >
          <thead>
            <tr className={isPrintPreview ? 'bg-[#E5E7EB]' : ''}>
              {COLUMNS.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`px-2.5 py-3 font-display text-[13px] font-extrabold uppercase tracking-wider align-middle ${
                    isPrintPreview
                      ? 'border border-[#111827] bg-[#E5E7EB] text-[#111827]'
                      : 'matrix-th-relief text-[#0B192C] text-relief-light print:bg-[#E5E7EB] print:text-[#111827]'
                  } ${
                    column.key === 'sintesis'
                      ? 'min-w-[280px] w-[30%] text-center'
                      : 'whitespace-nowrap text-center'
                  }`}
                >
                  {column.label}
                </th>
              ))}
              {showAdminActions && (
                <th
                  scope="col"
                  className="print:hidden matrix-th-relief px-2.5 py-3 font-display text-[13px] font-extrabold uppercase tracking-wider align-middle whitespace-nowrap text-center text-[#0B192C] text-relief-light"
                >
                  ACCIONES
                </th>
              )}
            </tr>
          </thead>

          <tbody>
            {isLoading ? (
              <tr>
                <td
                  colSpan={totalColumnCount}
                  className={`px-4 py-10 text-center text-xs font-extrabold uppercase tracking-widest ${
                    isPrintPreview
                      ? 'border border-[#111827] text-[#4B5563]'
                      : 'matrix-td-relief bg-white text-[#0369A1] text-relief-neon-cyan'
                  }`}
                >
                  CARGANDO MATRIZ EN TIEMPO REAL...
                </td>
              </tr>
            ) : records.length === 0 ? (
              <tr>
                <td
                  colSpan={totalColumnCount}
                  className={`px-4 py-10 text-center text-xs font-extrabold uppercase tracking-widest ${
                    isPrintPreview
                      ? 'border border-[#111827] text-[#4B5563]'
                      : 'matrix-td-relief bg-white text-[#92400E] text-relief-neon-amber'
                  }`}
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              records.map((row, rowIndex) => {
                const deadline = evaluateComplianceDeadline(row);
                const { status, complianceDate, timing, statusLabel, isOverduePending } =
                  deadline;
                const isUpdating = Boolean(updatingIds[row.id]);
                const statusCellStyle = getStatusCellStyle(deadline, isPrintPreview);
                const isEven = rowIndex % 2 === 0;
                const showCircularGeneralTag =
                  isSpecificSectionView && isCircularDocument(row.tipoDoc);
                const isConfirmingDelete = confirmDeleteId === row.id;

                return (
                  <tr
                    key={row.id}
                    className={
                      isPrintPreview
                        ? 'bg-white hover:bg-[#F9FAFB] transition-colors'
                        : `${
                            isEven ? 'bg-[#FFFFFF]' : 'bg-[#F1F6FD]'
                          } hover:bg-[#E0F7FA] transition-colors print:bg-white`
                    }
                  >
                    <td
                      className={`px-2.5 py-2.5 text-center font-mono font-extrabold tabular-nums whitespace-nowrap align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#0369A1] text-relief-neon-cyan print:text-[#111827]'
                      }`}
                    >
                      {row.nroRegistro}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-bold uppercase whitespace-nowrap align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#0F172A] text-relief-light print:text-[#111827]'
                      }`}
                    >
                      <div className="flex flex-col items-center justify-center gap-1">
                        <span>{row.tipoDoc}</span>
                        {showCircularGeneralTag && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider border ${
                              isPrintPreview
                                ? 'border-[#111827] bg-[#E5E7EB] text-[#111827]'
                                : 'border-[#00B4D8] bg-[#B8F8FF] text-[#0C4A6E] text-relief-light print:border-[#111827] print:bg-[#E5E7EB] print:text-[#111827]'
                            }`}
                          >
                            CIRCULAR GENERAL
                          </span>
                        )}
                      </div>
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-bold uppercase align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#0F172A] text-relief-light print:text-[#111827]'
                      }`}
                    >
                      {row.unidad}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-bold uppercase align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#1E293B] text-relief-light print:text-[#111827]'
                      }`}
                    >
                      {row.seccion}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-mono font-bold tabular-nums whitespace-nowrap align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#B45309] text-relief-neon-amber print:text-[#111827]'
                      }`}
                    >
                      {row.nroDoc}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-mono font-semibold tabular-nums whitespace-nowrap align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#1E293B] text-relief-light print:text-[#111827]'
                      }`}
                    >
                      {row.fecha}
                    </td>

                    <td
                      className={`px-3 py-2.5 text-left font-semibold uppercase leading-relaxed align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief text-[#0F172A] text-relief-light print:text-[#111827]'
                      }`}
                    >
                      {row.sintesis}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-extrabold uppercase whitespace-nowrap align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief bg-[#D4FCFF] text-[#0E7490] text-relief-neon-cyan print:bg-transparent print:text-[#111827]'
                      }`}
                    >
                      {row.seccionResp}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-extrabold uppercase whitespace-nowrap align-middle ${
                        isPrintPreview
                          ? 'border border-[#111827] text-[#111827]'
                          : 'matrix-td-relief bg-[#DBFFD6] text-[#14532D] text-relief-neon-lime print:bg-transparent print:text-[#111827]'
                      }`}
                    >
                      {row.destinatario || '—'}
                    </td>

                    <td
                      className={`px-2.5 py-2.5 text-center font-mono font-bold tabular-nums whitespace-nowrap align-middle ${
                        isOverduePending
                          ? isPrintPreview
                            ? 'border border-[#111827] bg-[#FEE2E2] text-[#991B1B]'
                            : 'border status-cell-vencido text-relief-neon-red print:bg-[#FEE2E2] print:text-[#991B1B]'
                          : isPrintPreview
                            ? 'border border-[#111827] text-[#111827]'
                            : 'matrix-td-relief bg-[#FFFBEB] text-[#92400E] text-relief-neon-amber print:bg-transparent print:text-[#111827]'
                      }`}
                    >
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <span>{row.fechaReq || '—'}</span>
                        {isOverduePending && (
                          <span className="text-[10px] font-sans font-extrabold uppercase tracking-wider">
                            PLAZO VENCIDO
                          </span>
                        )}
                      </div>
                    </td>

                    <td
                      className={`border px-2.5 py-2.5 text-center align-middle whitespace-nowrap ${statusCellStyle}`}
                    >
                      <div className="flex flex-col items-center justify-center gap-1.5">
                        <select
                          aria-label={`ESTADO DE CUMPLIMIENTO PARA REGISTRO ${row.nroRegistro}`}
                          value={status}
                          disabled={isUpdating}
                          onChange={(e) =>
                            void handleStatusChange(
                              row,
                              e.target.value as ComplianceStatus,
                            )
                          }
                          className={`w-full min-w-[138px] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-center cursor-pointer focus:outline-none disabled:opacity-60 print:border-none print:bg-transparent print:appearance-none ${
                            isPrintPreview
                              ? 'bg-white/85 border border-[#1F2937]/40 text-inherit'
                              : 'bg-white/85 border border-current/45 text-current shadow-sm focus:ring-2 focus:ring-current'
                          }`}
                        >
                          {COMPLIANCE_STATUS_OPTIONS.map((option) => (
                            <option
                              key={option}
                              value={option}
                              className="bg-white text-[#0F172A] font-bold uppercase"
                            >
                              {option}
                            </option>
                          ))}
                        </select>

                        {status === 'CUMPLIÓ' && (
                          <div className="flex flex-col items-center leading-tight gap-0.5">
                            {(timing === 'EN_PLAZO' || timing === 'FUERA_DE_PLAZO') && (
                              <span className="text-[10px] font-extrabold uppercase tracking-wider">
                                {statusLabel}
                              </span>
                            )}
                            {complianceDate && (
                              <span className="text-[11px] font-mono font-extrabold tabular-nums tracking-wider">
                                {complianceDate}
                              </span>
                            )}
                          </div>
                        )}

                        {isOverduePending && (
                          <span className="text-[10px] font-extrabold uppercase tracking-wider">
                            PLAZO VENCIDO
                          </span>
                        )}
                      </div>
                    </td>

                    {showAdminActions && (
                      <td className="print:hidden matrix-td-relief px-2 py-2 text-center align-middle whitespace-nowrap">
                        {isConfirmingDelete ? (
                          <div className="flex flex-col items-center gap-1">
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => void handleDeleteRow(row)}
                              className="w-full px-2 py-1 bg-[#E11D48] text-white text-[10px] font-extrabold uppercase cursor-pointer"
                            >
                              CONFIRMAR
                            </button>
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => setConfirmDeleteId(null)}
                              className="w-full btn-relief-slate px-2 py-1 text-[10px] font-extrabold uppercase cursor-pointer"
                            >
                              CANCELAR
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              aria-label={`EDITAR REGISTRO ${row.nroRegistro}`}
                              className="btn-relief-slate p-1.5 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(row.id)}
                              aria-label={`ELIMINAR REGISTRO ${row.nroRegistro}`}
                              className="p-1.5 border border-[#E11D48] bg-[#FFE0EA] text-[#881337] hover:bg-[#FFB3CA] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal de Edición para Administrador */}
      {isAdmin && editingRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="EDITAR REGISTRO DE LA MATRIZ"
          className="no-print fixed inset-0 z-50 bg-[#0F172A]/65 backdrop-blur-[2px] flex items-center justify-center p-4 uppercase"
        >
          <form
            onSubmit={handleSaveEdit}
            className="panel-relief w-full max-w-3xl max-h-[90vh] overflow-y-auto p-5 space-y-4 text-[#0F172A]"
          >
            <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-3">
              <h3 className="font-display text-base font-extrabold uppercase tracking-widest text-[#0369A1] text-relief-neon-cyan">
                EDITAR REGISTRO N° {editingRow.nroRegistro}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                aria-label="CERRAR EDICIÓN"
                className="btn-relief-slate p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <datalist id="matrix-edit-sections">
              {seccionesPlanaMayor.map((sec) => (
                <option key={sec} value={sec} />
              ))}
            </datalist>
            <datalist id="matrix-edit-destinatarios">
              {destinatariosList.map((dest) => (
                <option key={dest} value={dest} />
              ))}
            </datalist>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  N° REGISTRO
                </label>
                <input
                  type="text"
                  value={editingRow.nroRegistro}
                  maxLength={REQUERIMIENTO_LIMITS.nroRegistro.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      nroRegistro: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase text-[#0369A1]"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  TIPO DOC.
                </label>
                <input
                  type="text"
                  value={editingRow.tipoDoc}
                  maxLength={REQUERIMIENTO_LIMITS.tipoDoc.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      tipoDoc: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  UNIDAD
                </label>
                <input
                  type="text"
                  value={editingRow.unidad}
                  maxLength={REQUERIMIENTO_LIMITS.unidad.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      unidad: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  SECCIÓN
                </label>
                <input
                  type="text"
                  value={editingRow.seccion}
                  maxLength={REQUERIMIENTO_LIMITS.seccion.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      seccion: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase"
                />
              </div>

              <div className="lg:col-span-4">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  N° DOC.
                </label>
                <input
                  type="text"
                  value={editingRow.nroDoc}
                  maxLength={REQUERIMIENTO_LIMITS.nroDoc.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      nroDoc: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase"
                />
              </div>

              <div className="lg:col-span-4">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  FECHA
                </label>
                <input
                  type="text"
                  value={editingRow.fecha}
                  maxLength={REQUERIMIENTO_LIMITS.fecha.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      fecha: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase"
                />
              </div>

              <div className="lg:col-span-4">
                <label className="block text-[11px] font-extrabold text-[#92400E] mb-1">
                  FECHA REQ.
                </label>
                <input
                  type="text"
                  value={editingRow.fechaReq}
                  maxLength={REQUERIMIENTO_LIMITS.fechaReq.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      fechaReq: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-12">
                <label className="block text-[11px] font-extrabold text-[#1E293B] mb-1">
                  SÍNTESIS
                </label>
                <textarea
                  rows={3}
                  value={editingRow.sintesis}
                  maxLength={REQUERIMIENTO_LIMITS.sintesis.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      sintesis: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase"
                />
              </div>

              <div className="lg:col-span-6">
                <label className="block text-[11px] font-extrabold text-[#0369A1] mb-1">
                  SECCIÓN RESP.
                </label>
                <input
                  type="text"
                  list="matrix-edit-sections"
                  value={editingRow.seccionResp}
                  maxLength={REQUERIMIENTO_LIMITS.seccionResp.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      seccionResp: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0E7490]"
                />
              </div>

              <div className="lg:col-span-6">
                <label className="block text-[11px] font-extrabold text-[#15803D] mb-1">
                  DESTINATARIO
                </label>
                <input
                  type="text"
                  list="matrix-edit-destinatarios"
                  value={editingRow.destinatario}
                  maxLength={REQUERIMIENTO_LIMITS.destinatario.max}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      destinatario: e.target.value.toUpperCase(),
                    })
                  }
                  className="input-relief w-full px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#14532D]"
                />
              </div>
            </div>

            {editError && (
              <div
                role="alert"
                className="status-cell-nocumplio border px-3 py-2 text-xs font-extrabold uppercase"
              >
                {editError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#CBD5E1]">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingRow(null)}
                className="btn-relief-slate px-4 py-2 text-xs font-extrabold uppercase cursor-pointer"
              >
                CANCELAR
              </button>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="btn-relief-cyan text-relief-dark px-5 py-2 text-xs font-extrabold uppercase cursor-pointer disabled:opacity-60"
              >
                {isSavingEdit ? 'GUARDANDO...' : 'GUARDAR CAMBIOS'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
