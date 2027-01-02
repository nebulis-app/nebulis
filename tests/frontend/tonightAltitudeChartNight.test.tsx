import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const drawn = vi.hoisted(() => [] as Array<{ at?: Date; peakWithin?: { start: Date; end: Date } }>);
vi.mock('../../src/components/AltitudeChart', () => ({
  AltitudeChart: (props: { at?: Date; peakWithin?: { start: Date; end: Date } }) => { drawn.push(props); return null; },
}));
vi.mock('../../src/hooks/useActiveWindowPrefs', () => ({ useActiveWindowPrefs: () => ({ darkness: 'astronomical', windowStartOffsetMin: 0, windowEndOffsetMin: 0 }) }));

import { TonightAltitudeChart } from '../../src/components/TonightAltitudeChart';

describe('TonightAltitudeChart for a picked night', () => {
  it('draws that night, not tonight', () => {
    const night = { start: new Date('2027-03-15T01:00:00Z'), end: new Date('2027-03-15T11:00:00Z') };
    renderToStaticMarkup(<TonightAltitudeChart ra={10} dec={41} lat={35.2} lon={-111.66} isDark timeZone="America/Phoenix" night={night} />);
    expect(drawn.at(-1)).toMatchObject({ at: night.start, peakWithin: night });
  });
});
