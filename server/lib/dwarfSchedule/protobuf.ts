/**
 * Just enough protobuf (proto3) to talk to a DWARF: varints, doubles, strings,
 * bytes and nested messages. A dependency would bring a code generator and the
 * device's .proto files for a dozen small messages; this writes the same bytes
 * python-protobuf does for them (fields in number order, proto3 defaults left
 * out), which the tests check against known encodings.
 */

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LEN = 2;
const WIRE_FIXED32 = 5;

function varint(value: bigint): Buffer {
  // Negative int32/int64 go out as their 64-bit two's complement (10 bytes).
  let v = value < 0n ? (1n << 64n) + value : value;
  const out: number[] = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    out.push(byte);
  } while (v > 0n);
  return Buffer.from(out);
}

const tag = (field: number, wire: number) => varint(BigInt((field << 3) | wire));

export class ProtoWriter {
  private parts: Buffer[] = [];

  /** int32 / int64 / uint32 / uint64 / enum. Zero is the proto3 default: omitted. */
  int(field: number, value: number | bigint | null | undefined): this {
    if (value === null || value === undefined) return this;
    const v = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
    if (v === 0n) return this;
    this.parts.push(tag(field, WIRE_VARINT), varint(v));
    return this;
  }

  bool(field: number, value: boolean | null | undefined): this {
    return value ? this.int(field, 1) : this;
  }

  double(field: number, value: number | null | undefined): this {
    if (value === null || value === undefined || value === 0) return this;
    const b = Buffer.alloc(8);
    b.writeDoubleLE(value);
    this.parts.push(tag(field, WIRE_FIXED64), b);
    return this;
  }

  string(field: number, value: string | null | undefined): this {
    if (!value) return this;
    return this.lenDelimited(field, Buffer.from(value, 'utf8'));
  }

  bytes(field: number, value: Buffer | Uint8Array | null | undefined): this {
    if (!value || value.length === 0) return this;
    return this.lenDelimited(field, Buffer.from(value));
  }

  /** A nested message. Unlike scalars it is written even when empty, which is
   *  how a set-but-empty submessage looks on the wire. */
  message(field: number, value: Buffer | null | undefined): this {
    if (value === null || value === undefined) return this;
    return this.lenDelimited(field, value);
  }

  private lenDelimited(field: number, value: Buffer): this {
    this.parts.push(tag(field, WIRE_LEN), varint(BigInt(value.length)), value);
    return this;
  }

  finish(): Buffer {
    return Buffer.concat(this.parts);
  }
}

export type ProtoValue =
  | { wire: 0; value: bigint }
  | { wire: 1; value: Buffer }
  | { wire: 2; value: Buffer }
  | { wire: 5; value: Buffer };

/** Every field of a message, in wire order, with repeated fields kept. */
export class ProtoReader {
  readonly fields = new Map<number, ProtoValue[]>();

  constructor(buf: Buffer | Uint8Array) {
    const b = Buffer.from(buf);
    let pos = 0;
    const readVarint = (): bigint => {
      let result = 0n;
      let shift = 0n;
      for (;;) {
        if (pos >= b.length) throw new Error('protobuf: truncated varint');
        const byte = b[pos++];
        result |= BigInt(byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) return result;
        shift += 7n;
        if (shift > 70n) throw new Error('protobuf: varint too long');
      }
    };
    while (pos < b.length) {
      const key = Number(readVarint());
      const field = key >>> 3;
      const wire = key & 7;
      let entry: ProtoValue;
      if (wire === WIRE_VARINT) {
        entry = { wire: 0, value: readVarint() };
      } else if (wire === WIRE_FIXED64) {
        if (pos + 8 > b.length) throw new Error('protobuf: truncated fixed64');
        entry = { wire: 1, value: b.subarray(pos, pos + 8) };
        pos += 8;
      } else if (wire === WIRE_LEN) {
        const len = Number(readVarint());
        if (pos + len > b.length) throw new Error('protobuf: truncated field');
        entry = { wire: 2, value: b.subarray(pos, pos + len) };
        pos += len;
      } else if (wire === WIRE_FIXED32) {
        if (pos + 4 > b.length) throw new Error('protobuf: truncated fixed32');
        entry = { wire: 5, value: b.subarray(pos, pos + 4) };
        pos += 4;
      } else {
        throw new Error(`protobuf: unsupported wire type ${wire}`);
      }
      const list = this.fields.get(field);
      if (list) list.push(entry); else this.fields.set(field, [entry]);
    }
  }

  private last(field: number): ProtoValue | undefined {
    const list = this.fields.get(field);
    return list ? list[list.length - 1] : undefined;
  }

  /** uint32/uint64/enum as a number (0 when absent). */
  uint(field: number): number {
    const v = this.last(field);
    return v && v.wire === 0 ? Number(v.value) : 0;
  }

  /** int32 as a signed number: negatives arrive as 64-bit two's complement. */
  int32(field: number): number {
    const v = this.last(field);
    if (!v || v.wire !== 0) return 0;
    return Number(BigInt.asIntN(32, v.value));
  }

  /** int64 as a signed number. */
  int64(field: number): number {
    const v = this.last(field);
    if (!v || v.wire !== 0) return 0;
    return Number(BigInt.asIntN(64, v.value));
  }

  bool(field: number): boolean {
    return this.uint(field) !== 0;
  }

  double(field: number): number {
    const v = this.last(field);
    return v && v.wire === 1 ? v.value.readDoubleLE(0) : 0;
  }

  string(field: number): string {
    const v = this.last(field);
    return v && v.wire === 2 ? v.value.toString('utf8') : '';
  }

  bytes(field: number): Buffer {
    const v = this.last(field);
    return v && v.wire === 2 ? v.value : Buffer.alloc(0);
  }

  /** All values of a repeated length-delimited field (strings, messages). */
  repeated(field: number): Buffer[] {
    return (this.fields.get(field) ?? []).filter(v => v.wire === 2).map(v => v.value);
  }
}
