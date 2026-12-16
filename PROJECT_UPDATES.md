# PROJECT_UPDATES.md — Proje güncellemeleri

Kararlar, tamamlanan geliştirmeler, teknik sorunlar ve çözümleri tarih sırasına göre (eskiden yeniye) eklenir.
Doğrulanmayan bilgi "doğrulanmadı" diye işaretlenir. Kaynak: depo geçmişi, kullanıcı beyanı veya ölçüm.

## 2026-12-15 — Uygulama sürümleri (kaynak: git geçmişi)
- v1.0 (`be029c0`): iPhone Safari için ilk çalışan sürüm.
- v1.1 (`8294169`): görsel kalitesi, 1080p/720p dışa aktarma, ayrı önizleme kalitesi.
- v1.2 (`da8428d`): cihaz üzerinde netleştirme filtresi.
- Durum: `npm test` 23 test geçti (2026-12-16 ölçümü). Uçtan uca testler bu görevde çalıştırılmadı.
- Açık nokta: iPhone'da MP4 dışa aktarma sonucu gerçek cihazda doğrulanmadı (README'ye göre).

## 2026-12-16 — Kalıcı çalışma düzeni kararları (kaynak: kullanıcı talimatı)
- Kanallar: Atlas Digital Studio ve Predict Lab günde 1 özgün video. Üçüncü kanalın bağımsız sistemine müdahale yok ve videoları hedefe sayılmaz.
- Maliyet: ek abonelik, ücretli API ve kredi yok; kredi tüketen işlem ve YouTube yayını onay ister.
- GitHub: ayrı dal, test, PR ile inceleme; ana dala onaysız birleştirme yok.
- Depoya kişisel/gizli bilgi yazılmaz.
- Eklendi: `CLAUDE.md`, `VIDEO_HISTORY.md`, `PROJECT_UPDATES.md` (uygulama koduna dokunulmadı).
- Video üretimi henüz başlatılmadı.
