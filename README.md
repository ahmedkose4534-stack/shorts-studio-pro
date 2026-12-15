# Shorts Studio Pro

iPhone Safari'de bilgisayara ihtiyaç duymadan çalışan, **ücretsiz** YouTube Shorts üretim stüdyosu.
Statik bir web uygulamasıdır ve GitHub Pages'te yayınlanır. Sunucu, ücretli API veya abonelik yoktur.
Bütün veriler cihazınızda saklanır: projeler `localStorage`'da, videolar, görseller ve sesler `IndexedDB`'de tutulur.

## Modüller ve durum

| # | Modül | Durum |
|---|---|---|
| 1 | İçerik planlama, 30 günlük yayın takvimi, iPhone Takvimine `.ics` aktarımı | ✅ |
| 2 | ChatGPT JSON senaryosu içe aktarma (```json blokları, akıllı tırnaklar, farklı anahtar adları tolere edilir) | ✅ |
| 3 | Google Flow için sahne bazlı video komutları | ✅ |
| 4 | Tek tuşla komut kopyalama (tek sahne / tümü) | ✅ |
| 5 | Video ve görsel yükleme (cihazda IndexedDB) | ✅ |
| 6 | Sahne sıralama (↑/↓) ve canvas önizleme oynatıcısı | ✅ |
| 7 | Görsellere ve videolara yakınlaştırma ve kaydırma (Ken Burns) | ✅ |
| 8 | Altyazı: videoya yakma ve SRT indirme/kopyalama | ✅ (zamanlama metin uzunluğuna göre tahmin edilir) |
| 9 | Seslendirme ve arka plan müziği | ⚠️ Kısmi: dosya yükleme, mikrofonla kayıt ve müzik çalışıyor. Tarayıcı TTS yalnızca dinleme amaçlı, videoya eklenemez |
| 10 | YouTube başlık, açıklama ve hashtag yönetimi (sınır kontrolleri, kopyalama) | ✅ (YouTube'a otomatik yükleme yok) |
| 11 | Günlük kredi takibi | ✅ (manuel giriş; Flow bakiyesi otomatik okunamaz) |
| 12 | JSON yedek alma ve geri yükleme (isteğe bağlı medya dahil) | ✅ |
| — | Tarayıcıda MP4 dışa aktarma (Canvas + MediaRecorder), 720p / 1080p, 30 FPS, 1080p için 12–16 Mbps hedef | ✅ Chromium'da test edildi; iPhone'da dışa aktarma sonucu kullanıcı testiyle doğrulanmalı |
| — | Görsel kalitesi: orijinal dosya saklama, çözünürlük/boyut gösterimi, netlik koruması, ayrı önizleme kalitesi (v1.1) | ✅ |
| — | Cihaz üzerinde netleştirme: Kapalı / Hafif (varsayılan) / Orta / Yüksek, Lanczos-3 yeniden örnekleme, Web Worker (v1.2) | ✅ |

Video dışa aktarma yöntemlerinin değerlendirmesi: [docs/VIDEO-EXPORT-ARASTIRMA.md](docs/VIDEO-EXPORT-ARASTIRMA.md)

## iPhone'da kullanım

1. Safari'de yayın adresini açın, ardından **Paylaş → Ana Ekrana Ekle** ile uygulama gibi kurun.
2. **Proje → ChatGPT talimatını kopyala** düğmesine dokunun ve talimatı ChatGPT'ye yapıştırın. Dönen JSON'u **İçe aktar** alanına yapıştırın.
3. Her sahnenin **Komutu kopyala** düğmesiyle Google Flow'da klibi üretin, ardından klibi sahneye yükleyin.
4. **Kurgu** sekmesinde kamera hareketlerini, altyazıyı, seslendirmeyi ve müziği ayarlayıp **Videoyu oluştur**a dokunun.
   Kayıt gerçek zamanlıdır; bu sırada ekranı kilitlemeyin.
5. **Paylaş / Fotoğraflara kaydet** ile videoyu kaydedin ve YouTube'a yükleyin. Başlık, açıklama ve hashtagleri **YouTube** sekmesinden kopyalayın.

Örnek proje: *What If Every Human Suddenly Disappeared?* (4 sahne, 31,5 sn, İngilizce, 9:16).
Uygulamada hazır gelir; JSON hali [samples/what-if-humans-disappeared.json](samples/what-if-humans-disappeared.json) dosyasındadır.

## GitHub Pages yayını

`.github/workflows/pages.yml`, `main` dalına her gönderimde birim testlerini çalıştırır ve siteyi yayınlar.
Bir kez açmak için: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

> Not: GitHub Free planında Pages yalnızca **herkese açık (public)** depolarda çalışır.
> Gizli bir depoda Pages için ücretli plan gerekir.

## Geliştirme ve test

```bash
npm start            # http://localhost:8080
npm test             # birim testleri (Node)
npm run test:e2e     # uçtan uca testler (sunucu açıkken, Playwright Chromium)
```

Bağımlılık ve derleme adımı yoktur; dosyalar olduğu gibi yayınlanır.
