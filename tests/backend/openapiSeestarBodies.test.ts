/**
 * The Seestar control spec (server/routes/openapiSeestar.ts) is hand-written so each field keeps its
 * prose, but the bodies the routes validate are the Zod schemas in server/lib. This test holds the two
 * together: for every documented JSON body, the field names, the required list and each field's
 * allowed values must be what the route's schema accepts. A body the route ignores must be documented
 * as empty, and every exported control schema must be mapped here.
 *
 * W-3 of the 2026-11-28 architecture crusade: the spec and the routes had drifted (the telescope plan's
 * focusGuard, the sub-frame delete's folders and the log's keepDays were missing from the spec).
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import * as control from '../../server/lib/seestar/controlSchemas';
import { planetCorrectionBody, planetRecordingBody, planetZoomBody } from '../../server/lib/seestar/planetViewSchemas';
import { focusGuardConfigPatchSchema } from '../../server/lib/seestar/focusGuardConfig';
import { dewHeaterConfigPatchSchema } from '../../server/lib/seestar/dewHeaterConfig';
import { scopeSyncConfigPatchSchema } from '../../server/lib/seestar/scopeSyncConfig';
import { seestarControlPaths } from '../../server/routes/openapiSeestar';
import { PLANET_ZOOMS } from '../../server/lib/seestar/native/commands';
import { DEC_BANDS } from '../../server/lib/seestar/polarAlign';

type Json = Record<string, unknown>;
const C = '/telescopes/{id}/control';
const S = '/telescopes/{id}/scope';

/** Every documented JSON body, keyed `METHOD path`, and the schema its route validates with. */
const BODIES: Record<string, z.ZodType> = {
  [`POST ${C}/slew`]: control.coordinatesBody,
  [`POST ${C}/sync`]: control.coordinatesBody,
  [`POST ${C}/tracking`]: control.trackingBody,
  [`POST ${C}/nudge`]: control.nudgeBody,
  [`POST ${C}/focus`]: control.positionBody,
  [`POST ${C}/filter`]: control.positionBody,
  [`POST ${C}/gain`]: control.gainBody,
  [`POST ${C}/centre`]: control.centerBody,
  [`POST ${C}/center`]: control.centerBody,
  [`PUT ${C}/settings`]: control.writableSettingBody,
  [`POST ${C}/native/imaging`]: control.nativeImagingBody,
  [`POST ${C}/native/focus-guard`]: control.guardSwitchBody,
  [`POST ${C}/native/dew-heater`]: control.guardSwitchBody,
  [`POST ${C}/native/camera`]: control.cameraBody,
  [`POST ${C}/native/planet/correction`]: planetCorrectionBody,
  [`POST ${C}/native/planet/zoom`]: planetZoomBody,
  [`POST ${C}/native/planet/recording`]: planetRecordingBody,
  [`PUT ${C}/focus-guard/settings`]: focusGuardConfigPatchSchema,
  [`PUT ${C}/dew-heater/settings`]: dewHeaterConfigPatchSchema,
  [`PUT ${C}/sync-settings`]: scopeSyncConfigPatchSchema,
  [`POST ${S}/arm`]: control.armBody,
  [`POST ${S}/dew-heater`]: control.scopeDewHeaterBody,
  [`POST ${S}/reboot`]: control.confirmedBody,
  [`POST ${S}/shutdown`]: control.confirmedBody,
  [`POST ${S}/solve`]: control.noBody,
  [`POST ${S}/dark-library`]: control.noBody,
  [`POST ${S}/polar-align`]: control.polarAlignBody,
  [`POST ${S}/polar-align/cancel`]: control.noBody,
  [`POST ${S}/subs/delete`]: control.subsDeleteBody,
  [`PUT ${S}/log/settings`]: control.logSettingsBody,
  [`POST ${S}/log/recording`]: control.logRecordingBody,
  [`POST ${S}/log/{sessionId}/sync`]: control.sessionSyncBody,
  ['POST /plan-runs/preflight']: control.planRunBody,
  ['POST /plan-runs/telescope-plan']: control.telescopePlanBody,
};

/** Fields whose allowed values the route checks with a refine (pinned separately below). */
const REFINED: Record<string, string[]> = {
  [`POST ${C}/native/planet/zoom`]: ['scale'],
  [`POST ${S}/polar-align`]: ['decBand'],
};

const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The JSON schema of a documented body, or undefined when the operation documents none. */
function specBody(op: Json): Json | undefined {
  const rb = op.requestBody;
  if (!isRecord(rb) || !isRecord(rb.content)) return undefined;
  const json = rb.content['application/json'];
  return isRecord(json) && isRecord(json.schema) ? json.schema : undefined;
}

function operations(): Array<[string, Json]> {
  const out: Array<[string, Json]> = [];
  for (const [path, ops] of Object.entries(seestarControlPaths)) {
    for (const [method, op] of Object.entries(ops)) if (isRecord(op)) out.push([`${method.toUpperCase()} ${path}`, op]);
  }
  return out;
}

/** The allowed values of a JSON-schema field, when it lists them (an enum or a const). */
function allowed(field: unknown): unknown[] | undefined {
  if (!isRecord(field)) return undefined;
  if (Array.isArray(field.enum)) return [...field.enum].sort();
  if ('const' in field) return [field.const];
  if (Array.isArray(field.anyOf)) {
    const parts = field.anyOf.map(allowed);
    if (parts.every(p => p !== undefined)) return parts.flat().sort();
  }
  return undefined;
}

function shapeOf(schema: Json) {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return {
    fields: Object.keys(properties).sort(),
    required: (Array.isArray(schema.required) ? [...schema.required] : []).sort(),
    allowed: Object.fromEntries(Object.entries(properties).flatMap(([k, v]) => {
      const a = allowed(v);
      return a ? [[k, a]] : [];
    })),
  };
}

describe('Seestar control spec bodies follow the route schemas', () => {
  for (const [key, op] of operations()) {
    const documented = specBody(op);
    if (!documented) continue;
    it(`${key} documents what its route accepts`, () => {
      const schema = BODIES[key];
      if (!schema) {
        // A body the route never reads must be documented as empty.
        expect(Object.keys(isRecord(documented.properties) ? documented.properties : {}), `${key} documents fields its route does not read`).toEqual([]);
        return;
      }
      const generated = shapeOf(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json);
      const spec = shapeOf(documented);
      // A field whose values the schema checks with a refine has no list to compare; see the test below.
      for (const name of REFINED[key] ?? []) delete spec.allowed[name];
      expect(spec).toEqual(generated);
    });
  }

  // These two check their allowed values with a refine, which JSON Schema cannot show, so the spec's
  // list is pinned to the constant the refine uses.
  it('the planet zoom and polar-align bands list the values the routes allow', () => {
    const field = (key: string, name: string) => {
      const [, op] = operations().find(([k]) => k === key) ?? [];
      const props = op && specBody(op)?.properties;
      return isRecord(props) ? props[name] : undefined;
    };
    expect(allowed(field(`POST ${C}/native/planet/zoom`, 'scale'))).toEqual([...PLANET_ZOOMS].sort());
    expect(allowed(field(`POST ${S}/polar-align`, 'decBand'))).toEqual([...DEC_BANDS].sort());
  });

  it('every mapped operation is in the spec with a JSON body', () => {
    const documented = new Set(operations().filter(([, op]) => specBody(op)).map(([key]) => key));
    expect(Object.keys(BODIES).filter(key => !documented.has(key))).toEqual([]);
  });

  it('every control schema is mapped to an operation', () => {
    const mapped = new Set(Object.values(BODIES));
    const unmapped = Object.entries(control).filter(([, v]) => v instanceof z.ZodType && !mapped.has(v)).map(([name]) => name);
    expect(unmapped).toEqual([]);
  });
});
