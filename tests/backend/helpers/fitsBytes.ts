/** A small, well-formed FITS file: one header block and `width` x `height` 16-bit pixels. */
export function fitsBytes(width = 4, height = 4, { pad = true }: { pad?: boolean } = {}): Buffer {
  const card = (text: string) => text.padEnd(80);
  const num = (key: string, value: number | string) => card(`${key.padEnd(8)}= ${String(value).padStart(20)}`);
  const header = [num('SIMPLE', 'T'), num('BITPIX', 16), num('NAXIS', 2), num('NAXIS1', width), num('NAXIS2', height), card('END')]
    .join('').padEnd(2880);
  const data = width * height * 2;
  return Buffer.concat([Buffer.from(header, 'ascii'), Buffer.alloc(pad ? Math.ceil(data / 2880) * 2880 : data)]);
}

/** The shortest header the import accepts, followed by `content`, for tests that only need to tell files apart. */
export function stubFits(content: string | Buffer = ''): Buffer {
  const header = 'SIMPLE  =                    T'.padEnd(80) + 'END'.padEnd(80);
  return Buffer.concat([Buffer.from(header, 'ascii'), Buffer.from(content)]);
}

/** `content` as a file called `name` would hold it: behind a FITS header when the name says FITS. */
export function contentFor(name: string, content: string | Buffer): string | Buffer {
  return /\.f(?:it|its|ts)$/i.test(name) ? stubFits(content) : content;
}
