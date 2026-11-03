/** Little-endian cursor over a game file. */
export class Reader {
  readonly view: DataView;
  readonly bytes: Uint8Array;
  pos = 0;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    this.bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.pos;
  }

  i32(): number {
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  u32(): number {
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f32(): number {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }

  u16(): number {
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  i16(): number {
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u8(): number {
    return this.view.getUint8(this.pos++);
  }

  i8(): number {
    return this.view.getInt8(this.pos++);
  }

  vec3(): [number, number, number] {
    return [this.f32(), this.f32(), this.f32()];
  }

  ascii(length: number): string {
    let s = "";
    for (let i = 0; i < length; i++) s += String.fromCharCode(this.bytes[this.pos + i]);
    this.pos += length;
    return s;
  }

  slice(length: number): Uint8Array {
    if (length < 0 || this.pos + length > this.bytes.length) {
      throw new RangeError(`slice of ${length} at ${this.pos} passes end ${this.bytes.length}`);
    }
    const s = this.bytes.subarray(this.pos, this.pos + length);
    this.pos += length;
    return s;
  }

  /** Copies, because typed arrays need alignment that file offsets do not have. */
  f32Array(count: number): Float32Array {
    const out = new Float32Array(count);
    new Uint8Array(out.buffer).set(this.slice(count * 4));
    return out;
  }

  u16Array(count: number): Uint16Array {
    const out = new Uint16Array(count);
    new Uint8Array(out.buffer).set(this.slice(count * 2));
    return out;
  }

  i32Array(count: number): Int32Array {
    const out = new Int32Array(count);
    new Uint8Array(out.buffer).set(this.slice(count * 4));
    return out;
  }
}

export function cString(bytes: Uint8Array, offset: number): string {
  let s = "";
  for (let i = offset; i < bytes.length && bytes[i] !== 0; i++) s += String.fromCharCode(bytes[i]);
  return s;
}
