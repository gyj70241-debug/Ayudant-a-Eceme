import { GoogleGenAI } from '@google/genai';
import mammoth from 'mammoth';
import path from 'path';
import zlib from 'zlib';

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;
export const MAX_FILES_PER_REQUEST = 10;

const FIELD_LIMITS = {
  nroRegistro: 30,
  tipoDoc: 40,
  unidad: 80,
  seccion: 80,
  nroDoc: 40,
  fecha: 20,
  sintesis: 1200,
  seccionResp: 40,
  fechaReq: 20,
  fechaCumpl: 30,
} as const;

export interface UploadedDocumentFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

export interface ClassifyDocumentInput {
  rawText?: unknown;
  suggestedRegistro?: unknown;
  currentDate?: unknown;
  uploadedFiles?: UploadedDocumentFile[];
}

export interface ClassifiedDocumentItem {
  nroRegistro: string;
  tipoDoc: string;
  unidad: string;
  seccion: string;
  nroDoc: string;
  fecha: string;
  sintesis: string;
  seccionResp: string;
  fechaReq: string;
  fechaCumpl: string;
}

export type ClassifyDocumentResult =
  | { status: 200; body: { items: ClassifiedDocumentItem[] } }
  | { status: 400 | 403 | 422 | 429 | 500 | 502; body: { error: string } };

type InteractionInputPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'document'; mime_type: string; data: string };

function normalizeUpper(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, maxLen);
}

function buildSequentialRegistro(baseRegistro: string, offset: number): string {
  const clean = baseRegistro.trim().toUpperCase();
  const match = clean.match(/^(\d+)(.*)$/);
  if (!match) {
    const yearSuffix = String(new Date().getFullYear()).slice(-2);
    const num = offset + 1;
    const padded = num < 100 ? String(num).padStart(3, '0') : String(num);
    return `${padded}/${yearSuffix}`;
  }
  const baseNum = Number.parseInt(match[1], 10);
  const suffix = match[2] || '';
  const nextNum = baseNum + offset;
  const minWidth = match[1].length >= 3 ? 3 : match[1].length;
  const formatted = String(nextNum).padStart(minWidth, '0');
  return `${formatted}${suffix}`.slice(0, FIELD_LIMITS.nroRegistro);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractTextFromZipXml(buffer: Buffer, targetPattern: RegExp): string {
  // Minimal, zero-dependency ZIP central directory reader for .xlsx / .pptx / .odt XML content
  const chunks: string[] = [];
  let offset = 0;

  while (offset + 30 <= buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) {
      break;
    }

    const flags = buffer.readUInt16LE(offset + 6);
    const compression = buffer.readUInt16LE(offset + 8);
    let compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const nameEnd = nameStart + fileNameLength;
    const dataStart = nameEnd + extraLength;

    if (nameEnd > buffer.length || dataStart > buffer.length) {
      break;
    }

    const entryName = buffer.subarray(nameStart, nameEnd).toString('utf8');

    // If data descriptor bit is set and compressedSize is 0, scan for next header
    if ((flags & 0x08) !== 0 && compressedSize === 0) {
      let nextPos = dataStart;
      while (nextPos + 4 <= buffer.length) {
        const candidate = buffer.readUInt32LE(nextPos);
        if (candidate === 0x04034b50 || candidate === 0x02014b50) {
          break;
        }
        nextPos++;
      }
      compressedSize = Math.max(0, nextPos - dataStart);
    }

    const dataEnd = Math.min(buffer.length, dataStart + compressedSize);

    if (targetPattern.test(entryName) && dataEnd > dataStart) {
      try {
        const rawSlice = buffer.subarray(dataStart, dataEnd);
        const xmlBuf =
          compression === 8
            ? zlib.inflateRawSync(rawSlice)
            : compression === 0
              ? rawSlice
              : null;
        if (xmlBuf) {
          const xmlText = xmlBuf.toString('utf8');
          const stripped = decodeXmlEntities(
            xmlText
              .replace(/<\/(p|row|tr|t|text:p|a:p|si|v)>/gi, '\n')
              .replace(/<[^>]+>/g, ' '),
          )
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{2,}/g, '\n')
            .trim();
          if (stripped) {
            chunks.push(stripped);
          }
        }
      } catch {
        // Ignore individual malformed ZIP entries and continue
      }
    }

    offset = dataEnd;
    if ((flags & 0x08) !== 0 && offset + 12 <= buffer.length) {
      if (buffer.readUInt32LE(offset) === 0x08074b50) {
        offset += 16;
      } else {
        offset += 12;
      }
    }
  }

  return chunks.join('\n').trim();
}

function stripRtfText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractReadableBinaryText(buffer: Buffer): string {
  const utf8 = buffer
    .toString('utf8')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00C0-\u024F]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const latin = buffer
    .toString('latin1')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return utf8.length >= latin.length ? utf8 : latin;
}

function resolveSupportedImageMime(ext: string, mime: string): string | null {
  if (ext === '.png' || mime === 'image/png') return 'image/png';
  if (ext === '.webp' || mime === 'image/webp') return 'image/webp';
  if (ext === '.gif' || mime === 'image/gif') return 'image/gif';
  if (ext === '.heic' || mime === 'image/heic') return 'image/heic';
  if (ext === '.heif' || mime === 'image/heif') return 'image/heif';
  if (
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.jfif' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg'
  ) {
    return 'image/jpeg';
  }
  if (mime.startsWith('image/')) {
    return 'image/jpeg';
  }
  return null;
}

async function buildFileInputParts(
  file: UploadedDocumentFile,
  index: number,
): Promise<InteractionInputPart[]> {
  const originalName = file.originalname || `archivo_${index + 1}`;
  const lowerName = originalName.toLowerCase();
  const ext = path.extname(lowerName);
  const mime = (file.mimetype || '').toLowerCase();

  const isPdf = ext === '.pdf' || mime === 'application/pdf';
  const isDocx =
    ext === '.docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isXlsx =
    ext === '.xlsx' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const isPptx =
    ext === '.pptx' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const isOdtOrOds =
    ext === '.odt' ||
    ext === '.ods' ||
    mime === 'application/vnd.oasis.opendocument.text' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet';
  const isRtf = ext === '.rtf' || mime === 'application/rtf' || mime === 'text/rtf';
  const isPlainText =
    ext === '.txt' ||
    ext === '.csv' ||
    ext === '.tsv' ||
    ext === '.md' ||
    ext === '.json' ||
    ext === '.xml' ||
    ext === '.html' ||
    ext === '.htm' ||
    ext === '.eml' ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml';

  const imageMime = resolveSupportedImageMime(ext, mime);

  if (isPdf) {
    return [
      {
        type: 'document',
        mime_type: 'application/pdf',
        data: file.buffer.toString('base64'),
      },
      {
        type: 'text',
        text: `ARCHIVO ADJUNTO #${index + 1} (PDF: ${originalName}): Analiza e interpreta todas las páginas (texto digital o escaneado) de este PDF.`,
      },
    ];
  }

  if (imageMime) {
    return [
      {
        type: 'image',
        mime_type: imageMime,
        data: file.buffer.toString('base64'),
      },
      {
        type: 'text',
        text: `ARCHIVO ADJUNTO #${index + 1} (IMAGEN: ${originalName}): Lee todo el texto impreso, sellos, fechas, numeración y disposiciones visibles en esta imagen.`,
      },
    ];
  }

  if (isDocx) {
    const mammothResult = await mammoth.extractRawText({ buffer: file.buffer });
    const extracted = (mammothResult.value || '').trim();
    if (!extracted) {
      throw new Error(`El archivo Word "${originalName}" no contiene texto legible.`);
    }
    return [
      {
        type: 'text',
        text: `CONTENIDO DEL ARCHIVO WORD (${originalName}):\n${extracted.slice(0, 60000)}`,
      },
    ];
  }

  if (isXlsx) {
    const extracted = extractTextFromZipXml(
      file.buffer,
      /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i,
    );
    if (!extracted) {
      throw new Error(`La hoja de cálculo "${originalName}" no contiene texto legible.`);
    }
    return [
      {
        type: 'text',
        text: `CONTENIDO DEL ARCHIVO EXCEL (${originalName}):\n${extracted.slice(0, 60000)}`,
      },
    ];
  }

  if (isPptx) {
    const extracted = extractTextFromZipXml(file.buffer, /^ppt\/slides\/slide\d+\.xml$/i);
    if (!extracted) {
      throw new Error(`La presentación "${originalName}" no contiene texto legible.`);
    }
    return [
      {
        type: 'text',
        text: `CONTENIDO DE LA PRESENTACIÓN (${originalName}):\n${extracted.slice(0, 60000)}`,
      },
    ];
  }

  if (isOdtOrOds) {
    const extracted = extractTextFromZipXml(file.buffer, /^content\.xml$/i);
    if (!extracted) {
      throw new Error(`El documento "${originalName}" no contiene texto legible.`);
    }
    return [
      {
        type: 'text',
        text: `CONTENIDO DEL DOCUMENTO (${originalName}):\n${extracted.slice(0, 60000)}`,
      },
    ];
  }

  if (isRtf) {
    const extracted = stripRtfText(file.buffer.toString('latin1'));
    if (!extracted) {
      throw new Error(`El archivo RTF "${originalName}" no contiene texto legible.`);
    }
    return [
      {
        type: 'text',
        text: `CONTENIDO DEL ARCHIVO RTF (${originalName}):\n${extracted.slice(0, 60000)}`,
      },
    ];
  }

  if (isPlainText) {
    const extracted = file.buffer.toString('utf8').trim();
    if (!extracted) {
      throw new Error(`El archivo de texto "${originalName}" está vacío.`);
    }
    return [
      {
        type: 'text',
        text: `CONTENIDO DEL ARCHIVO (${originalName}):\n${extracted.slice(0, 60000)}`,
      },
    ];
  }

  // Fallback for legacy .doc or other document formats: try ZIP XML, then readable text extraction
  const zipText = extractTextFromZipXml(file.buffer, /\.xml$/i);
  const extracted = zipText || extractReadableBinaryText(file.buffer);
  if (extracted.length < 10) {
    throw new Error(
      `No se pudo extraer texto legible de "${originalName}". Si es un archivo escaneado o antiguo, conviértelo a PDF o imagen (.jpg/.png).`,
    );
  }

  return [
    {
      type: 'text',
      text: `CONTENIDO EXTRAÍDO DE "${originalName}":\n${extracted.slice(0, 60000)}`,
    },
  ];
}

function parseJsonResponseText(raw: string): { items?: Array<Record<string, unknown>> } {
  const withoutFences = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(withoutFences) as { items?: Array<Record<string, unknown>> };
  } catch {
    const firstBrace = withoutFences.indexOf('{');
    const lastBrace = withoutFences.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1)) as {
        items?: Array<Record<string, unknown>>;
      };
    }
    throw new Error('La respuesta de la IA no tiene formato JSON válido.');
  }
}

export async function classifyDocumentPayload(
  input: ClassifyDocumentInput,
): Promise<ClassifyDocumentResult> {
  try {
    const rawKey =
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.API_KEY ||
      '';
    const apiKey = rawKey.trim().replace(/^["']|["']$/g, '');
    if (!apiKey) {
      return {
        status: 500,
        body: {
          error:
            'No se encontró GEMINI_API_KEY en el servidor. Configura GEMINI_API_KEY para Production en Vercel (Settings → Environment Variables) y realiza un Redeploy.',
        },
      };
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const rawText = typeof input.rawText === 'string' ? input.rawText.trim() : '';
    const suggestedRegistro =
      typeof input.suggestedRegistro === 'string'
        ? normalizeUpper(input.suggestedRegistro, FIELD_LIMITS.nroRegistro)
        : '001/26';
    const currentDate =
      typeof input.currentDate === 'string'
        ? normalizeUpper(input.currentDate, FIELD_LIMITS.fecha)
        : '';
    const uploadedFiles = Array.isArray(input.uploadedFiles)
      ? input.uploadedFiles.slice(0, MAX_FILES_PER_REQUEST)
      : [];

    if (!rawText && uploadedFiles.length === 0) {
      return {
        status: 400,
        body: {
          error:
            'Debes pegar el texto del radiograma o adjuntar uno o más archivos antes de procesar.',
        },
      };
    }

    if (rawText.length > 40000) {
      return {
        status: 400,
        body: {
          error:
            'El texto del documento excede el límite máximo permitido (40,000 caracteres).',
        },
      };
    }

    const systemInstruction = `Eres un oficial especialista en mesa de partes y Plana Mayor del Ejército de Bolivia.
Tu tarea es extraer, disgregar y clasificar con rigor administrativo militar toda la información de radiogramas, oficios, directivas, circulares o planillas recibidos en la Unidad (ya sea en texto plano, documentos Word/Excel/TXT/RTF, archivos PDF digitales/escaneados o fotografías/capturas de pantalla).

IMPORTANTE — DISGREGACIÓN DE MÚLTIPLES DOCUMENTOS O REQUERIMIENTOS:
- Un mismo archivo, lote de archivos o texto puede contener UNO o VARIOS radiogramas/documentos independientes, o múltiples disposiciones diferenciadas dirigidas a distintas secciones de la Plana Mayor.
- Analiza TODO el contenido de inicio a fin. Si identificas más de un radiograma, oficio o requerimiento independiente, DEBES disgregar cada uno como un objeto separado dentro del arreglo "items", respetando su orden de aparición.
- Si varias imágenes corresponden a páginas del mismo radiograma único, consolídalo en 1 solo elemento coherente.
- Si el contenido contiene un único radiograma o una sola disposición unificada, devuelve exactamente 1 elemento en "items".

Reglas estrictas para CADA elemento en "items" (RESPONDE SIEMPRE EN MAYÚSCULAS):
1. nroRegistro: Devuelve siempre cadena vacía "" (la aplicación genera automáticamente el N° REGISTRO correlativo interno de la Unidad; no copies el número de registro de la unidad emisora en este campo).
2. tipoDoc: Tipo de documento militar (ej. RADIOGRAMA, OFICIO, DIRECTIVA, CIRCULAR, MEMORANDUM, INSTRUCTIVO). Si no es explícito, infiérelo del formato (por defecto RADIOGRAMA u OFICIO).
3. unidad: Sigla o nombre corto de la Unidad o Repartición de origen de ese documento (ej. FCAMT., REG. MIL. 7, DGAFE., COMANEJTO.).
4. seccion: Sección o departamento emisor de la Unidad de origen (ej. DAA., AS. PSI., DPTO. RR.HH., DPLA. SDPOP.). Si no figura, coloca "S/S".
5. nroDoc: Número de identificación del documento emitido (ej. 110/26, 045/26, NR. 15/26). Si no tiene número, coloca "S/N".
6. fecha: Fecha de emisión del documento en formato exacto DD-MMM-AAAA con meses abreviados en español de 3 letras (ENE, FEB, MAR, ABR, MAY, JUN, JUL, AGO, SEP, OCT, NOV, DIC), ej. 04-DIC-2026. Si omite la fecha de emisión, usa exactamente "${currentDate}".
7. sintesis: Resumen ejecutivo claro, conciso, directo y en MAYÚSCULAS de la disposición, orden o requerimiento específico de ese elemento, redactado con estilo formal de parte militar boliviano.
8. seccionResp: Clasifica la sección responsable de la Plana Mayor que debe operativizar ese requerimiento según su contenido:
   - G-1 (Personal, recursos humanos, efectivos, disciplina, permisos, nóminas, ascensos, bajas)
   - G-2 (Inteligencia, contrainteligencia, seguridad, informaciones, acreditaciones)
   - G-3 (Operaciones, instrucción, entrenamiento, planes operativos, ejercicios, directivas)
   - G-4 (Logística, abastecimiento, material bélico, transporte, mantenimiento, infraestructura)
   - SAAD G-4 (Servicios administrativos de apoyo logístico, adquisiciones o almacenes G-4)
   - SAC. (Asuntos civiles, acción cívica, relaciones institucionales o comunitarias)
   - SIPD. (Instrucción, planes y doctrina institucional)
   - SFAC. (Financiera, administrativa contable, presupuesto, haberes, viáticos)
   - Otra sigla pertinente si corresponde claramente al contenido.
9. fechaReq: Fecha límite o plazo de cumplimiento establecido para ese requerimiento en formato DD-MMM-AAAA (meses ENE..DIC). Si NO especifica una fecha límite o plazo concreto, devuelve una cadena vacía "".
10. fechaCumpl: Devuelve siempre "PENDIENTE".`;

    const inputParts: InteractionInputPart[] = [];

    for (let i = 0; i < uploadedFiles.length; i++) {
      try {
        const fileParts = await buildFileInputParts(uploadedFiles[i], i);
        inputParts.push(...fileParts);
      } catch (fileErr) {
        return {
          status: 400,
          body: {
            error:
              fileErr instanceof Error
                ? fileErr.message
                : 'No se pudo leer uno de los archivos adjuntos.',
          },
        };
      }
    }

    if (rawText) {
      inputParts.push({
        type: 'text',
        text: `TEXTO O INDICACIONES ADICIONALES DEL OPERADOR:\n\n${rawText}`,
      });
    }

    inputParts.push({
      type: 'text',
      text: 'Extrae y clasifica todos los documentos o requerimientos en el formato JSON estructurado solicitado.',
    });

    const classificationSchema = {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description:
            'Arreglo de documentos, radiogramas o requerimientos disgregados en orden de aparición.',
          items: {
            type: 'object',
            properties: {
              nroRegistro: {
                type: 'string',
                description: 'Cadena vacía "" para generación automática correlativa.',
              },
              tipoDoc: {
                type: 'string',
                description: 'Tipo de documento (RADIOGRAMA, OFICIO, DIRECTIVA, CIRCULAR, etc.).',
              },
              unidad: { type: 'string', description: 'Unidad de origen.' },
              seccion: { type: 'string', description: 'Sección de origen.' },
              nroDoc: { type: 'string', description: 'Número de documento o S/N.' },
              fecha: {
                type: 'string',
                description: 'Fecha de emisión en formato DD-MMM-AAAA.',
              },
              sintesis: {
                type: 'string',
                description: 'Resumen ejecutivo en mayúsculas del requerimiento.',
              },
              seccionResp: {
                type: 'string',
                description: 'Sección responsable de la Plana Mayor.',
              },
              fechaReq: {
                type: 'string',
                description: 'Fecha límite DD-MMM-AAAA o cadena vacía si no existe plazo.',
              },
              fechaCumpl: { type: 'string', description: 'Por defecto PENDIENTE.' },
            },
            required: [
              'nroRegistro',
              'tipoDoc',
              'unidad',
              'seccion',
              'nroDoc',
              'fecha',
              'sintesis',
              'seccionResp',
              'fechaReq',
              'fechaCumpl',
            ],
          },
        },
      },
      required: ['items'],
    };

    const modelAttempts: Array<{
      model: string;
      thinkingLevel?: 'low' | 'minimal';
      timeoutMs: number;
    }> = [
      { model: 'gemini-3.5-flash-lite', timeoutMs: 32000 },
      { model: 'gemini-4-hydrogen', thinkingLevel: 'low', timeoutMs: 22000 },
    ];

    let responseText: string | undefined;
    let lastError: unknown;

    for (let attempt = 0; attempt < modelAttempts.length; attempt++) {
      const { model, thinkingLevel, timeoutMs } = modelAttempts[attempt];
      let timerId: ReturnType<typeof setTimeout> | undefined;
      try {
        const interaction = await Promise.race([
          ai.interactions.create({
            model,
            input: inputParts,
            system_instruction: systemInstruction,
            store: false,
            stream: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: classificationSchema,
            },
            ...(thinkingLevel
              ? {
                  generation_config: {
                    thinking_level: thinkingLevel,
                  },
                }
              : {}),
          }),
          new Promise<never>((_, reject) => {
            timerId = setTimeout(
              () => reject(new Error(`TIMEOUT_${timeoutMs}MS`)),
              timeoutMs,
            );
          }),
        ]);
        responseText = interaction.output_text;
        lastError = undefined;
        break;
      } catch (err) {
        lastError = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        const isRecoverable =
          errMsg.includes('TIMEOUT_') ||
          errMsg.includes('500') ||
          errMsg.includes('502') ||
          errMsg.includes('503') ||
          errMsg.includes('504') ||
          errMsg.includes('INTERNAL') ||
          errMsg.includes('UNAVAILABLE') ||
          errMsg.includes('DEADLINE_EXCEEDED') ||
          errMsg.includes('429') ||
          errMsg.includes('RESOURCE_EXHAUSTED') ||
          errMsg.includes('404') ||
          errMsg.includes('NOT_FOUND') ||
          errMsg.includes('400') ||
          errMsg.includes('INVALID_ARGUMENT');

        if (!isRecoverable || attempt === modelAttempts.length - 1) {
          throw err;
        }
      } finally {
        if (timerId !== undefined) {
          clearTimeout(timerId);
        }
      }
    }

    if (lastError) {
      throw lastError;
    }

    const parsed = parseJsonResponseText(responseText ?? '{}');
    const rawItems = Array.isArray(parsed.items) ? parsed.items.slice(0, 50) : [];
    if (rawItems.length === 0) {
      return {
        status: 422,
        body: {
          error:
            'La IA no pudo identificar radiogramas o requerimientos legibles en el contenido proporcionado.',
        },
      };
    }

    const classifiedItems: ClassifiedDocumentItem[] = rawItems.map((item, index) => {
      const nroRegistro = buildSequentialRegistro(suggestedRegistro, index);

      return {
        nroRegistro,
        tipoDoc: normalizeUpper(item.tipoDoc, FIELD_LIMITS.tipoDoc) || 'RADIOGRAMA',
        unidad: normalizeUpper(item.unidad, FIELD_LIMITS.unidad) || 'S/D',
        seccion: normalizeUpper(item.seccion, FIELD_LIMITS.seccion) || 'S/S',
        nroDoc: normalizeUpper(item.nroDoc, FIELD_LIMITS.nroDoc) || 'S/N',
        fecha: normalizeUpper(item.fecha, FIELD_LIMITS.fecha) || currentDate,
        sintesis: normalizeUpper(item.sintesis, FIELD_LIMITS.sintesis),
        seccionResp:
          normalizeUpper(item.seccionResp, FIELD_LIMITS.seccionResp) || 'G-3',
        fechaReq: normalizeUpper(item.fechaReq, FIELD_LIMITS.fechaReq),
        fechaCumpl:
          normalizeUpper(item.fechaCumpl, FIELD_LIMITS.fechaCumpl) || 'PENDIENTE',
      };
    });

    return {
      status: 200,
      body: { items: classifiedItems },
    };
  } catch (error) {
    console.error('Error clasificando documento con Gemini:', error);
    const rawMsg =
      error instanceof Error
        ? error.message
        : 'Error inesperado al procesar el documento con Gemini.';

    if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|403/i.test(rawMsg)) {
      return {
        status: 403,
        body: {
          error:
            'La clave GEMINI_API_KEY configurada no es válida o no tiene permisos. Verifica el valor en las variables de entorno y vuelve a desplegar.',
        },
      };
    }

    if (/RESOURCE_EXHAUSTED|429|quota/i.test(rawMsg)) {
      return {
        status: 429,
        body: {
          error:
            'Se alcanzó el límite temporal de solicitudes de la clave GEMINI_API_KEY. Espera unos segundos e intenta nuevamente.',
        },
      };
    }

    return {
      status: 502,
      body: {
        error: `No se pudo procesar el documento con IA: ${rawMsg}`,
      },
    };
  }
}

export interface JsonFilePayload {
  name?: unknown;
  mimeType?: unknown;
  dataBase64?: unknown;
}

export function decodeJsonFilesPayload(rawFiles: unknown): UploadedDocumentFile[] {
  if (!Array.isArray(rawFiles)) return [];
  const decoded: UploadedDocumentFile[] = [];

  for (const entry of rawFiles.slice(0, MAX_FILES_PER_REQUEST)) {
    if (!entry || typeof entry !== 'object') continue;
    const fileObj = entry as JsonFilePayload;
    if (typeof fileObj.dataBase64 !== 'string' || !fileObj.dataBase64.trim()) continue;
    const base64Clean = fileObj.dataBase64.includes(',')
      ? fileObj.dataBase64.slice(fileObj.dataBase64.indexOf(',') + 1)
      : fileObj.dataBase64;
    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_FILE_SIZE_BYTES) continue;

    decoded.push({
      originalname:
        typeof fileObj.name === 'string' && fileObj.name.trim()
          ? fileObj.name.trim()
          : `archivo_${decoded.length + 1}`,
      mimetype:
        typeof fileObj.mimeType === 'string' && fileObj.mimeType.trim()
          ? fileObj.mimeType.trim()
          : 'application/octet-stream',
      buffer,
    });
  }

  return decoded;
}
