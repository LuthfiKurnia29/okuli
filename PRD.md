PRD OkuliStore
Disusun oleh: Senior Product Manager · Versi 1.1 (Draf) · 26 Desember 2026
1. Executive Summary & Visi Produk
Ringkasan. OkuliStore adalah aplikasi Point of Sales (PoS) berbasis web untuk penggunaan internal. Aplikasi ini menyatukan transaksi kasir, manajemen produk dan stok, serta komunikasi pemesanan dengan supplier.
Latar belakang masalah
•	Stok di sistem atau catatan sering tidak sama dengan stok fisik karena pembaruan dilakukan manual atau terlambat.
•	Perhitungan total, diskon, dan kembalian rawan salah, sehingga kas tidak cocok saat tutup shift.
•	Pemesanan ke supplier tersebar di chat pribadi, sehingga riwayat dan status pesanan sulit dilacak.
Solusi. Satu sumber data untuk penjualan, stok, dan pembelian. Setiap transaksi otomatis mengubah stok, semua nilai dihitung oleh sistem dengan aturan baku, dan pesanan supplier tercatat dari dibuat hingga barang diterima.
Visi produk: setiap rupiah dan setiap unit barang dapat ditelusuri secara akurat dan realtime.
2. Tujuan & Metrik Keberhasilan
Target di bawah adalah usulan awal. Baseline perlu diukur sebelum peluncuran, lalu target dievaluasi 3 bulan setelah go-live.
Tujuan	Metrik	Target
Stok akurat	SKU yang cocok dengan stock opname	≥ 98%
Stok realtime	Waktu pembaruan stok di semua perangkat (P95)	≤ 2 detik
Perhitungan tepat	Transaksi dengan kesalahan hitung sistem	0
Kas sesuai	Shift dengan selisih kas nol	≥ 95%
Transaksi cepat	Median durasi transaksi berisi 5 item	≤ 60 detik
Kehabisan stok berkurang	Kejadian stok habis pada produk terlaris	Turun 30% dari baseline
Pembelian terlacak	Pesanan supplier yang dibuat lewat sistem	≥ 90%
Adopsi	Transaksi toko yang dicatat di OkuliStore	100%
3. Target Pengguna & User Persona
Pengguna adalah staf internal. Supplier tidak memiliki akun pada Fase 1.
Persona	Kebutuhan	Pain points
Rina, Kasir	Transaksi cepat, hitungan otomatis, mudah dipelajari	Salah hitung kembalian, antrean panjang, harga tidak terbaru
Budi, Admin Gudang & Pembelian	Stok terkini, peringatan stok menipis, pesanan rapi	Opname lama, lupa restock, chat supplier tercecer
Sari, Owner / Manajer	Laporan akurat, kontrol akses, jejak perubahan	Selisih kas dan stok sulit ditelusuri
Hak akses
Modul	Kasir	Admin Gudang	Owner / Manajer
Transaksi dan shift sendiri	Ya	Tidak	Ya
Produk dan harga	Lihat	Kelola produk, tanpa ubah harga jual	Kelola penuh
Stok dan opname	Lihat	Kelola	Kelola dan setujui
Supplier dan pesanan	Tidak	Kelola	Kelola dan setujui
Void dan refund	Ajukan	Tidak	Setujui
Laporan dan pengguna	Ringkasan shift sendiri	Laporan stok	Semua
Atur diskon per item	Tidak	Ya	Ya
4. Ruang Lingkup Produk
MVP / Fase 1
•	Login dan hak akses berbasis peran
•	Master produk: SKU, barcode, kategori, satuan, harga beli, harga jual, stok minimum
•	Kasir: scan atau cari produk, diskon per item dari admin, pembayaran, struk
•	Pembayaran tunai, QRIS, dan kartu (QRIS dan kartu dikonfirmasi manual)
•	Buka dan tutup shift, void dan refund
•	Stok realtime, kartu stok, penyesuaian, stock opname
•	Data supplier, Purchase Order (PO), penerimaan barang, pengiriman PO via email atau tautan WhatsApp, catatan komunikasi
•	Laporan penjualan, stok, dan shift dengan ekspor CSV
•	Impor produk dari CSV
•	Opsional (P2): mode offline dasar untuk penjualan tunai
Fase 2 dan seterusnya
•	Mode offline penuh (lanjutan dari mode dasar)
•	Multi-cabang dan transfer stok
•	Integrasi payment gateway (QRIS dinamis) dan WhatsApp Business API
•	Portal supplier
•	Varian produk, konversi satuan, nomor batch dan kedaluwarsa
•	Program member, poin, dan promo lanjutan
•	Prediksi restock
Out of Scope
•	Akuntansi lengkap, penggajian, dan pelaporan pajak otomatis
•	Toko online dan integrasi marketplace
•	Aplikasi mobile native
5. Fitur & Fungsionalitas Utama
Semua fitur berikut termasuk MVP. P0 wajib ada sebelum uji coba, P1 wajib ada sebelum go-live penuh. P2 opsional, dikerjakan bila waktu memungkinkan dan tidak menunda go-live.
5.1 Autentikasi & Peran (P0)
US-01. Sebagai owner, saya ingin mengatur akun dan peran staf agar setiap orang hanya mengakses fitur sesuai tugasnya.
•	Owner dapat menambah, mengubah, dan menonaktifkan akun.
•	Akses divalidasi di server, bukan hanya dengan menyembunyikan menu.
•	Akun terkunci 15 menit setelah 5 kali gagal login.
•	Akun nonaktif langsung kehilangan sesi.
5.2 Manajemen Produk (P0)
US-02. Sebagai admin gudang, saya ingin mengelola data produk agar kasir selalu memakai data yang benar.
•	SKU wajib unik; barcode unik bila diisi.
•	Harga dan stok minimum tidak boleh negatif.
•	Perubahan harga (oleh owner) berlaku pada transaksi baru saja dan tercatat di riwayat.
•	Produk yang pernah ditransaksikan hanya bisa dinonaktifkan, tidak dihapus.
•	Impor CSV menampilkan pratinjau dan daftar baris bermasalah sebelum disimpan.
US-15. Sebagai admin, saya ingin mengatur diskon per item agar kasir otomatis memakai harga diskon yang benar.
•	Diskon diisi manual per produk, dalam persen atau nominal per unit, dan dapat diaktifkan atau dinonaktifkan.
•	Diskon aktif berlaku otomatis di layar kasir untuk transaksi baru.
•	Nilai diskon tidak boleh negatif atau melebihi harga jual.
•	Tidak ada batas persetujuan; setiap perubahan tercatat (pengguna, waktu, nilai lama dan baru).
•	Hanya admin dan owner yang dapat mengubah diskon.
5.3 Transaksi Kasir (P0)
US-03. Sebagai kasir, saya ingin memindai atau mencari produk agar keranjang terisi dengan cepat.
•	Scan barcode menambah item; scan ulang menambah jumlah.
•	Pencarian nama atau SKU menampilkan hasil ≤ 1 detik beserta harga dan stok.
•	Barcode tidak dikenal memunculkan pesan jelas tanpa menghapus keranjang.
•	Jumlah melebihi stok tersedia ditolak.
•	Transaksi dapat ditahan dan dilanjutkan kembali; keranjang yang ditahan tidak mengurangi stok.
US-04. Sebagai kasir, saya ingin total dan kembalian dihitung otomatis agar pembayaran selalu sesuai.
Urutan hitung yang wajib diikuti:
1.	Harga setelah diskon = harga jual − diskon per unit. Diskon persen dibulatkan ke rupiah terdekat (0,5 ke atas).
2.	Total baris = harga setelah diskon × jumlah.
3.	Total bayar = jumlah semua total baris. Tidak ada pajak dan tidak ada pembulatan tunai.
4.	Kembalian = uang diterima − total bayar.
Contoh uji (produk pertama diberi diskon 10% oleh admin):
Komponen	Nilai
2 × (Rp15.000 − diskon Rp1.500)	Rp27.000
1 × Rp12.500	Rp12.500
Total bayar	Rp39.500
Uang diterima	Rp50.000
Kembalian	Rp10.500
•	Nilai uang disimpan sebagai bilangan bulat atau desimal presisi tetap, tidak memakai floating point.
•	Server menghitung ulang dan menjadi acuan akhir.
•	Tombol bayar tunai nonaktif bila uang kurang.
•	Kasir tidak dapat menambah atau mengubah diskon.
US-05. Sebagai kasir, saya ingin menyelesaikan pembayaran dan mencetak struk agar pelanggan mendapat bukti transaksi.
•	Transaksi, pembayaran, dan pengurangan stok tersimpan dalam satu proses atomik: semua berhasil atau semua batal.
•	Klik ganda atau pengiriman ulang tidak membuat transaksi ganda.
•	Struk memuat nomor unik, waktu, kasir, item, diskon per item, total, metode bayar, dan kembalian.
•	Struk dapat dicetak ulang dengan tanda salinan; kegagalan printer tidak membatalkan transaksi.
US-06. Sebagai manajer, saya ingin menyetujui void dan refund agar koreksi transaksi terkendali.
•	Alasan wajib diisi dan persetujuan manajer diperlukan.
•	Transaksi asli tidak dihapus; koreksi dicatat sebagai entri baru.
•	Stok kembali hanya untuk barang yang ditandai layak jual.
•	Jumlah refund tidak boleh melebihi jumlah yang dibeli.
US-16 (P2, opsional). Sebagai kasir, saya ingin tetap mencatat penjualan tunai saat internet terputus agar antrean tidak berhenti.
•	Harga, diskon, dan stok terakhir tersimpan di perangkat; hanya pembayaran tunai yang diizinkan.
•	Transaksi offline diberi tanda dan disinkronkan otomatis tanpa duplikasi.
•	Konflik stok saat sinkronisasi ditandai untuk ditinjau manajer; transaksi tidak dihapus.
•	Shift tidak dapat ditutup sebelum semua transaksi tersinkron.
5.4 Shift Kasir (P0)
US-07. Sebagai kasir, saya ingin membuka dan menutup shift agar uang kas dapat dicocokkan.
•	Transaksi hanya bisa dibuat pada shift terbuka dengan modal awal tercatat.
•	Kas seharusnya = modal awal + penjualan tunai − refund tunai + kas masuk − kas keluar.
•	Kasir memasukkan uang fisik sebelum sistem menampilkan angka seharusnya.
•	Selisih wajib diberi catatan; shift tertutup tidak dapat diubah.
5.5 Stok Realtime (P0)
US-08. Sebagai admin gudang, saya ingin melihat stok terkini beserta riwayatnya agar setiap perubahan bisa ditelusuri.
•	Penjualan, refund, penerimaan barang, dan penyesuaian membuat entri kartu stok (waktu, pengguna, jumlah, saldo, referensi).
•	Perubahan tampil di semua sesi aktif ≤ 2 detik tanpa muat ulang halaman.
•	Dua kasir yang menjual unit terakhir secara bersamaan: hanya satu transaksi berhasil.
•	Stok tidak dapat diubah langsung tanpa entri kartu stok.
US-09. Sebagai admin gudang, saya ingin mendapat peringatan stok menipis agar bisa memesan tepat waktu.
•	Produk dengan stok ≤ stok minimum muncul di daftar peringatan.
•	Draf PO dapat dibuat langsung dari daftar tersebut.
US-10. Sebagai admin gudang, saya ingin melakukan stock opname agar data sistem sama dengan fisik.
•	Sistem menampilkan selisih antara hitungan fisik dan saldo sistem pada saat produk dihitung.
•	Penjualan setelah produk dihitung tetap diperhitungkan.
•	Penyesuaian berlaku setelah disetujui manajer, lengkap dengan alasan.
5.6 Supplier & Pembelian (P1)
US-11. Sebagai admin pembelian, saya ingin membuat dan mengirim PO agar pesanan terdokumentasi.
•	PO memuat supplier, item, jumlah, harga beli, dan tanggal kirim yang diharapkan.
•	Status: Draf, Disetujui, Terkirim, Diterima Sebagian, Selesai, Dibatalkan.
•	PO dikirim sebagai PDF via email, atau pesan WhatsApp berisi ringkasan dan tautan dokumen yang dilindungi token dan berbatas waktu.
•	Untuk WhatsApp, pengguna menandai “Terkirim” secara manual.
US-12. Sebagai admin pembelian, saya ingin mencatat komunikasi per supplier dan PO agar tim tahu perkembangan terakhir.
•	Catatan berisi waktu, pencatat, kanal, isi, dan lampiran (PDF atau gambar, maksimal 5 MB).
•	Balasan supplier pada Fase 1 dicatat manual.
US-13. Sebagai admin gudang, saya ingin menerima barang berdasarkan PO agar stok bertambah sesuai barang datang.
•	Mendukung penerimaan sebagian; stok bertambah hanya sebesar jumlah diterima.
•	Penerimaan melebihi PO memerlukan persetujuan manajer.
•	Selisih harga beli atau barang rusak dapat dicatat.
5.7 Laporan & Dashboard (P1)
US-14. Sebagai owner, saya ingin melihat ringkasan penjualan, stok, dan kas agar dapat mengambil keputusan.
•	Filter berdasarkan tanggal, kasir, kategori, dan metode bayar.
•	Menampilkan omzet, jumlah transaksi, produk terlaris, stok menipis, dan selisih kas.
•	Angka laporan sama dengan jumlah transaksi sumbernya, termasuk void dan refund.
•	Dapat diekspor ke CSV.
6. Alur Pengguna Utama
A. Transaksi penjualan
1.	Kasir login dan membuka shift dengan modal awal.
2.	Kasir memindai atau mencari produk; sistem memvalidasi stok.
3.	Sistem menerapkan diskon per item yang aktif secara otomatis.
4.	Kasir memilih metode bayar. Tunai: masukkan uang diterima. QRIS atau kartu: verifikasi pembayaran masuk, lalu konfirmasi dan isi nomor referensi.
5.	Server menghitung ulang, menyimpan transaksi, dan mengurangi stok.
6.	Struk dicetak dan layar siap untuk transaksi berikutnya.
Jalur gagal: bila stok tidak cukup, item ditandai untuk dikoreksi. Bila koneksi terputus, keranjang tetap tersimpan dan sistem mengecek status transaksi sebelum mengirim ulang.
B. Restock dari supplier
1.	Sistem menampilkan peringatan stok menipis.
2.	Admin membuat draf PO dan memilih supplier.
3.	Manajer menyetujui PO.
4.	Admin mengirim PO dan mencatat balasan supplier.
5.	Barang datang; admin mencocokkan dengan PO dan mencatat jumlah diterima.
6.	Stok bertambah dan status PO diperbarui.
C. Tutup shift
1.	Kasir menyelesaikan atau membatalkan transaksi yang ditahan.
2.	Kasir menghitung dan memasukkan uang fisik.
3.	Sistem menampilkan selisih; kasir mengisi catatan bila perlu.
4.	Shift dikunci dan laporannya tersedia bagi manajer.
Panduan untuk desainer
•	Layar utama: Login, Dashboard, Kasir, Pembayaran, Produk, Stok, Supplier & PO, Laporan, Pengaturan.
•	Layar kasir dapat dioperasikan penuh dengan keyboard dan scanner.
•	Total dan kembalian menjadi elemen paling menonjol.
•	Sediakan status kosong, memuat, gagal, dan koneksi terputus.
•	Status tidak dibedakan dengan warna saja.
7. Kebutuhan Non-Fungsional
Aspek	Kebutuhan
Performa	Tambah item ≤ 500 ms; simpan transaksi ≤ 2 detik (P95); halaman utama termuat ≤ 3 detik
Kapasitas awal	20 pengguna bersamaan, 10.000 SKU, 5.000 transaksi per hari
Skalabilitas	Struktur data menyertakan ID cabang sejak awal; API stateless; pagination pada daftar besar
Ketersediaan	≥ 99,5% per bulan
Backup	Backup harian dan log berkelanjutan; kehilangan data maksimal 15 menit, pemulihan maksimal 4 jam; uji restore berkala
Keamanan	HTTPS, password di-hash (Argon2 atau bcrypt), RBAC di server, sesi berakhir otomatis, perlindungan terhadap injeksi, XSS, dan CSRF
Audit	Log perubahan harga, diskon, stok, void, refund, dan hak akses; tidak dapat diubah pengguna
Privasi	Data kartu tidak disimpan; data pribadi mengikuti UU Pelindungan Data Pribadi
Browser	Dua versi terbaru Chrome dan Edge (utama); Safari dan Firefox (dasar)
Perangkat	Desktop dan laptop minimal 1366×768; tablet minimal 768 px; ponsel hanya untuk melihat laporan
Periferal	Barcode scanner mode keyboard; printer thermal 58/80 mm melalui dialog cetak browser
Arsitektur yang disarankan: frontend web, REST API, database relasional (misalnya PostgreSQL), dan WebSocket atau Server-Sent Events untuk pembaruan stok.
8. Asumsi, Ketergantungan, & Risiko
Asumsi
•	Fase 1 untuk satu toko, mata uang Rupiah, antarmuka bahasa Indonesia.
•	Toko memiliki internet yang cukup stabil.
•	Penjualan tidak diizinkan bila stok sistem kosong.
•	Toko tidak dikenai PPN dan tidak memakai pembulatan tunai.
•	Tidak ada produk timbang, varian, atau kedaluwarsa pada Fase 1.
Ketergantungan
•	Data awal produk, stok fisik, dan supplier yang bersih.
•	Perangkat scanner dan printer yang kompatibel.
•	Layanan hosting dan email.
Risiko & mitigasi
Risiko	Dampak	Mitigasi
Internet terputus	Penjualan berhenti	Koneksi cadangan, prosedur catat manual, mode offline dasar (P2)
Data awal tidak akurat	Stok salah sejak hari pertama	Opname penuh sebelum go-live dan validasi impor
Transaksi bersamaan atau ganda	Stok dan omzet salah	Transaksi database, penguncian baris, idempotency key
Admin salah memasukkan diskon	Total tidak sesuai	Pratinjau harga akhir sebelum disimpan, batas maksimal sebesar harga jual, riwayat perubahan
Pembayaran manual palsu	Kerugian kas	Wajib cek mutasi atau EDC dan isi referensi; rekonsiliasi harian
Printer tidak cocok	Antrean tertunda	Uji perangkat sebelum pengembangan modul struk
Staf sulit beradaptasi	Adopsi rendah	Pelatihan, uji coba paralel 2 minggu, UI kasir sederhana
Keputusan yang sudah dikonfirmasi
1.	Toko tidak dikenai PPN.
2.	Pembulatan tunai tidak dipakai.
3.	Mode offline tidak wajib di MVP, tetapi lebih baik jika ada (P2).
4.	Tidak ada produk timbang, varian, atau kedaluwarsa yang wajib didukung sejak awal.
5.	Tidak ada batas diskon; diskon diinput manual per item oleh admin lewat aplikasi.
Rencana rilis usulan
1.	Tahap 1: autentikasi, produk, stok.
2.	Tahap 2: kasir, pembayaran, shift.
3.	Tahap 3: supplier, PO, laporan.
4.	Tahap 4: uji penerimaan, migrasi data, uji coba paralel, go-live.
Jadwal ditetapkan setelah estimasi tim developer.
