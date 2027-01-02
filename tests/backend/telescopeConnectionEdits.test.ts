/** A connection edited under Manage connections keeps its address when the telescope's other settings are saved. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-connection-edits-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import db from '../../server/lib/db';
import { createProfile, getProfileById, updateProfile } from '../../server/lib/telescopes';
import { addTransport, deleteTransport, getTransportsForProfile, updateTransport } from '../../server/lib/telescopeTransports';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));
beforeEach(() => {
  db.prepare('DELETE FROM telescopeTransports').run();
  db.prepare('DELETE FROM telescopeProfiles').run();
});

const seestar = () => createProfile({
  name: 'S50', kind: 'seestar-s50', connectionType: 'smb', hostname: '192.0.2.10', shareName: 'EMMC Images', username: 'guest', password: 'old',
});
const transports = (id: string, kind: string) => getTransportsForProfile(id).filter(t => t.kind === kind);

describe('saving a telescope after its connection was edited', () => {
  it('leaves the edited connection alone when an unrelated setting is saved', () => {
    const { id } = seestar();
    updateTransport(transports(id, 'smb')[0].id, { hostname: '192.0.2.99', shareName: 'Other', password: 'new' });

    updateProfile(id, { autoImportEnabled: false });

    expect(transports(id, 'smb')).toMatchObject([{ hostname: '192.0.2.99', shareName: 'Other', password: 'new' }]);
  });

  it('shows the edited address in Edit Telescope, so saving that window keeps it', () => {
    const { id } = seestar();
    updateTransport(transports(id, 'smb')[0].id, { hostname: '192.0.2.99', shareName: 'Other' });

    const shown = getProfileById(id)!;
    expect(shown).toMatchObject({ hostname: '192.0.2.99', shareName: 'Other' });
    updateProfile(id, { name: 'Renamed', hostname: shown.hostname, shareName: shown.shareName, username: shown.username });

    expect(transports(id, 'smb')).toMatchObject([{ hostname: '192.0.2.99', shareName: 'Other' }]);
  });

  it('keeps an edited USB path', () => {
    const { id } = createProfile({ name: 'D3', kind: 'dwarf-3', connectionType: 'local', hostname: '', localPath: '/Volumes/OLD' });
    updateTransport(transports(id, 'local')[0].id, { localPath: '/Volumes/NEW' });

    updateProfile(id, { importFits: false });

    expect(transports(id, 'local')).toMatchObject([{ localPath: '/Volumes/NEW' }]);
    expect(getProfileById(id)!.localPath).toBe('/Volumes/NEW');
  });

  it('still carries an address typed in Edit Telescope through to the connection', () => {
    const { id } = seestar();
    updateProfile(id, { hostname: '192.0.2.50' });
    expect(transports(id, 'smb')).toMatchObject([{ hostname: '192.0.2.50', shareName: 'EMMC Images', password: 'old' }]);
  });

  it('changes only the connection it stands for when there are two of a kind', () => {
    const { id } = seestar();
    addTransport(id, { kind: 'smb', hostname: '192.0.2.77', shareName: 'Second' });

    updateProfile(id, { hostname: '192.0.2.50' });

    expect(transports(id, 'smb').map(t => t.hostname).sort()).toEqual(['192.0.2.50', '192.0.2.77']);
  });

  it('does not bring back a connection that was removed', () => {
    const { id, hostname, shareName } = seestar();
    addTransport(id, { kind: 'local', localPath: '/Volumes/S50' });
    deleteTransport(transports(id, 'smb')[0].id);

    updateProfile(id, { name: 'Renamed', hostname, shareName, connectionType: 'smb' });

    expect(transports(id, 'smb')).toEqual([]);
  });
});
