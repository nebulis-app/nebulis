/**
 * Writes the layout rules the web and the Mac app's Home board are both tested against.
 *   npx tsx scripts/gen-home-layout-golden.ts
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HOME_MAX_WIDGETS, HOME_WIDGET_SIZES, fitIntoGap, packLayout, sanitizeHomeLayout, snapSize,
  type HomeWidgetType, type PlacedHomeWidget, type ResizeAxis,
} from '../src/components/home/homeLayout';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const place = (type: HomeWidgetType, w: number, h: number): PlacedHomeWidget => ({ type, size: { w, h } });

const widgets = Object.fromEntries(Object.entries(HOME_WIDGET_SIZES).map(([type, def]) => [type, { sizes: def.sizes, defaultSize: def.defaultSize }]));

const layouts: PlacedHomeWidget[][] = [
  [place('forecast', 9, 2), place('moon', 3, 2), place('timeline', 12, 1), place('shoot', 6, 3), place('weather', 3, 3), place('lightPollution', 3, 2), place('iss', 3, 1), place('events', 6, 2), place('suggested', 6, 2)],
  [place('spotlight', 6, 3), place('processing', 6, 2), place('health', 6, 1), place('recent', 8, 2), place('catalog', 4, 2)],
  [place('control', 6, 2), place('rigCare', 6, 2), place('timeline', 12, 1), place('shoot', 6, 3), place('moon', 3, 3), place('weather', 3, 3), place('lastNight', 4, 2), place('recent', 8, 2), place('health', 12, 1)],
  [place('forecast', 4, 2), place('bestWindow', 3, 2), place('iss', 2, 1), place('backup', 3, 1), place('hourly', 8, 4)],
  [place('timeline', 12, 1), place('health', 12, 1), place('targetGrid', 12, 5), place('storage', 2, 1)],
  [],
];

const packCases = layouts.flatMap((layout, i) => (['lg', 'md'] as const).map(breakpoint => ({
  name: `layout-${i}-${breakpoint}`,
  layout,
  breakpoint,
  cells: packLayout(layout, breakpoint),
})));

const fitLayouts: PlacedHomeWidget[][] = [layouts[0], layouts[1], layouts[2], layouts[3]];
const fitRequests: [HomeWidgetType, number, number, number, number][] = [
  ['iss', 3, 1, 9, 0], ['iss', 3, 1, 0, 2], ['moon', 3, 2, 9, 0], ['suggested', 6, 2, 6, 2], ['weather', 3, 3, 9, 0],
  ['events', 4, 2, 0, 3], ['recent', 8, 2, 6, 0], ['lastNight', 4, 2, 4, 2], ['spotlight', 3, 3, 6, 1],
  ['catalog', 4, 2, 9, 0], ['control', 4, 2, 9, 1], ['shoot', 6, 3, 6, 2], ['health', 12, 1, 0, 2], ['iss', 3, 1, 11, 4],
];
const fitCases = fitLayouts.flatMap((layout, i) => fitRequests.map(([type, w, h, x, y]) => ({
  name: `fit-${i}-${type}-${x}-${y}`,
  order: layout,
  type,
  fullSize: { w, h },
  cell: { x, y },
  breakpoint: 'lg' as const,
  expected: fitIntoGap(layout, type, { w, h }, { x, y }, 'lg'),
})));

const snapTypes: HomeWidgetType[] = ['forecast', 'timeline', 'shoot', 'moon', 'iss', 'health', 'recent', 'hourly', 'targetGrid', 'control'];
const axes: ResizeAxis[] = ['x', 'y', 'both'];
const snapCases = snapTypes.flatMap(type => {
  const def = HOME_WIDGET_SIZES[type];
  const from = def.sizes[0];
  const cases = [];
  for (const axis of axes) {
    for (const [dw, dh] of [[-3, 0], [0, -2], [2, 1], [4, 3], [-1, -1], [0, 2]]) {
      for (const breakpoint of ['lg', 'md'] as const) {
        cases.push({
          name: `${type}-${from.w}x${from.h}-${axis}-${dw}-${dh}-${breakpoint}`,
          type, sizes: def.sizes, from, dw, dh, axis, breakpoint,
          expected: snapSize(def.sizes, from, dw, dh, axis, breakpoint),
        });
      }
    }
  }
  return cases;
});

const many = Array.from({ length: 26 }, (_, i) => {
  const type = Object.keys(HOME_WIDGET_SIZES)[i % Object.keys(HOME_WIDGET_SIZES).length] as HomeWidgetType;
  return { type, size: { w: 99, h: 99 } };
});
const sanitizeInputs: unknown[] = [
  [],
  [place('forecast', 9, 2), place('moon', 99, 99), place('forecast', 3, 2), place('notReal', 3, 2)],
  [null, 7, { type: 'shoot', size: { w: 4, h: 3 } }, { type: 12, size: { w: 3, h: 2 } }, { type: 'iss', size: { w: '3', h: 1 } }, { type: 'iss' }],
  [place('timeline', 12, 1), place('timeline', 6, 1), place('health', 6, 1), place('health', 12, 8)],
  many,
  [{ type: 'hourly', size: { w: 12, h: 4 } }, { type: 'targetGrid', size: { w: 12, h: 6 } }, { type: 'backup', size: { w: 12, h: 1 } }],
];
const sanitizeCases = sanitizeInputs.map((input, i) => ({
  name: `sanitize-${i}`,
  input,
  expected: sanitizeHomeLayout(input),
}));

const json = JSON.stringify({
  maxWidgets: HOME_MAX_WIDGETS,
  widgets,
  packCases,
  fitCases,
  snapCases,
  sanitizeCases,
}, null, 1) + '\n';

const targets = [path.join(root, 'tests/fixtures/home-layout')];
const mac = path.resolve(root, '../nebulis-apple/NebulisDesktop/Tests/Fixtures');
if (existsSync(mac)) targets.push(path.join(mac, 'HomeLayout'));
for (const dir of targets) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'layout.golden.json'), json);
  console.log(`layout golden -> ${path.join(dir, 'layout.golden.json')}`);
}
