# Kira Defteri

Kişisel kira gelir/gider takibi (PWA): iPhone ve Windows'ta tarayıcıdan çalışır.

- Gelir/gider kayıtları, tekrarlayan kalemler (kira, HOA, kredi), ortak gider bölüştürme
- İşlem günü kuru ile AUD karşılığı
- Takvim yılı ve AU mali yılı (Temmuz–Haziran) görünümü
- Excel export (aylık sayfalar + YILLIK + ÖZET), belgeler için Ek numaralandırma

**Bu repoda kişisel veri yoktur.** Kayıtlar cihazda (IndexedDB) ve kullanıcının kendi pCloud klasöründe tutulur.

Designed by Ersin PEKDOGAN

## Sürüm 0.5.0

- Telefon ve PC menüsünde **Özet**, **Kayıtlar**, **Vergi** ve **Ayarlar** bulunur.
- **Kayıtlar** ev kartlarını ve Ortak kartını gösterir. Ortak gelir ve gider aynı para birimindeki evlere bölünebilir. PC’de ev kartına belge bırakarak yükleme formunu açabilirsin.
- Üstteki **Eşitle** düğmesi kayıtları, bekleyen belgeleri ve arşiv Excel’lerini pCloud’a gönderir. Otomatik eşitleme kayıtlar ve belgeler için çalışır.

- **Kayıtlar → Belge ekle** ile evi, tarihi ve belge türünü seç. Dosya o evin yıl ve ay dizinine kaydedilir. Ortak gider faturaları ortak klasöre tek kopya yazılır.
- **Ayarlar → Eski Excel defterini içe aktar** eski aylık gelir-gider şablonunu okur. Ev ve takvim yılı seçilir, toplamlar onaydan önce gösterilir. Yalnızca ayı bilinen işlemler kesin gün doğrulaması bekler.
- **Vergi** menüsünde ülkeyi, dönemi ve ilgili evleri seç. Mükellef etiketi dosyaya yazılır. Vergi ödemeleri ayrı kaydedilir. Excel, kur kaynağı ve eksik kayıtları içerir. ZIP, erişilebilen işlem belgelerini de ekler.
- Avustralya raporu Temmuz–Haziran dönemini ve AUD dönüşümünü kullanır. Türkiye ve ABD raporları takvim yılına göre hazırlanır. Raporlar muhasebeciye çalışma dosyası sağlar. Malik payı, indirim uygunluğu, amortisman, mahsup tutarı ve nihai beyan insan tarafından doğrulanır.
- Gündüz, gece ve cam temaları **Ayarlar → Görünüm** bölümündedir. Cihaz ayarı seçeneği açık ve koyu görünümü otomatik değiştirir. Geniş ekranda menü soldadır.

## pCloud

Bağlantı dosyası çalışan v0.3.1 arşivinden alınmıştır. İki cihazda da güncel sürümü kullan. pCloud üzerinden aynı arşiv klasörüne erişmesi gereken her kişi kendi hesabıyla bağlanır. Dosya yükleyecek hesabın ilgili klasöre yazma izni gerekir. Özel arşiv klasörü ve HTTPS üzerinden sunulan uygulama kullanılır.

Mevcut Cloudflare köprüsü ayrı dağıtılır. Köprü bearer token aldığı için yalnızca kontrol ettiğiniz HTTPS adresiyle kullanın. Uygulamanın yerel verisi ve oturum bilgileri tarayıcı profiline bağlıdır. Paylaşılan bilgisayarlarda ayrı tarayıcı profili kullanın.
