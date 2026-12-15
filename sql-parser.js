/*
 * Client-side MySQL dump parser & multi-backup CandyCBT merger.
 * Supports single-row and multi-row INSERT statements, multi-line strings,
 * MySQL escapes, and precomputing force-finish scores from `jawaban` + `soal`.
 */
(function (global) {
  "use strict";

  const UI_TABLES = new Set([
    "setting",
    "kelas",
    "mapel",
    "siswa",
    "ujian",
    "nilai",
    "soal",
    "jawaban",
  ]);

  function unescapeMysqlString(raw) {
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === "\\" && i + 1 < raw.length) {
        const next = raw[i + 1];
        if (next === "n") out += "\n";
        else if (next === "r") out += "\r";
        else if (next === "t") out += "\t";
        else if (next === "0") out += "\0";
        else out += next;
        i++;
      } else {
        out += ch;
      }
    }
    return out;
  }

  /**
   * Parse VALUES (...)[, (...)] into array of string|null rows.
   */
  function parseValuesClause(clause) {
    const rows = [];
    const n = clause.length;
    let i = 0;

    while (i < n) {
      while (i < n && clause[i] !== "(") i++;
      if (i >= n) break;
      i++; // skip '('

      const row = [];
      while (i < n) {
        while (
          i < n &&
          (clause[i] === " " || clause[i] === "\t" || clause[i] === "\r" || clause[i] === "\n")
        ) {
          i++;
        }
        if (i >= n) break;
        if (clause[i] === ")") {
          i++;
          break;
        }

        if (clause[i] === "'") {
          i++; // skip opening quote
          const start = i;
          let hasEscape = false;
          while (i < n) {
            if (clause[i] === "\\") {
              hasEscape = true;
              i += 2;
            } else if (clause[i] === "'") {
              break;
            } else {
              i++;
            }
          }
          const raw = clause.slice(start, i);
          row.push(hasEscape ? unescapeMysqlString(raw) : raw);
          if (i < n && clause[i] === "'") i++;
          while (i < n && clause[i] !== "," && clause[i] !== ")") i++;
          if (clause[i] === ",") {
            i++;
          } else if (clause[i] === ")") {
            i++;
            break;
          }
        } else {
          const start = i;
          while (i < n && clause[i] !== "," && clause[i] !== ")") i++;
          const token = clause.slice(start, i).trim();
          row.push(token.toUpperCase() === "NULL" ? null : token);
          if (clause[i] === ",") {
            i++;
          } else if (clause[i] === ")") {
            i++;
            break;
          }
        }
      }
      rows.push(row);
    }
    return rows;
  }

  function findStatementEnd(text, startIdx) {
    let inQuote = false;
    for (let i = startIdx; i < text.length; i++) {
      const ch = text[i];
      if (inQuote) {
        if (ch === "\\") {
          i++;
        } else if (ch === "'") {
          inQuote = false;
        }
      } else {
        if (ch === "'") {
          inQuote = true;
        } else if (ch === ";") {
          return i;
        }
      }
    }
    return -1;
  }

  function extractBackupTimestamp(text, fileName) {
    const m = text.match(/SQL DB BACKUP\s+(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})/);
    if (m) {
      return `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}`;
    }
    const u = String(fileName || "").match(/candycbt_(\d{10})/);
    if (u) {
      return `ts_${u[1]}`;
    }
    return fileName || "";
  }

  function parseSqlDump(text, fileName, options = {}) {
    const keepAllTables = Boolean(options.keepAllTables);
    const tablesNeeded = options.tables || UI_TABLES;
    const rows = {};
    const creates = {};
    const tableOrder = [];

    let idx = 0;
    const len = text.length;

    while (idx < len) {
      const nextCreate = keepAllTables ? text.indexOf("CREATE TABLE `", idx) : -1;
      const nextInsert = text.indexOf("INSERT INTO `", idx);

      if (nextInsert === -1 && nextCreate === -1) break;

      if (nextCreate !== -1 && (nextInsert === -1 || nextCreate < nextInsert)) {
        const atLineStart = nextCreate === 0 || text[nextCreate - 1] === "\n";
        if (!atLineStart) {
          idx = nextCreate + 14;
          continue;
        }
        const nameEnd = text.indexOf("`", nextCreate + 14);
        const stmtEnd = findStatementEnd(text, nextCreate);
        if (nameEnd !== -1 && stmtEnd !== -1) {
          const tbl = text.slice(nextCreate + 14, nameEnd);
          tableOrder.push(tbl);
          creates[tbl] = text.slice(nextCreate, stmtEnd + 1);
          idx = stmtEnd + 1;
        } else {
          idx = nextCreate + 14;
        }
        continue;
      }

      const atLineStart = nextInsert === 0 || text[nextInsert - 1] === "\n";
      if (!atLineStart) {
        idx = nextInsert + 13;
        continue;
      }

      const nameEnd = text.indexOf("`", nextInsert + 13);
      if (nameEnd === -1) break;
      const table = text.slice(nextInsert + 13, nameEnd);

      const shouldParse = keepAllTables || tablesNeeded.has(table);
      const stmtEnd = findStatementEnd(text, nameEnd);
      if (stmtEnd === -1) break;

      if (shouldParse) {
        const valuesPos = text.indexOf("VALUES", nameEnd);
        if (valuesPos !== -1 && valuesPos < stmtEnd) {
          const clause = text.slice(valuesPos + 6, stmtEnd);
          const parsedRows = parseValuesClause(clause);
          if (!rows[table]) rows[table] = [];
          for (let r = 0; r < parsedRows.length; r++) {
            rows[table].push(parsedRows[r]);
          }
        }
      }
      idx = stmtEnd + 1;
    }

    return {
      fileName,
      timestamp: extractBackupTimestamp(text.slice(0, 500), fileName),
      tableOrder,
      creates,
      rows,
    };
  }

  function parsePhpSerializedStrings(str) {
    if (!str) return [];
    const matches = [];
    const re = /s:\d+:"([^"]+)"/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      if (m[1] !== "semua") matches.push(m[1]);
    }
    return matches;
  }

  function toNumberOrNull(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * Compute PG score from saved `jawaban` rows + `soal` answer keys + `ujian` weights.
   * Formula matches CandyCBT: skor = round((benar / tampil_pg) * bobot_pg, 2), salah = tampil_pg - benar.
   */
  function computePendingScore(jRows, soalById, ujianObj, existingEsai) {
    const tampilPg = ujianObj.tampil_pg || 0;
    const bobotPg = ujianObj.bobot_pg ?? 100;
    let answeredCount = 0;
    let benar = 0;

    for (const j of jRows) {
      if (String(j[7]) !== "1") continue; // jenis=1 (Pilihan Ganda)
      const ans = j[5] ? String(j[5]).trim().toUpperCase() : "";
      if (ans !== "") answeredCount++;
      const s = soalById.get(String(j[3]));
      if (s && ans !== "" && s.kunci !== "" && ans === s.kunci) {
        benar++;
      }
    }

    const salah = Math.max(0, tampilPg - benar);
    const skor = tampilPg > 0 ? Number(((benar / tampilPg) * bobotPg).toFixed(2)) : 0;
    const total = Number((skor + (existingEsai || 0)).toFixed(2));

    return {
      answeredCount,
      tampilPg,
      benar,
      salah,
      skor,
      total,
    };
  }

  function buildNormalizedDataset(mergedTables, sourceMeta) {
    const settingRow = (mergedTables.setting && mergedTables.setting[0]) || [];
    const schoolName = settingRow[3] || settingRow[1] || "CandyCBT";
    const examTitle = settingRow[17] || "Rekap Ujian";

    const kelasList = (mergedTables.kelas || [])
      .filter((r) => r[0] && r[0].trim() !== "")
      .map((r) => ({
        id_kelas: r[0],
        level: r[1] || "",
        nama: r[2] || r[0],
      }))
      .sort((a, b) => a.id_kelas.localeCompare(b.id_kelas, "id"));

    const mapelById = {};
    const mapelList = (mergedTables.mapel || []).map((r) => {
      const m = {
        id_mapel: String(r[0]),
        kode: r[1] || "",
        nama: r[4] || r[1] || "",
        jml_soal: toNumberOrNull(r[5]) ?? 0,
        tampil_pg: toNumberOrNull(r[7]) ?? 0,
        bobot_pg: toNumberOrNull(r[9]) ?? 100,
        level: r[11] || "",
        kelasTargets: parsePhpSerializedStrings(r[13]),
        kkm: toNumberOrNull(r[16]),
      };
      mapelById[m.id_mapel] = m;
      return m;
    });

    // Only keep non-sensitive student fields (never store password)
    const siswaById = {};
    const siswaList = (mergedTables.siswa || []).map((r) => {
      const s = {
        id_siswa: String(r[0]),
        id_kelas: r[1] || "",
        nis: r[3] || "",
        no_peserta: r[4] || "",
        nama: r[5] || "",
        level: r[6] || "",
        ruang: r[7] || "",
        sesi: r[8] || "",
        username: r[9] || "",
      };
      siswaById[s.id_siswa] = s;
      return s;
    });

    const ujianById = {};
    const ujianList = (mergedTables.ujian || []).map((r) => {
      const idMapel = String(r[4]);
      const mapel = mapelById[idMapel];
      const u = {
        id_ujian: String(r[0]),
        kode_nama: r[1] || "",
        id_mapel: idMapel,
        kode_ujian: r[5] || "",
        nama: r[6] || r[1] || (mapel ? mapel.kode : ""),
        bobot_pg: toNumberOrNull(r[9]) ?? (mapel ? mapel.bobot_pg : 100),
        tampil_pg: toNumberOrNull(r[12]) ?? (mapel ? mapel.tampil_pg : 0),
        tgl_ujian: r[15] || "",
        level: r[19] || (mapel ? mapel.level : ""),
        kelasTargets: parsePhpSerializedStrings(r[20]).length
          ? parsePhpSerializedStrings(r[20])
          : mapel
          ? mapel.kelasTargets
          : [],
        kkm: toNumberOrNull(r[26]) ?? (mapel ? mapel.kkm : null),
      };
      ujianById[u.id_ujian] = u;
      return u;
    });

    // Index soal keys & jawaban by (id_ujian, id_siswa) for incomplete rows
    const soalById = new Map();
    for (const s of mergedTables.soal || []) {
      soalById.set(String(s[0]), {
        jenis: String(s[4] || "1"),
        kunci: s[10] ? String(s[10]).trim().toUpperCase() : "",
      });
    }

    const jawabanByUjianSiswa = new Map();
    for (const j of mergedTables.jawaban || []) {
      const key = `${j[4]}|${j[1]}`;
      let list = jawabanByUjianSiswa.get(key);
      if (!list) {
        list = [];
        jawabanByUjianSiswa.set(key, list);
      }
      list.push(j);
    }

    const nilaiList = (mergedTables.nilai || [])
      .filter((r) => r[2] && String(r[2]) !== "0")
      .map((r) => {
        const idUjian = String(r[1]);
        const idMapel = String(r[2]);
        const idSiswa = String(r[3]);
        const siswa = siswaById[idSiswa] || {};
        const mapel = mapelById[idMapel] || {};
        const ujian = ujianById[idUjian] || {};
        const total = toNumberOrNull(r[12]);
        const nilaiEsai = toNumberOrNull(r[10]);
        const kkm = ujian.kkm ?? mapel.kkm ?? null;

        let pendingCalc = null;
        if (total === null && soalById.size > 0) {
          const jRows = jawabanByUjianSiswa.get(`${idUjian}|${idSiswa}`) || [];
          pendingCalc = computePendingScore(jRows, soalById, ujian, nilaiEsai);
        }

        return {
          id_nilai: String(r[0]),
          id_ujian: idUjian,
          id_mapel: idMapel,
          id_siswa: idSiswa,
          nis: siswa.nis || "",
          nama_siswa: siswa.nama || `(Siswa #${idSiswa})`,
          id_kelas: siswa.id_kelas || "",
          mapel_kode: ujian.kode_nama || mapel.kode || `Mapel #${idMapel}`,
          mapel_nama: mapel.nama || ujian.nama || "",
          tgl_ujian: ujian.tgl_ujian || "",
          ujian_mulai: r[5] || "",
          ujian_berlangsung: r[6] || "",
          ujian_selesai: r[7] || "",
          jml_benar: toNumberOrNull(r[8]),
          jml_salah: toNumberOrNull(r[9]),
          nilai_esai: nilaiEsai,
          skor: toNumberOrNull(r[11]),
          total: total,
          kkm: kkm,
          pendingCalc: pendingCalc,
          forcedFinish: false,
        };
      });

    return {
      schoolName,
      examTitle,
      sourceMeta,
      kelasList,
      mapelList,
      siswaList,
      ujianList,
      nilaiList,
    };
  }

  /**
   * Merge 1 or more parsed CandyCBT dumps into normalized dataset + raw merged tables.
   */
  function mergeCandyCbtDumps(dumps, includeRawSqlTables = true) {
    const sorted = [...dumps].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    if (sorted.length === 1) {
      const d = sorted[0];
      const dataset = buildNormalizedDataset(d.rows, {
        fileCount: 1,
        fileNames: [d.fileName],
        timestamp: d.timestamp,
      });
      const rawMerged = includeRawSqlTables
        ? {
            tableOrder: d.tableOrder,
            creates: d.creates,
            rows: d.rows,
          }
        : null;
      return { dataset, rawMerged };
    }

    const latest = sorted[sorted.length - 1];
    const mergedUjian = [];
    const ujianKeyToNewId = new Map();
    const dumpUjianMap = new Map();

    for (let di = 0; di < sorted.length; di++) {
      const d = sorted[di];
      const uMap = new Map();
      dumpUjianMap.set(di, uMap);
      for (const u of d.rows.ujian || []) {
        const oldId = String(u[0]);
        const key = `${u[1]}|${u[4]}|${u[15]}`;
        if (!ujianKeyToNewId.has(key)) {
          const newId = String(mergedUjian.length + 1);
          ujianKeyToNewId.set(key, newId);
          const copy = [...u];
          copy[0] = newId;
          mergedUjian.push(copy);
        }
        uMap.set(oldId, ujianKeyToNewId.get(key));
      }
    }

    const bestNilaiByUjianSiswa = new Map();
    for (let di = 0; di < sorted.length; di++) {
      const d = sorted[di];
      const uMap = dumpUjianMap.get(di);
      for (const n of d.rows.nilai || []) {
        if (!n[2] || String(n[2]) === "0") continue;
        const newUjianId = uMap.get(String(n[1]));
        if (!newUjianId) continue;

        const key = `${newUjianId}|${n[3]}`;
        const hasTotal = n[12] !== null && n[12] !== "";
        const existing = bestNilaiByUjianSiswa.get(key);

        if (!existing) {
          bestNilaiByUjianSiswa.set(key, { row: n, newUjianId, hasTotal, dumpIdx: di });
        } else if ((!existing.hasTotal && hasTotal) || (existing.hasTotal === hasTotal && di >= existing.dumpIdx)) {
          bestNilaiByUjianSiswa.set(key, { row: n, newUjianId, hasTotal, dumpIdx: di });
        }
      }
    }

    const mergedNilai = [];
    let nilaiIdx = 1;
    for (const item of bestNilaiByUjianSiswa.values()) {
      const copy = [...item.row];
      copy[0] = String(nilaiIdx++);
      copy[1] = item.newUjianId;
      mergedNilai.push(copy);
    }

    // Merge jawaban (latest dump takes precedence per (id_ujian, id_siswa, id_soal),
    // but if an earlier dump had more answers for an incomplete row, keep union by (id_ujian, id_siswa, id_soal))
    const mergedJawaban = [];
    let jIdx = 1;
    const seenJawabanKey = new Set();
    for (let di = sorted.length - 1; di >= 0; di--) {
      const d = sorted[di];
      const uMap = dumpUjianMap.get(di);
      for (const j of d.rows.jawaban || []) {
        const newUjianId = uMap.get(String(j[4]));
        if (!newUjianId) continue;
        const jk = `${newUjianId}|${j[1]}|${j[3]}`;
        if (seenJawabanKey.has(jk)) continue;
        seenJawabanKey.add(jk);
        const copy = [...j];
        copy[0] = String(jIdx++);
        copy[4] = newUjianId;
        mergedJawaban.push(copy);
      }
    }

    const mergedTables = {
      ...latest.rows,
      ujian: mergedUjian,
      nilai: mergedNilai,
      jawaban: mergedJawaban,
    };

    let rawMerged = null;
    if (includeRawSqlTables) {
      const seenLog = new Set();
      const rawLogs = [];
      for (const d of sorted) {
        for (const l of d.rows.log || []) {
          const lk = `${l[1]}|${l[2]}|${l[3]}|${l[4]}`;
          if (!seenLog.has(lk)) {
            seenLog.add(lk);
            rawLogs.push([...l]);
          }
        }
      }
      rawLogs.sort((a, b) => String(a[4] || "").localeCompare(String(b[4] || "")));
      rawLogs.forEach((l, i) => {
        l[0] = String(i + 1);
      });
      mergedTables.log = rawLogs;
      rawMerged = {
        tableOrder: latest.tableOrder,
        creates: latest.creates,
        rows: mergedTables,
      };
    }

    const dataset = buildNormalizedDataset(mergedTables, {
      fileCount: sorted.length,
      fileNames: sorted.map((d) => d.fileName),
      timestamp: latest.timestamp,
    });

    return { dataset, rawMerged };
  }

  /**
   * Apply force-finished dataset nilai updates back to rawMerged.rows.nilai for SQL export.
   */
  function syncForcedNilaiToRaw(rawMerged, nilaiList) {
    if (!rawMerged || !rawMerged.rows || !rawMerged.rows.nilai) return;
    const byId = new Map();
    for (const n of nilaiList) {
      if (n.forcedFinish) byId.set(n.id_nilai, n);
    }
    if (byId.size === 0) return;

    for (const rawRow of rawMerged.rows.nilai) {
      const updated = byId.get(String(rawRow[0]));
      if (!updated) continue;
      rawRow[7] = updated.ujian_selesai || rawRow[6] || rawRow[5] || "";
      rawRow[8] = String(updated.jml_benar);
      rawRow[9] = String(updated.jml_salah);
      rawRow[11] = String(updated.skor);
      rawRow[12] = String(updated.total);
    }
  }

  function escapeSqlLiteral(val) {
    if (val === null || val === undefined) return "NULL";
    const escaped = String(val)
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\0/g, "\\0");
    return `'${escaped}'`;
  }

  function buildMergedSqlText(rawMerged) {
    const parts = [
      "\n/*---------------------------------------------------------------\n",
      "  SQL DB MERGED BACKUP (CandyCBT Rekap Browser App)\n",
      "  ---------------------------------------------------------------*/\n",
    ];
    for (const tbl of rawMerged.tableOrder) {
      parts.push(`\n/* TABLE: \`${tbl}\` */\n`);
      parts.push(`DROP TABLE IF EXISTS \`${tbl}\`;\n`);
      const tRows = rawMerged.rows[tbl] || [];
      let createSql = rawMerged.creates[tbl] || "";
      if (tRows.length > 0 && /AUTO_INCREMENT=\d+/.test(createSql)) {
        let maxId = 0;
        for (const r of tRows) {
          const n = Number(r[0]);
          if (Number.isFinite(n) && n > maxId) maxId = n;
        }
        if (maxId > 0) {
          createSql = createSql.replace(/AUTO_INCREMENT=\d+/, `AUTO_INCREMENT=${maxId + 1}`);
        }
      }
      parts.push(createSql, "\n");
      for (let i = 0; i < tRows.length; i++) {
        const sep = i === 0 ? "   " : " ";
        const vals = tRows[i].map(escapeSqlLiteral).join(",");
        parts.push(`INSERT INTO \`${tbl}\` VALUES${sep}(${vals});\n`);
      }
    }
    return parts.join("");
  }

  global.CandySql = {
    parseSqlDump,
    mergeCandyCbtDumps,
    syncForcedNilaiToRaw,
    buildMergedSqlText,
  };
})(typeof window !== "undefined" ? window : globalThis);
