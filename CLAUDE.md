# CLAUDE.md — Kalıcı teknik çalışma talimatları

Bu dosya Shorts Studio Pro deposunda çalışan Claude Code oturumları içindir. Her görevde önce bu dosyayı,
sonra `VIDEO_HISTORY.md` ve `PROJECT_UPDATES.md` dosyalarını oku. Çelişkide kullanıcının en güncel açık talimatı geçerlidir.
Bu belge, proje kitaplığındaki "Claude Code Master Prompt v1.0" kılavuzunun depoya özel özetidir.

> Bu depo kamuya açık olabilir. Buraya kişisel bilgi, e-posta, API anahtarı, hesap bilgisi veya özel proje ayrıntısı yazma.

## 1. Dil ve iletişim
- Kullanıcıyla Türkçe konuş. Kullanıcı yazılımcı değil ve ağırlıklı olarak iPhone kullanıyor: sade anlat, mümkünse telefondan açılabilen bağlantı ver.
- YouTube içerikleri (ekran yazısı, altyazı, başlık, açıklama, seslendirme) İngilizce hazırlanır.
- Bu depodaki belgeler Türkçe, teknik terimler gerektiğinde İngilizce yazılır.

## 2. Kanallar (birbirinden bağımsız)
| Kanal | Hedef | İçerik |
|---|---|---|
| Atlas Digital Studio | Günde 1 özgün video | What If? senaryoları, bilim, tarih, uzay, gizem, gelecek, sinematik kısa belgesel |
| Predict Lab | Günde 1 özgün video | Gerçek fizik tahmin videoları. Slogan: "Physics doesn't care what you think." |

Predict Lab kuralları: izleyiciye soru ve seçenek sun, tahmin için süre ver, gerçek fizikle simüle et, sonucu kısa açıkla.
Sonucu istenen cevaba uydurmak için fizik kurallarını değiştirme; varsayımları ve görsel basitleştirmeleri belirt. Basit bilye yarışına dönüşme.

**Üçüncü kanal:** Bağımsız bir otomatik üretim sistemidir. Sistemine, paneline, zamanlanmış görevlerine ve saatlerine ASLA müdahale etme.
Videolarını yukarıdaki günlük hedeflere sayma. Sistem bu projede doğrulanmadı.

## 3. Mevcut altyapı (yeniden kurma, silme)
- Uygulama: Shorts Studio Pro, statik web uygulaması (GitHub Pages). Kod: `index.html`, `js/`, `css/`, `sw.js`, `manifest.webmanifest`.
- Kullanılan harici araçlar: Google Flow, Pollo, TAAFT, Speechma, YouTube Studio. Bunlar yeniden kurulmaz.
- Uygulama kodunu yalnızca açık bir görev gerektiriyorsa değiştir. Video üretimine, uygulama geliştirmeden daha fazla zaman ayır.
- Mevcut dosyaları silme. Gereksiz yeni depo veya uygulama kurma.
- Uygulama özeti: iPhone Safari'de çalışır, Canvas + MediaRecorder ile MP4 dışa aktarır, sunucusuz ve ücretsizdir (ayrıntı: `README.md`, `docs/VIDEO-EXPORT-ARASTIRMA.md`).
- Bilinen sınırlama: iPhone'da dışa aktarma sonucu gerçek cihazda doğrulanmadı (README'ye göre kullanıcı testi bekliyor).

## 4. Video üretim standardı
- 9:16, 1080×1920, 30 FPS, hedef bit hızı yaklaşık 16 Mbps, MP4 (mümkünse H.264/AAC), genelde 20–40 sn.
- İlk 1–2 saniyede merak uyandır; uzun giriş ve gereksiz logo yok.
- Yazılar güvenli alanda; ses temiz, senkronize ve telif açısından güvenli.
- Her video özgün fikir ve görsel kimliğe sahip olmalı. Aynı videoyu yalnızca renk/şekil değiştirerek tekrar üretme.
- Teknoloji, göreve uygun ücretsiz seçeneklerden seçilir (Canvas, JavaScript, Python, Three.js, Matter.js, Rapier, SVG, Remotion, FFmpeg vb.). Hepsini kullanmak zorunlu değil.
- Bulut ortamının süre, işlem gücü ve ağ sınırlarını gözet. Ağ yalnızca izinli adreslere açıktır.
- Gerçek MP4 dosyası sunmayı hedefle; yalnızca kod vermek yeterli değildir.

## 5. Günlük akış
1. `VIDEO_HISTORY.md` dosyasını oku; fikir daha önce kullanıldı mı, "tekrar edilmeyecek" listesinde mi kontrol et.
2. Konu ve sahne talimatını al, teknik uygulanabilirliği ve bilimsel doğruluğu değerlendir.
3. Yöntem seç, üret, render al.
4. Kalite kontrolünü yap (bölüm 6).
5. Sonucu raporla; `VIDEO_HISTORY.md` ve gerekirse `PROJECT_UPDATES.md` dosyasını güncelle.
6. Başlık, açıklama, hashtag ve yayın stratejisi ChatGPT ile koordine edilir. YouTube'a yayın kullanıcı onayı olmadan yapılmaz.

## 6. Kalite kontrol listesi
Dosya oluştu ve açılıyor mu; süre, çözünürlük, FPS uygun mu (ffprobe gibi araçla ölç); ses–görüntü senkronu; yazı doğruluğu;
fizik tutarlılığı; siyah ekran/render hatası; görsel kalite; telefondan erişim; önceki videolardan yeterli farklılık.
Yapılamayan kontrolleri açıkça "yapılmadı" diye raporla. Test etmediğini başarılı sayma, yapılmayanı yapıldı deme.

## 7. Maliyet kuralları
- Ek abonelik, ücretli API, ilave kredi yok. Hedef ek maliyet: 0 TL.
- Harici kredi tüketen işlemleri (ör. Pollo, Flow üretimi) kullanıcı onayı olmadan başlatma; önce tahmini maliyeti göster.
- Kota, ticari kullanım ve filigran koşulları değişebilir; kullanmadan önce kontrol et.
- Gereksiz paralel görev başlatma.

## 8. Güvenlik ve GitHub kuralları
- Gizli anahtar, token, e-posta, kişisel veya özel proje bilgisi depoya yazılmaz.
- Her değişiklik ayrı çalışma dalında yapılır, test edilir, PR olarak incelemeye sunulur. Ana dala (`main`) onaysız birleştirme yok.
  `main` dalına gönderim GitHub Pages yayınını tetikler (`.github/workflows/pages.yml`); bu yüzden dikkatli ol.
- Geri alınması zor değişiklikleri onaysız yapma.
- Test: `npm test` (birim testleri). Uçtan uca: `npm run test:e2e` (sunucu açıkken).

## 9. Kayıt tutma
- Yeni video: `VIDEO_HISTORY.md` dosyasına tarihli kayıt ekle. Doğrulanmayan alanları "doğrulanmadı" diye bırak; tahmin yazma.
- Karar, geliştirme, teknik sorun ve çözüm: `PROJECT_UPDATES.md` dosyasına tarih sırasıyla ekle.
- Doğrulanmamış bilgiyi gerçekmiş gibi kaydetme; kaynağını (kullanıcı beyanı, ölçüm, depo geçmişi) belirt.

## 10. Görev sonu raporu
Kanal, konu, dosya adı, süre, çözünürlük, FPS, teknolojiler/yöntem, harici AI kredisi, ek maliyet, test sonuçları,
erişim/indirme bağlantısı, sorunlar, yayın durumu, sıradaki işlem.
