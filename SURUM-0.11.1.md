# Mülk Defteri — 0.11.1

## Güncelleme

1. Mevcut uygulamada Ayarlar'dan JSON yedeği alın; pCloud eşitleme durumunu kontrol edin.
2. ZIP'i açın. İçindeki dosya ve klasörleri GitHub'daki mevcut yayın köküne yükleyin, aynı adlı dosyaların üzerine yazın. Eski dosyaları veya repoyu önce silmeyin. Bu paket kişisel veri içermez.
3. GitHub Pages dağıtımı tamamlanınca uygulamayı yenileyin ve Ayarlar'da 0.11.1 göründüğünü kontrol edin. Tüm cihazları aynı sürüme geçirin.
4. Mevcut cihaz verileri ve pCloud dosyaları olduğu gibi kalır; yeni alanlar geriye uyumludur. Yeni güvenlik nedeniyle gerektiğinde pCloud oturumunu yeniden açın.

## Mortgage

- Kayıtlar > ilgili mülk > Mortgage. Hesaplamalar yerel para birimindedir.
- Aylık, haftalık, 14 günlük ve özel periyot; aylık/yıllık faiz birimi; sabit/değişken faiz; ilk taksit tarihi, vade, ödemesiz dönem ve ödeme sayısı. İlk taksit kredi başlangıcıyla aynı gün olabilir.
- Adelaide için 14 gün ve **aylık taksitin yarısı** seçeneğini kullanın. Bankanın aylık veya 14 günlük taksidini doğrudan girebilirsiniz. Offset, sözleşme taksidini azaltmaz; tahmini faizi azaltır.
- Faiz, offset ve hareketler: yürürlük gününde faiz/taksit değişimi, isim bazında offset bakiyesi, gerçek faiz kesintisi (ilgili ayı seçin), ek anapara ödemesi, redraw, krediye eklenen ücret ve banka bakiye kontrolü. Bir ayın gerçek faiz kesintisi o ayın tahmini kesintisinin yerine geçer. Gerçek banka kesintisini ayrı bir nakit gider olarak ikinci defa girmeyin.
- Günlük faizli kredilerde 365 gün esas alınır. Hafta sonu ve SA iş günü seçenekleri vardır; özel günler elle eklenebilir. Bankanın tatil, işlem saati, yuvarlama ve faiz tahakkuku kuralları farklıysa bankanın gerçek kayıtlarını kullanın. SA olağan tam gün tatilleri hesaplanır.
- Geçmişi onayla: tarih aralığındaki ödenen taksitleri önizleyin. Benzer eski gider tespit edilirse onu kullanmaya çalışır; belirsiz eşleşmeler, kilitli ve tekrarlayan kayıtlar otomatik birleştirilmez. Gerçek banka belgeniz varsa faiz payını doğrulanmış olarak işaretleyin; yalnızca tahmini planı esas alıyorsanız işaretlemeyin. Onaylı ödeme veya mevcut gider eşleştirmesi iptal edilirse asıl kayıt korunur/geri yüklenir.
- Hatırlatma: önceki gün sayısı vade öncesi uyarısıdır; vade sonrası gün sayısı ilk gecikme uyarısını belirler, tekrar gün sayısı ise sonraki uyarıların aralığıdır (0 = tekrarlama yok). Örneğin vade 17'si ve 3 gün gecikme aralığı -> 20'sinde, hâlâ ödenmediyse uyarı. Mevcut Gmail hatırlatma entegrasyonuna bağlıdır.
- Simülasyonlar tahmindir ve geçmiş onaylanan işlemleri değiştirmez.
- Kapanmış/refinanse edilmiş krediyi arşivleyin ve yeni sözleşme için ayrı mortgage oluşturun.

## Vergi

- AU mali yılı (Temmuz-Haziran) veya takvim yılı. Onaylanan mortgage ödemesi nakit giderde tek bir kez görünür; anapara ve faiz ayrı raporlanır. Vergi hesabı için faiz odaklı görünüm ve yalnızca doğrulanmış faiz filtresi vardır.
- Hesaplanan payları ve belge ile doğrulanan faizleri ayırt edin. Mülkün kullanım amacı, mülkiyet oranı ve işlemin döviz kuru da hesaba katılır. Banka belgesi ve muhasebeci kontrolü olmadan tahmini tutarı nihai vergi beyanı olarak kullanmayın.
- Günlük faizli kredilerde taksit bazında dağıtım ile bankanın aylık tahakkuk tarihi farklı olabilir; AU kira vergisi için nihai faiz tutarını banka belgesine göre teyit edin.
- Dönem kilidi mevcut işlem/tarih ve kur kayıtlarını değişiklikten korur, fakat mülk ayarlarını donduran veya hukuki olarak değişmez bir vergi arşivi değildir. Nihai beyanı ayrıca Excel ve JSON olarak yedekleyin.

## Arayüz

- Ülke değişince arka plan artık bütünüyle değişmez. Açık/koyu sistem teması, ölçülü cam efekti ve isteğe bağlı ülke vurguları.
- Yıl seçicide büyük seçili yıl, merkez vurgusu, daha doğal kaydırma.
- Condo, apartman dairesi, townhouse için özgün ikonlar; mülk düzenleme ekranından tür/ikon seçin. Eski mülklerin türü otomatik değiştirilmedi.

## Doğrulama

- Eski ve yeni amortisman testleri, taksit/offset/gerçek kesinti ile borç mutabakatı, geçmiş ödeme eşleştirme, dönem kilidi, iki dil ve mobil/masaüstü tarayıcı testleri.
- Manisa örneği: 245.000 TL, aylık %0,74, 12 ay ödemesiz ve 120 taksit için model yaklaşık 3.348,51 TL sonucu verir. Banka taksiti 3.348,12 TL ise gerçek taksit alanını kullanın. Bankanın yuvarlama ve ilk dönem faiz yöntemi fark yaratabilir.
- Fiziksel iPhone Safari, canlı pCloud/Gmail ve gerçek banka hesaplarıyla uçtan uca test yapılmadı. Önce yedek alın ve kendi gerçek verinizle karşılaştırın.

