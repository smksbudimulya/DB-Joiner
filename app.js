(function () {
  "use strict";

  const DB_NAME = "candycbt_rekap_store";
  const DB_VERSION = 1;
  const STORE_NAME = "datasets";
  const DATASET_KEY = "active_dataset";

  const state = {
    dataset: null,
    rawMerged: null,
    filteredRows: [],
    sortKey: "kelas",
    sortDir: "asc",
    page: 1,
    perPage: 50,
  };

  // DOM Elements
  const el = {
    appTitle: document.getElementById("app-title"),
    appSubtitle: document.getElementById("app-subtitle"),
    fileInput: document.getElementById("sql-file-input"),
    btnClearDb: document.getElementById("btn-clear-db"),
    dropzoneSection: document.getElementById("dropzone-section"),
    dropzone: document.getElementById("dropzone"),
    loadingBanner: document.getElementById("loading-banner"),
    loadingText: document.getElementById("loading-text"),
    dashboard: document.getElementById("dashboard"),
    sourceInfo: document.getElementById("source-info"),
    btnForceFinish: document.getElementById("btn-force-finish"),
    btnDownloadSql: document.getElementById("btn-download-merged-sql"),
    statNilai: document.getElementById("stat-nilai"),
    statNilaiSub: document.getElementById("stat-nilai-sub"),
    statSiswa: document.getElementById("stat-siswa"),
    statSiswaSub: document.getElementById("stat-siswa-sub"),
    statAvg: document.getElementById("stat-avg"),
    statAvgSub: document.getElementById("stat-avg-sub"),
    statKkm: document.getElementById("stat-kkm"),
    statKkmSub: document.getElementById("stat-kkm-sub"),
    filterKelas: document.getElementById("filter-kelas"),
    filterUjian: document.getElementById("filter-ujian"),
    filterStatus: document.getElementById("filter-status"),
    filterSearch: document.getElementById("filter-search"),
    toggleMissing: document.getElementById("toggle-missing"),
    btnResetFilter: document.getElementById("btn-reset-filter"),
    btnExportCsv: document.getElementById("btn-export-csv"),
    btnExportXlsx: document.getElementById("btn-export-xlsx"),
    btnExportLeger: document.getElementById("btn-export-leger"),
    tbody: document.getElementById("nilai-tbody"),
    paginationInfo: document.getElementById("pagination-info"),
    perPage: document.getElementById("per-page"),
    btnPrev: document.getElementById("btn-prev"),
    btnNext: document.getElementById("btn-next"),
    pageIndicator: document.getElementById("page-indicator"),
  };

  /* ---------------- IndexedDB Persistence ---------------- */
  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("IndexedDB tidak didukung"));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDatasetLocal(dataset) {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(dataset, DATASET_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // Abaikan jika private mode memblokir IndexedDB
    }
  }

  async function loadDatasetLocal() {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(DATASET_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function clearDatasetLocal() {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(DATASET_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // ignore
    }
  }

  /* ---------------- File Handling ---------------- */
  function setLoading(active, text) {
    el.loadingBanner.hidden = !active;
    if (text) el.loadingText.textContent = text;
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.name.toLowerCase().endsWith(".sql"));
    if (files.length === 0) {
      alert("Pilih file dengan ekstensi .sql hasil backup CandyCBT.");
      return;
    }

    const isMulti = files.length > 1;
    setLoading(true, `Membaca ${files.length} file SQL...`);

    try {
      const dumps = [];
      for (let i = 0; i < files.length; i++) {
        setLoading(true, `Memproses (${i + 1}/${files.length}): ${files[i].name}`);
        const text = await files[i].text();
        dumps.push(
          window.CandySql.parseSqlDump(text, files[i].name, {
            keepAllTables: true,
          })
        );
      }

      setLoading(true, "Menyusun data rekap nilai...");
      const { dataset, rawMerged } = window.CandySql.mergeCandyCbtDumps(dumps, true);

      if (dataset.siswaList.length === 0 && dataset.nilaiList.length === 0) {
        alert("File SQL berhasil dibaca, tetapi tidak ditemukan tabel siswa/nilai CandyCBT.");
        setLoading(false);
        return;
      }

      state.dataset = dataset;
      state.rawMerged = rawMerged;
      await saveDatasetLocal(dataset);
      applyDatasetToUI();
    } catch (err) {
      console.error(err);
      alert("Gagal memproses file SQL: " + (err && err.message ? err.message : String(err)));
    } finally {
      setLoading(false);
      el.fileInput.value = "";
    }
  }

  /* ---------------- UI & Filters ---------------- */
  function getStatusCategory(row) {
    if (row.isMissing) return "belum";
    if (row.total === null) return "proses";
    if (row.kkm !== null) {
      return row.total >= row.kkm ? "tuntas" : "remedial";
    }
    return "selesai";
  }

  function getStatusLabel(row) {
    const cat = getStatusCategory(row);
    if (cat === "belum") return "Belum Ujian";
    if (cat === "proses") return "Belum Selesai";
    if (cat === "tuntas") return "Tuntas";
    if (cat === "remedial") return "Di Bawah KKM";
    return "Selesai";
  }

  function applyDatasetToUI() {
    const ds = state.dataset;
    if (!ds) return;

    el.appTitle.textContent = `Rekap Nilai — ${ds.schoolName}`;
    el.appSubtitle.textContent = ds.examTitle || "Berjalan 100% di browser lokal tanpa database server";

    const meta = ds.sourceMeta || {};
    const fileLabel =
      meta.fileCount > 1
        ? `${meta.fileCount} file digabung otomatis`
        : (meta.fileNames && meta.fileNames[0]) || "Data tersimpan lokal";
    const hasLegacyCache = ds.nilaiList.some((r) => r.total === null && r.pendingCalc === undefined);
    const cacheHint = hasLegacyCache
      ? " • (Muat ulang file .SQL untuk mengaktifkan Selesaikan Paksa)"
      : "";
    el.sourceInfo.textContent = `Sumber: ${fileLabel} • ${ds.siswaList.length} siswa • ${ds.ujianList.length} jadwal ujian • ${ds.nilaiList.length} data nilai${cacheHint}`;

    el.dropzoneSection.hidden = true;
    el.dashboard.hidden = false;
    el.btnClearDb.hidden = false;
    el.btnDownloadSql.hidden = !state.rawMerged;

    populateKelasOptions();
    populateUjianOptions();
    state.page = 1;
    refreshView();
  }

  function populateKelasOptions() {
    const ds = state.dataset;
    const prev = el.filterKelas.value;
    const kelasSet = new Set(ds.kelasList.map((k) => k.id_kelas));
    ds.siswaList.forEach((s) => {
      if (s.id_kelas) kelasSet.add(s.id_kelas);
    });
    const sortedKelas = Array.from(kelasSet).sort((a, b) => a.localeCompare(b, "id"));

    el.filterKelas.innerHTML = '<option value="">Semua Kelas</option>';
    for (const k of sortedKelas) {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = k;
      el.filterKelas.appendChild(opt);
    }
    if (kelasSet.has(prev)) el.filterKelas.value = prev;
  }

  function populateUjianOptions() {
    const ds = state.dataset;
    const selectedKelas = el.filterKelas.value;
    const prevUjian = el.filterUjian.value;

    // Hitung jumlah nilai per id_ujian (di kelas terpilih jika dipilih)
    const countByUjian = new Map();
    for (const n of ds.nilaiList) {
      if (selectedKelas && n.id_kelas !== selectedKelas) continue;
      countByUjian.set(n.id_ujian, (countByUjian.get(n.id_ujian) || 0) + 1);
    }

    const relevantUjian = ds.ujianList.filter((u) => {
      if (!selectedKelas) return true;
      if (countByUjian.get(u.id_ujian) > 0) return true;
      return Array.isArray(u.kelasTargets) && u.kelasTargets.includes(selectedKelas);
    });

    el.filterUjian.innerHTML = '<option value="">Semua Mapel & Jadwal</option>';
    for (const u of relevantUjian) {
      const cnt = countByUjian.get(u.id_ujian) || 0;
      const tgl = u.tgl_ujian ? u.tgl_ujian.slice(0, 10) : "";
      const opt = document.createElement("option");
      opt.value = u.id_ujian;
      opt.textContent = `${u.kode_nama || u.nama} (${tgl}) — ${cnt} nilai`;
      el.filterUjian.appendChild(opt);
    }

    if (relevantUjian.some((u) => u.id_ujian === prevUjian)) {
      el.filterUjian.value = prevUjian;
    } else {
      el.filterUjian.value = "";
    }
  }

  function buildFilteredRows() {
    const ds = state.dataset;
    const kelas = el.filterKelas.value;
    const idUjian = el.filterUjian.value;
    const statusFilter = el.filterStatus.value;
    const q = el.filterSearch.value.trim().toLowerCase();
    const includeMissing = el.toggleMissing.checked && Boolean(idUjian);

    let rows = ds.nilaiList.filter((n) => {
      if (kelas && n.id_kelas !== kelas) return false;
      if (idUjian && n.id_ujian !== idUjian) return false;
      return true;
    });

    if (includeMissing) {
      const ujianObj = ds.ujianList.find((u) => u.id_ujian === idUjian);
      const presentSiswa = new Set(rows.map((r) => r.id_siswa));
      const allowedClasses =
        kelas
          ? new Set([kelas])
          : ujianObj && ujianObj.kelasTargets.length > 0
          ? new Set(ujianObj.kelasTargets)
          : null;

      for (const s of ds.siswaList) {
        if (presentSiswa.has(s.id_siswa)) continue;
        if (allowedClasses && !allowedClasses.has(s.id_kelas)) continue;
        rows.push({
          id_nilai: "",
          id_ujian: idUjian,
          id_mapel: ujianObj ? ujianObj.id_mapel : "",
          id_siswa: s.id_siswa,
          nis: s.nis,
          nama_siswa: s.nama,
          id_kelas: s.id_kelas,
          mapel_kode: ujianObj ? ujianObj.kode_nama || ujianObj.nama : "",
          mapel_nama: ujianObj ? ujianObj.nama : "",
          tgl_ujian: ujianObj ? ujianObj.tgl_ujian : "",
          ujian_mulai: "",
          ujian_selesai: "",
          jml_benar: null,
          jml_salah: null,
          nilai_esai: null,
          skor: null,
          total: null,
          kkm: ujianObj ? ujianObj.kkm : null,
          isMissing: true,
        });
      }
    }

    if (statusFilter) {
      rows = rows.filter((r) => {
        const cat = getStatusCategory(r);
        if (statusFilter === "selesai") return !r.isMissing && r.total !== null;
        return cat === statusFilter;
      });
    }

    if (q) {
      rows = rows.filter(
        (r) =>
          r.nama_siswa.toLowerCase().includes(q) ||
          r.nis.toLowerCase().includes(q) ||
          r.mapel_kode.toLowerCase().includes(q) ||
          r.id_kelas.toLowerCase().includes(q)
      );
    }

    // Sort
    const dir = state.sortDir === "asc" ? 1 : -1;
    const key = state.sortKey;
    rows.sort((a, b) => {
      let va, vb;
      switch (key) {
        case "nis":
          va = a.nis; vb = b.nis; break;
        case "nama":
          va = a.nama_siswa; vb = b.nama_siswa; break;
        case "kelas":
          va = a.id_kelas; vb = b.id_kelas; break;
        case "mapel":
          va = a.mapel_kode; vb = b.mapel_kode; break;
        case "benar":
          va = a.jml_benar ?? -1; vb = b.jml_benar ?? -1; break;
        case "salah":
          va = a.jml_salah ?? -1; vb = b.jml_salah ?? -1; break;
        case "skor":
          va = a.skor ?? -1; vb = b.skor ?? -1; break;
        case "esai":
          va = a.nilai_esai ?? -1; vb = b.nilai_esai ?? -1; break;
        case "total":
          va = a.total ?? -1; vb = b.total ?? -1; break;
        case "selesai":
          va = a.ujian_selesai || ""; vb = b.ujian_selesai || ""; break;
        default:
          va = a.id_kelas; vb = b.id_kelas;
      }
      if (typeof va === "number" && typeof vb === "number") {
        if (va !== vb) return (va - vb) * dir;
      } else {
        const cmp = String(va).localeCompare(String(vb), "id", { numeric: true });
        if (cmp !== 0) return cmp * dir;
      }
      return a.nama_siswa.localeCompare(b.nama_siswa, "id");
    });

    state.filteredRows = rows;
  }

  function updateSummaryCards() {
    const rows = state.filteredRows;
    const ds = state.dataset;

    const uniqueSiswa = new Set(rows.map((r) => r.id_siswa));
    const uniqueKelas = new Set(rows.map((r) => r.id_kelas).filter(Boolean));
    const scored = rows.filter((r) => r.total !== null);
    let sum = 0;
    let max = -Infinity;
    let min = Infinity;
    let tuntas = 0;
    let remedial = 0;

    for (const r of scored) {
      sum += r.total;
      if (r.total > max) max = r.total;
      if (r.total < min) min = r.total;
      if (r.kkm !== null) {
        if (r.total >= r.kkm) tuntas++;
        else remedial++;
      }
    }

    el.statNilai.textContent = rows.length.toLocaleString("id-ID");
    el.statNilaiSub.textContent = `dari ${ds.nilaiList.length.toLocaleString("id-ID")} total rekaman`;

    el.statSiswa.textContent = uniqueSiswa.size.toLocaleString("id-ID");
    el.statSiswaSub.textContent = `${uniqueKelas.size} kelas tercakup`;

    if (scored.length > 0) {
      const avg = (sum / scored.length).toFixed(1);
      el.statAvg.textContent = avg;
      el.statAvgSub.textContent = `Tertinggi: ${max} | Terendah: ${min}`;
    } else {
      el.statAvg.textContent = "-";
      el.statAvgSub.textContent = "Tertinggi: - | Terendah: -";
    }

    const totalKkmChecked = tuntas + remedial;
    if (totalKkmChecked > 0) {
      const pct = ((tuntas / totalKkmChecked) * 100).toFixed(0);
      el.statKkm.textContent = `${pct}%`;
      el.statKkmSub.textContent = `Tuntas: ${tuntas} | Belum: ${remedial}`;
    } else {
      el.statKkm.textContent = "-";
      el.statKkmSub.textContent = "Tuntas: 0 | Belum: 0";
    }
  }

  function renderTable() {
    const rows = state.filteredRows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / state.perPage));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * state.perPage;
    const end = Math.min(start + state.perPage, total);
    const slice = rows.slice(start, end);

    el.tbody.innerHTML = "";

    if (slice.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 13;
      td.className = "empty-cell";
      td.textContent = "Tidak ada data yang cocok dengan filter saat ini.";
      tr.appendChild(td);
      el.tbody.appendChild(tr);
    } else {
      const frag = document.createDocumentFragment();
      slice.forEach((r, idx) => {
        const tr = document.createElement("tr");
        const statusCat = getStatusCategory(r);
        const badgeClass =
          statusCat === "tuntas"
            ? "badge-ok"
            : statusCat === "remedial"
            ? "badge-warn"
            : statusCat === "proses"
            ? "badge-bad"
            : "badge-muted";

        const cells = [
          { text: start + idx + 1, cls: "col-num" },
          { text: r.nis || "-" },
          { text: r.nama_siswa },
          { text: r.id_kelas || "-" },
          { text: r.mapel_kode },
          { text: r.jml_benar ?? "-", cls: "col-num" },
          { text: r.jml_salah ?? "-", cls: "col-num" },
          { text: r.skor ?? "-", cls: "col-num" },
          { text: r.nilai_esai ?? "-", cls: "col-num" },
          { text: r.total ?? "-", cls: "col-num score-strong" },
          { text: r.kkm ?? "-", cls: "col-num" },
          { statusRow: r, badge: getStatusLabel(r), badgeClass },
          { text: r.ujian_selesai || "-" },
        ];

        for (const c of cells) {
          const td = document.createElement("td");
          if (c.cls) td.className = c.cls;
          if (c.badge) {
            const wrap = document.createElement("div");
            wrap.className = "status-cell";
            const span = document.createElement("span");
            span.className = `badge ${c.badgeClass}`;
            span.textContent = c.badge;
            wrap.appendChild(span);

            if (c.statusRow.forcedFinish) {
              const tag = document.createElement("span");
              tag.className = "forced-tag";
              tag.textContent = "(Paksa)";
              wrap.appendChild(tag);
            } else if (statusCat === "proses" && c.statusRow.pendingCalc) {
              const pc = c.statusRow.pendingCalc;
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "btn btn-warning btn-xs";
              btn.title = `${pc.answeredCount}/${pc.tampilPg} soal terjawab — perkiraan nilai ${pc.total}`;
              btn.textContent = `Selesaikan (${pc.answeredCount}/${pc.tampilPg})`;
              btn.addEventListener("click", () => forceFinishRows([c.statusRow]));
              wrap.appendChild(btn);
            }
            td.appendChild(wrap);
          } else {
            td.textContent = String(c.text);
          }
          tr.appendChild(td);
        }
        frag.appendChild(tr);
      });
      el.tbody.appendChild(frag);
    }

    el.paginationInfo.textContent =
      total === 0
        ? "Menampilkan 0 data"
        : `Menampilkan ${start + 1}–${end} dari ${total.toLocaleString("id-ID")} data`;
    el.pageIndicator.textContent = `${state.page} / ${totalPages}`;
    el.btnPrev.disabled = state.page <= 1;
    el.btnNext.disabled = state.page >= totalPages;

    document.querySelectorAll("thead th.sortable").forEach((th) => {
      th.classList.remove("sort-asc", "sort-desc");
      if (th.dataset.sort === state.sortKey) {
        th.classList.add(state.sortDir === "asc" ? "sort-asc" : "sort-desc");
      }
    });
  }

  function updateForceFinishButton() {
    if (!state.dataset) {
      el.btnForceFinish.hidden = true;
      return;
    }
    const pendingInView = state.filteredRows.filter(
      (r) => !r.isMissing && r.total === null && r.pendingCalc
    );
    const withAnswers = pendingInView.filter((r) => r.pendingCalc.answeredCount > 0).length;
    if (pendingInView.length === 0) {
      el.btnForceFinish.hidden = true;
    } else {
      el.btnForceFinish.hidden = false;
      el.btnForceFinish.textContent =
        withAnswers < pendingInView.length
          ? `Selesaikan Paksa (${withAnswers} ada jawaban / ${pendingInView.length} total)`
          : `Selesaikan Paksa (${pendingInView.length})`;
    }
  }

  async function forceFinishRows(targetRows, onlyWithAnswers = false) {
    const candidates = targetRows.filter(
      (r) =>
        !r.isMissing &&
        r.total === null &&
        r.pendingCalc &&
        (!onlyWithAnswers || r.pendingCalc.answeredCount > 0)
    );
    if (candidates.length === 0) {
      alert("Tidak ada data ujian 'Belum Selesai' yang memiliki kunci/jawaban tersimpan.");
      return;
    }

    if (candidates.length > 1) {
      const withAns = candidates.filter((r) => r.pendingCalc.answeredCount > 0).length;
      const ok = confirm(
        `Selesaikan paksa ${candidates.length} data ujian yang belum selesai?\n` +
          `(${withAns} memiliki jawaban tersimpan, ${candidates.length - withAns} belum menjawab soal apa pun -> nilai 0)\n\n` +
          `Nilai akan dihitung otomatis dari tabel jawaban & kunci soal.`
      );
      if (!ok) return;
    }

    for (const r of candidates) {
      const pc = r.pendingCalc;
      r.jml_benar = pc.benar;
      r.jml_salah = pc.salah;
      r.skor = pc.skor;
      r.total = pc.total;
      if (!r.ujian_selesai) {
        r.ujian_selesai = r.ujian_berlangsung || r.ujian_mulai || "Selesai Paksa";
      }
      r.forcedFinish = true;
    }

    if (state.rawMerged) {
      window.CandySql.syncForcedNilaiToRaw(state.rawMerged, state.dataset.nilaiList);
    }
    await saveDatasetLocal(state.dataset);
    refreshView();
  }

  function refreshView() {
    buildFilteredRows();
    updateSummaryCards();
    updateForceFinishButton();
    renderTable();
  }

  /* ---------------- Export Helpers ---------------- */
  function buildExportFilename(prefix, ext) {
    const kelas = el.filterKelas.value || "SemuaKelas";
    const idUjian = el.filterUjian.value;
    let mapelTag = "SemuaMapel";
    if (idUjian && state.dataset) {
      const u = state.dataset.ujianList.find((x) => x.id_ujian === idUjian);
      if (u) mapelTag = u.kode_nama || u.nama || idUjian;
    }
    const clean = (s) => String(s).replace(/[^a-zA-Z0-9_-]+/g, "_");
    return `${prefix}_${clean(kelas)}_${clean(mapelTag)}.${ext}`;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getExportTableRows() {
    const header = [
      "No",
      "NIS",
      "Nama Siswa",
      "Kelas",
      "Kode Mapel",
      "Nama Mapel",
      "Jadwal Ujian",
      "Mulai",
      "Selesai",
      "Benar",
      "Salah",
      "Nilai PG",
      "Nilai Esai",
      "Total Nilai",
      "KKM",
      "Status",
    ];
    const body = state.filteredRows.map((r, i) => [
      i + 1,
      r.nis || "",
      r.nama_siswa,
      r.id_kelas,
      r.mapel_kode,
      r.mapel_nama,
      r.tgl_ujian,
      r.ujian_mulai,
      r.ujian_selesai,
      r.jml_benar,
      r.jml_salah,
      r.skor,
      r.nilai_esai,
      r.total,
      r.kkm,
      getStatusLabel(r),
    ]);
    return [header, ...body];
  }

  function exportCsv() {
    if (state.filteredRows.length === 0) {
      alert("Tidak ada data untuk diexport.");
      return;
    }
    const matrix = getExportTableRows();
    const csvLines = matrix.map((row) =>
      row
        .map((cell) => {
          if (cell === null || cell === undefined) return "";
          const s = String(cell);
          if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
          return s;
        })
        .join(",")
    );
    const blob = new Blob(["\uFEFF" + csvLines.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    triggerDownload(blob, buildExportFilename("rekap_nilai", "csv"));
  }

  function exportXlsx() {
    if (state.filteredRows.length === 0) {
      alert("Tidak ada data untuk diexport.");
      return;
    }
    const matrix = getExportTableRows();
    const sheetName = el.filterKelas.value || "Rekap Nilai";
    const blob = window.SimpleXlsx.buildXlsxBlob([{ name: sheetName, rows: matrix }]);
    triggerDownload(blob, buildExportFilename("rekap_nilai", "xlsx"));
  }

  function exportLegerXlsx() {
    const ds = state.dataset;
    if (!ds) return;

    const selectedKelas = el.filterKelas.value;
    const selectedUjian = el.filterUjian.value;
    const classes = selectedKelas
      ? [selectedKelas]
      : Array.from(new Set(ds.siswaList.map((s) => s.id_kelas).filter(Boolean))).sort((a, b) =>
          a.localeCompare(b, "id")
        );

    const sheets = [];
    for (const kls of classes) {
      const students = ds.siswaList
        .filter((s) => s.id_kelas === kls)
        .sort((a, b) => a.nis.localeCompare(b.nis, "id", { numeric: true }));
      if (students.length === 0) continue;

      // Kumpulkan mapel/ujian yang muncul di kelas ini (atau sesuai filter ujian)
      const nilaiMap = new Map(); // `${id_siswa}|${id_ujian}` -> total
      const ujianInClass = new Set();
      for (const n of ds.nilaiList) {
        if (n.id_kelas !== kls) continue;
        if (selectedUjian && n.id_ujian !== selectedUjian) continue;
        ujianInClass.add(n.id_ujian);
        nilaiMap.set(`${n.id_siswa}|${n.id_ujian}`, n.total);
      }

      const ujianCols = ds.ujianList.filter(
        (u) =>
          ujianInClass.has(u.id_ujian) ||
          ((!selectedUjian || u.id_ujian === selectedUjian) && u.kelasTargets.includes(kls))
      );

      // Pastikan hanya ada ujian yang punya nilai jika tidak sedang pilih spesifik
      const activeCols = selectedUjian
        ? ujianCols
        : ujianCols.filter((u) => ujianInClass.has(u.id_ujian));

      if (activeCols.length === 0) continue;

      const header = [
        "No",
        "NIS",
        "Nama Siswa",
        "Kelas",
        ...activeCols.map((u) => u.kode_nama || u.nama),
        "Rata-rata",
      ];

      const rows = [header];
      students.forEach((s, idx) => {
        let sum = 0;
        let cnt = 0;
        const scores = activeCols.map((u) => {
          const val = nilaiMap.get(`${s.id_siswa}|${u.id_ujian}`);
          if (val !== undefined && val !== null) {
            sum += val;
            cnt++;
            return val;
          }
          return null;
        });
        const avg = cnt > 0 ? Number((sum / cnt).toFixed(2)) : null;
        rows.push([idx + 1, s.nis, s.nama, s.id_kelas, ...scores, avg]);
      });

      sheets.push({ name: kls, rows });
    }

    if (sheets.length === 0) {
      alert("Belum ada data nilai untuk menyusun leger.");
      return;
    }

    const blob = window.SimpleXlsx.buildXlsxBlob(sheets);
    const suffix = selectedKelas ? selectedKelas : "SemuaKelas";
    triggerDownload(blob, `leger_nilai_${suffix}.xlsx`);
  }

  function downloadMergedSql() {
    if (!state.rawMerged) return;
    const sqlText = window.CandySql.buildMergedSqlText(state.rawMerged);
    const blob = new Blob([sqlText], { type: "application/sql;charset=utf-8" });
    triggerDownload(blob, "candycbt_gabungan.sql");
  }

  /* ---------------- Event Listeners ---------------- */
  el.fileInput.addEventListener("change", (e) => handleFiles(e.target.files));

  el.dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    el.dropzone.classList.add("dragover");
  });
  el.dropzone.addEventListener("dragleave", () => {
    el.dropzone.classList.remove("dragover");
  });
  el.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    el.dropzone.classList.remove("dragover");
    handleFiles(e.dataTransfer.files);
  });

  el.filterKelas.addEventListener("change", () => {
    populateUjianOptions();
    state.page = 1;
    refreshView();
  });

  [el.filterUjian, el.filterStatus, el.toggleMissing].forEach((ctrl) => {
    ctrl.addEventListener("change", () => {
      state.page = 1;
      refreshView();
    });
  });

  el.filterSearch.addEventListener("input", () => {
    state.page = 1;
    refreshView();
  });

  el.btnResetFilter.addEventListener("click", () => {
    el.filterKelas.value = "";
    populateUjianOptions();
    el.filterUjian.value = "";
    el.filterStatus.value = "";
    el.filterSearch.value = "";
    el.toggleMissing.checked = false;
    state.page = 1;
    refreshView();
  });

  el.perPage.addEventListener("change", () => {
    state.perPage = Number(el.perPage.value) || 50;
    state.page = 1;
    renderTable();
  });

  el.btnPrev.addEventListener("click", () => {
    if (state.page > 1) {
      state.page--;
      renderTable();
    }
  });

  el.btnNext.addEventListener("click", () => {
    const totalPages = Math.max(1, Math.ceil(state.filteredRows.length / state.perPage));
    if (state.page < totalPages) {
      state.page++;
      renderTable();
    }
  });

  document.querySelectorAll("thead th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      } else {
        state.sortKey = key;
        state.sortDir = key === "total" || key === "benar" || key === "skor" ? "desc" : "asc";
      }
      state.page = 1;
      refreshView();
    });
  });

  el.btnExportCsv.addEventListener("click", exportCsv);
  el.btnExportXlsx.addEventListener("click", exportXlsx);
  el.btnExportLeger.addEventListener("click", exportLegerXlsx);
  el.btnDownloadSql.addEventListener("click", downloadMergedSql);
  el.btnForceFinish.addEventListener("click", () => {
    forceFinishRows(state.filteredRows);
  });

  el.btnClearDb.addEventListener("click", async () => {
    await clearDatasetLocal();
    state.dataset = null;
    state.rawMerged = null;
    state.filteredRows = [];
    el.dashboard.hidden = true;
    el.btnClearDb.hidden = true;
    el.dropzoneSection.hidden = false;
    el.appTitle.textContent = "Rekap Nilai CandyCBT";
    el.appSubtitle.textContent = "Berjalan 100% di browser lokal tanpa database server";
  });

  // Auto-load saved local dataset on startup
  (async function init() {
    const saved = await loadDatasetLocal();
    if (saved) {
      state.dataset = saved;
      applyDatasetToUI();
    }
  })();
})();
