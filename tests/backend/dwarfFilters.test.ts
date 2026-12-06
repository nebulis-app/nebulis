import { describe, it, expect } from 'vitest';
import { dwarfFilterName, isDwarfHeader } from '../../server/lib/dwarfFilters';
import { parseFilename } from '../../server/lib/telescopeFiles';
import { parseCaptureInfo } from '../../server/lib/library/captureInfo';
import { readLightSettings } from '../../server/lib/library/stackingExport';
import { normalizeFilterName } from '../../server/lib/library/integration';

// DWARF 3 firmware renamed its Hα + OIII filter from "Duo-Band" to "HO" (sub
// names, FITS FILTER and shotsInfo.json alike, seen on a real device's
// sessions of 2026-10-27 and 2026-11-22). Frames from a DWARF take the new
// name; another maker's "Duo-Band" filter keeps its own.
describe('DWARF filter renamed "Duo-Band" → "HO"', () => {
  it('maps the old names and leaves the rest alone', () => {
    for (const raw of ['Duo-Band', 'duo band', 'Duo-Band Filter', 'DUO_BAND']) expect(dwarfFilterName(raw), raw).toBe('HO');
    for (const raw of ['HO', 'Astro', 'VIS', 'IRCut']) expect(dwarfFilterName(raw), raw).toBe(raw);
    expect(dwarfFilterName(null)).toBeNull();
    expect(dwarfFilterName(undefined)).toBeUndefined();
  });

  it('knows a DWARF header by TELESCOP or INSTRUME', () => {
    expect(isDwarfHeader({ TELESCOP: 'DWARF 3' })).toBe(true);
    expect(isDwarfHeader({ INSTRUME: 'DWARF II' })).toBe(true);
    expect(isDwarfHeader({ TELESCOP: 'ZWO AM5', INSTRUME: 'ZWO ASI2600MC Pro' })).toBe(false);
    expect(isDwarfHeader({})).toBe(false);
  });

  it('reads both firmware generations of a DWARF sub-frame name as one filter', () => {
    expect(parseFilename('NGC 281_60s60_Duo-Band_20261027-201554115_24C.fits').filter).toBe('HO');
    expect(parseFilename('NGC 1499_60s60_HO_20261122-215258824_24C.fits').filter).toBe('HO');
    expect(parseFilename('DWARF3_M31_2026-05-13_22-15-08-421_Duo-Band_sub.fits').filter).toBe('HO');
  });

  it('keeps a ZWO "Duo-Band" filter as named', () => {
    expect(parseFilename('Light_NGC 7000_120.0s_Bin2_Duo-Band_gain100_20240320-203324.fit').filter).toBe('Duo-Band');
    expect(normalizeFilterName('Duo-Band')).toBe('Duo-Band');
    expect(readLightSettings('', 'x.fits', { FILTER: 'Duo-Band', TELESCOP: 'ZWO AM5' }).filter).toBe('Duo-Band');
  });

  it('reads the DWARF sidecar and header under the new name', () => {
    expect(parseCaptureInfo(JSON.stringify({ exp: '60', gain: 60, ir: 'Duo-Band' }), 'shotsInfo.json')?.filter).toBe('HO');
    expect(parseCaptureInfo(JSON.stringify({ exp: '60', gain: 60, ir: 'HO' }), 'shotsInfo.json')?.filter).toBe('HO');
    expect(readLightSettings('', 'x.fits', { FILTER: 'Duo-Band', TELESCOP: 'DWARF 3' }).filter).toBe('HO');
  });
});
