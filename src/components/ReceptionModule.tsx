import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { FileText, Trash2, Upload, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  buildSequentialCorrelative,
  computeNextCorrelative,
  createEmptyRequerimientoForm,
  formatCurrentMilitaryDate,
  PLANA_MAYOR_SUGGESTIONS,
  REQUERIMIENTO_LIMITS,
  sanitizeRequerimientoForm,
  type RequerimientoFormData,
  type RequerimientoRecord,
} from '../types/requerimiento';

interface ReceptionModuleProps {
  existingRecords: RequerimientoRecord[];
  seccionesPlanaMayor?: string[];
  destinatariosList?: string[];
}

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function isImageFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return (
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg') ||
    lowerName.endsWith('.png') ||
    lowerName.endsWith('.webp') ||
    file.type === 'image/jpeg' ||
    file.type === 'image/jpg' ||
    file.type === 'image/png' ||
    file.type === 'image/webp'
  );
}

function getFileExtensionLabel(file: File): string {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') return 'PDF';
  if (lowerName.endsWith('.docx')) return 'DOCX';
  if (lowerName.endsWith('.png') || file.type === 'image/png') return 'PNG';
  if (lowerName.endsWith('.webp') || file.type === 'image/webp') return 'WEBP';
  if (
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg') ||
    file.type === 'image/jpeg' ||
    file.type === 'image/jpg'
  ) {
    return 'JPG';
  }
  return 'ARCHIVO';
}

function getValidatedDocumentFile(file: File): { valid: boolean; error?: string } {
  const lowerName = file.name.toLowerCase();
  const isPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
  const isDocx =
    lowerName.endsWith('.docx') ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isLegacyDoc = lowerName.endsWith('.doc') || file.type === 'application/msword';
  const isImg = isImageFile(file);

  if (isLegacyDoc) {
    return {
      valid: false,
      error:
        'El formato Word antiguo (.doc) no es compatible. Guarda el documento como .docx o .pdf e inténtalo nuevamente.',
    };
  }

  if (!isPdf && !isDocx && !isImg) {
    return {
      valid: false,
      error:
        'Solo se permiten archivos PDF (.pdf), Word (.docx) o imágenes (.jpg, .png, .webp).',
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'El archivo seleccionado está vacío.',
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: 'El archivo supera el tamaño máximo permitido de 15 MB.',
    };
  }

  return { valid: true };
}

async function optimizeImageForUpload(file: File): Promise<File> {
  if (!isImageFile(file) || file.size <= 1.5 * 1024 * 1024) {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
    const targetHeight = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }

    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.85);
    });

    if (!blob || blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'documento';
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

export function ReceptionModule({
  existingRecords,
  seccionesPlanaMayor,
  destinatariosList = [],
}: ReceptionModuleProps) {
  const sectionOptions =
    seccionesPlanaMayor && seccionesPlanaMayor.length > 0
      ? seccionesPlanaMayor
      : [...PLANA_MAYOR_SUGGESTIONS];
  const [rawText, setRawText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedFile || !isImageFile(selectedFile)) {
      setImagePreviewUrl(null);
      return;
    }

    const objectUrl = URL.createObjectURL(selectedFile);
    setImagePreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [selectedFile]);

  const nextCorrelative = computeNextCorrelative(existingRecords);

  const [draftItems, setDraftItems] = useState<RequerimientoFormData[]>(() => [
    createEmptyRequerimientoForm(computeNextCorrelative(existingRecords)),
  ]);
  const [hasManualRegistro, setHasManualRegistro] = useState(false);
  const [isClassifying, setIsClassifying] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  useEffect(() => {
    if (hasManualRegistro) return;
    setDraftItems((prev) =>
      prev.map((item, idx) => ({
        ...item,
        nroRegistro: buildSequentialCorrelative(nextCorrelative, idx),
      })),
    );
  }, [nextCorrelative, hasManualRegistro]);

  if (fatalError) {
    throw fatalError;
  }

  const handleFieldChange = (
    index: number,
    field: keyof RequerimientoFormData,
    value: string,
  ) => {
    setErrorMessage(null);
    if (field === 'nroRegistro') {
      setHasManualRegistro(true);
    }
    setDraftItems((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, [field]: value.toUpperCase() } : item,
      ),
    );
  };

  const handleRemoveDraftItem = (index: number) => {
    setErrorMessage(null);
    setDraftItems((prev) => {
      if (prev.length <= 1) return prev;
      const remaining = prev.filter((_, idx) => idx !== index);
      if (!hasManualRegistro) {
        return remaining.map((item, idx) => ({
          ...item,
          nroRegistro: buildSequentialCorrelative(nextCorrelative, idx),
        }));
      }
      return remaining;
    });
  };

  const handleResetDrafts = () => {
    setErrorMessage(null);
    setHasManualRegistro(false);
    setDraftItems([createEmptyRequerimientoForm(nextCorrelative)]);
  };

  const handleSelectFile = (file: File | null) => {
    setErrorMessage(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const validation = getValidatedDocumentFile(file);
    if (!validation.valid) {
      setErrorMessage(validation.error ?? 'Archivo no válido.');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }

    setSelectedFile(file);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    handleSelectFile(file);
  };

  const handleClearFile = () => {
    setSelectedFile(null);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    handleSelectFile(file);
  };

  const handlePasteInTextarea = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = Array.from(event.clipboardData?.files ?? []);
    const pastedImage = pastedFiles.find((file) => isImageFile(file));
    if (pastedImage) {
      event.preventDefault();
      const ext = pastedImage.type === 'image/png' ? 'png' : 'jpg';
      const namedFile =
        pastedImage.name && pastedImage.name !== 'image.png'
          ? pastedImage
          : new File([pastedImage], `captura_radiograma.${ext}`, {
              type: pastedImage.type || 'image/png',
            });
      handleSelectFile(namedFile);
    }
  };

  const handleClassify = async () => {
    const trimmed = rawText.trim();
    if (!trimmed && !selectedFile) {
      setErrorMessage(
        'Pega el texto en bruto del radiograma o adjunta un archivo PDF, Word (.docx) o imagen (.jpg, .png).',
      );
      return;
    }

    setErrorMessage(null);
    setIsClassifying(true);

    try {
      const suggestedRegistro = computeNextCorrelative(existingRecords);
      const currentDate = formatCurrentMilitaryDate();

      const body = new FormData();
      body.append('rawText', trimmed);
      body.append('suggestedRegistro', suggestedRegistro);
      body.append('currentDate', currentDate);
      if (selectedFile) {
        const preparedFile = await optimizeImageForUpload(selectedFile);
        body.append('file', preparedFile);
      }

      const response = await fetch('/api/classify-document', {
        method: 'POST',
        body,
      });

      const responseText = await response.text();
      type ClassifyResponsePayload = {
        items?: Array<Partial<RequerimientoFormData>>;
        error?: string;
      };
      let payload: ClassifyResponsePayload | null = null;

      try {
        payload = responseText
          ? (JSON.parse(responseText) as ClassifyResponsePayload)
          : null;
      } catch {
        payload = null;
      }

      if (!payload) {
        if (response.status === 413) {
          throw new Error(
            'El archivo enviado supera el límite permitido por el servidor. Intenta con un archivo más liviano.',
          );
        }
        if (response.status >= 500) {
          throw new Error(
            `El servidor tardó demasiado o devolvió una respuesta inválida (${response.status}). Inténtalo nuevamente en unos segundos.`,
          );
        }
        throw new Error(
          `Respuesta inesperada del servidor (código ${response.status}). Recarga la página e inténtalo nuevamente.`,
        );
      }

      if (!response.ok) {
        throw new Error(
          payload.error || 'No se pudo procesar el documento con el servicio de IA.',
        );
      }

      const returnedItems = Array.isArray(payload.items) ? payload.items : [];
      if (returnedItems.length === 0) {
        throw new Error('No se encontraron documentos válidos para clasificar.');
      }

      const sanitizedItems = returnedItems.map((item, idx) =>
        sanitizeRequerimientoForm({
          nroRegistro: buildSequentialCorrelative(suggestedRegistro, idx),
          tipoDoc: item.tipoDoc || 'RADIOGRAMA',
          unidad: item.unidad || '',
          seccion: item.seccion || '',
          nroDoc: item.nroDoc || 'S/N',
          fecha: item.fecha || currentDate,
          sintesis: item.sintesis || '',
          seccionResp: item.seccionResp || '',
          destinatario: item.destinatario || '',
          fechaReq: item.fechaReq || '',
          estadoCumpl: 'PENDIENTE',
          fechaCumpl: item.fechaCumpl || 'PENDIENTE',
        }),
      );

      setHasManualRegistro(false);
      setDraftItems(sanitizedItems);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Error inesperado al clasificar el documento.',
      );
    } finally {
      setIsClassifying(false);
    }
  };

  const handleRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const sanitizedList = draftItems.map(sanitizeRequerimientoForm);

    const requiredFields: Array<{ key: keyof RequerimientoFormData; label: string }> = [
      { key: 'nroRegistro', label: 'N° REGISTRO' },
      { key: 'tipoDoc', label: 'TIPO DOC.' },
      { key: 'unidad', label: 'UNIDAD' },
      { key: 'seccion', label: 'SECCIÓN' },
      { key: 'nroDoc', label: 'N° DOC.' },
      { key: 'fecha', label: 'FECHA' },
      { key: 'sintesis', label: 'SÍNTESIS' },
      { key: 'seccionResp', label: 'SECCIÓN RESP.' },
    ];

    for (let idx = 0; idx < sanitizedList.length; idx++) {
      const item = sanitizedList[idx];
      const missing = requiredFields.filter(({ key }) => !item[key]);
      if (missing.length > 0) {
        const prefix =
          sanitizedList.length > 1 ? `Documento #${idx + 1}: ` : '';
        setErrorMessage(
          `${prefix}Completa los campos obligatorios antes de registrar: ${missing
            .map((entry) => entry.label)
            .join(', ')}.`,
        );
        return;
      }
    }

    const toFirestorePayload = (item: RequerimientoFormData) => {
      const upperFecha = item.fechaCumpl.trim().toUpperCase();
      if (upperFecha === 'NO CUMPLIÓ') {
        return {
          ...item,
          estadoCumpl: 'NO CUMPLIÓ' as const,
          fechaCumpl: '',
        };
      }
      if (!upperFecha || upperFecha === 'PENDIENTE') {
        return {
          ...item,
          estadoCumpl: 'PENDIENTE' as const,
          fechaCumpl: '',
        };
      }
      return {
        ...item,
        estadoCumpl: 'CUMPLIÓ' as const,
        fechaCumpl: upperFecha,
      };
    };

    setIsSaving(true);
    const collectionPath = 'requerimientos';

    try {
      if (sanitizedList.length === 1) {
        await addDoc(collection(db, collectionPath), {
          ...toFirestorePayload(sanitizedList[0]),
          createdAt: serverTimestamp(),
        });
      } else {
        const batch = writeBatch(db);
        const timestampBase = Date.now();
        sanitizedList.forEach((item, idx) => {
          const orderedId = `req_${timestampBase}_${String(idx).padStart(3, '0')}_${Math.random()
            .toString(36)
            .slice(2, 7)}`;
          const docRef = doc(db, collectionPath, orderedId);
          batch.set(docRef, {
            ...toFirestorePayload(item),
            createdAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }

      setRawText('');
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setHasManualRegistro(false);
      setDraftItems([createEmptyRequerimientoForm(nextCorrelative)]);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, collectionPath);
      } catch (wrappedError) {
        setFatalError(
          wrappedError instanceof Error
            ? wrappedError
            : new Error('Error al guardar en Firestore.'),
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  const selectedFileExt = selectedFile ? getFileExtensionLabel(selectedFile) : '';
  const isMultipleMode = draftItems.length > 1;

  return (
    <section
      aria-label="MÓDULO DE RECEPCIÓN Y CLASIFICACIÓN AUTOMÁTICA"
      className="panel-relief p-5 uppercase text-[#0F172A]"
    >
      <div className="border-b border-[#CBD5E1] pb-3 mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-base font-extrabold uppercase tracking-widest text-[#0369A1] text-relief-neon-cyan">
          RECEPCIÓN Y CLASIFICACIÓN DE DOCUMENTOS
        </h2>
      </div>

      {/* Ingreso en bruto y carga de archivo PDF/Word/Imagen */}
      <div className="space-y-3">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-8 flex flex-col">
            <label
              htmlFor="raw-document-text"
              className="block text-[11px] font-extrabold uppercase tracking-wider text-[#1E293B] text-relief-light mb-1.5"
            >
              TEXTO EN BRUTO DEL RADIOGRAMA / DOCUMENTO
            </label>
            <textarea
              id="raw-document-text"
              rows={4}
              value={rawText}
              onChange={(e) => {
                setErrorMessage(null);
                setRawText(e.target.value);
              }}
              onPaste={handlePasteInTextarea}
              placeholder="PEGUE AQUÍ UNO O VARIOS RADIOGRAMAS EN TEXTO O UNA CAPTURA DE PANTALLA (CTRL+V)..."
              className="input-relief w-full flex-1 min-h-[112px] px-3 py-2 text-sm font-semibold uppercase text-[#0F172A] placeholder:text-[#64748B] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-4 flex flex-col">
            <label
              htmlFor="document-file-input"
              className="block text-[11px] font-extrabold uppercase tracking-wider text-[#1E293B] text-relief-light mb-1.5"
            >
              ARCHIVO O IMAGEN ADJUNTA (PDF, WORD, JPG/PNG)
            </label>

            <input
              ref={fileInputRef}
              id="document-file-input"
              type="file"
              accept=".pdf,.docx,.jpg,.jpeg,.png,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp"
              onChange={handleFileInputChange}
              className="sr-only"
            />

            {!selectedFile ? (
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label="SELECCIONAR O ARRASTRAR ARCHIVO PDF, WORD O IMAGEN"
                className={`input-relief flex-1 min-h-[112px] border border-dashed px-4 py-3 flex flex-col items-center justify-center text-center cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-[#00B4D8] ${
                  isDragging
                    ? 'border-[#16A34A] bg-[#DCFCE7]'
                    : 'border-[#64748B] hover:border-[#00B4D8] hover:bg-[#F0FDFA]'
                }`}
              >
                <Upload
                  className="w-5 h-5 text-[#0369A1] mb-1.5"
                  aria-hidden="true"
                />
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#0369A1] text-relief-neon-cyan">
                  CARGAR PDF, WORD O FOTO
                </span>
                <span className="mt-1 text-[11px] font-semibold uppercase text-[#475569] text-relief-light">
                  ADMITE UNO O MÚLTIPLES RADIOGRAMAS (.PDF, .DOCX, .JPG, .PNG · MÁX. 15 MB)
                </span>
              </div>
            ) : (
              <div className="input-relief flex-1 min-h-[112px] border border-[#00B4D8] p-3 flex flex-col justify-between">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {imagePreviewUrl ? (
                      <img
                        src={imagePreviewUrl}
                        alt={`VISTA PREVIA DE ${selectedFile.name}`}
                        className="w-10 h-10 object-cover border border-[#00B4D8] shrink-0 bg-white"
                      />
                    ) : (
                      <FileText
                        className="w-5 h-5 text-[#0369A1] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <p
                        className="text-xs font-extrabold uppercase text-[#0F172A] text-relief-light truncate"
                        title={selectedFile.name}
                      >
                        {selectedFile.name}
                      </p>
                      <p className="mt-0.5 text-[11px] font-mono font-bold uppercase tabular-nums text-[#15803D] text-relief-neon-lime">
                        {selectedFileExt} · {formatFileSize(selectedFile.size)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleClearFile}
                    disabled={isClassifying || isSaving}
                    aria-label="QUITAR ARCHIVO ADJUNTO"
                    className="p-1 text-[#64748B] hover:text-[#BE123C] transition-colors shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="mt-2 pt-2 border-t border-[#CBD5E1] flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase text-[#334155]">
                    LISTO PARA ANALIZAR Y DISGREGAR CON IA
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isClassifying || isSaving}
                    className="text-[11px] font-extrabold uppercase text-[#0369A1] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    CAMBIAR ARCHIVO
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleClassify}
            disabled={isClassifying || isSaving}
            className="btn-relief-cyan text-relief-dark px-5 py-2.5 text-xs font-extrabold uppercase tracking-wider disabled:opacity-55 disabled:cursor-not-allowed transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
          >
            {isClassifying
              ? 'PROCESANDO Y DISGREGANDO...'
              : 'PROCESAR Y CLASIFICAR DOCUMENTO'}
          </button>
        </div>
      </div>

      {/* Formulario editable de verificación (uno o múltiples documentos disgregados) */}
      <form onSubmit={handleRegister} className="mt-5 pt-4 border-t border-[#CBD5E1]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <p className="font-display text-sm font-extrabold uppercase tracking-wider text-[#15803D] text-relief-neon-lime">
            {isMultipleMode
              ? `VERIFICACIÓN DE ${draftItems.length} DOCUMENTOS DISGREGADOS PARA REGISTRO`
              : 'VERIFICACIÓN Y REGISTRO DE DATOS CLASIFICADOS'}
          </p>

          {isMultipleMode && (
            <button
              type="button"
              onClick={handleResetDrafts}
              disabled={isSaving || isClassifying}
              className="text-[11px] font-extrabold uppercase text-[#B45309] hover:underline cursor-pointer"
            >
              LIMPIAR LISTA
            </button>
          )}
        </div>

        <datalist id="plana-mayor-sections">
          {sectionOptions.map((section) => (
            <option key={section} value={section} />
          ))}
        </datalist>

        <datalist id="plana-mayor-destinatarios">
          {destinatariosList.map((dest) => (
            <option key={dest} value={dest} />
          ))}
        </datalist>

        <div className="space-y-4">
          {draftItems.map((item, idx) => (
            <div
              key={idx}
              className={
                isMultipleMode
                  ? 'border border-[#94A3B8] bg-[#F1F6FD] p-3.5 shadow-sm'
                  : ''
              }
            >
              {isMultipleMode && (
                <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-2 mb-3">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0369A1] font-mono tabular-nums text-relief-neon-cyan">
                    DOCUMENTO #{idx + 1} · ASIGNADO A: {item.seccionResp || 'SIN ASIGNAR'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveDraftItem(idx)}
                    disabled={isSaving || isClassifying}
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase text-[#BE123C] hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    QUITAR
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                {/* 1. N° REGISTRO */}
                <div className="lg:col-span-2">
                  <label
                    htmlFor={`field-nro-registro-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    N° REGISTRO
                  </label>
                  <input
                    id={`field-nro-registro-${idx}`}
                    type="text"
                    value={item.nroRegistro}
                    maxLength={REQUERIMIENTO_LIMITS.nroRegistro.max}
                    onChange={(e) =>
                      handleFieldChange(idx, 'nroRegistro', e.target.value)
                    }
                    placeholder="EJ. 425/26"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-extrabold uppercase tabular-nums text-[#0369A1] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 2. TIPO DOC. */}
                <div className="lg:col-span-2">
                  <label
                    htmlFor={`field-tipo-doc-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    TIPO DOC.
                  </label>
                  <input
                    id={`field-tipo-doc-${idx}`}
                    type="text"
                    value={item.tipoDoc}
                    maxLength={REQUERIMIENTO_LIMITS.tipoDoc.max}
                    onChange={(e) => handleFieldChange(idx, 'tipoDoc', e.target.value)}
                    placeholder="RADIOGRAMA"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 3. UNIDAD */}
                <div className="lg:col-span-2">
                  <label
                    htmlFor={`field-unidad-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    UNIDAD
                  </label>
                  <input
                    id={`field-unidad-${idx}`}
                    type="text"
                    value={item.unidad}
                    maxLength={REQUERIMIENTO_LIMITS.unidad.max}
                    onChange={(e) => handleFieldChange(idx, 'unidad', e.target.value)}
                    placeholder="EJ. FCAMT."
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 4. SECCIÓN */}
                <div className="lg:col-span-2">
                  <label
                    htmlFor={`field-seccion-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    SECCIÓN
                  </label>
                  <input
                    id={`field-seccion-${idx}`}
                    type="text"
                    value={item.seccion}
                    maxLength={REQUERIMIENTO_LIMITS.seccion.max}
                    onChange={(e) => handleFieldChange(idx, 'seccion', e.target.value)}
                    placeholder="EJ. DAA."
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 5. N° DOC. */}
                <div className="lg:col-span-2">
                  <label
                    htmlFor={`field-nro-doc-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    N° DOC.
                  </label>
                  <input
                    id={`field-nro-doc-${idx}`}
                    type="text"
                    value={item.nroDoc}
                    maxLength={REQUERIMIENTO_LIMITS.nroDoc.max}
                    onChange={(e) => handleFieldChange(idx, 'nroDoc', e.target.value)}
                    placeholder="EJ. 110/26"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase tabular-nums text-[#B45309] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 6. FECHA */}
                <div className="lg:col-span-2">
                  <label
                    htmlFor={`field-fecha-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    FECHA
                  </label>
                  <input
                    id={`field-fecha-${idx}`}
                    type="text"
                    value={item.fecha}
                    maxLength={REQUERIMIENTO_LIMITS.fecha.max}
                    onChange={(e) => handleFieldChange(idx, 'fecha', e.target.value)}
                    placeholder="DD-MMM-AAAA"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase tabular-nums text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 7. SÍNTESIS */}
                <div className="sm:col-span-2 lg:col-span-12">
                  <label
                    htmlFor={`field-sintesis-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    SÍNTESIS
                  </label>
                  <textarea
                    id={`field-sintesis-${idx}`}
                    rows={2}
                    value={item.sintesis}
                    maxLength={REQUERIMIENTO_LIMITS.sintesis.max}
                    onChange={(e) => handleFieldChange(idx, 'sintesis', e.target.value)}
                    placeholder="RESUMEN EJECUTIVO EN MAYÚSCULAS DE LA DISPOSICIÓN O REQUERIMIENTO..."
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 8. SECCIÓN RESP. */}
                <div className="lg:col-span-3">
                  <label
                    htmlFor={`field-seccion-resp-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#0369A1] text-relief-neon-cyan mb-1"
                  >
                    SECCIÓN RESP.
                  </label>
                  <input
                    id={`field-seccion-resp-${idx}`}
                    type="text"
                    list="plana-mayor-sections"
                    value={item.seccionResp}
                    maxLength={REQUERIMIENTO_LIMITS.seccionResp.max}
                    onChange={(e) =>
                      handleFieldChange(idx, 'seccionResp', e.target.value)
                    }
                    placeholder="G-1, G-2, G-3, G-4, SAAD G-4..."
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#0E7490] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 9. DESTINATARIO */}
                <div className="lg:col-span-3">
                  <label
                    htmlFor={`field-destinatario-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#15803D] text-relief-neon-lime mb-1"
                  >
                    DESTINATARIO
                  </label>
                  <input
                    id={`field-destinatario-${idx}`}
                    type="text"
                    list="plana-mayor-destinatarios"
                    value={item.destinatario}
                    maxLength={REQUERIMIENTO_LIMITS.destinatario.max}
                    onChange={(e) =>
                      handleFieldChange(idx, 'destinatario', e.target.value)
                    }
                    placeholder="EJ. CAP. CUEVAS"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-extrabold uppercase text-[#14532D] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 10. FECHA REQ. */}
                <div className="lg:col-span-3">
                  <label
                    htmlFor={`field-fecha-req-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#92400E] text-relief-neon-amber mb-1"
                  >
                    FECHA REQ.
                  </label>
                  <input
                    id={`field-fecha-req-${idx}`}
                    type="text"
                    value={item.fechaReq}
                    maxLength={REQUERIMIENTO_LIMITS.fechaReq.max}
                    onChange={(e) => handleFieldChange(idx, 'fechaReq', e.target.value)}
                    placeholder="DD-MMM-AAAA"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase tabular-nums text-[#92400E] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>

                {/* 11. FECHA CUMPL. */}
                <div className="lg:col-span-3">
                  <label
                    htmlFor={`field-fecha-cumpl-${idx}`}
                    className="block text-[11px] font-extrabold uppercase tracking-wide text-[#1E293B] text-relief-light mb-1"
                  >
                    FECHA CUMPL.
                  </label>
                  <input
                    id={`field-fecha-cumpl-${idx}`}
                    type="text"
                    value={item.fechaCumpl}
                    maxLength={REQUERIMIENTO_LIMITS.fechaCumpl.max}
                    onChange={(e) =>
                      handleFieldChange(idx, 'fechaCumpl', e.target.value)
                    }
                    placeholder="PENDIENTE"
                    className="input-relief w-full px-2.5 py-1.5 text-xs font-bold uppercase text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-3 status-cell-nocumplio border px-3 py-2 text-xs font-extrabold uppercase tracking-wide"
          >
            {errorMessage}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={isSaving || isClassifying}
            className="btn-relief-lime text-relief-dark px-5 py-2.5 text-xs font-extrabold uppercase tracking-wider disabled:opacity-55 disabled:cursor-not-allowed transition-all whitespace-nowrap shrink-0 cursor-pointer active:translate-y-0.5"
          >
            {isSaving
              ? 'REGISTRANDO...'
              : isMultipleMode
                ? `REGISTRAR ${draftItems.length} EN MATRIZ`
                : 'REGISTRAR EN MATRIZ'}
          </button>
        </div>
      </form>
    </section>
  );
}
