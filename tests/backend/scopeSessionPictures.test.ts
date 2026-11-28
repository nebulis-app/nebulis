import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PICTURE_DIR, deletePicture, picturePath, readPicture, savePicture } from '../../server/lib/seestar/scopeSessionPictures.js';
import { telemetryFixture } from './helpers/scopeTelemetryFixture.js';
import { addSample, deleteSession, listSessions, pruneBefore, sampleFrom, setSessionPicture, startSession, endSession } from '../../server/lib/seestar/scopeLogStore.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const scopeIds: string[] = [];
const newScope = () => { const id = `pic-test-${randomUUID()}`; scopeIds.push(id); return id; };

afterEach(() => {
  for (const id of scopeIds.splice(0)) for (const s of listSessions(id, 1000)) deleteSession(id, s.id);
});

describe('session picture paths refuse anything that is not a session id', () => {
  for (const bad of ['.', '..', '../x', '..%2Fx', '%2e%2e', '/etc/passwd', 'abc', `${randomUUID()}/../x`, `${randomUUID()}.jpg`, '']) {
    it(`refuses ${JSON.stringify(bad)}`, () => {
      expect(picturePath(bad)).toBeNull();
      expect(savePicture(bad, JPEG)).toBeNull();
      expect(readPicture(bad)).toBeNull();
      expect(() => deletePicture(bad)).not.toThrow();
    });
  }

  it('places a session id directly in the folder', () => {
    const id = randomUUID();
    expect(path.dirname(picturePath(id) ?? '')).toBe(PICTURE_DIR);
    expect(savePicture(id, JPEG)).toBe(`${id}.jpg`);
    expect(readPicture(id)).toEqual(JPEG);
    deletePicture(id);
    expect(readPicture(id)).toBeNull();
  });
});

/** A finished session, `daysAgo` old, with one reading and a picture. */
function finished(scope: string, daysAgo: number): string {
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  const id = startSession({ telescopeId: scope, night: '2026-10-01', reason: 'capture', target: 'M42', at });
  addSample(id, sampleFrom(telemetryFixture(), at, null, null));
  endSession(id, at);
  setSessionPicture(id, savePicture(id, JPEG) ?? '');
  return id;
}

describe('removing sessions removes their pictures and nothing else', () => {
  it('prune deletes the pictures of the sessions it drops, keeps the rest, and leaves a stray file alone', () => {
    const scope = newScope();
    const old = finished(scope, 400);
    const kept = finished(scope, 1);
    const stray = path.join(PICTURE_DIR, `${randomUUID()}.jpg`);
    fs.writeFileSync(stray, JPEG);
    try {
      pruneBefore(new Date(Date.now() - 200 * 86_400_000));
      expect(readPicture(old)).toBeNull();
      expect(readPicture(kept)).toEqual(JPEG);
      expect(fs.existsSync(stray)).toBe(true);
    } finally {
      fs.rmSync(stray, { force: true });
    }
  });

  it('deleting one session deletes its picture only', () => {
    const scope = newScope();
    const a = finished(scope, 1);
    const b = finished(scope, 1);
    deleteSession(scope, a);
    expect(readPicture(a)).toBeNull();
    expect(readPicture(b)).toEqual(JPEG);
  });

  it('a session that ends with no readings is dropped with its picture', () => {
    const scope = newScope();
    const id = startSession({ telescopeId: scope, night: '2026-10-01', reason: 'capture', target: 'M42', at: new Date() });
    savePicture(id, JPEG);
    endSession(id, new Date());
    expect(readPicture(id)).toBeNull();
    expect(listSessions(scope)).toHaveLength(0);
  });
});
