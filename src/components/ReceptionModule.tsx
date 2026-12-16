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
import { FileText, Plus, Trash2, Upload, X } from 'lucide-react';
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
const MAX_FILES_QUEUE = 10;
const MAX_BATCH_RAW_BYTES = 2.4 * 1024 * 1024; // Keeps JSON base64 payload safely under Vercel's 4.5 MB cap
const TARGET_MAX_IMAGE_BYTES = 1.9 * 1024 * 1024;

interface EncodedFilePayload {
  name: string;
  mimeType: string;
  dataBase64: string;
  rawBytes: number;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function isImageFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return (
    file.type.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|heic|heif|jfif)$/.test(lowerName)
  );
}

function getFileExtensionLabel(file: File): string {
  const lowerName = file.name.toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  if (dotIdx !== -1 && dotIdx < lowerName.length - 1) {
    const ext = lowerName.slice(dotIdx + 1).toUpperCase();
    if (ext === 'JPEG') return 'JPG';
    return ext.slice(0, 6);
  }
  if (file.type === 'application/pdf') return 'PDF';
  if (file.type.startsWith('image/')) return 'IMG';
  return 'DOC';
}

function validateUploadedFile(file: File): { valid: boolean; error?: string } {
  if (file.size === 0) {
    return {
      valid: false,
      error: `El archivo "${file.name}" está vacío.`,
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `El archivo "${file.name}" supera el tamaño máximo permitido de 15 MB.`,
    };
  }

  return { valid: true };
}

function loadImageElement(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo decodificar la imagen en el navegador.'));
    };
    img.src = objectUrl;
  });
}

async function decodeImageForCanvas(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement for Safari/iOS/older WebViews
    }
  }
  return loadImageElement(file);
}

async function optimizeImageForUpload(file: File): Promise<File> {
  if (!isImageFile(file)) {
    return file;
  }

  const lowerName = file.name.toLowerCase();
  const needsConversion =
    file.size > 400 * 1024 ||
    lowerName.endsWith('.bmp') ||
    (lowerName.endsWith('.png') && file.size > 250 * 1024);

  if (!needsConversion) {
    return file;
  }

  let decoded: Awaited<ReturnType<typeof decodeImageForCanvas>> | null = null;
  try {
    decoded = await decodeImageForCanvas(file);
    const passes: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 1400, quality: 0.8 },
      { maxDim: 1150, quality: 0.68 },
      { maxDim: 960, quality: 0.56 },
    ];

    let bestBlob: Blob | null = null;

    for (const pass of passes) {
      const scale = Math.min(1, pass.maxDim / Math.max(decoded.width, decoded.height));
      const targetWidth = Math.max(1, Math.round(decoded.width * scale));
      const targetHeight = Math.max(1, Math.round(decoded.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/jpeg', pass.quality);
      });

      if (blob) {
        bestBlob = blob;
        if (blob.size <= TARGET_MAX_IMAGE_BYTES) {
          break;
        }
      }
    }

    if (!bestBlob || bestBlob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'documento';
    return new File([bestBlob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  } finally {
    decoded?.cleanup();
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function splitIntoBatches(files: EncodedFilePayload[]): EncodedFilePayload[][] {
  if (files.length === 0) return [[]];
  const batches: EncodedFilePayload[][] = [];
  let currentBatch: EncodedFilePayload[] = [];
  let currentBytes = 0;

  for (const file of files) {
    if (
      currentBatch.length > 0 &&
      currentBytes + file.rawBytes > MAX_BATCH_RAW_BYTES
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      currentBytes = 0;
    }
    currentBatch.push(file);
    currentBytes += file.rawBytes;
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  return batches;
}

async function postClassifyWithRetry(payload: {
  rawText: string;
  suggestedRegistro: string;
  currentDate: string;
  files: Array<{ name: string; mimeType: string; dataBase64: string }>;
}): Promise<Array<Partial<RequerimientoFormData>>> {
  const serializedBody = JSON.stringify(payload);
  if (serializedBody.length > 4.25 * 1024 * 1024) {
    throw new Error(
      'El archivo adjunto supera el límite de envío de 3 MB de Vercel (4.5 MB codificado). Si es un PDF pesado, divídelo o sube fotos/capturas de sus páginas.',
    );
  }

  const maxAttempts = 2;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 65000);

    try {
      const response = await fetch('/api/classify-document', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        body: serializedBody,
      });

      if (response.type === 'opaqueredirect' || response.redirected) {
        throw new Error(
          'El servidor redirigió la solicitud. Asegúrate de abrir la aplicación desde su enlace público publicado y actualizarla.',
        );
      }

      const responseText = await response.text();
      type ClassifyResponsePayload = {
        items?: Array<Partial<RequerimientoFormData>>;
        error?: string;
      };
      let parsed: ClassifyResponsePayload | null = null;

      try {
        parsed = responseText
          ? (JSON.parse(responseText) as ClassifyResponsePayload)
          : null;
      } catch {
        parsed = null;
      }

      if (!parsed) {
        if (response.status === 413) {
          throw new Error(
            'El archivo enviado supera el límite permitido por el servidor. Intenta dividir el archivo o usar una versión más liviana.',
          );
        }
        if (response.status >= 500) {
          const serverErr = new Error(
            `El servidor tardó demasiado o no respondió (${response.status}). Inténtalo nuevamente en unos segundos.`,
          );
          if (attempt < maxAttempts) {
            lastError = serverErr;
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }
          throw serverErr;
        }
        throw new Error(
          `Respuesta inesperada del servidor (código ${response.status}). Recarga la aplicación e inténtalo nuevamente.`,
        );
      }

      if (!response.ok) {
        const apiErr = new Error(
          parsed.error || 'No se pudo procesar el documento con el servicio de IA.',
        );
        if (response.status >= 502 && response.status <= 504 && attempt < maxAttempts) {
          lastError = apiErr;
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        throw apiErr;
      }

      const returnedItems = Array.isArray(parsed.items) ? parsed.items : [];
      if (returnedItems.length === 0) {
        throw new Error('No se encontraron documentos válidos para clasificar.');
      }

      return returnedItems;
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const rawMessage = err instanceof Error ? err.message : '';
      const isNetworkFailure =
        isAbort ||
        /failed to fetch|load failed|networkerror|network request failed/i.test(rawMessage);

      if (isNetworkFailure && attempt < maxAttempts) {
        lastError = new Error(
          'La conexión con el servidor se interrumpió temporalmente. Reintentando...',
        );
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }

      if (isAbort) {
        throw new Error(
          'El análisis del documento tardó demasiado. Intenta con un archivo más liviano o verifica tu conexión.',
        );
      }

      if (isNetworkFailure) {
        let healthReachable = false;
        let aiConfigured: boolean | null = null;
        const probeController = new AbortController();
        const probeTimer = window.setTimeout(() => probeController.abort(), 5000);
        try {
          const probe = await fetch('/api/health', {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin',
            signal: probeController.signal,
          });
          healthReachable = probe.ok;
          if (probe.ok) {
            const probeJson = (await probe.json().catch(() => null)) as {
              aiConfigured?: boolean;
            } | null;
            if (typeof probeJson?.aiConfigured === 'boolean') {
              aiConfigured = probeJson.aiConfigured;
            }
          }
        } catch {
          healthReachable = false;
        } finally {
          window.clearTimeout(probeTimer);
        }

        if (healthReachable && aiConfigured === false) {
          throw new Error(
            'El servidor en Vercel está activo, pero falta configurar GEMINI_API_KEY para Production en Vercel (Settings → Environment Variables) y hacer Redeploy.',
          );
        }

        if (healthReachable) {
          throw new Error(
            'El servidor está activo, pero el envío del archivo fue interrumpido (tamaño elevado o red inestable). Reduce el tamaño del archivo o presiona ACTUALIZAR APP e intenta nuevamente.',
          );
        }

        throw new Error(
          'No se pudo conectar con el servidor de IA (puede estar bloqueado por antivirus como Avast/AVG, firewall o caché desactualizada). Agrega el enlace a excepciones del antivirus o presiona ACTUALIZAR APP.',
        );
      }

      throw err instanceof Error
        ? err
        : new Error('Error inesperado al clasificar el documento.');
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  throw lastError ?? new Error('No se pudo procesar el documento con IA.');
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
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [classifyProgress, setClassifyProgress] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const nextUrls: Record<string, string> = {};
    const created: string[] = [];

    selectedFiles.forEach((file, idx) => {
      if (isImageFile(file)) {
        const key = `${file.name}-${file.size}-${idx}`;
        const url = URL.createObjectURL(file);
        nextUrls[key] = url;
        created.push(url);
      }
    });

    setPreviewUrls(nextUrls);

    return () => {
      created.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [selectedFiles]);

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

  const handleAddFiles = (incomingFiles: File[]) => {
    setErrorMessage(null);
    if (incomingFiles.length === 0) return;

    const validFiles: File[] = [];
    for (const file of incomingFiles) {
      const validation = validateUploadedFile(file);
      if (!validation.valid) {
        setErrorMessage(validation.error ?? 'Archivo no válido.');
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) return;

    setSelectedFiles((prev) => {
      const combined = [...prev, ...validFiles];
      if (combined.length > MAX_FILES_QUEUE) {
        setErrorMessage(
          `Se permite procesar hasta ${MAX_FILES_QUEUE} archivos a la vez. Se mantuvieron los primeros ${MAX_FILES_QUEUE}.`,
        );
        return combined.slice(0, MAX_FILES_QUEUE);
      }
      return combined;
    });
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    handleAddFiles(files);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== index));
    setErrorMessage(null);
  };

  const handleClearAllFiles = () => {
    setSelectedFiles([]);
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
    const files = Array.from(event.dataTransfer.files ?? []);
    handleAddFiles(files);
  };

  const handlePasteInTextarea = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = Array.from(event.clipboardData?.files ?? []);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      const normalizedFiles = pastedFiles.map((file, idx) => {
        if (file.name && file.name !== 'image.png') {
          return file;
        }
        const ext = file.type === 'image/png' ? 'png' : 'jpg';
        return new File([file], `captura_radiograma_${Date.now()}_${idx + 1}.${ext}`, {
          type: file.type || 'image/png',
        });
      });
      handleAddFiles(normalizedFiles);
    }
  };

  const handleClassify = async () => {
    const trimmed = rawText.trim();
    if (!trimmed && selectedFiles.length === 0) {
      setErrorMessage(
        'Pega el texto en bruto del radiograma o adjunta uno o más archivos (PDF, Word, Excel, texto o imágenes).',
      );
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMessage(
        'Sin conexión a internet. Conéctate a una red para analizar documentos con IA.',
      );
      return;
    }

    setErrorMessage(null);
    setIsClassifying(true);
    setClassifyProgress('OPTIMIZANDO ARCHIVOS...');

    try {
      const suggestedRegistro = computeNextCorrelative(existingRecords);
      const currentDate = formatCurrentMilitaryDate();

      const encodedFiles: EncodedFilePayload[] = [];
      for (let i = 0; i < selectedFiles.length; i++) {
        const preparedFile = await optimizeImageForUpload(selectedFiles[i]);
        if (preparedFile.size > 3.1 * 1024 * 1024) {
          throw new Error(
            `El archivo "${preparedFile.name}" (${formatFileSize(preparedFile.size)}) supera el límite de 3 MB por solicitud en Vercel. Divide el documento o adjunta capturas/páginas más livianas.`,
          );
        }
        const dataBase64 = await fileToBase64(preparedFile);
        encodedFiles.push({
          name: preparedFile.name,
          mimeType: preparedFile.type || 'application/octet-stream',
          dataBase64,
          rawBytes: preparedFile.size,
        });
      }

      const batches = splitIntoBatches(encodedFiles);
      const allReturnedItems: Array<Partial<RequerimientoFormData>> = [];

      for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
        if (batches.length > 1) {
          setClassifyProgress(`ANALIZANDO LOTE ${batchIdx + 1} DE ${batches.length}...`);
        } else {
          setClassifyProgress('PROCESANDO Y DISGREGANDO CON IA...');
        }

        const batchFiles = batches[batchIdx].map(({ name, mimeType, dataBase64 }) => ({
          name,
          mimeType,
          dataBase64,
        }));

        const batchItems = await postClassifyWithRetry({
          rawText: batchIdx === 0 ? trimmed : '',
          suggestedRegistro: buildSequentialCorrelative(
            suggestedRegistro,
            allReturnedItems.length,
          ),
          currentDate,
          files: batchFiles,
        });

        allReturnedItems.push(...batchItems);
      }

      if (allReturnedItems.length === 0) {
        throw new Error('No se encontraron documentos válidos para clasificar.');
      }

      const sanitizedItems = allReturnedItems.map((item, idx) =>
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
      setClassifyProgress(null);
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
      if (upperFecha === 'CUMPLIÓ' || upperFecha === 'CUMPLIO') {
        return {
          ...item,
          estadoCumpl: 'CUMPLIÓ' as const,
          fechaCumpl: formatCurrentMilitaryDate(),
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
      setSelectedFiles([]);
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

  const isMultipleMode = draftItems.length > 1;
  const totalSelectedSize = selectedFiles.reduce((sum, f) => sum + f.size, 0);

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

      {/* Ingreso en bruto y carga de múltiples archivos (PDF, Word, Excel, Texto, Imágenes) */}
      <div className="space-y-3">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-7 flex flex-col">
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
              className="input-relief w-full flex-1 min-h-[118px] px-3 py-2 text-sm font-semibold uppercase text-[#0F172A] placeholder:text-[#64748B] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-5 flex flex-col">
            <label
              htmlFor="document-file-input"
              className="block text-[11px] font-extrabold uppercase tracking-wider text-[#1E293B] text-relief-light mb-1.5"
            >
              ARCHIVOS O IMÁGENES ADJUNTAS (PDF, WORD, EXCEL, TXT, FOTOS)
            </label>

            <input
              ref={fileInputRef}
              id="document-file-input"
              type="file"
              multiple
              accept="image/*,.pdf,.doc,.docx,.xlsx,.pptx,.odt,.ods,.rtf,.txt,.csv,.md,.json,.xml,.html"
              onChange={handleFileInputChange}
              className="sr-only"
            />

            {selectedFiles.length === 0 ? (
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
                aria-label="SELECCIONAR O ARRASTRAR UNO O VARIOS ARCHIVOS"
                className={`input-relief flex-1 min-h-[118px] border border-dashed px-4 py-3 flex flex-col items-center justify-center text-center cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-[#00B4D8] ${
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
                  CARGAR ARCHIVOS O FOTOS (UNO O VARIOS)
                </span>
                <span className="mt-1 text-[11px] font-semibold uppercase text-[#475569] text-relief-light">
                  PDF, WORD, EXCEL, TXT, FOTOS DE WHATSAPP/CÁMARA · HASTA {MAX_FILES_QUEUE} ARCHIVOS
                </span>
              </div>
            ) : (
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`input-relief flex-1 min-h-[118px] border p-3 flex flex-col justify-between transition-colors ${
                  isDragging ? 'border-[#16A34A] bg-[#DCFCE7]' : 'border-[#00B4D8]'
                }`}
              >
                <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                  {selectedFiles.map((file, idx) => {
                    const key = `${file.name}-${file.size}-${idx}`;
                    const previewUrl = previewUrls[key];
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 bg-white/80 border border-[#CBD5E1] rounded px-2 py-1.5"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {previewUrl ? (
                            <img
                              src={previewUrl}
                              alt={`VISTA PREVIA DE ${file.name}`}
                              className="w-8 h-8 object-cover border border-[#00B4D8] shrink-0 bg-white"
                            />
                          ) : (
                            <FileText
                              className="w-4 h-4 text-[#0369A1] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0">
                            <p
                              className="text-[11px] font-extrabold uppercase text-[#0F172A] truncate"
                              title={file.name}
                            >
                              {file.name}
                            </p>
                            <p className="text-[10px] font-mono font-bold uppercase tabular-nums text-[#15803D]">
                              {getFileExtensionLabel(file)} · {formatFileSize(file.size)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(idx)}
                          disabled={isClassifying || isSaving}
                          aria-label={`QUITAR ${file.name}`}
                          className="p-1 text-[#64748B] hover:text-[#BE123C] transition-colors shrink-0 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-2 pt-2 border-t border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-mono font-bold uppercase text-[#334155]">
                    {selectedFiles.length}{' '}
                    {selectedFiles.length === 1 ? 'ARCHIVO' : 'ARCHIVOS'} ·{' '}
                    {formatFileSize(totalSelectedSize)}
                  </span>
                  <div className="flex items-center gap-3">
                    {selectedFiles.length < MAX_FILES_QUEUE && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isClassifying || isSaving}
                        className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase text-[#0369A1] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="w-3 h-3" aria-hidden="true" />
                        AGREGAR
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleClearAllFiles}
                      disabled={isClassifying || isSaving}
                      className="text-[11px] font-extrabold uppercase text-[#BE123C] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      LIMPIAR
                    </button>
                  </div>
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
              ? classifyProgress || 'PROCESANDO Y DISGREGANDO...'
              : selectedFiles.length > 1
                ? `PROCESAR Y CLASIFICAR ${selectedFiles.length} ARCHIVOS`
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
            className="mt-3 status-cell-nocumplio border px-3 py-2.5 text-xs font-extrabold uppercase tracking-wide flex flex-wrap items-center justify-between gap-2"
          >
            <span>{errorMessage}</span>
            {/conectar|servidor|actualiza|red|tiempo|redirigi/i.test(errorMessage) && (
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
                className="btn-relief-slate px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider whitespace-nowrap cursor-pointer"
              >
                ACTUALIZAR APP
              </button>
            )}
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
