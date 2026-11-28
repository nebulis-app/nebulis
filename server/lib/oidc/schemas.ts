/**
 * Request schemas for the single sign-on (OIDC) routes. Kept in lib (not the route file) so the OpenAPI spec and the wire
 * contract test take the same schema the route validates with.
 */
import { z } from 'zod';
import { USER_ROLES } from '../types/userRole.js';
import type { OidcAdminView } from './config.js';
import type { LinkedIdentity } from './identities.js';

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** An http(s) URL, or empty (allowed while sign-on is off). */
const optionalHttpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => v === '' || isHttpUrl(v), { message: 'Must be an http or https URL' });

export const OidcSettingsBodySchema = z
  .object({
    enabled: z.boolean(),
    issuerUrl: optionalHttpUrl,
    clientId: z.string().trim().max(255),
    /** Omitted or null keeps the stored secret; an empty string clears it. */
    clientSecret: z.string().max(1024).nullable().optional(),
    publicBaseUrl: optionalHttpUrl,
    buttonLabel: z.string().trim().min(1).max(40),
    scopes: z
      .string()
      .trim()
      .max(255)
      .refine((v) => v.split(/\s+/).includes('openid'), { message: 'Scopes must include openid' }),
    autoCreate: z.boolean(),
    matchByEmail: z.boolean().describe("Sign in the account whose email equals the provider's verified email, and link it"),
  })
  .superRefine((body, ctx) => {
    if (!body.enabled) return;
    for (const key of ['issuerUrl', 'clientId', 'publicBaseUrl'] as const) {
      if (body[key] === '') {
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required to turn on single sign-on` });
      }
    }
  });

export type OidcSettingsBody = z.infer<typeof OidcSettingsBodySchema>;

export const OidcNativeExchangeBodySchema = z.object({
  code: z.string().min(1).max(128),
  codeVerifier: z.string().min(43).max(128),
});

export type OidcNativeExchangeBody = z.infer<typeof OidcNativeExchangeBodySchema>;

/** Request bodies the apps send, for tests/backend/wireContract.test.ts. */
export const OIDC_WIRE_REQUEST_SCHEMAS = {
  OidcNativeExchangeBodySchema,
  OidcSettingsBodySchema,
};

// ─── Response shapes (OpenAPI) ────────────────────────────────────────────────

export const OidcAdminViewSchema = z.object({
  enabled: z.boolean(),
  issuerUrl: z.string(),
  clientId: z.string(),
  publicBaseUrl: z.string(),
  buttonLabel: z.string(),
  scopes: z.string(),
  autoCreate: z.boolean(),
  matchByEmail: z.boolean(),
  accountsWithoutEmail: z.number().int().describe('Accounts with no email; they cannot be matched by email'),
  ssoOnlyAccounts: z.number().int().describe('Accounts with no password; only single sign-on can get into them'),
  hasClientSecret: z.boolean().describe('A client secret is stored. The secret itself is never returned.'),
  redirectUri: z.string().describe('The redirect URI to register with the provider; empty until a public URL is set'),
  insecureIssuer: z.boolean().describe('The issuer uses plain http'),
});

export const OidcTestResultSchema = z.union([
  z.object({ ok: z.literal(true), issuer: z.string() }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);

export const LinkedIdentitySchema = z.object({
  id: z.string(),
  issuer: z.string(),
  email: z.string(),
  createdAt: z.number().int(),
  lastLoginAt: z.number().int().nullable(),
});

export const OidcNativeExchangeResultSchema = z.object({
  token: z.string().describe('Device-scoped JWT, revocable from Settings like any paired device'),
  user: z.object({ id: z.string(), username: z.string(), displayName: z.string(), role: z.enum(USER_ROLES) }),
  deviceId: z.string(),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const adminViewDocumented: [Missing<OidcAdminView, typeof OidcAdminViewSchema>] extends [never] ? true : never = true;
const identityDocumented: [Missing<LinkedIdentity, typeof LinkedIdentitySchema>] extends [never] ? true : never = true;
void adminViewDocumented;
void identityDocumented;
