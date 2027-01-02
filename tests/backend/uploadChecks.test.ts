import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuthCreateUserBodySchema, AuthRegisterBodySchema } from '../../server/lib/authSchemas';
import { isUnreadablePicture } from '../../server/lib/imageIntegrity';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-upload-check-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = (name: string, bytes: Buffer | string) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, bytes);
  return p;
};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x11, 0xff, 0xd9]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const TIFF = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);

describe('a picture added by hand', () => {
  it('is refused when it is not a picture', async () => {
    expect(await isUnreadablePicture('fake.jpg', file('fake.jpg', 'just some text'))).toBe(true);
    expect(await isUnreadablePicture('zero.png', file('zero.png', ''))).toBe(true);
    expect(await isUnreadablePicture('zero.xisf', file('zero.xisf', ''))).toBe(true);
    expect(await isUnreadablePicture('cut.jpg', file('cut.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x11])))).toBe(true);
  });

  it('is taken when it is one, even under the wrong picture ending, and other formats are not judged', async () => {
    for (const [name, bytes] of [['a.jpg', JPEG], ['a.png', PNG], ['a.tif', TIFF], ['png-inside.jpg', PNG]] as const) {
      expect(await isUnreadablePicture(name, file(name, bytes))).toBe(false);
    }
    expect(await isUnreadablePicture('a.xisf', file('a.xisf', 'XISF0100'))).toBe(false);
  });
});

describe('a new username', () => {
  it('loses the spaces around it, so it cannot pass as another name', () => {
    for (const schema of [AuthCreateUserBodySchema, AuthRegisterBodySchema]) {
      expect(schema.parse({ username: ' demo ', password: 'secret-1' }).username).toBe('demo');
      expect(schema.safeParse({ username: 'ab   ', password: 'secret-1' }).success).toBe(false);
    }
  });
});
