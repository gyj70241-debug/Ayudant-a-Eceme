import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import mammoth from 'mammoth';
import path from 'path';

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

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
  uploadedFile?: UploadedDocumentFile;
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
  | { status: 400 | 422 | 500 | 502; body: { error: string } };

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

export async function classifyDocumentPayload(
  input: ClassifyDocumentInput,
): Promise<ClassifyDocumentResult> {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return {
        status: 500,
        body: {
          error:
            'No se encontró la clave GEMINI_API_KEY en el servidor. Configura GEMINI_API_KEY en las variables de entorno.',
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
    const uploadedFile = input.uploadedFile;

    if (!rawText && !uploadedFile) {
      return {
        status: 400,
        body: {
          error:
            'Debes pegar el texto del radiograma o adjuntar un archivo PDF o Word (.docx) antes de procesar.',
        },
      };
    }

    if (rawText.length > 25000) {
      return {
        status: 400,
        body: {
          error:
            'El texto del documento excede el límite máximo permitido (25,000 caracteres).',
        },
      };
    }

    const systemInstruction = `Eres un oficial especialista en mesa de partes y Plana Mayor del Ejército de Bolivia.
Tu tarea es extraer, disgregar y clasificar con rigor administrativo militar toda la información de radiogramas, oficios, directivas o circulares recibidos en la Unidad (ya sea en texto plano, documentos Word, archivos PDF digitales/escaneados o fotografías/capturas de pantalla).

IMPORTANTE — DISGREGACIÓN DE MÚLTIPLES DOCUMENTOS O REQUERIMIENTOS:
- Un mismo archivo o texto puede contener UNO o VARIOS radiogramas/documentos independientes, o múltiples disposiciones diferenciadas dirigidas a distintas secciones de la Plana Mayor.
- Analiza TODO el documento de inicio a fin. Si identificas más de un radiograma, oficio o requerimiento independiente (por ejemplo, varios radiogramas en distintas páginas/bloques o distintas órdenes asignables a diferentes secciones responsables), DEBES disgregar cada uno como un objeto separado dentro del arreglo "items", respetando su orden de aparición.
- Si el archivo contiene un único radiograma o una sola disposición unificada, devuelve exactamente 1 elemento en "items".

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

    let contents:
      | string
      | {
          parts: Array<
            | { inlineData: { mimeType: string; data: string } }
            | { text: string }
          >;
        };

    if (uploadedFile) {
      const originalName = uploadedFile.originalname.toLowerCase();
      const ext = path.extname(originalName);
      const mime = uploadedFile.mimetype.toLowerCase();

      const isPdf = ext === '.pdf' || mime === 'application/pdf';
      const isDocx =
        ext === '.docx' ||
        mime ===
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const isLegacyDoc = ext === '.doc' || mime === 'application/msword';

      const imageMimeType =
        ext === '.png' || mime === 'image/png'
          ? 'image/png'
          : ext === '.webp' || mime === 'image/webp'
            ? 'image/webp'
            : ext === '.jpg' ||
                ext === '.jpeg' ||
                mime === 'image/jpeg' ||
                mime === 'image/jpg'
              ? 'image/jpeg'
              : null;

      if (isLegacyDoc) {
        return {
          status: 400,
          body: {
            error:
              'El formato Word antiguo (.doc) no es compatible. Guarda el documento como .docx o .pdf e inténtalo nuevamente.',
          },
        };
      }

      if (!isPdf && !isDocx && !imageMimeType) {
        return {
          status: 400,
          body: {
            error:
              'Formato de archivo no compatible. Adjunta un archivo PDF (.pdf), Word (.docx) o una imagen (.jpg, .png, .webp).',
          },
        };
      }

      if (isPdf) {
        const pdfPrompt = rawText
          ? `Analiza y clasifica íntegramente el documento PDF adjunto (incluyendo texto seleccionable o páginas escaneadas). Toma en cuenta también este texto o indicación adicional del operador:\n\n${rawText}`
          : 'Analiza y clasifica íntegramente el documento PDF adjunto (incluyendo texto seleccionable o páginas escaneadas).';

        contents = {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: uploadedFile.buffer.toString('base64'),
              },
            },
            { text: pdfPrompt },
          ],
        };
      } else if (imageMimeType) {
        const imagePrompt = rawText
          ? `Lee con precisión todo el texto impreso, sellos, fechas, numeración y disposiciones visibles en esta fotografía o captura del documento militar. Toma en cuenta también esta nota adicional del operador:\n\n${rawText}`
          : 'Lee con precisión todo el texto impreso, sellos, fechas, numeración y disposiciones visibles en esta fotografía o captura del documento militar y clasifícalo en el formato JSON solicitado.';

        contents = {
          parts: [
            {
              inlineData: {
                mimeType: imageMimeType,
                data: uploadedFile.buffer.toString('base64'),
              },
            },
            { text: imagePrompt },
          ],
        };
      } else {
        const mammothResult = await mammoth.extractRawText({
          buffer: uploadedFile.buffer,
        });
        const extractedDocxText = (mammothResult.value || '').trim();

        if (!extractedDocxText && !rawText) {
          return {
            status: 400,
            body: {
              error:
                'El archivo Word (.docx) no contiene texto legible para analizar.',
            },
          };
        }

        const combinedText = [
          extractedDocxText
            ? `CONTENIDO EXTRAÍDO DEL DOCUMENTO WORD (${uploadedFile.originalname}):\n${extractedDocxText.slice(0, 60000)}`
            : '',
          rawText ? `TEXTO ADICIONAL DEL OPERADOR:\n${rawText}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        contents = `Analiza y clasifica el siguiente documento militar:\n\n${combinedText}`;
      }
    } else {
      contents = `Analiza y clasifica el siguiente documento militar:\n\n${rawText}`;
    }

    const classificationSchema = {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          description:
            'Arreglo de documentos, radiogramas o requerimientos disgregados en orden de aparición.',
          items: {
            type: Type.OBJECT,
            properties: {
              nroRegistro: {
                type: Type.STRING,
                description:
                  'N° REGISTRO explícito si existe en ese elemento, o cadena vacía "" si debe autogenerarse.',
              },
              tipoDoc: {
                type: Type.STRING,
                description:
                  'Tipo de documento (RADIOGRAMA, OFICIO, DIRECTIVA, CIRCULAR, etc.).',
              },
              unidad: {
                type: Type.STRING,
                description: 'Unidad de origen.',
              },
              seccion: {
                type: Type.STRING,
                description: 'Sección de origen.',
              },
              nroDoc: {
                type: Type.STRING,
                description: 'Número de documento o S/N.',
              },
              fecha: {
                type: Type.STRING,
                description: 'Fecha de emisión en formato DD-MMM-AAAA.',
              },
              sintesis: {
                type: Type.STRING,
                description:
                  'Resumen ejecutivo en mayúsculas de la disposición o requerimiento.',
              },
              seccionResp: {
                type: Type.STRING,
                description:
                  'Sección responsable de la Plana Mayor (G-1, G-2, G-3, G-4, SAAD G-4, SAC., SIPD., SFAC., u otra).',
              },
              fechaReq: {
                type: Type.STRING,
                description:
                  'Fecha límite en formato DD-MMM-AAAA o cadena vacía si no existe plazo.',
              },
              fechaCumpl: {
                type: Type.STRING,
                description: 'Por defecto PENDIENTE.',
              },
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
      thinkingLevel: ThinkingLevel;
      timeoutMs: number;
    }> = [
      { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 18000 },
      { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 35000 },
    ];

    let responseText: string | undefined;
    let lastError: unknown;

    for (let attempt = 0; attempt < modelAttempts.length; attempt++) {
      const { model, thinkingLevel, timeoutMs } = modelAttempts[attempt];
      try {
        const response = await Promise.race([
          ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: classificationSchema,
              thinkingConfig: { thinkingLevel },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`TIMEOUT_${timeoutMs}MS`)),
              timeoutMs,
            ),
          ),
        ]);
        responseText = response.text;
        lastError = undefined;
        break;
      } catch (err) {
        lastError = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        const isRecoverable =
          errMsg.includes('TIMEOUT_') ||
          errMsg.includes('503') ||
          errMsg.includes('UNAVAILABLE') ||
          errMsg.includes('429') ||
          errMsg.includes('RESOURCE_EXHAUSTED') ||
          errMsg.includes('404') ||
          errMsg.includes('NOT_FOUND');

        if (!isRecoverable || attempt === modelAttempts.length - 1) {
          throw err;
        }
      }
    }

    if (lastError) {
      throw lastError;
    }

    const rawJson = (responseText ?? '{}').trim();
    const parsed = JSON.parse(rawJson) as {
      items?: Array<Record<string, unknown>>;
    };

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
    const message =
      error instanceof Error
        ? error.message
        : 'Error inesperado al procesar el documento con Gemini.';
    return {
      status: 502,
      body: {
        error: `No se pudo procesar el documento con IA: ${message}`,
      },
    };
  }
}
