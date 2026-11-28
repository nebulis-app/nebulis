/**
 * Move a file, falling back to copy + unlink when the two paths sit on different
 * devices. `fs.rename` refuses across mounts with EXDEV, and the library, the
 * processed folder and an archive disk can each be on their own mount.
 *
 * One helper because the fallback had been pasted five times, and a fix to one
 * copy would not reach the others.
 */
import fs from 'fs';
import { isErrnoException } from '../errors.js';

export function moveFileAcrossDevices(sourcePath: string, destPath: string): void {
  try {
    fs.renameSync(sourcePath, destPath);
  } catch (err) {
    if (isErrnoException(err) && err.code === 'EXDEV') {
      fs.copyFileSync(sourcePath, destPath);
      fs.unlinkSync(sourcePath);
      return;
    }
    throw err;
  }
}
