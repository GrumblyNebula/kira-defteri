# Mülk Defteri

**Güncel sürüm: 0.11.1** — [Güncelleme, mortgage ve vergi kılavuzu](SURUM-0.11.1.md).

Kişisel mülk gelir/gider takibi (PWA; eski adı Kira Defteri): iPhone ve Windows'ta tarayıcıdan çalışır.

- Gelir/gider kayıtları, tekrarlayan kalemler (kira, HOA, kredi), ortak gider bölüştürme
- İşlem günü kuru ile AUD karşılığı
- Takvim yılı ve AU mali yılı (Temmuz–Haziran) görünümü
- Excel export (aylık sayfalar + YILLIK + ÖZET), belgeler için Ek numaralandırma

**Bu repoda kişisel veri yoktur.** Kayıtlar cihazda (IndexedDB) ve kullanıcının kendi pCloud klasöründe tutulur.

Designed by Ersin PEKDOGAN

## Sürüm 0.10.0

- **Dinamik kayıtlar:** Tarihi gelecekte olan kayıt onay bekler (kutuyla onaylanır; tarih = işaretlenen gün). Onaylanmazsa gelirde 3 gün sonra, giderde o gün hatırlatma gelir. Onay bekleyenler toplamlara, Excel aylık sayfalarına ve vergiye girmez; TAHMİN sayfasında görünür.
- **Kurlar kendiliğinden:** Gelecek tarihe ≈ tahmini kur, tarih gelince gerçek kur. Tarih değişince kur yeniden alınır. Elle girilen kura dokunulmaz. Özet'te eksik kurlar listelenir, "Kurları tamamla" düğmesi.
- **Tekrarlayan değişince:** "Hangi aydan itibaren?" sorusu; o aydan sonraki kayıtlar güncellenir.
- **Özet:** Yaklaşan kiralar / son yatanlar, Gerçek–Projeksiyon anahtarı, ülke ve mülk filtresi, Gelir/Gider/Net detayı, "Mülkler" listesi türe göre sıralı.
- **Kayıtlar:** Klasör yapısı; mülke dokununca sayfası açılır, ‹ Geri veya soldan kaydırma. Ülke rengi sadece mülk sayfasında.
- **Dönem seçici:** Kaydırmalı yıl çarkı (takvim yılı / AU mali yılı).
- **Veri girişi:** Bugün/Dün/Vade günü, açıklama önerileri, son kayıttan kopyala, tutarda toplama (1250+340), kur "Ayrıntılar" altında.
- **Ekran:** Varsayılan tema Cam · cihaz ayarı; yana taşma ve iPhone yakınlaştırması giderildi (TR/EN, 320–1280 px test edildi).

## Sürüm 0.9.0

- **Planlı kayıtlar:** Tekrarlayan kalemler gelecek aylarda da görünür (soluk, "planlı"). Kutuyu işaretleyince kayıt işaretlenen günün tarihi ve kuruyla oluşur; o ayın e-posta hatırlatması düşer.
- **Kur tahmini:** Son 12 ayın ECB kurlarından aylık eğilim. Planlı kalemlerde ≈ AUD, Özet'te "Beklenen" bölümü. Kayda asla tahmini kur yazılmaz; vergi raporuna girmez.
- **Excel:** Ev dosyalarında TAHMİN sayfası, ÖZET'te "≈ beklenen net" ve "≈ yıl sonu net" sütunları (gri).
- **Belgeler:** Belge listesinde ⋯ menüsü: sil veya başka mülke taşı. pCloud'daki dosya eşitlemede silinir/taşınır; Crypto'ya taşınanlara dokunulmaz.
- **Sıralama:** Kayıtlar > Sırala ile kartları sürükle-bırak; sıra her yerde geçerli ve eşitlenir.
- **Ortak gider:** Ayrı "Ortak" kartı kalktı. ABD evine gider girerken "Diğer ABD evleriyle bölüştür"; eşit ya da elle pay.
- **Ülke renkleri:** Bayrak şeridi kalktı. Kartlar her zaman ülke renginde; mülk seçilince üst çubuk ve düğmeler o renge döner.

## Sürüm 0.8.0

- **Ad:** Mülk Defteri. GitHub adresi ve pCloud klasörü değişmedi; uygulama "Mülk Defteri" ve "Kira Defteri" klasör adlarının ikisini de tanır.
- **Mülk türü:** Kiralık / Kendi evimiz / Arsa. Vergi raporlarına yalnızca kiralık mülkler girer.
- **Kategoriler:** AU, US ve TR beyan satırlarıyla eşleşen kapsamlı liste. Vergi Excel'inde "Beyan satırı" sütunu ve KATEGORİLER sayfası (yol göstericidir, nihai karar muhasebecinin).
- **Hatırlatma menüsü:** Alt çubukta ayrı sekme. Bağımsız (kişisel olabilir) hatırlatmalar, "kaç gün önce" seçeneği (ör. 30, 7, 0).
- **Haftalık yedek:** Eşitleme sonrası haftada bir `_veri/yedekler` klasörüne uygulama verisi (JSON) ve güncel Excel'ler (ZIP). Son 8 hafta tutulur. Belgeler yedeğe girmez. Ayarlar > pCloud > Şimdi yedekle.
- **Ülke temaları:** Seçili mülkün ülkesine göre renkler ve üst çubukta ince bayrak şeridi (TR, US, AU).
- **İngilizce:** Ayarlar > Dil / Language. Ekranlar, Excel dosyaları, vergi raporları ve Google e-postaları İngilizce olur.

## Sürüm 0.7.0

- **Hatırlatmalar:** Özet ekranında yaklaşan hatırlatmalar. Kira vadeden 3 gün sonra (yatmadıysa), kredi ve diğer tekrarlayan giderler ödeme günü (ödenmediyse), DASK/sigorta/kontrat gibi elle eklenen hatırlatmalar kendi gününde (tek sefer, her ay veya her yıl).
- **Google e-postası:** Ayarlar > Google hatırlatmaları. Liste Apps Script web uygulamasına gönderilir, her sabah 09:00'da (Adelaide) e-posta gelir. Sadece kısa metin ve tarih gider, tutar gitmez. Apps Script kodu ayrı dağıtılır (Kod.gs).

## Sürüm 0.6.0

- Ülkeler tek tabloda: **US**, **TR**, **AU**. Eski kayıtlardaki "ABD" otomatik olarak US'ye çevrilir. Mülk formunda üç ülke ve AUD para birimi seçilebilir; kayıtlı evlerde para birimi kilitlidir.
- Yeni uygulama ikonu, ev kartlarında her cihazda aynı görünen çizgi ikonlar ve renkli ülke rozetleri (emoji bayraklar Windows'ta görünmüyordu).
- Güvenlik: pCloud giriş dönüşü yalnızca bu cihazda başlatılan girişlerde ve yalnızca pCloud sunucularıyla kabul edilir; köprü adresi https olmak zorunda.
- Vergi paketi pCloud'daki belgeleri köprü üzerinden indirir.
- Beklenmeyen hatalar ekranda gösterilir; tarihi bozuk kayıtlar uygulamayı çökertmez.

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
