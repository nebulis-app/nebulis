import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR to a temp dir before any server module loads (db.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plugin-schema-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { pluginsRouter } from '../../server/routes/plugins';
import { registerUser } from '../../server/lib/auth';
import { pluginManifestSchema } from '../../server/lib/plugins/manifest';
import { PLUGIN_SCOPES } from '../../server/lib/plugins/scopes';
import { PLUGIN_SLOTS } from '../../server/lib/plugins/ui';
import { PLUGIN_SCHEMA_NAMES, pluginJsonSchema } from '../../server/lib/plugins/jsonSchema';

// Walking generated JSON Schema: any keeps the assertions readable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
let server: http.Server;
let base = '';

beforeAll(async () => {
  const app = express();
  const v1 = express.Router();
  v1.use(apiEnvelope);
  v1.use(apiAuth);
  v1.use('/plugins', pluginsRouter);
  app.use('/api/v1', v1);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  // With no account at all the API is open (first run); one account makes sign-in required.
  await registerUser('admin', 'secret-password');
});

afterAll(() => {
  server.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const nonNull = (s: Json): Json => s.anyOf?.find((x: Json) => x.type !== 'null') ?? s;

describe('the manifest schema', () => {
  const schema = pluginJsonSchema('manifest');

  it('is draft-07 with a title', () => {
    expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    expect(schema.title).toMatch(/manifest/i);
  });

  it('has every manifest field, and $schema for editors', () => {
    expect(Object.keys(schema.properties).sort()).toEqual(['$schema', ...Object.keys(pluginManifestSchema.shape)].sort());
    expect([...schema.required].sort()).toEqual(['apiVersion', 'baseUrl', 'id', 'name', 'scopes', 'version']);
    // Unknown keys are accepted and dropped by Nebulis, so the schema must not refuse them either.
    expect(schema.additionalProperties).toBeUndefined();
  });

  it('carries the same limits as the checks', () => {
    expect(schema.properties.apiVersion.const).toBe(1);
    expect(schema.properties.id).toMatchObject({ minLength: 3, maxLength: 120 });
    expect(schema.properties.scopes.items.properties.scope.enum).toEqual([...PLUGIN_SCOPES]);
    expect(schema.properties.scopes.maxItems).toBe(PLUGIN_SCOPES.length);
    const entry = nonNull(schema.properties.ui).items;
    expect(entry.required).toEqual(['id', 'slot', 'title', 'path']);
    expect(entry.properties.slot.examples).toEqual([...PLUGIN_SLOTS]);
    expect(nonNull(schema.properties.eventDelivery).enum).toEqual(['webhook', 'poll']);
  });

  it('describes each field for editors', () => {
    for (const [key, prop] of Object.entries<Json>(schema.properties)) expect(prop.description, key).toBeTruthy();
  });

  it('lets a manifest name it in $schema', () => {
    const parsed = pluginManifestSchema.parse({
      $schema: 'https://nebulis.example/api/v1/plugins/schema/manifest.json',
      apiVersion: 1, id: 'dev.example.tool', name: 'Tool', version: '1', baseUrl: 'https://tool.example',
      scopes: [{ scope: 'library:read', reason: 'Read nights' }],
    });
    expect(parsed).not.toHaveProperty('$schema');
  });
});

describe('the panel and action schemas', () => {
  it('list the seven blocks, cards holding only the six others', () => {
    const blocks = pluginJsonSchema('panel').properties.blocks;
    expect(blocks.maxItems).toBe(30);
    const types = blocks.items.oneOf.map((b: Json) => b.properties.type.const);
    expect(types.sort()).toEqual(['card', 'image', 'keyValue', 'link', 'list', 'markdown', 'table']);
    const card = blocks.items.oneOf.find((b: Json) => b.properties.type.const === 'card');
    expect(card.properties.blocks.items.oneOf.map((b: Json) => b.properties.type.const)).not.toContain('card');
  });

  it('has an optional message and blocks for an action', () => {
    const action = pluginJsonSchema('action');
    expect(Object.keys(action.properties).sort()).toEqual(['blocks', 'message']);
    expect(action.required ?? []).toEqual([]);
  });
});

describe('GET /plugins/schema', () => {
  it('lists the schemas without sign-in', async () => {
    const res = await fetch(`${base}/plugins/schema`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.map((s: Json) => s.url)).toEqual(PLUGIN_SCHEMA_NAMES.map(n => `/api/v1/plugins/schema/${n}.json`));
  });

  it.each(PLUGIN_SCHEMA_NAMES)('serves %s.json without sign-in, as plain JSON Schema', async name => {
    const res = await fetch(`${base}/plugins/schema/${name}.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^application\/schema\+json/);
    expect(res.headers.get('cache-control')).toContain('public');
    // Not wrapped in the API envelope: editors read it as is.
    expect(await res.json()).toEqual(pluginJsonSchema(name));
  });

  it('answers 404 for anything else, and keeps other plugin routes closed', async () => {
    expect((await fetch(`${base}/plugins/schema/other.json`)).status).toBe(404);
    expect((await fetch(`${base}/plugins/schema/manifest`)).status).toBe(401);
    expect((await fetch(`${base}/plugins`)).status).toBe(401);
    expect((await fetch(`${base}/plugins/schema/manifest.json`, { method: 'POST' })).status).toBe(401);
  });
});
