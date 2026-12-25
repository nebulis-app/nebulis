import { Router, Request, Response } from 'express';
import { registerUser, loginUser, verifyToken, endSession, verifyApiKey, API_KEY_PREFIX, getUserById, getUserCount, getAllUsers, deleteUser, updateUserPassword, updateUserRole, updateUserProfile, getUserTokenVersion, isOnlyPasswordAdmin } from '../lib/auth.js';
import { listIdentities, unlinkIdentity } from '../lib/oidc/identities.js';
import { requireAdmin } from '../middleware/auth.js';
import { clearSessionCookie, sessionToken, setSessionCookie } from '../lib/sessionCookie.js';
import { isDeviceActive, touchDevice, revokeAllDevicesForUser } from '../lib/devicePairing.js';
import { logEvent } from '../lib/systemLog.js';
import { getPublicOidcInfo } from '../lib/oidc/config.js';
import { authRateLimit as rateLimit, clientIp, noteAuthFailure as noteFailure } from '../middleware/authRateLimit.js';
import { isRecord } from '../lib/typeGuards.js';
import {
  AuthCreateUserBodySchema,
  AuthLoginBodySchema,
  AuthPasswordBodySchema,
  AuthProfileBodySchema,
  AuthRegisterBodySchema,
  AuthRoleBodySchema,
} from '../lib/authSchemas.js';

const router = Router();

// getUserCount() > 0 and the eventual insert inside registerUser() are
// separated by an await (bcrypt.hash), so two concurrent first-registration
// requests could both observe count === 0 and both create an admin account
// (CODE_AUDIT.md Finding 10). Serializing the whole check-then-register
// sequence through this process-local queue closes the window — the server
// is a single Node process, so this is sufficient without a DB-level lock.
let registrationQueue: Promise<void> = Promise.resolve();
function serializeFirstRegistration<T>(fn: () => Promise<T>): Promise<T> {
  const run = registrationQueue.then(fn);
  registrationQueue = run.then(() => undefined, () => undefined);
  return run;
}

class RegistrationClosedError extends Error {}
class RegisterValidationError extends Error {}

// Register the first user (setup only — closed once any account exists).
// Subsequent accounts must be created by an admin via POST /users.
router.post('/register', rateLimit, async (req: Request, res: Response) => {
  try {
    const result = await serializeFirstRegistration(async () => {
      if (getUserCount() > 0) {
        throw new RegistrationClosedError();
      }
      const parsed = AuthRegisterBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new RegisterValidationError(parsed.error.issues[0]?.message ?? 'Invalid request body');
      }
      const { username, password, displayName, email } = parsed.data;
      return registerUser(username, password, displayName, email);
    });
    logEvent({
      category: 'auth',
      event: 'first_user_registered',
      message: `Created the first account, "${result.user.username}".`,
      userId: result.user.id,
      username: result.user.username,
      ip: clientIp(req),
    });
    // Same as login: the web app keeps no token, only this cookie. Without it the setup wizard's
    // later steps (Finish Setup saves settings) are sent anonymous and fail with 401.
    setSessionCookie(res, result.token);
    res.apiSuccess(result);
  } catch (err: unknown) {
    if (err instanceof RegistrationClosedError) {
      res.apiError(403, 'REGISTRATION_CLOSED', 'Registration is closed. Ask an admin to create your account.');
      return;
    }
    if (err instanceof RegisterValidationError) {
      res.apiError(422, 'VALIDATION_ERROR', err.message);
      return;
    }
    noteFailure(req);
    const message = err instanceof Error ? err.message : 'Registration failed';
    res.apiError(400, 'REGISTRATION_FAILED', message);
  }
});

// Login
router.post('/login', rateLimit, async (req: Request, res: Response) => {
  const ip = clientIp(req);
  const userAgent = req.headers['user-agent'] ?? 'unknown';

  const parsed = AuthLoginBodySchema.safeParse(req.body);
  if (!parsed.success) {
    console.warn('[auth] login_attempt outcome=missing_credentials ip=%s ua=%s', ip, userAgent);
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }

  try {
    const { username, password } = parsed.data;
    const result = await loginUser(username, password);
    console.log('[auth] login_attempt outcome=success username=%s ip=%s ua=%s', username, ip, userAgent);
    logEvent({
      category: 'auth',
      event: 'login_success',
      message: `Signed in as "${username}".`,
      userId: result.user.id,
      username: result.user.username,
      ip,
    });
    setSessionCookie(res, result.token);
    res.apiSuccess(result);
  } catch (err: unknown) {
    noteFailure(req);
    const username = isRecord(req.body) ? req.body.username : undefined;
    const usernameStr = typeof username === 'string' ? username : 'unknown';
    const message = err instanceof Error ? err.message : 'Login failed';
    console.warn('[auth] login_attempt outcome=failure username=%s ip=%s ua=%s error=%s', usernameStr, ip, userAgent, message);
    logEvent({
      category: 'auth',
      event: 'login_failed',
      level: 'warning',
      message: `Failed sign-in attempt for "${usernameStr}".`,
      username: usernameStr,
      ip,
    });
    res.apiError(401, 'LOGIN_FAILED', message);
  }
});

/** Ends the sign-in on the server, for the web's cookie and an app's Bearer token alike, and clears the cookie. */
router.post('/logout', (req: Request, res: Response) => {
  const bearer = (req.headers.authorization ?? '').match(/^Bearer\s+(\S+)$/i)?.[1];
  for (const token of [sessionToken(req), bearer]) if (token) endSession(token);
  clearSessionCookie(res);
  res.apiSuccess({ ok: true });
});

/** A personal API key sent as `X-API-Key`, or as `Authorization: Bearer neb-…`. */
function apiKeyFrom(req: Request): string | null {
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.length > 0) return header;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith(`Bearer ${API_KEY_PREFIX}`)) return authHeader.slice(7);
  return null;
}

// Get current user (validate token), or the owner of a personal API key: a script asks who its key acts as.
router.get('/me', async (req: Request, res: Response) => {
  try {
    const apiKey = apiKeyFrom(req);
    if (apiKey) {
      const owner = verifyApiKey(apiKey);
      const keyUser = owner ? getUserById(owner.userId) : undefined;
      if (!keyUser) {
        res.apiError(401, 'INVALID_API_KEY', 'This API key is not valid. Create one in Settings → Account → API keys.');
        return;
      }
      res.apiSuccess({
        id: keyUser.id,
        username: keyUser.username,
        displayName: keyUser.displayName,
        email: keyUser.email,
        createdAt: keyUser.createdAt,
        role: keyUser.role,
        viaApiKey: true,
      });
      return;
    }
    const token = extractToken(req);
    if (!token) {
      res.apiError(401, 'NO_TOKEN', 'Authentication required');
      return;
    }
    const payload = verifyToken(token);
    // Mirror middleware/auth.ts's checks: a valid signature alone isn't
    // enough. A device-scoped token (jti) must belong to a still-active
    // device; a login token must carry the user's current tokenVersion, so
    // a revoked device or a token issued before a password change fails
    // this "is my session still valid?" probe instead of quietly passing it.
    if (payload.jti) {
      if (!isDeviceActive(payload.jti)) {
        res.apiError(401, 'DEVICE_REVOKED', 'This device has been disconnected.');
        return;
      }
      touchDevice(payload.jti);
    } else {
      const dbVersion = getUserTokenVersion(payload.userId);
      if (dbVersion === undefined) {
        res.apiError(401, 'USER_NOT_FOUND', 'Account no longer exists. Please log in again.');
        return;
      }
      if ((payload.tokenVersion ?? 0) !== dbVersion) {
        res.apiError(401, 'SESSION_INVALIDATED', 'Session invalidated. Please log in again.');
        return;
      }
    }
    const user = getUserById(payload.userId);
    if (!user) {
      res.apiError(401, 'USER_NOT_FOUND', 'User no longer exists');
      return;
    }
    res.apiSuccess({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      createdAt: user.createdAt,
      role: user.role,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Auth failed';
    res.apiError(401, 'AUTH_FAILED', message);
  }
});

// Check if setup is needed (no users exist yet)
router.get('/status', (_req: Request, res: Response) => {
  const count = getUserCount();
  res.apiSuccess({
    hasUsers: count > 0,
    userCount: count,
    requiresSetup: count === 0,
    oidc: getPublicOidcInfo(),
  });
});

// ─── User Management (admin) ─────────────────────────────────────

// List all users
router.get('/users', requireAdmin, (_req: Request, res: Response) => {
  const users = getAllUsers();
  res.apiSuccess(users);
});

// Create a user (admin action — no token returned, just creates the account)
router.post('/users', requireAdmin, async (req: Request, res: Response) => {
  const parsed = AuthCreateUserBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    const { username, password, displayName, email, role } = parsed.data;
    await registerUser(username, password, displayName, email, role ?? 'viewer');
    logEvent({
      category: 'user',
      event: 'created',
      message: `Created user "${username}" with role ${role ?? 'viewer'}.`,
      userId: req.userId,
      username: req.username,
      ip: clientIp(req),
      metadata: { targetUsername: username, role: role ?? 'viewer' },
    });
    // Return user list instead of token
    res.apiSuccess(getAllUsers());
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create user';
    res.apiError(400, 'CREATE_FAILED', message);
  }
});

// Delete a user
router.delete('/users/:id', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const allUsers = getAllUsers();
  const target = allUsers.find(u => u.id === id);
  if (!target) {
    res.apiError(404, 'NOT_FOUND', 'User not found');
    return;
  }
  if (target.role === 'admin' && allUsers.filter(u => u.role === 'admin').length <= 1) {
    res.apiError(400, 'LAST_ADMIN', 'Cannot delete the last admin account');
    return;
  }
  if (isOnlyPasswordAdmin(id)) {
    res.apiError(400, 'LAST_ADMIN', 'This is the only administrator with a password. Give another administrator a password first.');
    return;
  }
  const deleted = deleteUser(id);
  if (deleted) {
    // connectedDevices has no FK to users, so a deleted user's paired
    // devices are otherwise orphaned rows that a stolen/leaked device
    // token could still resolve against if this cleanup were skipped.
    revokeAllDevicesForUser(id, 'user_deleted');
    logEvent({
      category: 'user',
      event: 'deleted',
      level: 'warning',
      message: `Deleted user "${target.username}".`,
      userId: req.userId,
      username: req.username,
      ip: clientIp(req),
      metadata: { targetUsername: target.username, targetUserId: target.id },
    });
    res.apiSuccess(getAllUsers());
  } else {
    res.apiError(404, 'NOT_FOUND', 'User not found');
  }
});

// Reset a user's password
router.put('/users/:id/password', requireAdmin, async (req: Request, res: Response) => {
  const parsed = AuthPasswordBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    const id = String(req.params.id);
    const { password } = parsed.data;
    const target = getAllUsers().find(u => u.id === id);
    const updated = await updateUserPassword(id, password);
    if (updated) {
      // "Change password to log out all sessions" should also cover paired
      // devices — device tokens don't carry a tokenVersion claim, so the
      // bump inside updateUserPassword only invalidates login tokens.
      revokeAllDevicesForUser(id, 'password_changed');
      logEvent({
        category: 'user',
        event: 'password_reset',
        level: 'warning',
        message: `Reset the password for "${target?.username ?? id}".`,
        userId: req.userId,
        username: req.username,
        ip: clientIp(req),
        metadata: { targetUsername: target?.username ?? null, targetUserId: id },
      });
      res.apiSuccess({ updated: true });
    } else {
      res.apiError(404, 'NOT_FOUND', 'User not found');
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update password';
    res.apiError(400, 'UPDATE_FAILED', message);
  }
});

// Update a user's display name and email
router.put('/users/:id/profile', requireAdmin, async (req: Request, res: Response) => {
  const parsed = AuthProfileBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const id = String(req.params.id);
  const { displayName, email } = parsed.data;
  let updated: boolean;
  try {
    updated = updateUserProfile(id, displayName, email ?? '');
  } catch (err: unknown) {
    res.apiError(409, 'EMAIL_IN_USE', err instanceof Error ? err.message : 'Email already in use');
    return;
  }
  if (updated) {
    res.apiSuccess(getAllUsers());
  } else {
    res.apiError(404, 'NOT_FOUND', 'User not found');
  }
});

// Change a user's role
router.put('/users/:id/role', requireAdmin, (req: Request, res: Response) => {
  const parsed = AuthRoleBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const id = String(req.params.id);
  const { role } = parsed.data;
  const allUsersBefore = getAllUsers();
  const target = allUsersBefore.find(u => u.id === id);
  if (role !== 'admin') {
    if (target?.role === 'admin' && allUsersBefore.filter(u => u.role === 'admin').length <= 1) {
      res.apiError(400, 'LAST_ADMIN', 'Cannot remove admin role from the last admin account');
      return;
    }
    if (isOnlyPasswordAdmin(id)) {
      res.apiError(400, 'LAST_ADMIN', 'This is the only administrator with a password. Give another administrator a password first.');
      return;
    }
  }
  const updated = updateUserRole(id, role);
  if (updated) {
    logEvent({
      category: 'user',
      event: 'role_changed',
      level: 'warning',
      message: `Changed the role of "${target?.username ?? id}" from ${target?.role ?? 'unknown'} to ${role}.`,
      userId: req.userId,
      username: req.username,
      ip: clientIp(req),
      metadata: { targetUsername: target?.username ?? null, targetUserId: id, oldRole: target?.role ?? null, newRole: role },
    });
    res.apiSuccess(getAllUsers());
  } else {
    res.apiError(404, 'NOT_FOUND', 'User not found');
  }
});

// Another account's linked single sign-on accounts, so an admin can see and remove one that should not be there.
router.get('/users/:id/identities', requireAdmin, (req: Request, res: Response) => {
  res.apiSuccess(listIdentities(String(req.params.id)));
});

router.delete('/users/:id/identities/:identityId', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const target = getUserById(id);
  if (!target || !unlinkIdentity(id, String(req.params.identityId))) {
    res.apiError(404, 'NOT_FOUND', 'No such linked sign-in.');
    return;
  }
  logEvent({
    category: 'auth',
    event: 'oidc_unlinked',
    level: 'warning',
    message: `Unlinked a single sign-on account from "${target.username}" (admin action).`,
    userId: req.userId,
    username: req.username,
    ip: clientIp(req),
    metadata: { targetUsername: target.username, targetUserId: id },
  });
  res.apiSuccess({ ok: true });
});

function extractToken(req: Request): string | null {
  const cookie = sessionToken(req);
  if (cookie) return cookie;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  // Express returns arrays when the same header is sent more than once. We
  // explicitly reject those rather than blindly casting — duplicate auth
  // headers are almost always a sign of a misconfigured proxy or attack.
  const raw = req.headers['x-auth-token'];
  if (typeof raw === 'string' && raw.length > 0) return raw;
  return null;
}

export { router as authRouter };
