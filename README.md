# Vision Measure — Pengukur Dimensi Objek (OpenCV + Webapp)

Aplikasi pengukuran dimensi objek dari gambar kamera/webcam. Objek dideteksi
tanpa peduli orientasi (miring, terbalik, persegi, persegi panjang), lalu
ukurannya dihitung dalam sentimeter setelah dikalibrasi memakai objek
referensi yang ukurannya diketahui.

![Tampilan Vision Measure](docs/screenshot.png)

## Fitur

- **Deteksi bebas rotasi** — `cv2.minAreaRect` dipakai untuk kotak pembatas
  yang ikut berputar, jadi objek miring tetap terukur (panjang, lebar, luas,
  keliling, sudut).
- **Tiga cara kalibrasi**
  1. **Referensi objek** — klik objek yang ukurannya diketahui (mis. kartu
     19 × 8 cm), masukkan angka aslinya, semua objek lain otomatis dikonversi.
  2. **4 titik perspektif** — tandai 4 sudut objek referensi (mis. kertas A4);
     homografi OpenCV mengoreksi kemiringan/perspektif kamera.
  3. **Manual** — isi langsung nilai piksel per cm.
- **Tiga sumber gambar** — webcam browser (real-time), kamera yang terpasang
  di komputer server, serta unggahan **gambar atau video** (video diputar
  berulang otomatis). Ada juga gambar contoh sintetis untuk mencoba tanpa
  kamera.
- **Overlay ala alat ukur** — kontur hijau, kotak magenta, garis dimensi
  dengan panah dan label cm (mirip contoh referensi).
- **Tabel hasil interaktif** — klik objek di gambar atau baris tabel untuk
  melihat detail; ekspor CSV dan salin ke clipboard.
- **Tema terang & gelap** — tombol di kanan atas; default mengikuti tema
  sistem operasi, pilihan tersimpan di browser.
- **Simpan gambar beranotasi** (PNG) dan pengaturan yang tersimpan otomatis.

## Persyaratan

- Python 3.10+ (diuji dengan Python 3.13 di Windows 11)
- Browser modern (Chrome/Edge/Firefox) dengan dukungan `getUserMedia`
- Kamera hanya bisa diakses lewat `localhost` atau HTTPS (aturan browser)

## Instalasi

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1          # PowerShell
# source .venv/Scripts/activate       # Git Bash
pip install -r requirements.txt
```

## Menjalankan

### Cara cepat di Windows (start.bat / stop.bat)

- **Klik dua kali `start.bat`** — skrip akan menyiapkan `.venv` bila belum ada,
  memasang dependensi bila belum lengkap, menyalakan server di latar belakang,
  lalu membuka browser. Jendela hitam akan menutup sendiri.
- **Klik dua kali `stop.bat`** — server dihentikan memakai PID di
  `.server.pid`, dengan pencarian proses cadangan bila file itu hilang.

Catatan:

- `start.bat` aman dijalankan berulang: kalau server sudah hidup, ia hanya
  membuka browser tanpa membuat server kedua.
- Log server ada di `logs\server.log`, pesan error di `logs\server.err.log`.
- Port default 8000; kalau sedang dipakai, server otomatis pindah ke 8001, 8002, dst.
- Kalau `start.bat` gagal, jendelanya tetap terbuka ±8 detik agar pesan terbaca.

### Cara manual (semua OS)

```powershell
python run.py
```

Server berjalan di <http://127.0.0.1:8000> dan browser terbuka otomatis.
Opsi lain:

```powershell
python run.py --port 9000      # port lain (otomatis pindah bila sedang dipakai)
python run.py --no-browser     # jangan buka browser
python run.py --reload         # auto-reload saat kode diubah
```

Saat berjalan, `run.py` menulis `.server.pid` dan `.server.url` di folder
project (dipakai oleh `stop.bat` dan dihapus otomatis saat server berhenti).

Parameter URL yang berguna:

- `http://127.0.0.1:8000/?demo=1` — langsung memuat gambar contoh.
- `http://127.0.0.1:8000/?autostart=1` — langsung menyalakan webcam.

## Cara Pakai

### 1. Pilih sumber gambar

- **Webcam** — tekan **Mulai Kamera**, izinkan akses kamera, pilih perangkat
  bila ada lebih dari satu.
- **Unggah** — tekan **Pilih berkas** (atau tombol yang sama di panel kiri),
  lalu pilih berkas **gambar** (JPG/PNG/WebP/BMP) atau **video**
  (MP4/H.264 atau WebM). Nama berkas yang dipilih tetap terlihat di panel,
  tombolnya berubah menjadi **Ganti berkas**, dan tombol **✕** menghapus
  pilihan lalu mengosongkan panggung.
- **Kamera Server** — isi indeks kamera (0, 1, …) lalu **Hubungkan**. Kamera
  dibuka oleh proses Python di komputer yang menjalankan server.
- **Muat gambar contoh** — adegan sintetis berisi kartu 19 × 8 cm, objek
  10 × 5 cm, dan 6 × 6 cm.

#### Memutar video

Video yang diunggah langsung diputar di halaman dan **otomatis berulang**
saat habis, jadi pengukuran bisa diamati terus-menerus.

- Tombol utama berubah menjadi **Jeda** saat video berjalan dan **Putar**
  saat dijeda.
- Frame video dikirim ke server ±10 kali per detik, sama seperti webcam,
  sehingga kalibrasi dan deteksi bekerja real-time.
- Tombol putar/jeda, durasi (`0:12 / 0:30`), dan bilah progres tampil di
  **bawah video**, di luar gambar, jadi tidak menutupi objek yang diukur.
- Saat video dijeda, frame terakhir tetap dianalisis; objeknya masih bisa
  diklik dan dikalibrasi.
- Format mengikuti dukungan browser: **MP4 (H.264)** dan **WebM** paling
  aman. AVI/MKV umumnya tidak bisa diputar — konversi dulu ke MP4/WebM.

#### Geser waktu (seek)

Bilah progres di bawah video bisa dipakai untuk melompat ke bagian mana pun:

| Aksi | Hasil |
| --- | --- |
| Klik pada bilah | Langsung melompat ke titik itu |
| Tahan & geser | Pratinjau frame mengikuti kursor, lalu diputar dari situ |
| `Spasi` | Putar / jeda |
| `←` / `→` | Mundur / maju 1 detik |
| `Shift` + `←` / `→` | Mundur / maju 5 detik |
| `Home` / `End` | Lompat ke awal / akhir video |

- Saat dijeda, menggeser bilah langsung **menganalisis ulang** frame di posisi
  baru, jadi angka cm ikut berubah tanpa harus menekan Putar.
- Saat video diputar dan bilah digeser, pemutaran dilanjutkan otomatis dari
  posisi baru.
- Arahkan kursor ke bilah untuk melihat pratinjau waktu tujuan.

![Mode video dengan bilah geser waktu](docs/screenshot-video.png)

### 2. Kalibrasi

Tanpa kalibrasi, hasil ditampilkan dalam piksel. Untuk mendapatkan cm:

**Tab Referensi (paling mudah)**

1. Tekan **Pilih objek referensi**.
2. Klik objek yang ukuran aslinya diketahui pada gambar.
3. Isi **Panjang (cm)** dan **Lebar (cm)** — misal `19` dan `8`.
4. Tekan **Terapkan kalibrasi**.

Server menghitung `piksel per cm` dari kedua sisi objek referensi lalu
memakainya untuk semua objek. Bila rasio sisi objek dan angka referensi
berbeda jauh, muncul peringatan.

**Tab 4 Titik (untuk kamera miring / perspektif)**

1. Tekan **Tandai 4 titik**.
2. Klik 4 sudut objek referensi berurutan mengelilingi objek
   (kiri-atas → kanan-atas → kanan-bawah → kiri-bawah). Titik otomatis
   menempel ke sudut objek terdekat agar presisi.
3. Isi **Lebar** dan **Tinggi** referensi (default A4: 21 × 29.7 cm).
4. Tekan **Terapkan kalibrasi**.

Mode ini menghitung homografi dari bidang gambar ke bidang cm, sehingga
objek yang terlihat trapesium karena kamera miring tetap terukur benar.

**Tab Manual** — isi langsung nilai piksel per cm (mis. dari pengukuran
sebelumnya), lalu **Terapkan**.

Kalibrasi disimpan di `data/calibration.json` dan dipakai lagi saat aplikasi
dibuka. Tombol **Hapus kalibrasi** mengembalikan pengukuran ke piksel.

> Kalibrasi berlaku untuk **satu pemandangan kamera**. Bila kamera digeser,
> di-zoom, atau diganti, kalibrasi ulang.

### 3. Membaca hasil

- **Tabel Hasil Ukur**: panjang × lebar, luas, dan sudut rotasi tiap objek.
- **Detail Objek**: nilai cm dan piksel, keliling, soliditas, pusat objek.
- **Simpan**: unduh frame beranotasi sebagai PNG.
- **Ekspor CSV / Salin**: untuk laporan atau spreadsheet.

### 4. Tema terang / gelap

Tombol bulat di kanan atas (ikon matahari/bulan) mengganti tampilan terang ↔
gelap. Tanpa pilihan tersimpan, aplikasi mengikuti preferensi sistem operasi
(`prefers-color-scheme`). Pilihan disimpan di `localStorage` dengan kunci
`vm-theme`, jadi tetap dipakai saat halaman dibuka lagi.

Overlay pengukuran (kontur, garis dimensi, label) sengaja tidak berubah warna
agar tetap terbaca di atas gambar/video apa pun.

![Mode terang](docs/screenshot-light.png)

### 5. Penyetelan deteksi

| Kontrol | Fungsi |
| --- | --- |
| Mode ambang | **Otomatis** (Otsu pada jarak warna latar) atau **Manual** dengan slider sensitivitas |
| Area minimum | Menyaring bintik/noise (% luas frame) |
| Penghalusan (blur) | Mengurangi noise sebelum segmentasi |
| Abaikan objek terpotong tepi | Objek yang keluar frame tidak diukur (hasil tidak valid) |
| Tampilkan garis dimensi | Sembunyikan panah/label bila layar terlalu ramai |

## Cara Kerja

1. **Segmentasi latar** (`app/vision.py`)
   Warna latar diambil dari median pita pinggir frame di ruang CIELAB.
   Jarak tiap piksel ke warna latar di-threshold otomatis (Otsu) sehingga
   objek terang di atas alas gelap terpisah tanpa perlu set angka.
2. **Kontur & kotak berputar**
   `findContours` → filter luas minimum → `minAreaRect` → 4 sudut diurutkan.
   Panjang/lebar diambil dari sisi kotak, sudut dari arah sisi panjang.
3. **Konversi ke cm** (`app/calibration.py`)
   - Skala: `cm = piksel / px_per_cm`, dengan `px_per_cm` dirata-rata dari
     kedua sisi objek referensi.
   - Homografi: titik kontur dinormalisasi terhadap ukuran frame lalu
     diproyeksikan dengan matriks 3×3 hasil `getPerspectiveTransform`.
4. **Penghalusan antar frame** (`SmoothingTracker`)
   Deteksi dicocokkan dengan frame sebelumnya berdasarkan jarak pusat, lalu
   nilai geometri di-EMA dan id objek dijaga stabil. Ini membuat angka tidak
   bergetar saat mode kamera langsung.
5. **Antarmuka** (`web/`)
   Untuk webcam dan video, browser mengirim frame JPEG (maks. 1024 px) lewat
   WebSocket ±10 FPS, server membalas koordinat deteksi, dan overlay digambar
   di `<canvas>`. Untuk gambar statis, cukup satu permintaan
   `POST /api/analyze`.

## Struktur Project

```
.
├── app/
│   ├── calibration.py   # model kalibrasi, skala & homografi, persistensi
│   ├── demo.py          # generator adegan uji sintetis
│   ├── main.py          # FastAPI: REST + WebSocket + kamera server
│   └── vision.py        # segmentasi, deteksi, pengukuran, anotasi
├── web/
│   ├── index.html
│   ├── styles.css
│   └── app.js           # kamera, overlay canvas, kalibrasi, tabel
├── tests/
│   ├── test_api.py
│   └── test_vision.py
├── docs/screenshot.png
├── data/                # kalibrasi & pengaturan tersimpan (dibuat otomatis)
├── logs/                # log server saat dijalankan lewat start.bat
├── run.py               # entry point
├── start.bat            # nyalakan server + buka browser (Windows)
├── stop.bat             # hentikan server (Windows)
├── requirements.txt
└── requirements-dev.txt
```

## API

Semua respons JSON. Koordinat selalu dalam piksel frame asli.

| Metode | Endpoint | Keterangan |
| --- | --- | --- |
| GET | `/api/health` | Status server, versi OpenCV, kalibrasi aktif |
| GET/POST | `/api/settings` | Pengaturan deteksi |
| GET/POST/DELETE | `/api/calibration` | Baca / pasang / hapus kalibrasi |
| POST | `/api/analyze` | Analisis satu gambar (`multipart/form-data`) |
| GET | `/api/demo` | Gambar contoh JPEG (`?perspective=1` untuk versi miring) |
| WS | `/ws/stream` | Kirim frame biner (JPEG), terima hasil deteksi |
| WS | `/ws/server?index=0` | Server membuka kamera dan mengirim frame + hasil |

Contoh kalibrasi referensi:

```bash
curl -X POST http://127.0.0.1:8000/api/calibration \
  -H "Content-Type: application/json" \
  -d '{"mode":"reference","px_long":229.6,"px_short":97.7,"cm_long":19,"cm_short":8}'
```

Contoh kalibrasi 4 titik:

```bash
curl -X POST http://127.0.0.1:8000/api/calibration \
  -H "Content-Type: application/json" \
  -d '{"mode":"points","points":[[120,80],[980,90],[975,690],[110,700]],
       "frame":[1280,720],"cm_w":21,"cm_h":29.7}'
```

Contoh analisis gambar:

```bash
curl -X POST http://127.0.0.1:8000/api/analyze -F "file=@foto.jpg"
```

## Test

```powershell
pip install -r requirements-dev.txt
python -m pytest -q
```

Test mencakup: deteksi tiga objek pada adegan sintetis, akurasi kalibrasi
skala (toleransi 3%), akurasi kalibrasi homografi pada gambar berperspektif,
validasi input kalibrasi, penolakan objek terpotong tepi, kestabilan id
pelacakan, serta seluruh endpoint HTTP dan WebSocket.

## Tips Akurasi

- Letakkan kamera **tegak lurus** di atas bidang ukur; makin miring, makin
  perlu mode 4 titik.
- Gunakan latar yang **kontras** dengan objek (contoh: kertas putih di alas
  gelap). Objek sewarna latar tidak akan terpisah.
- Pilih objek referensi yang **cukup besar** (minimal seperlima lebar frame)
  dan ukurannya benar-benar diketahui.
- Hindari bayangan keras dan pantulan; keduanya bisa ikut terdeteksi.
- Jaga jarak kamera tetap selama pengukuran; kalibrasi ulang bila berubah.
- Untuk hasil paling presisi, gunakan resolusi kamera 1280×720 atau lebih.

## Batasan

- Pengukuran mengasumsikan objek **datar** pada satu bidang; tinggi objek 3D
  tidak diukur.
- Objek yang saling menempel atau saling menutup akan terbaca sebagai satu
  kontur.
- Objek yang menyentuh tepi frame diabaikan secara default (bisa dimatikan),
  karena dimensinya tidak lengkap.

## Pemecahan Masalah

| Gejala | Penyebab & solusi |
| --- | --- |
| Objek tidak terdeteksi | Latar terlalu mirip objek → ganti alas; atau naikkan sensitivitas (mode Manual), turunkan area minimum |
| Terlalu banyak objek kecil | Naikkan **Area minimum**, tambah **Penghalusan** |
| Hasil cm meleset konsisten | Kalibrasi memakai objek/angka yang salah → kalibrasi ulang; pastikan rasio sisi cocok |
| Hasil cm meleset di pinggir frame | Kamera miring/perspektif → pakai kalibrasi **4 titik** |
| Angka bergetar saat live | Normal; gunakan `Penghalusan` lebih besar dan pastikan objek diam |
| Kamera tidak bisa dibuka | Jalankan lewat `localhost`/HTTPS, izinkan kamera di browser, tutup aplikasi lain yang memakai kamera |
| Video tidak mau diputar | Browser hanya mendukung MP4 (H.264) dan WebM; konversi AVI/MKV/HEVC dulu ke MP4 atau WebM |
| Video berhenti dianalisis saat tab ditekan | Normal: tab yang tidak aktif menghentikan pengiriman frame agar hemat CPU; kembali ke tab untuk melanjutkan |
| "Kamera server tidak dapat dibuka" | Tidak ada kamera di komputer server → pakai mode Webcam browser atau unggah gambar |
| Port 8000 masih dipakai setelah ditutup | Jalankan `stop.bat`, atau periksa `logs\server.log` lalu hentikan proses Python yang menjalankan `run.py` |
| `start.bat` langsung menutup | Buka `cmd` di folder project, jalankan `start.bat` manual agar pesan errornya terbaca |
