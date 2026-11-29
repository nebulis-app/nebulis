import { afterEach, describe, expect, it } from 'vitest';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import zlib from 'node:zlib';
import { fetchScopeStack, isScopeJpeg, readSingleEntryZip } from '../../server/lib/liveStack/scopeStack.js';
import sharp from 'sharp';
import { prepareScopePicture, renderPicture } from '../../server/lib/liveStack/render.js';

/** A one-entry zip like the scope's: sizes in the central directory, raw deflate. */
function makeZip(name: string, content: Buffer, method: 0 | 8 = 8): Buffer {
  const packed = method === 8 ? zlib.deflateRawSync(content) : content;
  const nameBuf = Buffer.from(name);
  const crc = zlib.crc32(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(content.length, 22); local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(content.length, 24); central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const dirOffset = local.length + nameBuf.length + packed.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + nameBuf.length, 12); eocd.writeUInt32LE(dirOffset, 16);
  return Buffer.concat([local, nameBuf, packed, central, nameBuf, eocd]);
}

function reply(zip: Buffer, width: number, height: number): Buffer {
  const head = Buffer.alloc(80);
  head.writeUInt16BE(0x03c3, 0); head.writeUInt16BE(80, 4); head.writeUInt32BE(zip.length, 6); head[15] = 23; head.writeUInt16BE(width, 16); head.writeUInt16BE(height, 18);
  return Buffer.concat([head, zip]);
}

let server: net.Server | null = null;
afterEach(() => { server?.close(); server = null; });

/** A fake scope on a free port that answers a `get_stacked_img` line with `answer`. Returns the port. */
async function fakeScope(answer: Buffer, requests: string[] = []): Promise<number> {
  server = net.createServer(socket => {
    let text = '';
    socket.on('data', d => {
      text += d.toString();
      if (text.includes('\n')) { requests.push(text.trim()); socket.write(answer); }
    });
    socket.on('error', () => {});
  });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  return (server.address() as net.AddressInfo).port;
}

describe('the scope stack stream', () => {
  const w = 64, h = 96;
  const rgb = Buffer.alloc(w * h * 6);
  for (let i = 0; i < w * h * 3; i++) rgb.writeUInt16LE((i * 37) % 65536, i * 2);

  it('asks for the stacked picture and unpacks the 16-bit RGB reply', async () => {
    const requests: string[] = [];
    const port = await fakeScope(reply(makeZip('raw_data', rgb), w, h), requests);
    const got = await fetchScopeStack('127.0.0.1', 5000, port);
    expect(requests[0]).toContain('get_stacked_img');
    expect(got).not.toBeNull();
    if (!got || isScopeJpeg(got)) throw new Error('expected samples');
    expect([got.width, got.height, got.channels]).toEqual([w, h, 3]);
    expect(got.raw.equals(rgb)).toBe(true);
  });

  it('asks for the current frame when the scope has no stack, so the view is not empty between runs', async () => {
    const requests: string[] = [];
    const ack = Buffer.alloc(80 + 40);
    ack.writeUInt16BE(0x03c3, 0); ack.writeUInt16BE(80, 4); ack.writeUInt32BE(40, 6);
    const frame = reply(makeZip('raw_data', rgb), w, h);
    // Answers the stack request with nothing and the current-frame request with a picture.
    server = net.createServer(socket => {
      let text = '';
      socket.on('data', d => {
        text += d.toString();
        if (!text.includes('\n')) return;
        requests.push(text.trim());
        socket.write(text.includes('get_current_img') ? frame : ack);
        text = '';
      });
      socket.on('error', () => {});
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;

    expect(await fetchScopeStack('127.0.0.1', 5000, port)).toBeNull();
    const got = await fetchScopeStack('127.0.0.1', 5000, port, { fallback: 'get_current_img' });
    if (!got || isScopeJpeg(got)) throw new Error('expected samples');
    expect(got.raw.equals(rgb)).toBe(true);
    expect(requests.map(r => (r.includes('get_current_img') ? 'current' : 'stacked'))).toEqual(['stacked', 'stacked', 'current']);
  });

  it('reads a finished JPEG, and skips a JSON line that comes before the frame', async () => {
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 30, g: 30, b: 60 } } }).jpeg().toBuffer();
    const head = Buffer.alloc(80);
    head.writeUInt16BE(0x03c3, 0); head.writeUInt16BE(80, 4); head.writeUInt32BE(Math.max(jpeg.length, 1000), 6); head[13] = 4;
    const body = Buffer.concat([jpeg, Buffer.alloc(Math.max(0, 1000 - jpeg.length))]);
    const port = await fakeScope(Buffer.concat([Buffer.from('{"id":23,"result":0}\r\n'), head, body]));
    const got = await fetchScopeStack('127.0.0.1', 5000, port);
    expect(got && isScopeJpeg(got)).toBe(true);
    expect(got && isScopeJpeg(got) && got.jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('parses a reply that arrives one byte at a time', async () => {
    const frame = reply(makeZip('raw_data', rgb), w, h);
    const port = await new Promise<number>(resolve => {
      server = net.createServer(socket => {
        let text = '';
        socket.on('data', d => {
          text += d.toString();
          if (!text.includes('\n')) return;
          // One byte per tick, so the reader has to keep its own place rather than rescan the whole reply.
          let i = 0;
          const tick = (): void => {
            if (i >= frame.length) { socket.end(); return; }
            socket.write(frame.subarray(i, i + 1));
            i++;
            setImmediate(tick);
          };
          setImmediate(tick);
        });
        socket.on('error', () => {});
      });
      server.listen(0, '127.0.0.1', () => resolve((server!.address() as net.AddressInfo).port));
    });
    const got = await fetchScopeStack('127.0.0.1', 5000, port);
    if (!got || isScopeJpeg(got)) throw new Error('expected samples');
    expect(got.raw.equals(rgb)).toBe(true);
  });

  it('reads a stored (uncompressed) entry too', () => {
    expect(readSingleEntryZip(makeZip('raw_data', rgb, 0)).equals(rgb)).toBe(true);
  });

  it('returns null when the scope has no picture to give', async () => {
    const small = Buffer.alloc(80 + 40);
    small.writeUInt16BE(0x03c3, 0); small.writeUInt16BE(80, 4); small.writeUInt32BE(40, 6);
    const port = await fakeScope(small);
    expect(await fetchScopeStack('127.0.0.1', 5000, port)).toBeNull();
  });

  it('refuses a reply that is not a zip, or whose size does not fit the picture', async () => {
    expect(() => readSingleEntryZip(Buffer.alloc(2000, 1))).toThrow(/not a zip/);
    const port = await fakeScope(reply(makeZip('raw_data', randomBytes(5000)), w, h));
    await expect(fetchScopeStack('127.0.0.1', 5000, port)).rejects.toThrow(/unexpected size/);
  });

  it('refuses a zip that unpacks to something other than it declares', () => {
    const zip = makeZip('raw_data', Buffer.alloc(5000, 7));
    // Lie about the unpacked size in the central directory.
    const eocd = zip.length - 22;
    const dirOffset = zip.readUInt32LE(eocd + 16);
    zip.writeUInt32LE(4000, dirOffset + 24);
    expect(() => readSingleEntryZip(zip)).toThrow();
  });

  it('draws the picture as a JPEG at half size', async () => {
    const picture = prepareScopePicture(rgb, w, h, 3);
    expect([picture.width, picture.height]).toEqual([w / 2, h / 2]);
    const jpeg = await renderPicture(picture, 'seestar', 0);
    expect(jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });
});

/** A noisy dark sky with a few stars, as 16-bit RGB like the scope's. */
function skyPicture(width: number, height: number): Buffer {
  const raw = Buffer.alloc(width * height * 6);
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < width * height; i++) {
    const star = rnd() < 0.002 ? 20000 * rnd() : 0;
    for (let c = 0; c < 3; c++) raw.writeUInt16LE(Math.round(3000 + (rnd() + rnd() - 1) * 120 + star), (i * 3 + c) * 2);
  }
  return raw;
}

async function skyMedian(jpeg: Buffer): Promise<number> {
  const { data } = await sharp(jpeg).grayscale().raw().toBuffer({ resolveWithObject: true });
  const v = Array.from(data).sort((a, b) => a - b);
  return v[v.length >> 1];
}

describe('brightness', () => {
  const width = 400, height = 300;
  const picture = prepareScopePicture(skyPicture(width, height), width, height, 3);

  it('draws the sky darker, Seestar-like or brighter, in that order', async () => {
    // renderPicture must not change the picture, so the three can be drawn from the same one in any order.
    const brighter = await skyMedian(await renderPicture(picture, 'brighter', 0));
    const darker = await skyMedian(await renderPicture(picture, 'darker', 0));
    const seestar = await skyMedian(await renderPicture(picture, 'seestar', 0));
    expect(darker).toBeLessThan(seestar);
    expect(seestar).toBeLessThan(brighter);
    // The Seestar app's own pictures have a sky at about 38 of 255, and the old default was 25%, about 64.
    expect(seestar).toBeGreaterThan(30);
    expect(seestar).toBeLessThan(46);
    expect(brighter).toBeGreaterThan(55);
  });

  it('draws the same picture twice the same way', async () => {
    const a = await renderPicture(picture, 'seestar', 0);
    const b = await renderPicture(picture, 'seestar', 0);
    expect(a.equals(b)).toBe(true);
  });
});
