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

## v1.1 — Görüntü kalitesi

Gerçek iPhone'da bildirilen "yüklenen görsel bulanıklaşıyor" sorununun nedenleri ve çözümleri:

| Neden | Çözüm |
|---|---|
| Önizleme canvas'ı sabit 540×960 idi; iPhone 15'in 3× ekranında büyütülerek gösteriliyordu | Önizleme kalitesi ayrı bir ayar oldu: Hızlı (360×640), Standart (ekran netliği), Tam (1080×1920). Dışa aktarma her zaman seçilen çözünürlükte yapılır |
| ChatGPT portre görselleri 1024×1536'dır; 1080×1920'yi doldurmak için ×1,25 büyütme gerekir, Ken Burns yakınlaşması bunu ×1,48'e çıkarıyordu | "Netlik koruması": kaynak yetmediğinde yakınlaşma, görüntüyü büyütmeyecek seviyeye düşürülür (hafif hareket kalır). Sahne kartında gerçek büyütme oranı gösterilir |
| Büyük görseller her karede tek adımda küçültülüyordu (kırçıl/titreme, yüksek işlemci yükü) | Görsel bir kez, adım adım yarılayarak ve `imageSmoothingQuality = 'high'` ile gereken boyuta hazırlanır. Kaynak zaten küçükse dokunulmaz |
| 1080p için 8 Mbps hedefleniyordu | 1080p: 12/14/16 Mbps (varsayılan 14), 720p: 6/8/10 Mbps. 30 FPS (24 isteğe bağlı) |

Depolama: Yüklenen dosya hiçbir yeniden kodlama veya JPEG sıkıştırması olmadan, orijinal baytlarıyla IndexedDB'de saklanır.
Otomatik test bunu SHA-256 ile doğrular. Not: iOS fotoğraf arşivinden seçimde HEIC fotoğrafları Safari JPEG'e dönüştürebilir.
Bu tarayıcıya gelmeden önce olur. Uygulama, tarayıcıya gerçekten ulaşan çözünürlüğü ve dosya boyutunu sahne kartında gösterir.
PNG görseller (ChatGPT) değişmeden gelir.

Bit hızı notu: `videoBitsPerSecond` kodlayıcıya bir hedeftir. Otomatik testte (Chromium, yazılımsal VP9) 14 Mbps hedefle,
ağırlıkla durağan sahnelerde ortalama ~7 Mbps ölçüldü. iPhone'un donanım H.264 kodlayıcısının gerçek değeri cihazda
ölçülmelidir; uygulama dışa aktarmadan sonra gerçek ortalama bit hızını ve dosyadan okunan çözünürlüğü gösterir.

Bellek (iPhone Safari): Dışa aktarmadan önce önizleme oynatıcısı tamamen kapatılır, böylece medyanın iki kopyası aynı anda bellekte tutulmaz.
Hazırlanan görseller ve canvas'lar iş bitince sıfır boyuta indirilerek hemen serbest bırakılır.
Kare çizimi hedef FPS ile sınırlıdır (60 Hz ekranda 30 FPS). Örnek projede tahmini görüntü belleği 1080p'de ~40 MB'tır.
Dışa aktarma ekranı bu tahmini gösterir ve 350 MB üstünde 720p önerir.
Bilinen sınır: 48 MP gibi çok büyük fotoğrafların ilk çözülmesi tek seferlik yüksek bellek (~190 MB) kullanır.

## v1.2 — Cihaz üzerinde netleştirme filtresi

Seçenekler: Kapalı, **Hafif (varsayılan)**, Orta, Yüksek. Yalnızca görsellere uygulanır; videolara uygulanmaz,
çünkü her karede yapmak iPhone'da gerçek zamanlı kaydı bozacak kadar ağırdır.

İşlem hattı (`js/imageproc.js`, ücretsiz ve tamamen cihazda):

1. **Yeniden örnekleme:** Görsel, çıkış için gereken boyuta (kapak ölçeği × kamera hareketi payı, en fazla ×2 ve 4,5 MP)
   **Lanczos-3** ile bir kez getirilir. Büyütmede halka (ringing) bozulmasını önlemek için her değer en yakın iki kaynak
   pikselin aralığına sıkıştırılır. Çok büyük kaynaklar önce tarayıcıda yarılanır (bellek için).
2. **Netleştirme:** Yalnızca parlaklık kanalında unsharp mask uygulanır, böylece renk saçaklanması olmaz.
   Yumuşak eşik, ±1,5 düzeyin altındaki gren ve sıkıştırma gürültüsünü güçlendirmez.
   Hale sınırlayıcı sonucu 3×3 komşuluğun aralığından en fazla 3 / 6 / 10 düzey taşırır; bu, beyaz/siyah haleleri
   ve aşırı keskinleştirmeyi engeller.
3. **Performans:** İşlem bir **Web Worker**'da, görsel başına yalnızca bir kez yapılır; her karede tekrarlanmaz.
   Sonuç önbelleğe alınır (en fazla 160 MB, dışa aktarmadan önce ve sonra boşaltılır). Görseller sırayla işlenir.
   Ölçüm (Chromium, 941×1672 kaynak): önizleme için ~0,16 sn, 1080p için ~0,32 sn. İşlem sırasında arayüz 60 FPS'te kaldı
   (en uzun kare aralığı 17 ms). Worker çalışmazsa aynı işlem ana iş parçacığında yapılır.

Orijinal dosya hiçbir zaman değiştirilmez; otomatik test, netleştirme sonrasında saklanan dosyanın SHA-256 değerinin
aynı kaldığını doğrular. Netleştirme ayrıntı eklemez, yalnızca var olan kenarları belirginleştirir.
