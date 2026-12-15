/**
 * Byte stream reader for blackbox data.
 * Ported from Betaflight Blackbox Explorer (GPL-3.0), datastream.js / decoders.js.
 */

export const EOF = -1;

export class ByteStream {
  data: Uint8Array;
  pos: number;
  start: number;
  end: number;
  eof = false;

  constructor(data: Uint8Array, start = 0, end = data.length) {
    this.data = data;
    this.start = start;
    this.pos = start;
    this.end = end;
  }

  readByte(): number {
    if (this.pos < this.end) return this.data[this.pos++];
    this.eof = true;
    return EOF;
  }

  peekByte(): number {
    return this.pos < this.end ? this.data[this.pos] : EOF;
  }

  readU8(): number {
    const b = this.readByte();
    return b === EOF ? 0 : b;
  }

  readS8(): number {
    return signExtend8(this.readU8());
  }

  readS16(): number {
    const b1 = this.readU8();
    const b2 = this.readU8();
    return signExtend16(b1 | (b2 << 8));
  }

  readU32(): number {
    const b1 = this.readU8();
    const b2 = this.readU8();
    const b3 = this.readU8();
    const b4 = this.readU8();
    return (b1 | (b2 << 8) | (b3 << 16) | (b4 << 24)) >>> 0;
  }

  readString(length: number): string {
    let s = '';
    for (let i = 0; i < length; i++) {
      const b = this.readByte();
      if (b === EOF) break;
      s += String.fromCharCode(b);
    }
    return s;
  }

  readUnsignedVB(): number {
    let result = 0;
    let shift = 0;
    // 5 bytes is enough for a 32-bit unsigned value
    for (let i = 0; i < 5; i++) {
      const b = this.readByte();
      if (b === EOF) return 0;
      result = result | ((b & 0x7f) << shift);
      if (b < 128) return result >>> 0;
      shift += 7;
    }
    // VB too long: treat as corrupt
    return 0;
  }

  readSignedVB(): number {
    const u = this.readUnsignedVB();
    return (u >>> 1) ^ -(u & 1);
  }

  readTag2_3S32(values: number[]): void {
    let lead = this.readU8();
    switch (lead >> 6) {
      case 0:
        values[0] = signExtend2((lead >> 4) & 0x03);
        values[1] = signExtend2((lead >> 2) & 0x03);
        values[2] = signExtend2(lead & 0x03);
        break;
      case 1:
        values[0] = signExtend4(lead & 0x0f);
        lead = this.readU8();
        values[1] = signExtend4(lead >> 4);
        values[2] = signExtend4(lead & 0x0f);
        break;
      case 2:
        values[0] = signExtend6(lead & 0x3f);
        lead = this.readU8();
        values[1] = signExtend6(lead & 0x3f);
        lead = this.readU8();
        values[2] = signExtend6(lead & 0x3f);
        break;
      case 3:
        this.readTagSizedValues(lead, values);
        break;
    }
  }

  /**
   * TAG2_3SVARIABLE, decoded to match the firmware encoder
   * (blackboxWriteTag2_3SVariable): 2/2/2, 5/5/4, 8/7/7 bits or sized.
   */
  readTag2_3SVariable(values: number[]): void {
    const lead = this.readU8();
    switch (lead >> 6) {
      case 0:
        values[0] = signExtend2((lead >> 4) & 0x03);
        values[1] = signExtend2((lead >> 2) & 0x03);
        values[2] = signExtend2(lead & 0x03);
        break;
      case 1: {
        const b2 = this.readU8();
        values[0] = signExtend5((lead >> 1) & 0x1f);
        values[1] = signExtend5(((lead & 0x01) << 4) | (b2 >> 4));
        values[2] = signExtend4(b2 & 0x0f);
        break;
      }
      case 2: {
        const b2 = this.readU8();
        const b3 = this.readU8();
        values[0] = signExtend8(((lead & 0x3f) << 2) | (b2 >> 6));
        values[1] = signExtend7(((b2 & 0x3f) << 1) | (b3 >> 7));
        values[2] = signExtend7(b3 & 0x7f);
        break;
      }
      case 3:
        this.readTagSizedValues(lead, values);
        break;
    }
  }

  private readTagSizedValues(lead: number, values: number[]): void {
    for (let i = 0; i < 3; i++) {
      switch (lead & 0x03) {
        case 0:
          values[i] = signExtend8(this.readU8());
          break;
        case 1: {
          const b1 = this.readU8();
          const b2 = this.readU8();
          values[i] = signExtend16(b1 | (b2 << 8));
          break;
        }
        case 2: {
          const b1 = this.readU8();
          const b2 = this.readU8();
          const b3 = this.readU8();
          values[i] = signExtend24(b1 | (b2 << 8) | (b3 << 16));
          break;
        }
        case 3: {
          const b1 = this.readU8();
          const b2 = this.readU8();
          const b3 = this.readU8();
          const b4 = this.readU8();
          values[i] = b1 | (b2 << 8) | (b3 << 16) | (b4 << 24);
          break;
        }
      }
      lead >>= 2;
    }
  }

  readTag8_4S16v1(values: number[]): void {
    let selector = this.readU8();
    for (let i = 0; i < 4; i++) {
      switch (selector & 0x03) {
        case 0:
          values[i] = 0;
          break;
        case 1: {
          const c = this.readU8();
          values[i] = signExtend4(c & 0x0f);
          i++;
          selector >>= 2;
          values[i] = signExtend4(c >> 4);
          break;
        }
        case 2:
          values[i] = signExtend8(this.readU8());
          break;
        case 3: {
          const c1 = this.readU8();
          const c2 = this.readU8();
          values[i] = signExtend16(c1 | (c2 << 8));
          break;
        }
      }
      selector >>= 2;
    }
  }

  readTag8_4S16v2(values: number[]): void {
    let selector = this.readU8();
    let nibble = 0;
    let buffer = 0;
    for (let i = 0; i < 4; i++) {
      switch (selector & 0x03) {
        case 0:
          values[i] = 0;
          break;
        case 1:
          if (nibble === 0) {
            buffer = this.readU8();
            values[i] = signExtend4(buffer >> 4);
            nibble = 1;
          } else {
            values[i] = signExtend4(buffer & 0x0f);
            nibble = 0;
          }
          break;
        case 2:
          if (nibble === 0) {
            values[i] = signExtend8(this.readU8());
          } else {
            let c1 = (buffer & 0x0f) << 4;
            buffer = this.readU8();
            c1 |= buffer >> 4;
            values[i] = signExtend8(c1);
          }
          break;
        case 3:
          if (nibble === 0) {
            const c1 = this.readU8();
            const c2 = this.readU8();
            values[i] = signExtend16((c1 << 8) | c2);
          } else {
            const c1 = this.readU8();
            const c2 = this.readU8();
            values[i] = signExtend16(((buffer & 0x0f) << 12) | (c1 << 4) | (c2 >> 4));
            buffer = c2;
          }
          break;
      }
      selector >>= 2;
    }
  }

  readTag8_8SVB(values: number[], count: number): void {
    if (count === 1) {
      values[0] = this.readSignedVB();
      return;
    }
    let header = this.readU8();
    for (let i = 0; i < 8; i++, header >>= 1) {
      values[i] = header & 0x01 ? this.readSignedVB() : 0;
    }
  }
}

const signExtend = (bits: number) => (v: number) => (v << (32 - bits)) >> (32 - bits);
export const signExtend2 = signExtend(2);
export const signExtend4 = signExtend(4);
export const signExtend5 = signExtend(5);
export const signExtend6 = signExtend(6);
export const signExtend7 = signExtend(7);
export const signExtend8 = signExtend(8);
export const signExtend14 = signExtend(14);
export const signExtend16 = signExtend(16);
export const signExtend24 = signExtend(24);
