# Asepfreeafk Web Monitor

Konsol website untuk memantau layar, suhu, baterai, serta mengontrol perangkat Android root yang sedang menjalankan sesi AFK melalui aplikasi **Asepfreeafk**.

Dibangun menggunakan **Netlify Functions v2** + **Netlify Blobs** (tanpa database eksternal atau environment variable tambahan).

## Fitur Utama
- **Pantau Layar Langsung**: Menampilkan tangkapan layar terkompresi dari HP AFK lintas jaringan (Wi-Fi / 4G / 5G).
- **Hemat Baterai & Kuota Otomatis**: HP hanya mengunggah tangkapan layar saat halaman monitor sedang dibuka dalam mode *Live*. Saat dijeda atau tab ditutup, HP berhenti mengunggah gambar.
- **Remote Tap & Navigasi**: Aktifkan *Sentuh layar* lalu klik titik mana saja pada gambar layar untuk mengirim `input tap` root langsung ke HP AFK (berguna untuk klik *Reconnect* atau menutup pop-up game).
- **Kontrol Jarak Jauh**: Matikan/nyalakan layar, toggle *Charging Bypass*, paksa pendinginan ekstrem, buka ulang game target jika keluar, atau hentikan sesi AFK.
- **Thermal Guard & Crash Alert**: Peringatan otomatis di layar + suara notifikasi opsional saat suhu melewati batas atau game keluar dari layar depan.
- **Grafik Tren Suhu & Baterai**: Grafik langsung perubahan suhu baterai dan persentase baterai selama sesi AFK.

## Cara Deploy ke Netlify (Gratis, 1 Menit)
1. Buka [app.netlify.com](https://app.netlify.com) dan login dengan akun GitHub.
2. Pilih **Add new site** -> **Import an existing project** -> **GitHub**.
3. Pilih repository **`asepfreeafk-web`**.
4. Biarkan pengaturan default (otomatis terbaca dari `netlify.toml`):
   - Build command: `npm run build`
   - Publish directory: `public`
   - Functions directory: `netlify/functions`
5. Klik **Deploy site**.
6. Setelah selesai, salin URL Netlify kamu (misal `https://asepfreeafk-xxx.netlify.app`) dan tempel ke kolom **Server URL** di aplikasi Android **Asepfreeafk**.

## Pengembangan Lokal
```bash
npm install
npm test
npm run dev
```
