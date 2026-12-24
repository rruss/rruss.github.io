// QR codes: the grid of modules, and a black and white PNG.
import qrcode from "./vendor/qrcode-generator.cjs";

// Rows of "0" and "1", without the white margin.
export function qrRows(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x) ? "1" : "0").join(""));
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
  return out;
}

export async function qrPng(text, scale = 24, margin = 4) {
  const rows = qrRows(text), size = (rows.length + margin * 2) * scale;
  const stride = 1 + Math.ceil(size / 8);                    // filter byte + 1 bit per pixel
  const raw = new Uint8Array(stride * size).fill(255);
  for (let y = 0; y < size; y++) raw[y * stride] = 0;
  rows.forEach((row, r) => {                                 // draw one line of pixels, then repeat it
    const first = (r + margin) * scale * stride;
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== "1") continue;
      for (let x = (c + margin) * scale; x < (c + margin + 1) * scale; x++) raw[first + 1 + (x >> 3)] &= ~(128 >> (x & 7));
    }
    for (let i = 1; i < scale; i++) raw.copyWithin(first + i * stride, first, first + stride);
  });
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, size); view.setUint32(4, size);
  header[8] = 1;                                             // 1 bit, greyscale
  const data = await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", new Uint8Array(data)), chunk("IEND", new Uint8Array(0)),
  ], { type: "image/png" });
}
