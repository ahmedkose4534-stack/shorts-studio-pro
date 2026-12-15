# Tarayıcıda video birleştirme ve MP4 dışa aktarma — iPhone Safari değerlendirmesi

Hedef: iPhone 15 Safari'de bilgisayar ve ücretli hizmet kullanmadan, GitHub Pages'te çalışan
statik bir sayfada sahneleri birleştirip **MP4** üretmek.

## Özet karar

| Yöntem | iPhone Safari | GitHub Pages | Hız | Bu sürümde |
|---|---|---|---|---|
| **Canvas + `captureStream` + `MediaRecorder`** | Destekleniyor (MediaRecorder iOS 14.5'ten beri varsayılan açık; çıktı `video/mp4`, H.264/AAC) | Sorunsuz | Gerçek zamanlı (31 sn video ≈ 34 sn) | **Kullanılıyor** |
| **WebCodecs `VideoEncoder` + MP4 muxer** | `VideoEncoder` Safari 16.4+ ile var; `AudioEncoder` daha yeni sürümlerde geldi | Sorunsuz | Gerçek zamandan hızlı, kare doğruluğu yüksek | Yapılmadı (v2 adayı) |
| **FFmpeg.wasm** | Teknik olarak yüklenebilir, pratikte riskli | Çoklu iş parçacığı **çalışmaz** | Çok yavaş | Kullanılmıyor |

## 1) Canvas + MediaRecorder (seçilen yöntem)

Akış: her sahnenin görseli veya videosu bir `<canvas>`a çizilir. Ken Burns kamera hareketi,
ekran yazısı, altyazı ve geçişler de aynı canvasa çizilir. `canvas.captureStream(30)` görüntü izini,
Web Audio `MediaStreamDestination` ise seslendirme ve müzik karışımını verir. İkisi `MediaRecorder` ile
kaydedilir.

- **Artıları:** Ek kütüphane yok (0 KB), iOS'ta donanım H.264 kodlayıcıyı kullanır, ses dahil MP4 verir.
- **Eksileri:** Kayıt gerçek zamanlıdır. Ekran kilitlenirse veya Safari arka plana geçerse kayıt bozulur.
  Uygulama Screen Wake Lock ister ve kullanıcıyı uyarır. Kare hızı değişkendir; YouTube bunu sorunsuz kabul eder.
- **Doğrulama:** Otomatik testlerde (Chromium) 31,5 sn, 720×1280, ses ve görüntü izli bir dosya üretildi.
  Çıkarılan karelerde görsel ve video sahneleri doğru zamanlarda görünüyordu.
  Chromium bu kapta VP9/Opus kullanır. Safari ise H.264/AAC kullanır.
- **Doğrulanmayan:** Gerçek bir iPhone'da test **edilmedi**, çünkü geliştirme ortamında WebKit/iOS yok.
  Uygulamanın "Yedek" sekmesindeki yetenek tablosu cihazınızdaki gerçek durumu gösterir.

## 2) WebCodecs

`VideoEncoder` ile kareler gerçek zamandan hızlı ve kare doğruluğuyla kodlanabilir. Ancak:

- MP4 kabı için ayrı bir muxer gerekir (ör. MIT lisanslı `mp4-muxer` / `mediabunny`, ücretsiz).
- Ses için `AudioEncoder` (AAC) gerekir. Bu, Safari'ye VideoEncoder'dan çok daha sonra geldi.
  Eski iOS sürümlerinde yoktur; o durumda ses MediaRecorder'a düşülerek eklenmelidir.
- iOS'ta `<video>` kaynağından kare kare okuma (`requestVideoFrameCallback`/seek) yavaş ve sürüme bağlıdır.

Sonuç: Hız kazancı cazip, fakat iPhone'da gerçek cihaz testi olmadan "çalışıyor" demek mümkün değil.
Bu yüzden v1'de dışa aktarma yolu olarak eklenmedi; yalnızca yetenek tablosunda algılanıp gösteriliyor.

## 3) FFmpeg.wasm

- Çekirdek `.wasm` dosyası ~30 MB'tır ve her açılışta mobil veriyle indirilmesi gerekir.
- Çoklu iş parçacıklı sürüm `SharedArrayBuffer` ister. Bunun için sunucunun COOP/COEP başlıklarını
  göndermesi gerekir; **GitHub Pages özel başlık gönderemez**. Servis çalışanıyla yapılan geçici çözümler
  (coi-serviceworker) iOS'ta kırılgandır.
- Tek iş parçacıklı sürümle 1080×1920'de 30 sn libx264 kodlama dakikalar sürer.
  iPhone'da sekme bellek sınırına takılıp çökme riski yüksektir.

Sonuç: iPhone + GitHub Pages için uygun değil; kullanılmadı.

## Seslendirme notu

`speechSynthesis` (tarayıcı TTS) iPhone'da konuşabilir, fakat çıktısı Web Audio'ya yönlendirilemez,
dolayısıyla **videoya kaydedilemez**. Uygulamada TTS yalnızca dinleme amaçlıdır. Videoya eklemek için
anlatım mikrofonla kaydedilir (`getUserMedia` + `MediaRecorder`, ücretsiz) veya hazır bir ses dosyası yüklenir.
