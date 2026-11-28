// Camera barcode & QR scanner wrapper (Task 8).
// Uses vendored ../vendor/scanner.js (Code128 + QR decoder for iOS Safari & Android)
// and keeps manual entry active at all times.

import { createFrameScanner } from '../vendor/scanner.js';

export async function startScan(videoEl, onCode, onError) {
  const scanner = createFrameScanner();
  let active = true;
  let stream = null;
  let timer = null;

  try {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (videoEl) {
        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        await videoEl.play();
      }
    }
  } catch (err) {
    if (typeof onError === 'function') {
      onError(err);
    }
  }

  async function tick() {
    if (!active) return;
    try {
      if (videoEl && videoEl.readyState >= 2) {
        const result = await scanner.decodeVideoFrame(videoEl);
        if (result && result.text) {
          onCode(result.text.trim().toUpperCase());
        }
      }
    } catch {
      // frame decode error ignored
    }
    if (active) {
      timer = setTimeout(tick, 90);
    }
  }

  timer = setTimeout(tick, 120);

  return {
    stop() {
      active = false;
      if (timer) clearTimeout(timer);
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
      if (videoEl) videoEl.srcObject = null;
    },
  };
}
