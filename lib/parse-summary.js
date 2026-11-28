// Round-summary PDF text item parser (Task 4).
// Pure ES module, zero DOM/Node dependencies: runs identically in browser and Node 24+.

const TO_NO_RE = /^[A-Z]{2}\d{8}$/;
const DMY_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;

function toIsoDate(dmy) {
  const m = DMY_RE.exec(String(dmy || '').trim());
  if (!m) return '';
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function joinTokens(tokens) {
  if (!tokens.length) return '';
  const sorted = [...tokens].sort((a, b) => a.x - b.x);
  let out = '';
  for (let i = 0; i < sorted.length; i++) {
    const raw = String(sorted[i].str || '');
    if (i === 0) {
      out += raw;
    } else {
      const prev = sorted[i - 1];
      const gap = sorted[i].x - (prev.x + String(prev.str || '').length * 4.5);
      if (
        gap > 10 &&
        !out.endsWith(' ') &&
        !out.endsWith('-') &&
        !raw.startsWith(' ') &&
        !raw.startsWith('+')
      ) {
        out += ' ';
      }
      out += raw;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function parseSummary(items) {
  const warnings = [];
  const header = { date: '', time: '', user: '' };
  const rows = [];

  if (!Array.isArray(items) || items.length === 0) {
    return { header, rows, warnings };
  }

  // Group non-empty items by page number in ascending order
  const byPage = new Map();
  for (const raw of items) {
    if (!raw || typeof raw.str !== 'string') continue;
    const trimmed = raw.str.trim();
    if (!trimmed) continue;
    const page = Number(raw.page) || 1;
    const x = Number(raw.x) || 0;
    const y = Number(raw.y) || 0;
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push({ page, str: raw.str, trimmed, x, y });
  }

  const pages = [...byPage.keys()].sort((a, b) => a - b);

  for (const pageNo of pages) {
    const rawPageItems = byPage.get(pageNo);

    // Extract page-level Date / Time / User from combined or split tokens
    for (const it of rawPageItems) {
      const dm = /Date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(it.trimmed);
      if (dm && !header.date) header.date = toIsoDate(dm[1]);

      const tm = /Time\s*:\s*(\d{1,2}:\d{2})/i.exec(it.trimmed);
      if (tm && !header.time) header.time = tm[1];

      const um = /User\s*:\s*([A-Za-z0-9_.-]+)/i.exec(it.trimmed);
      if (um && !header.user) header.user = um[1].trim();
    }

    // Handle split "Date :" + "22/11/2026" on same line if not already matched
    if (!header.date || !header.time || !header.user) {
      for (const it of rawPageItems) {
        if (/^Date\s*:?$/i.test(it.trimmed) && !header.date) {
          const val = rawPageItems.find(
            (o) => o !== it && Math.abs(o.y - it.y) <= 4 && o.x > it.x && DMY_RE.test(o.trimmed),
          );
          if (val) header.date = toIsoDate(val.trimmed);
        }
        if (/^Time\s*:?$/i.test(it.trimmed) && !header.time) {
          const val = rawPageItems.find(
            (o) => o !== it && Math.abs(o.y - it.y) <= 4 && o.x > it.x && TIME_RE.test(o.trimmed),
          );
          if (val) header.time = val.trimmed;
        }
        if (/^User\s*:?$/i.test(it.trimmed) && !header.user) {
          const val = rawPageItems.find(
            (o) => o !== it && Math.abs(o.y - it.y) <= 4 && o.x > it.x,
          );
          if (val) header.user = val.trimmed;
        }
      }
    }

    // Detect if y-coordinates are bottom-up (PDF native transform[5]) vs top-down
    const hdrCandidate = rawPageItems.find((it) =>
      /^(Transfer-from|Order No\.|Box Qty\.|Delivery Line)$/i.test(it.trimmed),
    );
    const toCandidate = rawPageItems.find((it) => TO_NO_RE.test(it.trimmed));
    const topMetaCandidate = rawPageItems.find((it) => /^(Date\s*:|ใบสรุป)/i.test(it.trimmed));

    let bottomUp = false;
    if (hdrCandidate && toCandidate && toCandidate.y < hdrCandidate.y) {
      bottomUp = true;
    } else if (hdrCandidate && topMetaCandidate && hdrCandidate.y < topMetaCandidate.y) {
      bottomUp = true;
    }

    const pageItems = rawPageItems.map((it) => ({
      ...it,
      y: bottomUp ? 792 - it.y : it.y,
    }));

    // Locate table header words on this page to determine column x positions dynamically
    const findHdr = (re) =>
      pageItems.find((it) => it.y < 200 && re.test(it.trimmed));

    const hFrom = findHdr(/^Transfer-from/i);
    const hTo = findHdr(/^Transfer-to/i);
    const hPosting = findHdr(/^Posting/i);
    const hOrderNo = findHdr(/^Order No\./i) || findHdr(/^Transfer$/i);
    const hConfirmUser = findHdr(/^Confirm Map User/i);
    const hConfirmDate = findHdr(/^MAP Date/i);
    const hConfirmTime = findHdr(/^Confirm MAP$/i) || findHdr(/^Time$/i);
    const hRemark = findHdr(/^Remark$/i);
    const hBoxQty = findHdr(/^Box Qty\./i);
    const hLine = findHdr(/^Delivery Line/i);

    const headerTokens = [
      hFrom,
      hTo,
      hPosting,
      hOrderNo,
      hConfirmUser,
      hConfirmDate,
      hConfirmTime,
      hRemark,
      hBoxQty,
      hLine,
    ].filter(Boolean);

    const headerMaxY = headerTokens.length
      ? Math.max(...headerTokens.map((t) => t.y)) + 8
      : 115;

    // Anchor x coordinates relative to this page's headers
    const shift = hFrom ? hFrom.x - 18 : hOrderNo ? hOrderNo.x - 178 : 0;
    const xTo = hTo ? hTo.x : 77 + shift;
    const xPosting = hPosting ? hPosting.x : 131 + shift;
    const xOrderNo = hOrderNo ? hOrderNo.x : 178 + shift;
    const xConfirmUser = hConfirmUser ? hConfirmUser.x : 232 + shift;
    const xRemark = hRemark ? hRemark.x : 445 + shift;
    const xBoxQty = hBoxQty ? hBoxQty.x : 515 + shift;
    const xLine = hLine ? hLine.x : 558 + shift;

    // Column cutoffs derived from this page's header anchors
    const cutFromTo = xTo - 12;
    const cutToDate = xPosting - 12;
    const cutDateOrder = xOrderNo - 14;
    const cutOrderConfirm = xConfirmUser - 10;
    const cutConfirmRemark = xRemark - 42; // Remark data starts ~34pt left of centered 'Remark' header
    const cutRemarkBox = xBoxQty - 4;
    const cutBoxLine = xLine - 4;

    // Footer start y (signatures at bottom)
    const footerTokens = pageItems.filter(
      (it) =>
        it.y > headerMaxY &&
        (/^(ผู้ตรวจสอบ|ผู้จัดส่ง|ผู้รับ|วันที่\s*\/?\s*Date)$/i.test(it.trimmed) ||
          /^_{3,}\/_{3,}/.test(it.trimmed)),
    );
    const footerMinY = footerTokens.length
      ? Math.min(...footerTokens.map((t) => t.y)) - 4
      : 690;

    // Filter table body items
    const bodyItems = pageItems.filter((it) => it.y > headerMaxY && it.y < footerMinY);

    // Anchor rows by Transfer Order No. items matching /^[A-Z]{2}\d{8}$/ in the TO column
    const toAnchors = bodyItems
      .filter((it) => TO_NO_RE.test(it.trimmed) && it.x >= cutDateOrder && it.x < cutOrderConfirm)
      .sort((a, b) => a.y - b.y);

    if (toAnchors.length === 0) {
      for (const orphan of bodyItems) {
        warnings.push(`Page ${pageNo}: unattached text "${orphan.trimmed}"`);
      }
      continue;
    }

    const pageRows = toAnchors.map((anchor, idx) => ({
      anchorY: anchor.y,
      nextAnchorY: idx + 1 < toAnchors.length ? toAnchors[idx + 1].y : Infinity,
      fromTokens: [],
      toTokens: [],
      dateTokens: [],
      toNo: anchor.trimmed,
      anchorItem: anchor,
      remarkTokens: [],
      boxTokens: [],
      lineTokens: [],
    }));

    for (const it of bodyItems) {
      // Find matching row: same line (within 6pt above or 14pt below, before next row)
      let matchedRow = null;
      for (const r of pageRows) {
        if (it.y >= r.anchorY - 6 && it.y <= Math.min(r.anchorY + 14, r.nextAnchorY - 5)) {
          matchedRow = r;
          break;
        }
      }

      if (!matchedRow) {
        warnings.push(`Page ${pageNo}: unattached text "${it.trimmed}" at y=${it.y}`);
        continue;
      }

      if (it === matchedRow.anchorItem) continue;

      if (it.x < cutFromTo) {
        matchedRow.fromTokens.push(it);
      } else if (it.x < cutToDate) {
        matchedRow.toTokens.push(it);
      } else if (it.x < cutDateOrder) {
        matchedRow.dateTokens.push(it);
      } else if (it.x < cutOrderConfirm) {
        warnings.push(`Page ${pageNo} (${matchedRow.toNo}): extra token in Order No. column "${it.trimmed}"`);
      } else if (it.x < cutConfirmRemark) {
        // Confirm Map User / Confirm MAP Date / Confirm MAP Time -> ignored per spec §9
      } else if (it.x < cutRemarkBox) {
        matchedRow.remarkTokens.push(it);
      } else if (it.x < cutBoxLine) {
        matchedRow.boxTokens.push(it);
      } else {
        matchedRow.lineTokens.push(it);
      }
    }

    for (const r of pageRows) {
      const from = joinTokens(r.fromTokens);
      const to = joinTokens(r.toTokens);
      const rawDate = joinTokens(r.dateTokens);
      const postingDate = toIsoDate(rawDate);
      if (rawDate && !postingDate) {
        warnings.push(`Page ${pageNo} (${r.toNo}): invalid posting date "${rawDate}"`);
      }
      const remark = joinTokens(r.remarkTokens);
      const deliveryLine = joinTokens(r.lineTokens);

      let boxQty = 0;
      const boxStr = joinTokens(r.boxTokens);
      if (boxStr === '') {
        warnings.push(`Page ${pageNo} (${r.toNo}): missing Box Qty., defaulting to 0`);
      } else if (/^\d+$/.test(boxStr)) {
        boxQty = parseInt(boxStr, 10);
      } else {
        warnings.push(`Page ${pageNo} (${r.toNo}): non-integer Box Qty. "${boxStr}"`);
      }

      rows.push({
        from,
        to,
        postingDate,
        toNo: r.toNo,
        remark,
        boxQty,
        deliveryLine,
      });
    }
  }

  return { header, rows, warnings };
}
