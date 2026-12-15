import type { IncomingMessage, ServerResponse } from 'http';
import multer from 'multer';
import {
  classifyDocumentPayload,
  MAX_FILE_SIZE_BYTES,
  type UploadedDocumentFile,
} from './_lib/classifyDocument.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
});

const uploadSingleFile = upload.single('file');

interface MultipartRequest extends IncomingMessage {
  body?: Record<string, unknown>;
  file?: UploadedDocumentFile;
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function runMulter(req: MultipartRequest, res: ServerResponse): Promise<void> {
  return new Promise((resolve, reject) => {
    uploadSingleFile(req as never, res as never, (err: unknown) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

export default async function handler(req: MultipartRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método no permitido.' });
    return;
  }

  try {
    await runMulter(req, res);
  } catch (uploadErr) {
    if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
      sendJson(res, 400, {
        error: 'El archivo adjunto supera el límite máximo permitido de 15 MB.',
      });
      return;
    }
    sendJson(res, 400, {
      error:
        uploadErr instanceof Error
          ? uploadErr.message
          : 'No se pudo recibir el archivo adjunto.',
    });
    return;
  }

  const result = await classifyDocumentPayload({
    rawText: req.body?.rawText,
    suggestedRegistro: req.body?.suggestedRegistro,
    currentDate: req.body?.currentDate,
    uploadedFile: req.file,
  });

  sendJson(res, result.status, result.body);
}
