import 'dotenv/config';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  classifyDocumentPayload,
  decodeJsonFilesPayload,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_REQUEST,
} from './api/_lib/classifyDocument.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_REQUEST,
  },
});

const uploadAnyFiles = upload.any();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    const rawKey =
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.API_KEY ||
      '';
    const aiConfigured = Boolean(rawKey.trim().replace(/^["']|["']$/g, ''));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, status: 'online', aiConfigured });
  });

  app.post('/api/classify-document', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const contentType = String(req.headers['content-type'] || '').toLowerCase();

    if (contentType.includes('application/json')) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const uploadedFiles = decodeJsonFilesPayload(body.files);
      const result = await classifyDocumentPayload({
        rawText: body.rawText,
        suggestedRegistro: body.suggestedRegistro,
        currentDate: body.currentDate,
        uploadedFiles,
      });
      res.status(result.status).json(result.body);
      return;
    }

    uploadAnyFiles(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({
            error: 'El archivo adjunto supera el límite máximo permitido de 15 MB.',
          });
          return;
        }
        res.status(400).json({
          error:
            uploadErr instanceof Error
              ? uploadErr.message
              : 'No se pudo recibir el archivo adjunto.',
        });
        return;
      }

      const filesList = Array.isArray(req.files)
        ? req.files
        : req.file
          ? [req.file]
          : [];

      const result = await classifyDocumentPayload({
        rawText: req.body?.rawText,
        suggestedRegistro: req.body?.suggestedRegistro,
        currentDate: req.body?.currentDate,
        uploadedFiles: filesList,
      });

      res.status(result.status).json(result.body);
    });
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Ruta de API no encontrada.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Error en ruta /api:', err);
    const message = err instanceof Error ? err.message : 'Error interno del servidor.';
    res.status(500).json({ error: message });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor activo en http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
