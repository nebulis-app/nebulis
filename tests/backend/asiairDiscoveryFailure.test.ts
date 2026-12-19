import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { SmbEntry } from '../../server/lib/smb';

const list = vi.hoisted(() => vi.fn<(dir: string) => Promise<SmbEntry[]>>());
vi.mock('../../server/lib/smb', async (orig) => ({ ...(await orig<typeof import('../../server/lib/smb')>()), smbListDir: list }));
vi.mock('../../server/lib/smb.js', async (orig) => ({ ...(await orig<typeof import('../../server/lib/smb.js')>()), smbListDir: list }));

import { discoverAsiairObjects, resolveAsiairRoot, clearAsiairRootCache } from '../../server/lib/walkers/asiairWalker';
import type { TelescopeProfile } from '../../server/lib/telescopes';

const profile = { id: 'asiair', name: 'ASIAIR', kind: 'asiair', connectionType: 'smb', hostname: 'h', shareName: 's' } as unknown as TelescopeProfile;
const dir = (name: string): SmbEntry => ({ name, type: 'dir' } as SmbEntry);
const down = () => Promise.reject(new Error('SMB connection failed: NT_STATUS_CONNECTION_RESET'));

/** A share holding Autorun/Light/M42 and Plan/Light/M31. */
function share(dirPath: string): Promise<SmbEntry[]> {
  const tree: Record<string, SmbEntry[]> = {
    '': [dir('Autorun'), dir('Plan')],
    Autorun: [dir('Light')],
    'Autorun/Light': [dir('M42')],
    Plan: [dir('Light')],
    'Plan/Light': [dir('M31')],
  };
  return Promise.resolve(tree[dirPath] ?? []);
}

beforeEach(() => {
  list.mockReset();
  clearAsiairRootCache();
});

describe('ASIAIR discovery when the share does not answer (#180)', () => {
  it('fails instead of reporting a successful import of nothing', async () => {
    list.mockImplementation(down);
    await expect(discoverAsiairObjects(profile)).rejects.toThrow('NT_STATUS_CONNECTION_RESET');
  });

  it('still finds the other targets when one folder below the top cannot be read', async () => {
    list.mockImplementation(d => (d === 'Plan/Light' ? down() : share(d)));
    const objects = await discoverAsiairObjects(profile);
    expect(objects.map(o => o.folderName)).toEqual(['M42']);
  });

  it('does not keep the guessed root after a failed probe', async () => {
    list.mockImplementation(down);
    expect(await resolveAsiairRoot(profile)).toBe('');
    list.mockImplementation(d => (d === '' ? Promise.resolve([dir('ASIAir')]) : d === 'ASIAir' ? Promise.resolve([dir('Autorun')]) : share(d)));
    expect(await resolveAsiairRoot(profile)).toBe('ASIAir');
  });
});
