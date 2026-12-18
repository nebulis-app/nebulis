import { Router, Request, Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireAdmin } from '../middleware/auth.js';
import { ApkKeyError, extractConnectionKey } from '../lib/seestar/apkKey.js';
import { connectionKeyStatus, deleteConnectionKey, saveConnectionKey } from '../lib/seestar/connectionKey.js';
import { log } from '../lib/logger.js';

/** The app file can be over a gigabyte (an XAPK carries every split). Two gigabytes is room to spare, not a target. */
const MAX_APP_FILE_BYTES = 2 * 1024 * 1024 * 1024;

/** Mounted at /seestar/connection-key. The key the server uses to command a Seestar on port 4700. */
export const seestarKeyRouter = Router();

const upload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) => cb(null, `nebulis_seestar_app_${randomUUID()}`),
  }),
  limits: { fileSize: MAX_APP_FILE_BYTES, files: 1 },
});

/** Whether a key is imported, and its fingerprint. The key itself is never sent anywhere. */
seestarKeyRouter.get('/', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(connectionKeyStatus());
});

/** Takes the official Seestar app file (.apk or .xapk) as the `file` field, reads the key out of it and keeps only the key. */
seestarKeyRouter.post('/', requireAdmin, (req: Request, res: Response) => {
  upload.single('file')(req, res, (uploadErr: unknown) => {
    const file = req.file;
    const cleanup = (): void => {
      if (file) fs.rmSync(file.path, { force: true });
    };
    if (uploadErr) {
      cleanup();
      if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
        res.apiError(413, 'FILE_TOO_LARGE', 'That file is too large to be the Seestar app.');
        return;
      }
      log.warn({ err: uploadErr }, '[seestar-key] upload failed');
      res.apiError(400, 'UPLOAD_FAILED', 'The file could not be received. Try again.');
      return;
    }
    if (!file) {
      res.apiError(422, 'VALIDATION_ERROR', 'Choose the Seestar app file (.apk or .xapk).');
      return;
    }
    // The file holds ZWO's private key; keep it readable only by this process while it is on disk.
    try { fs.chmodSync(file.path, 0o600); } catch { /* the cleanup still removes it */ }
    void (async () => {
      try {
        const pem = await extractConnectionKey(file.path, { preferFingerprint: process.env.NEBULIS_SEESTAR_KEY_SHA256 });
        const status = saveConnectionKey(pem);
        log.info({ fingerprint: status.fingerprint, originalName: path.basename(file.originalname) }, '[seestar-key] connection key imported');
        res.apiSuccess(status);
      } catch (err) {
        if (err instanceof ApkKeyError) {
          res.apiError(422, err.code, err.message);
          return;
        }
        log.error({ err }, '[seestar-key] import failed');
        res.apiError(500, 'IMPORT_FAILED', 'The file could not be read.');
      } finally {
        cleanup();
      }
    })();
  });
});

seestarKeyRouter.delete('/', requireAdmin, (_req: Request, res: Response) => {
  deleteConnectionKey();
  log.info('[seestar-key] connection key removed');
  res.apiSuccess(connectionKeyStatus());
});
