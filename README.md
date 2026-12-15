# Rekap Nilai CandyCBT (Browser Lokal & GitHub Pages)

Aplikasi web statis untuk membaca backup database `.sql` CandyCBT **100% di browser** tanpa server PHP/MySQL, memfilter nilai berdasarkan **Kelas** dan **Mapel/Jadwal Ujian**, serta mengekspor ke **Excel (`.xlsx`)** dan **CSV**.

## Fitur
- **Tanpa Database Server:** Seluruh proses parsing SQL dilakukan di browser lokal.
- **Dukung 1 File atau Banyak File `.sql`:** Bisa langsung membuka `candycbt_gabungan.sql`, atau memilih banyak file backup harian sekaligus untuk digabungkan otomatis di browser (dan tersedia tombol **Unduh Gabungan .SQL**).
- **Filter Lengkap:** Filter per **Kelas**, **Mapel / Jadwal Ujian**, **Status (Tuntas / Di Bawah KKM / Belum Selesai)**, pencarian **Nama / NIS**, serta opsi menampilkan siswa yang belum mengikuti ujian.
- **Selesaikan Paksa (Hitung Nilai dari Jawaban):** Siswa yang berstatus *Belum Selesai* tetapi jawabannya sudah tersimpan di tabel `jawaban` dapat diselesaikan paksa (per siswa maupun massal) untuk menghitung nilai PG otomatis dari kunci tabel `soal`, lalu diekspor ke Excel atau diunduh kembali sebagai `.sql`.
- **Export Excel (`.xlsx`) & CSV:**
  - **Export Excel (.xlsx):** Mengekspor tabel sesuai filter aktif dengan tipe angka asli (siap diolah rumus Excel).
  - **Export Leger Kelas (.xlsx):** Membuat 1 workbook Excel berisi sheet terpisah per kelas dengan kolom seluruh mapel dan rata-rata siswa.
  - **Export CSV:** Format UTF-8 BOM siap buka di Excel.
- **Penyimpanan Lokal Browser (`IndexedDB`):** Data terakhir yang dimuat tersimpan di browser komputer Anda (tidak pernah dikirim ke server/GitHub).

## Cara Upload ke GitHub & Aktifkan GitHub Pages
1. Buat repository baru di GitHub (misal `rekap-candycbt`).
2. Upload seluruh file proyek ini (`index.html`, `style.css`, `xlsx.js`, `sql-parser.js`, `app.js`, `README.md`, `.gitignore`).
   > **Penting:** Jangan meng-upload file `.sql` ke repository GitHub publik karena berisi data pribadi siswa & soal ujian. File `.gitignore` sudah disiapkan untuk mengabaikan `*.sql`.
3. Buka **Settings → Pages** pada repository GitHub Anda.
4. Pada **Source**, pilih **Deploy from a branch**, lalu pilih branch `main` dan folder `/ (root)`, klik **Save**.
5. Buka link GitHub Pages yang muncul, lalu muat file `candycbt_gabungan.sql` dari komputer Anda.
