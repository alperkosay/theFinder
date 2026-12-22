const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** The native version (Node 20.15+, Bun) is about ten times faster; other runtimes use the table. */
const native = (
  globalThis as { process?: { getBuiltinModule?: (id: string) => { crc32?: (data: Uint8Array, crc?: number) => number } | undefined } }
).process?.getBuiltinModule?.("node:zlib")?.crc32;

/** Incremental CRC-32. Pass the previous result as `crc` to continue a running checksum. */
export function crc32(data: Uint8Array, crc = 0): number {
  return native ? native(data, crc) : crc32Table(data, crc);
}

export function crc32Table(data: Uint8Array, crc = 0): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
