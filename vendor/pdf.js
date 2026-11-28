// Vendored lightweight PDF text-layer extractor (pdf.js-compatible getDocument/getPage/getTextContent interface).
// Zero external CDN dependencies; uses standard Web DecompressionStream('deflate') for /FlateDecode streams
// and parses /ToUnicode CMaps (beginbfchar / beginbfrange) plus WinAnsiEncoding.
// Portable: Chrome, iOS Safari, Edge, Firefox, and Node 24+.

const WIN_ANSI_EXTRA = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178,
};

function bytesToLatin1(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return s;
}

async function inflateFlate(compressedBytes) {
  for (const format of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      writer.write(compressedBytes);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // try next format
    }
  }
  return null;
}

function parseCMap(cmapText) {
  const map = new Map();
  const bfCharBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of bfCharBlocks) {
    const pairs = block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const p of pairs) {
      const src = parseInt(p[1], 16);
      const dstHex = p[2];
      let str = '';
      for (let i = 0; i < dstHex.length; i += 4) {
        str += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
      }
      map.set(src, str);
    }
  }
  const bfRangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of bfRangeBlocks) {
    const ranges = block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g);
    for (const r of ranges) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      const dstStart = parseInt(r[3], 16);
      for (let code = start; code <= end; code++) {
        map.set(code, String.fromCharCode(dstStart + (code - start)));
      }
    }
  }
  return map;
}

function decodeLiteralString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\') {
      i++;
      if (i >= raw.length) break;
      const n = raw[i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (n >= '0' && n <= '7') {
        let oct = n;
        if (raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
        if (raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
        const code = parseInt(oct, 8);
        out += String.fromCharCode(WIN_ANSI_EXTRA[code] || code);
      } else {
        out += n;
      }
    } else {
      const code = raw.charCodeAt(i);
      out += String.fromCharCode(WIN_ANSI_EXTRA[code] || code);
    }
  }
  return out;
}

function decodeHexString(hex, cmap) {
  const clean = hex.replace(/\s+/g, '');
  let out = '';
  const step = clean.length % 4 === 0 ? 4 : 2;
  for (let i = 0; i < clean.length; i += step) {
    const code = parseInt(clean.slice(i, i + step), 16);
    if (cmap && cmap.has(code)) {
      out += cmap.get(code);
    } else if (code >= 0x20) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

export async function extractPdfItems(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const raw = bytesToLatin1(bytes);

  // 1. Parse all indirect objects: id -> { dict, streamBytes }
  const objects = new Map();
  const objRe = /(\d+)\s+0\s+obj\b/g;
  let match;
  while ((match = objRe.exec(raw)) !== null) {
    const objId = parseInt(match[1], 10);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = raw.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) continue;
    const objSlice = raw.slice(bodyStart, endObjIdx);
    const streamMatch = /stream\r?\n/.exec(objSlice);
    if (streamMatch) {
      const dict = objSlice.slice(0, streamMatch.index);
      const streamStart = bodyStart + streamMatch.index + streamMatch[0].length;
      let streamEnd = raw.indexOf('endstream', streamStart);
      if (streamEnd === -1) streamEnd = endObjIdx;
      while (streamEnd > streamStart && (bytes[streamEnd - 1] === 10 || bytes[streamEnd - 1] === 13)) {
        streamEnd--;
      }
      objects.set(objId, { dict, streamBytes: bytes.subarray(streamStart, streamEnd) });
    } else {
      objects.set(objId, { dict: objSlice, streamBytes: null });
    }
  }

  async function getDecodedStreamText(objId) {
    const obj = objects.get(objId);
    if (!obj || !obj.streamBytes) return '';
    if (/\/Filter\s*\/FlateDecode/.test(obj.dict)) {
      const inflated = await inflateFlate(obj.streamBytes);
      return inflated ? bytesToLatin1(inflated) : '';
    }
    return bytesToLatin1(obj.streamBytes);
  }

  // 2. Build ToUnicode CMap per font object id
  const fontCMaps = new Map();
  for (const [objId, obj] of objects.entries()) {
    if (/\/Type\s*\/Font\b/.test(obj.dict)) {
      const toUni = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.dict);
      if (toUni) {
        const cmapText = await getDecodedStreamText(parseInt(toUni[1], 10));
        if (cmapText) fontCMaps.set(objId, parseCMap(cmapText));
      }
    }
  }

  // 3. Collect page objects in document order
  const pageObjs = [];
  for (const [objId, obj] of objects.entries()) {
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
      pageObjs.push({ objId, dict: obj.dict });
    }
  }

  const allItems = [];
  for (let pIdx = 0; pIdx < pageObjs.length; pIdx++) {
    const pageNo = pIdx + 1;
    const pDict = pageObjs[pIdx].dict;

    // Resolve page height from MediaBox (fallback 792)
    const mb = /\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/.exec(pDict);
    const pageHeight = mb ? parseFloat(mb[4]) : 792;

    // Resolve font resource mapping /F3 -> fontObjId (on page or parent/resources object)
    const pageFonts = new Map();
    let fontSearchScope = pDict;
    const resRef = /\/Resources\s+(\d+)\s+0\s+R/.exec(pDict);
    if (resRef && objects.has(parseInt(resRef[1], 10))) {
      fontSearchScope += '\n' + objects.get(parseInt(resRef[1], 10)).dict;
    }
    for (const [id, o] of objects.entries()) {
      if (fontCMaps.has(id)) {
        // Also match global /F<n> references
        const re = new RegExp(`\\/(F\\d+)\\s+${id}\\s+0\\s+R`, 'g');
        for (const m of (fontSearchScope + '\n' + raw).matchAll(re)) {
          pageFonts.set(m[1], fontCMaps.get(id));
        }
      }
    }

    // Resolve Contents stream(s)
    const contentIds = [];
    const singleContent = /\/Contents\s+(\d+)\s+0\s+R/.exec(pDict);
    const arrayContent = /\/Contents\s*\[([\s\S]*?)\]/.exec(pDict);
    if (singleContent) {
      contentIds.push(parseInt(singleContent[1], 10));
    } else if (arrayContent) {
      for (const m of arrayContent[1].matchAll(/(\d+)\s+0\s+R/g)) {
        contentIds.push(parseInt(m[1], 10));
      }
    }

    let streamText = '';
    for (const cid of contentIds) {
      streamText += (await getDecodedStreamText(cid)) + '\n';
    }

    // Parse BT ... ET blocks
    const btBlocks = streamText.matchAll(/BT\b([\s\S]*?)ET\b/g);
    const rawPageTokens = [];
    for (const block of btBlocks) {
      const body = block[1];
      const fontMatch = /\/(F\d+)\s+[\d.]+\s+Tf/.exec(body);
      const fontName = fontMatch ? fontMatch[1] : '';
      const cmap = pageFonts.get(fontName) || null;

      let x = 0;
      let yBottom = 0;
      const tdMatch = /([\d.-]+)\s+([\d.-]+)\s+Td/.exec(body);
      const tmMatch = /[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)\s+Tm/.exec(body);
      if (tdMatch) {
        x = parseFloat(tdMatch[1]);
        yBottom = parseFloat(tdMatch[2]);
      } else if (tmMatch) {
        x = parseFloat(tmMatch[1]);
        yBottom = parseFloat(tmMatch[2]);
      }

      let text = '';
      const hexTj = /<([0-9a-fA-F\s]+)>\s*Tj/.exec(body);
      const litTj = /\(((?:\\.|[^\\()])*)\)\s*Tj/.exec(body);
      if (hexTj) {
        text = decodeHexString(hexTj[1], cmap);
      } else if (litTj) {
        text = decodeLiteralString(litTj[1]);
      }

      if (text) {
        const yTop = Math.round((pageHeight - yBottom) * 100) / 100;
        rawPageTokens.push({
          page: pageNo,
          str: text,
          x: Math.round(x * 100) / 100,
          y: yTop,
        });
      }
    }

    // Only merge "Date : " / "Time : " / "User : " label+value pairs on the header lines (x >= 500, y < 90)
    for (const tok of rawPageTokens) {
      const prev = allItems[allItems.length - 1];
      if (
        prev &&
        prev.page === tok.page &&
        Math.abs(prev.y - tok.y) <= 0.5 &&
        prev.y < 90 &&
        /^(Date|Time|User)\s*:\s*$/i.test(prev.str)
      ) {
        prev.str += tok.str;
      } else {
        allItems.push({ ...tok });
      }
    }
  }

  return allItems;
}

export const pdfjsLib = {
  getDocument(src) {
    const bytesPromise = (async () => {
      if (src instanceof Uint8Array) return src;
      if (src instanceof ArrayBuffer) return new Uint8Array(src);
      if (src && src.data) {
        return src.data instanceof Uint8Array ? src.data : new Uint8Array(src.data);
      }
      throw new Error('Unsupported PDF source');
    })();

    const itemsPromise = bytesPromise.then((b) => extractPdfItems(b));

    const loadingTask = {
      promise: itemsPromise.then((items) => {
        const maxPage = items.reduce((m, it) => Math.max(m, it.page), 0);
        return {
          numPages: maxPage,
          async getPage(pageNumber) {
            const pageItems = items.filter((it) => it.page === pageNumber);
            return {
              getViewport({ scale = 1 } = {}) {
                return { width: 612 * scale, height: 792 * scale, scale };
              },
              async getTextContent() {
                return {
                  items: pageItems.map((it) => ({
                    str: it.str,
                    x: it.x,
                    y: it.y,
                    transform: [1, 0, 0, 1, it.x, it.y],
                  })),
                };
              },
            };
          },
        };
      }),
    };
    return loadingTask;
  },
};

if (typeof globalThis !== 'undefined') {
  globalThis.pdfjsLib = pdfjsLib;
}
