# Mülk Defteri 0.11.0 · Ön sürüm

## Geçiş

1. Önce eski sürümde JSON yedeği alıp bekleyen belgelerin eşitlendiğini kontrol edin. Tarayıcı verilerini silmeyin.
2. ZIP içeriğini aynı HTTPS sitesinde kök dizin yapısını koruyarak birlikte yayınlayın. index.html dosyasına çift tıklayarak çalıştırmayın. Eski sürümü kullanan diğer cihazları kapatın ve aynı bulut dosyasına eski sürümden yazmayın. Eski sürüm kredi verilerini koruyamaz.
3. Ayarlar ekranında 0.11.0 görünmeli. Mevcut veriler varsa ilk açılışta otomatik yerel JSON kopyası alınır. Ayarlar'dan indirebilirsiniz. Belgelerin kendisi bu kopyada bulunmaz. Veritabanı v3 olduğundan eski sürüme doğrudan dönmek yerine eski JSON yedeğini ayrı profilde kullanın.
4. Köprü adresini Ayarlar'da tekrar doğrulayın. Yalnız kendi kira-defteri-kopru…workers.dev kök adresinizi onaylayın. Worker, Authorization başlığını ve CORS ön kontrolünü desteklemelidir. Erişim anahtarı artık API adresine eklenmez. Güvenli depolama açık oturumdaki zararlı sayfa koduna karşı tam koruma sağlamaz. Ayrı hesaplar için ayrı tarayıcı profilleri kullanın.

## Kayıtlar → Ev → Mortgage

- Banka taksiti boşsa formül önerisi kullanılır. Banka tutarı girilirse karşılaştırma korunur. Hesaplamada noktalı binlik ayırıcı kullanmayın.
- Aylık modelde ilk taksit kredi başlangıcından 12 ay sonraysa 11 ek erteleme ayı ve bir normal faiz dönemi vardır. İlk taksit tarihini, ek ayı, erteleme türünü ve ödeme adedini bankanın planıyla karşılaştırın. Ay kesri hesaplanmaz. Sözleşmedeki gerçek erteleme sonu borcunu özel bakiye olarak girebilirsiniz.
- Yıllık oranlı günlük modelde gün sayısı / 365 kullanılır. Ödeme aralığı ile aylık faiz kesim günü ayrıdır. Hesaplama başlangıcı dahil, bitiş günü hariçtir. Offset ve değişen faizleri geçerlilik tarihleriyle girin. Kesim tarihi için gerçek banka faizini ilgili ödemeleri onaylamadan önce işleyin. Farklı bir tarihe girilen faiz kesintisi yeni bir dönem kapatır. Taksit dağılımı önce kesilmiş faizi karşılar. Hesabın faiz kesintisiyle taksit içindeki faiz payı ayrı kavramlardır.
- Ödeme geçmişiniz eksikse gider takibini istediğiniz tarihten başlatın. Öncesi taksitler projeksiyonda ödenmiş kabul edilir, gelir gider kayıtlarına eklenmez. Eski kredi tekrarını önceki ayda bitirin. Mevcut manuel giderlerin üzerine aynı dönem için ikinci ödeme girmeyin.
- Gider ve mortgage aynı kayda bağlıdır. Ödeme planında vade tarihine dokunup doğrulayın. Tekrar beklemeye almak için onayı kaldırın. İlk onaydan sonra temel koşullar kilitlenir. Gelecek tarihli oran, offset ve taksit değişiklikleri Faiz ve offset ekranından girilir. Borç projeksiyonu açık taksitlerin vadesinde ödeneceğini varsayar. Ek ödeme ve redraw olayları yalnız planı etkiler.
- Gecikme varsayılanı üç gündür. Ön uyarı ve tekrar isteğe bağlıdır. Uygulama içi liste ve yapılandırılmış Google hatırlatma servisi aynı veriyi kullanır. E-posta listesi 60 gün ileri gönderilir. Ödemeyi onayladıktan sonra eşitlemenin başarılı olduğunu kontrol edin. Çevrimdışı yapılan işlem sunucuya ulaşıncaya kadar eski e-posta planı geçerlidir. Bu pakette harici servis ve mobil push sunucusu bulunmaz.
- Vergi görünümü varsayılan olarak kredi faizini gösterir. Anapara, toplam ve ayrıntılı seçenekler de vardır. Eski ayrıştırılmamış taksitler toplam ve ayrıntılı görünümde yer alır. Raporlar otomatik vergi indirimi kararı vermez.
- Çakışmalar son başarılı yükleme baz alınarak saptanır. Farklar yerelde indirilebilir. Birleştirme hâlâ güncelleme zamanı önceliklidir. Eşzamanlı yazma garantisi yoktur.

## Kontroller

Mobil ve masaüstü Chrome'da örnek veriyle test edildi. Gerçek iPhone, Gmail, pCloud ve Worker üzerinde üretim testi yapılmadı. Bu ön sürüme tüm varlık sınıfları, geçmişe dönük kullanım değişimi, kısmi tahsilat, depozito hareket defteri, genel dönem kilidi ve biyometrik kilit dahil değildir.
