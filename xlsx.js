/*
 * Minimal zero-dependency XLSX (OOXML) generator using STORE (uncompressed) ZIP.
 * Works 100% offline in browsers without external CDN scripts.
 */
(function (global) {
  "use strict";

  const encoder = new TextEncoder();

  // Standard CRC-32 lookup table
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  }

  function colLetters(colIndex) {
    let n = colIndex + 1;
    let s = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function sanitizeSheetName(name, usedNames) {
    let clean = String(name || "Sheet")
      .replace(/[\\/*?:\[\]]/g, "_")
      .trim()
      .slice(0, 31) || "Sheet";
    let candidate = clean;
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const tag = `_${suffix++}`;
      candidate = clean.slice(0, 31 - tag.length) + tag;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  }

  function buildWorksheetXml(rows, colWidths) {
    const parts = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    ];

    if (colWidths && colWidths.length > 0) {
      parts.push("<cols>");
      for (let i = 0; i < colWidths.length; i++) {
        const w = Math.min(Math.max(colWidths[i] + 3, 8), 48);
        parts.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
      }
      parts.push("</cols>");
    }

    parts.push("<sheetData>");
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rowNum = r + 1;
      parts.push(`<row r="${rowNum}">`);
      for (let c = 0; c < row.length; c++) {
        const val = row[c];
        if (val === null || val === undefined || val === "") continue;
        const ref = colLetters(c) + rowNum;
        const styleAttr = r === 0 ? ' s="1"' : "";
        if (typeof val === "number" && Number.isFinite(val)) {
          parts.push(`<c r="${ref}"${styleAttr}><v>${val}</v></c>`);
        } else {
          parts.push(
            `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`
          );
        }
      }
      parts.push("</row>");
    }
    parts.push("</sheetData></worksheet>");
    return parts.join("");
  }

  function computeColWidths(rows) {
    const widths = [];
    const sampleLimit = Math.min(rows.length, 300);
    for (let r = 0; r < sampleLimit; r++) {
      const row = rows[r];
      for (let c = 0; c < row.length; c++) {
        const len = row[c] === null || row[c] === undefined ? 0 : String(row[c]).length;
        if (!widths[c] || len > widths[c]) widths[c] = len;
      }
    }
    return widths;
  }

  function createZipBlob(entries) {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    const now = new Date();
    const dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((now.getSeconds() >> 1) & 0x1f);
    const dosDate =
      (((Math.max(now.getFullYear(), 1980) - 1980) & 0x7f) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const dataBytes = encoder.encode(entry.content);
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      // Local file header (30 bytes + name)
      const localHeader = new ArrayBuffer(30);
      const lv = new DataView(localHeader);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true); // version needed
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true); // compression: STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);

      localChunks.push(new Uint8Array(localHeader), nameBytes, dataBytes);

      // Central directory header (46 bytes + name)
      const centralHeader = new ArrayBuffer(46);
      const cv = new DataView(centralHeader);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);

      centralChunks.push(new Uint8Array(centralHeader), nameBytes);
      offset += 30 + nameBytes.length + size;
    }

    let centralSize = 0;
    for (const c of centralChunks) centralSize += c.length;

    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localChunks, ...centralChunks, new Uint8Array(eocd)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  }

  /**
   * Build an XLSX Blob from [{ name: string, rows: any[][] }].
   */
  function buildXlsxBlob(sheets) {
    const usedNames = new Set();
    const safeSheets = sheets.map((s) => ({
      name: sanitizeSheetName(s.name, usedNames),
      rows: s.rows || [],
    }));

    const contentTypes = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
      ...safeSheets.map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      ),
      "</Types>",
    ].join("");

    const rootRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
      "</Relationships>",
    ].join("");

    const workbookXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      "<sheets>",
      ...safeSheets.map(
        (s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      ),
      "</sheets></workbook>",
    ].join("");

    const workbookRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      ...safeSheets.map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      ),
      `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
      "</Relationships>",
    ].join("");

    const stylesXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<fonts count="2">',
      '<font><sz val="11"/><name val="Calibri"/></font>',
      '<font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>',
      "</fonts>",
      '<fills count="3">',
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>',
      "</fills>",
      '<borders count="2">',
      "<border><left/><right/><top/><bottom/><diagonal/></border>",
      '<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border>',
      "</borders>",
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
      '<cellXfs count="2">',
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>',
      "</cellXfs>",
      "</styleSheet>",
    ].join("");

    const entries = [
      { name: "[Content_Types].xml", content: contentTypes },
      { name: "_rels/.rels", content: rootRels },
      { name: "xl/workbook.xml", content: workbookXml },
      { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
      { name: "xl/styles.xml", content: stylesXml },
    ];

    safeSheets.forEach((s, i) => {
      const widths = computeColWidths(s.rows);
      entries.push({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        content: buildWorksheetXml(s.rows, widths),
      });
    });

    return createZipBlob(entries);
  }

  global.SimpleXlsx = { buildXlsxBlob };
})(typeof window !== "undefined" ? window : globalThis);
