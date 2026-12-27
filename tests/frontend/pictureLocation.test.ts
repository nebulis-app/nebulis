// @vitest-environment node
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { bytesWithoutPlace } from '../../src/lib/pictureLocation';

const LAT = '41/1 36/1 7/1';
const exif = {
  IFD0: { Make: 'DWARFLAB' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: LAT, GPSLongitudeRef: 'W', GPSLongitude: '93/1 36/1 9/1' },
};
const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
  + '<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="41,36.1N"/></rdf:RDF></x:xmpmeta>';

/** 41/1 36/1 7/1 as it lies in the file, in either byte order. */
const latitude = (little: boolean) => {
  const b = Buffer.alloc(24);
  [41, 1, 36, 1, 7, 1].forEach((n, i) => (little ? b.writeUInt32LE(n, i * 4) : b.writeUInt32BE(n, i * 4)));
  return b;
};
const saysWhere = (b: Buffer) => b.includes(latitude(true)) || b.includes(latitude(false)) || b.includes('GPSLatitude');

const tagged = (format: 'jpeg' | 'png' | 'tiff') =>
  sharp({ create: { width: 64, height: 48, channels: 3, background: '#345', noise: { type: 'gaussian', mean: 90, sigma: 30 } } })
    .withMetadata({ orientation: 6 }).withExifMerge(exif).withXmp(xmp).toFormat(format).toBuffer();

const cleaned = (b: Uint8Array) => Buffer.concat(bytesWithoutPlace(b));

describe('a picture shared as it is', () => {
  it.each(['jpeg', 'png', 'tiff'] as const)('does not say where it was taken: %s', async format => {
    const original = await tagged(format);
    expect(saysWhere(original)).toBe(true);
    const before = Buffer.from(original);
    const shared = cleaned(original);
    expect(saysWhere(shared)).toBe(false);
    expect(original.equals(before)).toBe(true);
    expect((await sharp(shared).raw().toBuffer()).equals(await sharp(original).raw().toBuffer())).toBe(true);
  });

  it('keeps the rest of a JPEG, such as which way up it is', async () => {
    const original = await tagged('jpeg');
    expect((await sharp(original).metadata()).orientation).toBe(6);
    const shared = cleaned(original);
    expect((await sharp(shared).metadata()).orientation).toBe(6);
    expect(shared.includes('DWARFLAB')).toBe(true);
  });

  it('loses the site in a FITS header and nothing else', () => {
    const header = ['SIMPLE  =                    T', 'SITELAT =                 41.6', 'OBS-LONG=                -93.6', 'EXPTIME =                 10.0', 'END']
      .map(c => c.padEnd(80)).join('').padEnd(2880);
    const data = Buffer.from(Array.from({ length: 2880 }, (_, i) => i % 251));
    const shared = cleaned(Buffer.concat([Buffer.from(header), data]));
    expect(shared.length).toBe(5760);
    expect(shared.includes('41.6') || shared.includes('93.6')).toBe(false);
    expect(shared.includes('EXPTIME =                 10.0')).toBe(true);
    expect(shared.subarray(2880).equals(data)).toBe(true);
  });

  it('loses a town written in its IPTC caption', async () => {
    const plain = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#345' } }).jpeg().toBuffer();
    const block = Buffer.from('Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x0b\x1c\x02\x5a\0\x06Ankeny\0', 'latin1');
    const segment = Buffer.concat([Buffer.from([0xff, 0xed, 0, block.length + 2]), block]);
    const shared = cleaned(Buffer.concat([plain.subarray(0, 2), segment, plain.subarray(2)]));
    expect(shared.includes('Ankeny')).toBe(false);
    expect((await sharp(shared).raw().toBuffer()).equals(await sharp(plain).raw().toBuffer())).toBe(true);
  });

  it('loses the site in the second header of a FITS, and in a comment', () => {
    const header = (cards: string[]) => Buffer.from(cards.map(c => c.padEnd(80)).join('').padEnd(2880));
    const shared = cleaned(Buffer.concat([
      header(['SIMPLE  =                    T', "COMMENT SITELAT = 41.6", 'COMMENT stacked twice', 'END']), Buffer.alloc(2880, 7),
      header(["XTENSION= 'BINTABLE'", 'SITELONG=                -93.6', 'HIERARCH ESO SITELAT = 41.6', 'END']),
    ]));
    expect(shared.includes('41.6') || shared.includes('93.6')).toBe(false);
    expect(shared.includes('stacked twice')).toBe(true);
  });

  it('is refused when its place cannot be taken out', async () => {
    const jpeg = await tagged('jpeg');
    for (const bad of [Buffer.from('SIMPLE  = SITELAT 41.6'), Buffer.from('RIFF0000WEBP'), Buffer.alloc(0), jpeg.subarray(0, 60)]) {
      expect(() => bytesWithoutPlace(bad)).toThrow();
    }
  });
});
