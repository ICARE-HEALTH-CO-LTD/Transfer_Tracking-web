// Barcode (Code 128 Set A/B/C/Shift) & QR Code decoder for iOS Safari, Android Chrome, and Node 24+.
// Backed by vendored upstream library: @zxing/library v0.21.3 (MIT, ZXing JS/TS port).
// Works on iOS Safari without native BarcodeDetector by decoding <canvas> RGBA frames directly.
import ZXing from './zxing-library.js';

const {
  MultiFormatReader,
  BarcodeFormat,
  DecodeHintType,
  RGBLuminanceSource,
  HybridBinarizer,
  GlobalHistogramBinarizer,
  BinaryBitmap,
} = ZXing;

function createReader(formats) {
  const reader = new MultiFormatReader();
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, formats);
  hints.set(DecodeHintType.TRY_HARDER, true);
  reader.setHints(hints);
  return reader;
}

const qrReader = createReader([BarcodeFormat.QR_CODE]);
const code128Reader = createReader([BarcodeFormat.CODE_128]);
const multiReader = createReader([BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]);

function rgbaToLuminances(rgba, width, height) {
  const len = width * height;
  const lum = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i++) {
    const o = i * 4;
    lum[i] = (rgba[o] * 77 + rgba[o + 1] * 150 + rgba[o + 2] * 29) >> 8;
  }
  return lum;
}

function tryDecode(reader, rgba, width, height) {
  const luminances = rgbaToLuminances(rgba, width, height);
  const source = new RGBLuminanceSource(luminances, width, height);
  for (const Binarizer of [HybridBinarizer, GlobalHistogramBinarizer]) {
    try {
      const bitmap = new BinaryBitmap(new Binarizer(source));
      const res = reader.decode(bitmap);
      if (res) {
        return {
          text: res.getText(),
          format: res.getBarcodeFormat() === BarcodeFormat.QR_CODE ? 'qr_code' : 'code_128',
        };
      }
    } catch {
      // not found in this pass
    } finally {
      reader.reset();
    }
  }
  return null;
}

export function decodeQrFromRgba(rgba, width, height) {
  const res = tryDecode(qrReader, rgba, width, height);
  return res ? res.text : null;
}

export function decodeCode128FromRgba(rgba, width, height) {
  const res = tryDecode(code128Reader, rgba, width, height);
  return res ? res.text : null;
}

export function decodeBarcodeFromRgba(rgba, width, height) {
  return tryDecode(multiReader, rgba, width, height);
}

export function createFrameScanner() {
  let nativeDetector = null;
  if (typeof BarcodeDetector !== 'undefined') {
    try {
      nativeDetector = new BarcodeDetector({
        formats: ['qr_code', 'code_128'],
      });
    } catch {
      nativeDetector = null;
    }
  }

  let canvas = null;
  let ctx = null;

  async function decodeVideoFrame(videoEl) {
    if (nativeDetector) {
      try {
        const found = await nativeDetector.detect(videoEl);
        if (found && found.length > 0 && found[0].rawValue) {
          return { text: found[0].rawValue, format: found[0].format };
        }
      } catch {
        // fall through to ZXing JS decoder
      }
    }

    if (typeof document === 'undefined') return null;
    const vw = videoEl.videoWidth || 640;
    const vh = videoEl.videoHeight || 480;
    const cw = Math.min(800, vw);
    const ch = Math.min(600, vh);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    ctx.drawImage(videoEl, 0, 0, cw, ch);
    const img = ctx.getImageData(0, 0, cw, ch);
    return decodeBarcodeFromRgba(img.data, cw, ch);
  }

  return { decodeVideoFrame };
}
