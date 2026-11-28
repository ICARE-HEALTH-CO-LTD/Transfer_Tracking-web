// QR Code matrix encoder and 203 dpi crisp-edge SVG renderer.
// Backed by vendored upstream library: qrcode-generator v1.4.4 (MIT, Kazuhiko Arase).
// Guarantees ISO/IEC 18004 compliance (Error Correction Level M, optimal mask pattern selection,
// exact 4 printer dots/module = 0.50 mm/module at 203 dpi, 4-module quiet zone).
import qrcode from './qrcode-generator.js';

const ALPHANUM_RE = /^[0-9A-Z $%*+\-./:]+$/;

export function encodeQrMatrix(text) {
  const clean = String(text || '').trim().toUpperCase();
  const mode = ALPHANUM_RE.test(clean) ? 'Alphanumeric' : 'Byte';
  // Version 1-M Alphanumeric holds up to 20 chars (fits D0001234, BT-PM076-03, ABCD-PM059-99);
  // passing typeNumber=0 lets qrcode-generator automatically choose the smallest version that fits.
  const qr = qrcode(0, 'M');
  qr.addData(clean, mode);
  qr.make();

  const size = qr.getModuleCount();
  const grid = Array.from({ length: size }, (_, r) => {
    const row = new Uint8Array(size);
    for (let c = 0; c < size; c++) {
      row[c] = qr.isDark(r, c) ? 1 : 0;
    }
    return row;
  });

  return { size, grid, quietZone: 4 };
}

export function renderQrSvg(text, { moduleMm = 0.5, quietModules = 4 } = {}) {
  const { size, grid } = encodeQrMatrix(text);
  const totalModules = size + quietModules * 2;
  const totalMm = (totalModules * moduleMm).toFixed(2);

  let paths = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) {
        const x = c + quietModules;
        const y = r + quietModules;
        paths += `M${x},${y}h1v1h-1z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${totalModules}" width="${totalMm}mm" height="${totalMm}mm" shape-rendering="crispEdges" role="img" aria-label="QR ${text}"><rect width="${totalModules}" height="${totalModules}" fill="#FFFFFF"/><path d="${paths}" fill="#000000"/></svg>`;
}
