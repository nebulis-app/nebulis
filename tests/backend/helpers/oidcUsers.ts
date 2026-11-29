/** Users for the single sign-on route tests: an admin via the real registration path, and viewers created directly. */
import { createOidcUser, getUserById, issueLoginToken, registerUser as register, updateUserProfile } from '../../../server/lib/auth';

export async function registerUser(username: string, password: string): Promise<{ id: string; token: string }> {
  const result = await register(username, password);
  return { id: result.user.id, token: result.token };
}

export async function createUser(opts: { username: string; email: string }): Promise<{ id: string; token: string }> {
  const user = createOidcUser({ preferredUsername: opts.username }, 'viewer');
  if (opts.email) updateUserProfile(user.id, user.displayName, opts.email);
  return { id: user.id, token: issueLoginToken(getUserById(user.id)!).token };
}
