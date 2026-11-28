import { describe, expect, it } from 'vitest';
import { formatBytes as serverFormatBytes } from '../../server/lib/formatBytes';
import { formatBytes as clientFormatBytes } from '../../src/lib/utils';

describe('formatBytes', () => {
  const cases: [number, string][] = [
    [0, '0 B'],
    [999, '999 B'],
    [524_288_000, '524.3 MB'],
    [16_930_000_000, '16.93 GB'],
    [999_990_000_000, '999.99 GB'],
    [1_000_000_000_000, '1.00 TB'],
    [41_995_150_000_000, '42.00 TB'],
    [34_908_240_000_000, '34.91 TB'],
    [1_000_000_000_000_000, '1.00 PB'],
  ];

  it.each(cases)('formats %d bytes as %s on the server', (bytes, expected) => {
    expect(serverFormatBytes(bytes)).toBe(expected);
  });

  it.each(cases)('formats %d bytes as %s in the browser', (bytes, expected) => {
    expect(clientFormatBytes(bytes)).toBe(expected);
  });
});
