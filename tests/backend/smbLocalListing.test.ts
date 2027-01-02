/** A USB-connected telescope: the listing gives folders a date, which is how the newest capture folder is told apart. */
import { afterAll, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { localListDir } from '../../server/lib/smb.local';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-usb-listing-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

it('dates folders as well as files', async () => {
  fs.mkdirSync(path.join(root, 'MyWorks', 'M31_sub'), { recursive: true });
  const [folder] = await localListDir('MyWorks', { localPath: root });

  expect(folder.type).toBe('dir');
  expect(Date.parse(folder.mtime ?? '')).toBeGreaterThan(0);
});
