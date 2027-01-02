import { describe, it, expect, vi } from 'vitest';

// Redirect DATA_DIR before any server module loads (mirrors plannerRoutes.test.ts).
vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(_root, 'nebulis-wirecontract-test-'));
});

import fs from 'fs';
import path from 'path';
import type { ZodType } from 'zod';
import { WIRE_REQUEST_SCHEMAS as PLANNER_WIRE_REQUEST_SCHEMAS } from '../../server/routes/planner';
import { OIDC_WIRE_REQUEST_SCHEMAS } from '../../server/lib/oidc/schemas';
import { JOURNAL_WIRE_REQUEST_SCHEMAS } from '../../server/lib/journalSchemas';
import { LINK_WIRE_REQUEST_SCHEMAS } from '../../server/lib/library/librarySourceSchemas';
import { AlertDeviceMuteSchema, AlertDevicePatchSchema, AlertDeviceRegistrationSchema } from '../../server/lib/alerts/schemas';
import { nativeImagingBody } from '../../server/lib/seestar/controlSchemas';

/** Every request schema an app sends, from each route family. */
const WIRE_REQUEST_SCHEMAS = { ...PLANNER_WIRE_REQUEST_SCHEMAS, ...OIDC_WIRE_REQUEST_SCHEMAS, ...JOURNAL_WIRE_REQUEST_SCHEMAS, ...LINK_WIRE_REQUEST_SCHEMAS };

/**
 * Wire contract between the server's request schemas and the apps that call them.
 *
 * Each app writes the JSON its real encoder produces to tests/fixtures/wire/<app>/
 * (iOS: WireContractTests, which fails when the encoder output drifts from the
 * committed file). This file feeds every fixture through the server's schema.
 * It exists because Swift's JSONEncoder drops a nil optional instead of sending
 * null, which broke Plan My Night once for the target fields and again for a
 * goal's `filter`, while the unit tests on each side passed.
 *
 * A fixture is named `<request>.<variant>.json`; `<request>` picks the schema.
 */
const FIXTURE_ROOT = path.join(__dirname, '..', 'fixtures', 'wire');

const SCHEMA_FOR_REQUEST: Record<string, ZodType> = {
  'autoplan-request': WIRE_REQUEST_SCHEMAS.AutoPlanBodySchema,
  'verdict-request': WIRE_REQUEST_SCHEMAS.VerdictBodySchema,
  'wishlist-patch-request': WIRE_REQUEST_SCHEMAS.WishlistPatchBodySchema,
  'site-body': WIRE_REQUEST_SCHEMAS.SiteBodySchema,
  'scope-sync-request': WIRE_REQUEST_SCHEMAS.ScopeSyncBodySchema,
  'focus-guard-settings-request': WIRE_REQUEST_SCHEMAS.FocusGuardSettingsBodySchema,
  'dew-heater-settings-request': WIRE_REQUEST_SCHEMAS.DewHeaterSettingsBodySchema,
  'oidc-native-exchange-request': WIRE_REQUEST_SCHEMAS.OidcNativeExchangeBodySchema,
  'planet-correction-request': WIRE_REQUEST_SCHEMAS.PlanetCorrectionBodySchema,
  'planet-zoom-request': WIRE_REQUEST_SCHEMAS.PlanetZoomBodySchema,
  'planet-recording-request': WIRE_REQUEST_SCHEMAS.PlanetRecordingBodySchema,
  'scope-recording-request': WIRE_REQUEST_SCHEMAS.ScopeRecordingBodySchema,
  'scope-subs-delete-request': WIRE_REQUEST_SCHEMAS.SubFolderDeleteBodySchema,
  'telescope-panel-plan-request': WIRE_REQUEST_SCHEMAS.PanelPlanBodySchema,
  'telescope-plan-request': WIRE_REQUEST_SCHEMAS.TelescopePlanBodySchema,
  'stacking-export-request': WIRE_REQUEST_SCHEMAS.StackingExportSchema,
  'processing-status-request': WIRE_REQUEST_SCHEMAS.ProcessingStatusBodySchema,
  'telescope-rig-request': WIRE_REQUEST_SCHEMAS.RigBodySchema,
  'telescope-reassign-request': WIRE_REQUEST_SCHEMAS.ReassignBodySchema,
  'telescope-test-connection-request': WIRE_REQUEST_SCHEMAS.TestConnectionBodySchema,
  'telescope-transport-request': WIRE_REQUEST_SCHEMAS.TransportBodySchema,
  'link-source-request': WIRE_REQUEST_SCHEMAS.LinkCommitBodySchema,
  'link-source-patch-request': WIRE_REQUEST_SCHEMAS.LinkPatchBodySchema,
  'image-edit-batch-request': WIRE_REQUEST_SCHEMAS.ImageEditBatchBodySchema,
  // The journal bodies: the Mac's JournalEntryInput encoder (JournalSources.swift) sends every optional as an explicit null.
  'journal-entry-create-request': WIRE_REQUEST_SCHEMAS.JournalEntryCreateBodySchema,
  'journal-entry-patch-request': WIRE_REQUEST_SCHEMAS.JournalEntryPatchBodySchema,
  // Albums and their links: the Mac's AlbumBody and friends (AlbumsModels.swift).
  'album-create-request': WIRE_REQUEST_SCHEMAS.AlbumCreateBodySchema,
  'album-patch-request': WIRE_REQUEST_SCHEMAS.AlbumPatchBodySchema,
  'album-from-object-request': WIRE_REQUEST_SCHEMAS.AlbumFromObjectBodySchema,
  'album-smart-preview-request': WIRE_REQUEST_SCHEMAS.AlbumSmartPreviewBodySchema,
  'share-create-request': WIRE_REQUEST_SCHEMAS.ShareCreateBodySchema,
  'share-update-request': WIRE_REQUEST_SCHEMAS.ShareUpdateBodySchema,
  // Start imaging, which iOS and Android build by hand.
  'native-imaging-request': nativeImagingBody,
  'alerts-device-registration': AlertDeviceRegistrationSchema,
  // PUT /alerts/devices/:id from the iPhone's Alerts screen: the kinds of alert this phone gets.
  'alerts-device-patch-request': AlertDevicePatchSchema,
  // A button under an alert on the iPhone.
  'alerts-device-mute-request': AlertDeviceMuteSchema,
  // The site settings schema is admin-only and no app sends it, so it has no fixture entry. It is still checked for bare nullables below.
  // Fixtures are never hand-written. The sign-in request fixtures are still to come from iOS and Android (Mac is done).
};

const fixtures = fs.existsSync(FIXTURE_ROOT)
  ? fs.readdirSync(FIXTURE_ROOT, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .flatMap(app => fs.readdirSync(path.join(FIXTURE_ROOT, app.name))
        .filter(f => f.endsWith('.json'))
        .map(f => ({ app: app.name, file: f, full: path.join(FIXTURE_ROOT, app.name, f) })))
  : [];

describe('app request fixtures validate against the server schemas', () => {
  it('finds fixtures', () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  for (const fx of fixtures) {
    it(`${fx.app}/${fx.file}`, () => {
      const request = fx.file.split('.')[0];
      const schema = SCHEMA_FOR_REQUEST[request];
      expect(schema, `no schema registered for "${request}" in SCHEMA_FOR_REQUEST`).toBeDefined();
      const result = schema.safeParse(JSON.parse(fs.readFileSync(fx.full, 'utf8')));
      expect(result.success ? [] : result.error.issues).toEqual([]);
    });
  }

  it('still accepts a goal whose filter key is missing (older app builds)', () => {
    const fx = fixtures.find(f => f.app === 'ios' && f.file === 'autoplan-request.minimal.json');
    const body = JSON.parse(fs.readFileSync(fx!.full, 'utf8'));
    delete body.targets[0].goals[0].filter;
    const result = SCHEMA_FOR_REQUEST['autoplan-request'].safeParse(body);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it('every registered request schema has at least one fixture', () => {
    const covered = new Set(fixtures.map(f => f.file.split('.')[0]));
    for (const request of Object.keys(SCHEMA_FOR_REQUEST)) {
      expect(covered.has(request), `no app fixture for ${request}`).toBe(true);
    }
  });
});

// Walks a Zod schema and lists object fields that are `.nullable()` but not
// `.optional()`. A client in a language that omits nil (Swift) cannot send such
// a field as null, only leave it out, which the server then rejects.
type Def = { type?: string; innerType?: ZodType; element?: ZodType; in?: ZodType; shape?: Record<string, ZodType> };
const defOf = (s: ZodType): Def => ((s as unknown as { _zod?: { def: Def } })._zod?.def ?? {});

function bareNullableFields(schema: ZodType, where: string, out: string[] = []): string[] {
  const def = defOf(schema);
  switch (def.type) {
    case 'object':
      for (const [key, field] of Object.entries(def.shape ?? {})) {
        if (defOf(field).type === 'nullable') out.push(`${where}.${key}`);
        bareNullableFields(field, `${where}.${key}`, out);
      }
      break;
    case 'array': if (def.element) bareNullableFields(def.element, `${where}[]`, out); break;
    case 'optional': case 'nullable': case 'default':
      if (def.innerType) bareNullableFields(def.innerType, where, out); break;
    case 'pipe': if (def.in) bareNullableFields(def.in, where, out); break;
  }
  return out;
}

describe('request schemas accept a missing key wherever null is allowed', () => {
  for (const [name, schema] of Object.entries(WIRE_REQUEST_SCHEMAS)) {
    it(name, () => {
      expect(bareNullableFields(schema as ZodType, name),
        'use .nullable().optional(): Swift omits a nil field instead of sending null').toEqual([]);
    });
  }

  it('the walker catches a bare nullable (self-check)', async () => {
    const { z } = await import('zod');
    const bad = z.object({ goals: z.array(z.object({ filter: z.string().nullable() })) });
    expect(bareNullableFields(bad, 'bad')).toEqual(['bad.goals[].filter']);
  });
});
