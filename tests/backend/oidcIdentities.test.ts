import { describe, it, expect, beforeEach } from 'vitest';
import db from '../../server/lib/db';
import { createOidcUser, deleteUser, loginUser, OIDC_PASSWORD_SENTINEL, registerUser } from '../../server/lib/auth';
import {
  findUserIdByIdentity,
  linkIdentity,
  listIdentities,
  touchIdentity,
  unlinkIdentity,
} from '../../server/lib/oidc/identities';

const ISS = 'https://idp.example.com';

describe('OIDC identities', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM users').run();
    db.prepare('DELETE FROM userIdentities').run();
  });

  it('links and finds by issuer+subject', () => {
    const a = createOidcUser({ preferredUsername: 'alice' }, 'viewer');
    const r = linkIdentity(a.id, ISS, 'sub-a', 'alice@example.com');
    expect(r.ok).toBe(true);
    expect(findUserIdByIdentity(ISS, 'sub-a')).toBe(a.id);
    expect(findUserIdByIdentity(ISS, 'sub-other')).toBeUndefined();
    expect(findUserIdByIdentity('https://other.example.com', 'sub-a')).toBeUndefined();
    // Relinking the same pair to the same user is a no-op success.
    expect(linkIdentity(a.id, ISS, 'sub-a', 'alice@example.com').ok).toBe(true);
    expect(listIdentities(a.id)).toHaveLength(1);
    expect(listIdentities(a.id)[0]).toMatchObject({ issuer: ISS, email: 'alice@example.com', lastLoginAt: null });
    touchIdentity(ISS, 'sub-a');
    expect(listIdentities(a.id)[0].lastLoginAt).toBeTypeOf('number');
  });

  it('refuses to link a pair owned by another user', () => {
    const a = createOidcUser({ preferredUsername: 'alice' }, 'viewer');
    const b = createOidcUser({ preferredUsername: 'bob' }, 'viewer');
    linkIdentity(a.id, ISS, 'sub-a', '');
    expect(linkIdentity(b.id, ISS, 'sub-a', '')).toEqual({ ok: false, reason: 'already_linked' });
    expect(findUserIdByIdentity(ISS, 'sub-a')).toBe(a.id);
  });

  it("unlink only removes the caller's own identity", () => {
    const a = createOidcUser({ preferredUsername: 'alice' }, 'viewer');
    const b = createOidcUser({ preferredUsername: 'bob' }, 'viewer');
    const r = linkIdentity(a.id, ISS, 'sub-a', '');
    if (!r.ok) throw new Error('link failed');
    expect(unlinkIdentity(b.id, r.id)).toBe(false);
    expect(findUserIdByIdentity(ISS, 'sub-a')).toBe(a.id);
    expect(unlinkIdentity(a.id, r.id)).toBe(true);
    expect(findUserIdByIdentity(ISS, 'sub-a')).toBeUndefined();
  });

  it('deleteUser removes identities', () => {
    const a = createOidcUser({ preferredUsername: 'alice' }, 'viewer');
    linkIdentity(a.id, ISS, 'sub-a', '');
    expect(deleteUser(a.id)).toBe(true);
    expect(findUserIdByIdentity(ISS, 'sub-a')).toBeUndefined();
    const count = db.prepare('SELECT COUNT(*) AS c FROM userIdentities').get() as { c: number };
    expect(count.c).toBe(0);
  });

  it('loginUser rejects oidc sentinel', async () => {
    const a = createOidcUser({ preferredUsername: 'alice' }, 'viewer');
    const row = db.prepare('SELECT passwordHash FROM users WHERE id = ?').get(a.id) as { passwordHash: string };
    expect(row.passwordHash).toBe(OIDC_PASSWORD_SENTINEL);
    await expect(loginUser('alice', '!oidc')).rejects.toThrow('Invalid username or password');
    await expect(loginUser('alice', '')).rejects.toThrow('Invalid username or password');
  });

  it('createOidcUser de-duplicates usernames', async () => {
    await registerUser('alice', 'password1');
    const a2 = createOidcUser({ preferredUsername: 'Alice' }, 'viewer');
    expect(a2.username).toBe('alice-2');
    const a3 = createOidcUser({ preferredUsername: 'alice' }, 'viewer');
    expect(a3.username).toBe('alice-3');
    expect(a3.role).toBe('viewer');
  });

  it('createOidcUser falls back to email local part, then "user", and cleans characters', () => {
    expect(createOidcUser({ email: 'Carol.Smith@example.com' }, 'viewer').username).toBe('carol.smith');
    expect(createOidcUser({}, 'viewer').username).toBe('user');
    expect(createOidcUser({ preferredUsername: 'Dé Ve' }, 'viewer').username).toBe('dve');
    expect(createOidcUser({ preferredUsername: 'x' }, 'viewer').username).toHaveLength(3);
    const named = createOidcUser({ preferredUsername: 'erin', name: 'Erin Q', email: 'ERIN@Example.com', emailVerified: true }, 'viewer');
    expect(named.displayName).toBe('Erin Q');
    expect(named.email).toBe('erin@example.com');
  });
});
