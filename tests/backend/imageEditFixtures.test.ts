/**
 * The shared processing fixtures (tests/fixtures/processing, written by scripts/gen-processing-fixtures.ts) against this pipeline.
 * The Mac's Swift copy is checked against the same files, so a result that changes here must be written out again for both, with
 * IMAGE_EDIT_VERSION raised.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { IMAGE_EDIT_VERSION, prepare, readLinearImage, render } from '../../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../../server/lib/imageEdit/schemas.js';

const ROOT = path.resolve(__dirname, '../fixtures/processing');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'recipes.json'), 'utf8')) as { version: number; cases: { name: string; recipe: unknown; longSide: number | null; region: { x: number; y: number; width: number; height: number } | null; width: number; height: number }[] };

describe('the shared processing fixtures', () => {
  it('are for this version of the pipeline', () => {
    expect(manifest.version).toBe(IMAGE_EDIT_VERSION);
  });

  it.each(manifest.cases.map(c => [c.name, c] as const))('render %s to the same picture', (_name, c) => {
    const image = readLinearImage(path.join(ROOT, 'input.fit'));
    const recipe = RecipeSchema.parse(c.recipe);
    const picture = render(prepare(image, recipe), recipe, c.longSide, c.region);
    const file = fs.readFileSync(path.join(ROOT, 'expected', `${c.name}.u16`));
    const expected = new Uint16Array(file.buffer, file.byteOffset, file.byteLength / 2);
    expect(picture.width).toBe(c.width);
    expect(picture.height).toBe(c.height);
    expect(picture.rgb.length).toBe(expected.length);
    let worst = 0;
    for (let i = 0; i < expected.length; i++) worst = Math.max(worst, Math.abs(picture.rgb[i] - expected[i]));
    expect(worst).toBeLessThanOrEqual(1);
  });
});
