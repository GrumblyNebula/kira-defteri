/* Yardım (v0.46.0): Ayarlar › Yardım ve her ekranın başlığındaki "?". İkisi de aynı metni gösterir.
   Her konu: ne anlatır, nasıl hesaplanır, örnek. Örneklerdeki evler ve rakamlar uydurmadır.
   Yeni ekran eklersen TOPICS'e konu, VIEW'a satır ekle; düğme kendiliğinden gelir. */
'use strict';
const Help = (() => {
  const T = (id, name, what, how, eg) => ({ id, name, what, how, eg });
  const TOPICS = [
    T(
      'ozet',
      'Özet|Summary',
      'Seçtiğin dönemde bütün evlere giren ve çıkan para, bekleyen işler ve son yatan kiralar.|Money in and out of all homes for the chosen period, what is waiting, and recent rents.',
      'Her kayıt, paranın geçtiği günün kuruyla Avustralya dolarına çevrilip toplanır. Gerçek modunda sadece onaylı işlemler yer alır. Alış kalemleri hariçtir. Kira listeleri bugüne göre, notlar ve portföy değerleri tüm mülkler için gösterilir. Dönemi sağ üstten değiştirirsin.|Each entry is converted to Australian dollars at the rate of its own day. Actuals include confirmed entries only. Purchases are excluded. Rent lists are relative to today. Notes and portfolio values cover all properties. Change the period at the top right.',
      '12.000 A$ kira geldi, 4.500 A$ gider çıktı: elde 7.500 A$ kaldı.|A$12,000 rent came in and A$4,500 went out, so A$7,500 is left.',
    ),
    T(
      'cash',
      'Aylık nakit akışı|Monthly cash flow',
      'Her çift sütun bir ayı gösterir. Soldaki gelir, sağdaki gider. Aya dokun veya ok tuşlarıyla ilerle. Alttaki ok o ayın kayıtlarını açar.|Each pair is one month. Income is on the left and spending on the right. Tap or use the arrow keys. The button below opens that month’s entries.',
      'Net, gelirden gider çıkarılınca kalandır. Alış kalemleri ve kuru eksik tutarlar hariçtir. Gerçek görünümde onaylı işlemler, projeksiyonda ayrıca bekleyen ve planlanan işlemler bulunur. Çizgi olan ayda hesaplanabilir kayıt yoktur.|Net is income less expenses. Purchases and entries without a rate are excluded. Actuals use confirmed entries. Projections add pending and scheduled items. A dash means no usable entries.',
      'Mayısta 1.500 A$ gelir ve 1.900 A$ gider varsa net −400 A$ olur. Veri tablosunda bütün ayları karşılaştırabilirsin.|With A$1,500 in and A$1,900 out in May, net cash flow is −A$400. Compare all months in the table.',
    ),
    T(
      'flows',
      'Yatırım grafikleri|Investment charts',
      'Birikimli grafik ilk kayıttan seçtiğin aya kadar toplamları, yıllık sütunlar yalnız o yılın hareketini gösterir. Birikimli grafikteki noktalı çizgi başa baş yolunu, işaretler kalan borcu ve bugünkü değeri gösterir.|Cumulative lines show totals from the first entry to your chosen month. Yearly bars show activity in that year alone. On the cumulative chart the dotted line is the way to break-even and the markers are the debt left and today’s value.',
      'Harcamalara alış ve taksitler dahildir. Geçmiş vadeli onaysız taksitler plana göre sayılabilir. Kalan borç ve bugünkü değer, geçmiş nakit akışından ayrı tutulur. Net, gelen eksi harcanandır.|Spending includes the purchase and instalments. Past unconfirmed instalments may be assumed paid. Current debt and valuation are separate from historical cash flow. Net is receipts less spending.',
      'Alışta 100.000 $ ödediysen ve sonra 12.000 $ kira aldıysan, başka gider yoksa birikimli net −88.000 $ olur. Evin değeri bu farkı değiştirmez.|With a $100,000 purchase, $12,000 rent and no other spending, cumulative net is −$88,000. The home value does not affect that figure.',
    ),
    T(
      'balanceChart',
      'Kredi bakiyesi|Loan balance',
      'Plan başlangıcından son taksite kadar tahmini borç. Bir noktayı seçerek o tarihteki bakiyeyi görebilirsin.|Projected debt from the start of the plan to the last instalment. Select a point to see its balance.',
      'Yatay eksen tarih, dikey eksen kalan borçtur. Plan vadesi gelen taksitlerin ödendiğini varsayar. Kesin bakiye için banka kayıtlarını kontrol et.|Time runs left to right and height is the remaining balance. The schedule assumes payments are made when due. Check your lender’s records for the actual balance.',
      'İki tarih arasında 80.000 A$ tutarından 76.000 A$ tutarına inen çizgi, borcun 4.000 A$ azaldığını gösterir.|A drop from A$80,000 to A$76,000 means debt has fallen by A$4,000.',
    ),
    T(
      'kayitlar',
      'Kayıtlar|Records',
      'Evlerin listesi. Bir eve dokununca o evin sayfası açılır.|The list of homes. Tap one to open its page.',
      'Karttaki rakam, seçili dönemde gelenden gideni çıkarınca kalandır; evin kendi para birimindedir. "Sırala" ile kartların yerini değiştirirsin, satılan evi arşive alabilirsin.|The figure on a card is money in minus money out for the period, in the home’s own currency. Use “Sort” to reorder; archive a home you sold.',
      'Deniz Evi’ne bu yıl 60.000 ₺ kira geldi, 8.000 ₺ aidat ödendi: kartta 52.000 ₺ yazar.|Deniz Evi received ₺60,000 rent and paid ₺8,000 in fees this year: the card shows ₺52,000.',
    ),
    T(
      'ev',
      'Evin sayfası|A home’s page',
      'Bir evin ay ay gelir ve giderleri. Üstteki düğmeler o evin sözleşmelerine, kredisine, değerine ve belgelerine gider.|One home’s income and expenses, month by month. The buttons on top lead to its leases, loan, value and documents.',
      'Yanında boş kutu olan satır onay bekler; para geçince işaretle, o günün tarihi ve kuruyla kaydolur. Günü gelmemiş bir satırı işaretlersen bugüne mi vade gününe mi yazılacağı sorulur. Kira ve tekrarlayan giderler kendiliğinden listelenir, elle girmen gerekmez.|A row with an empty box is waiting; tick it when the money moves and it is saved with that day’s date and rate. Ticking a row before its due date asks whether to use today or the due date. Rent and recurring costs list themselves.',
      'Ayın 1’inde kira satırı "bekleyen" görünür. Yatınca kutuyu işaretlersin, toplam artar. Eksik yattıysa "Kısmen / yatmadı"ya dokunursun.|On the 1st the rent row shows as waiting. Tick it when it arrives. If it was short, tap “Partly / not paid”.',
    ),
    T(
      'sozlesme',
      'Sözleşmeler|Leases',
      'Evin kira sözleşmeleri, boş kaldığı ve ailenin oturduğu dönemler.|The home’s leases, plus vacant and family-use periods.',
      'Kira kayıtları sözleşmeden doğar: tutarı, ödeme gününü ve tarihleri buraya bir kez yazarsın. Depozito taksitle alınacaksa taksit sayısını da yaz; günü gelmeyenler bekler, yatınca "Alındı" dersin. Her yıl "Yenile" ile yeni sözleşme açılır. Malik ya da aile kullanımı boş sayılmaz.|Rent entries come from the lease: you type the amount, due day and dates once. If the deposit comes in instalments, enter how many; later ones wait until you tap “Received”. Use “Renew” each year. Owner or family use does not count as vacant.',
      '1 Mart – 28 Şubat, aylık 20.000 ₺: uygulama 12 kira satırını kendisi hazırlar.|1 March – 28 February at ₺20,000 a month: the app prepares the 12 rent rows itself.',
    ),
    T(
      'kiraci',
      'Kiracı bilgileri|Tenants',
      'Şimdiki ve eski kiracılar, iletişim bilgileri, belgeleri ve depozitoları.|Current and past tenants, their contacts, documents and deposits.',
      'Güvence depozitosu gelir sayılmaz, geri verilecek paradır. Son ay depozitosu gelir sayılır, çünkü son ayın kirasıdır.|A security deposit is not income because it goes back. A last-month deposit is income because it is the last month’s rent.',
      'Kiracı 1.500 $ güvence ve 1.500 $ son ay verdi: gelire yalnız 1.500 $ yazılır, öteki 1.500 $ "bizde" görünür.|A tenant paid $1,500 security and $1,500 last month: only $1,500 is income, the other $1,500 shows as held.',
    ),
    T(
      'tekrar',
      'Tekrarlayan kayıtlar|Recurring entries',
      'Aidat ve sigorta gibi düzenli ödemeler.|Regular payments such as fees and insurance.',
      'Tutarı, gününü ve başlangıç ayını bir kez girersin; her ay ya da her yıl onay bekleyen satır olarak gelir. Zam olunca yeni tutarı ve başladığı ayı eklersin, eski aylar değişmez.|Enter the amount, day and first month once; it then appears each month or year waiting for your tick. For an increase add the new amount and its first month; past months stay.',
      'Aidat her ayın 5’i 1.500 ₺; Temmuz’dan itibaren 2.000 ₺. Haziran ve öncesi 1.500 ₺ kalır.|Fees are ₺1,500 on the 5th, ₺2,000 from July. June and earlier stay at ₺1,500.',
    ),
    T(
      'mortgage',
      'Mortgage|Mortgage',
      'Evin kredisi: kalan borç, sıradaki taksit, ödenen faiz ve bitiş tarihi.|The home’s loan: debt left, next payment, interest paid and end date.',
      'Taksitin önce faizi ayrılır, kalanı borçtan düşer. Faiz değişikliği, ara ödeme ve offset "Hareketler"den girilir. Değişken kredide bankadaki bitiş tarihini "Düzenle"den yazarsan, bu gidişle kaç yıl erken biteceği görünür. Alttaki projeksiyon yalnız denemedir, kayıtları değiştirmez.|Each payment covers interest first; the rest reduces the debt. Enter rate changes, extra payments and offset under “Events”. For a variable loan, add the bank’s end date under “Edit” to see how many years early it ends. The projection below is only a trial and changes nothing.',
      '1.000.000 ₺ borç, aylık %1 faiz, 25.000 ₺ taksit: 10.000 ₺ faize, 15.000 ₺ borca gider; kalan borç 985.000 ₺.|₺1,000,000 debt at 1% a month, ₺25,000 payment: ₺10,000 is interest, ₺15,000 reduces the debt to ₺985,000.',
    ),
    T(
      'evdeger',
      'Ev Değeri|Home value',
      'Evin bildiğin değerleri, bugünkü tahmini ve yıllar içindeki değişimi.|The values you know, today’s estimate, and the change over the years.',
      '"Değer ekle" ile girdiğin rakam esastır. Tahmin, son rakamını bölgenin fiyat gidişatıyla bugüne taşır: ABD’de Zillow’un ZIP verisi, Adelaide’de suburb satışları, Türkiye’de bölge endeksi. Girdiğin değere başlık verebilir, üste sabitleyebilirsin. Grafikte para birimini çarkı kaydırarak değiştirirsin; her nokta kendi gününün kuruyla çevrilir. Arsada tahmin yapılmaz.|The figure you add is the basis. The estimate carries it to today with local price trends: Zillow’s ZIP data in the US, suburb sales in Adelaide, the regional index in Turkey. You can title a value and pin it. Slide the wheel to change the chart’s currency; each point uses its own day’s rate. Land is not estimated.',
      'Ocak’ta 200.000 $ girdin, ZIP’in fiyatları o günden beri %3 düştü: tahmin ≈ 194.000 $.|You entered $200,000 in January and prices in the ZIP fell 3% since: the estimate is ≈ $194,000.',
    ),
    T(
      'kiradeger',
      'Kira Değeri|Rental value',
      'Evin bugün piyasada kaça kiralanacağı. Aldığın kira değil, kıyas rakamıdır.|What the home would rent for today. Not the rent you receive; a figure to compare with.',
      'Dayanak, girdiğin kira değeri ya da benzer ilanların ortancasıdır; ikisi de yoksa yeni kiracıyla yapılan son sözleşmedir. Bugüne ve geçmişe bölgenin kira gidişatıyla taşınır. Gelir, gider ve vergi hesabına girmez.|It rests on the rental value you enter or the median of similar listings; failing both, your last new-tenant lease. Local rent trends carry it to today and back. It never enters income, expenses or tax.',
      'İlanlar 18.000, 19.500 ve 20.000 ₺: ortancası 19.500 ₺. Sen 17.550 ₺ alıyorsan "piyasanın %10 altında" yazar.|Listings at ₺18,000, ₺19,500 and ₺20,000: the median is ₺19,500. If you receive ₺17,550 it says 10% below market.',
    ),
    T(
      'rentcast',
      'RentCast|RentCast',
      'ABD evleri için ikinci görüş: evin adresine göre tahmini değer ve kira.|A second opinion for US homes: estimated value and rent for the exact address.',
      `Ayda bir kendiliğinden sorar. Bir evin değeri 1, kirası 1 sorgudur; aynı ZIP’teki evler için ayrıca 1 ortak sorgu gider. Sayaç bu ay gideni gösterir, ${RC_LIMIT} olunca ay sonuna kadar kilitlenir. Telefon ve bilgisayar pCloud üzerinden aynı sayacı kullanır. İlk sorguyu sen başlatırsın. Ana tahmini değiştirmez.|It asks once a month. A home’s value is 1 query and its rent 1 more; homes in the same ZIP share 1 extra. The counter shows this month’s total and locks at ${RC_LIMIT} until the month ends. Phone and computer share the counter through pCloud. You start the first query. It never changes the main estimate.`,
      'Aynı ZIP’te 3 ev: 3 değer + 3 kira + 1 ortak = 7 sorgu. Kalan 2 hak, bir evi elle yenilemeye yeter.|3 homes in one ZIP: 3 values + 3 rents + 1 shared = 7 queries. The other 2 are enough to refresh one home by hand.',
    ),
    T(
      'amort',
      'Amortisman · Genel|Payback · Overall',
      'Eve harcanan paranın ne kadarının geri geldiği.|How much of the money spent on the home has come back.',
      'Çıkan: peşinat, masraflar, giderler, ödenen taksitler ve kalan kredi borcu. Gelen: kiralar ve seçersen evin bugünkü değeri. Her kayıt kendi gününün kuruyla çevrilir; enflasyon açıksa eski para bugünün parasına taşınır.|Spent: deposit, costs, expenses, loan payments made and the debt left. Received: rent and, if you choose, today’s value. Each entry uses its own day’s rate; with inflation on, old money is carried to today’s money.',
      '60.000 $ peşinat ve masraf + 30.000 $ taksit + 10.000 $ kalan borç = 100.000 $ çıktı. 40.000 $ kira geldi: halka %40.|$60,000 deposit and costs + $30,000 payments + $10,000 debt left = $100,000 spent. $40,000 rent came in: the ring shows 40%.',
    ),
    T(
      'yillar',
      'Amortisman · Yıllar|Payback · Years',
      'Evin her yıl, enflasyondan sonra ne kazandırdığı.|What the home earned each year after inflation.',
      'Kira getirisi: yılın net kirası ÷ evin o yılın başındaki değeri. Değer artışı eklenir, enflasyon düşülür. Taralı çubuk, değerin endeksle tahmin edildiği yıldır. Kredi bu hesaba katılmaz.|Rent yield is the year’s net rent ÷ the home’s value at the start of that year. Price growth is added and inflation taken off. A hatched bar means the value was estimated. The loan is left out.',
      'Yıl başında 2.000.000 ₺’lik ev 120.000 ₺ net kira getirdi (%6), değeri %30 arttı, enflasyon %25: (1 + 0,06 + 0,30) ÷ 1,25 = 1,088, yani %8,8 kazanç.|A ₺2,000,000 home earned ₺120,000 net rent (6%), rose 30%, inflation was 25%: (1 + 0.06 + 0.30) ÷ 1.25 = 1.088, a gain of 8.8%.',
    ),
    T(
      'yatirim',
      'Yatırım|Investment',
      'Gayrimenkul, kur, enflasyon ve faiz tek listede. Gayrimenkul, bütün evlerin amortismanını yan yana koyar.|Property, exchange rates, inflation and interest in one list. Property puts the payback of all homes side by side.',
      'Gayrimenkul’deki hesap, evin Amortisman › Genel ekranıyla aynıdır. Üstten para birimini seçer, evlerin bugünkü değerini ve enflasyonu hesaba katıp katmayacağını belirlersin. Halka dolunca ev, kendine harcanan parayı çıkarmış demektir.|Property uses the same calculation as Payback › Overall. Pick the currency on top and whether to include today’s value and inflation. A full ring means the home has earned back what was spent.',
      'Deniz Evi %80, Dağ Evi %45: Deniz Evi harcanan paranın daha büyük kısmını geri getirmiş.|Deniz Evi 80%, Dağ Evi 45%: Deniz Evi has returned more of what was spent.',
    ),
    T(
      'varlik',
      'Varlıklarım|My assets',
      'Evler, nakit, hisse, kripto, maden ve emtianın toplamı; borçlar düşünce kalan net varlık. Türe dokununca ülke ülke payını ve tek tek varlıkları görürsün.|The total of homes, cash, stocks, crypto, metals and commodities, and the net worth after debts. Tap a type for its share by country and the single items.',
      'Ev için en son girdiğin değer, borç için kredinin bugünkü bakiyesi alınır. Ötekiler miktar çarpı son fiyattır; hepsi son kurla seçtiğin para birimine çevrilir. Vadeli hesapta bugüne kadar işleyen net faiz de sayılır (365 gün üzerinden, kesilen vergi düşülerek). Ev dışındaki kayıtlar parolayla şifrelidir, Excel’e ve vergiye girmez.|Homes use the last value you entered and debts use today’s loan balance. The rest is quantity times the last price, converted at the latest rate. Term deposits include the net interest earned so far (365-day year, after withheld tax). Everything except homes is encrypted with your password and stays out of Excel and tax.',
      '300.000 $ ev, 40.000 $ nakit ve 120.000 $ kredi varsa varlık 340.000 $, net varlık 220.000 $ olur. Nakdin payı %12’dir.|With a $300,000 home, $40,000 cash and a $120,000 loan, assets are $340,000 and net worth is $220,000. Cash is 12% of assets.',
    ),
    T(
      'kur',
      'Kur|Exchange rates',
      'Her paranın bugünkü karşılığı, geçmişi ve tahmini.|What each currency is worth today, its past and the forecast.',
      'Temel parayı üstten seçersin. Tahmin, iki ülkenin beklenen enflasyon farkından gelir: enflasyonu yüksek olanın parası o kadar değer kaybeder. TL’de ilk yıl, Enflasyon › Türkiye’de seçtiğin kur kutuları kullanılır. Kendi tahminin varsa Projeksiyon ayarları’na yazarsın; her yerde o geçerli olur. Kurlar yıllarca bu yoldan sapabilir.|Pick the base currency on top. The forecast follows the gap in expected inflation: the currency with higher inflation loses that much. For the lira, the first year uses the rate boxes chosen under Inflation › Türkiye. Your own forecast goes into Projection settings and is then used everywhere. Rates can stray from this path for years.',
      'Bir ülkede enflasyon %25, ötekinde %2,5 bekleniyorsa ilk para bir yılda yaklaşık %18 değer kaybeder.|With 25% expected inflation in one country and 2.5% in the other, the first currency loses about 18% in a year.',
    ),
    T(
      'faiz',
      'Faiz|Interest rates',
      'Ülkelerin merkez bankası faizi ve önümüzdeki yılların tahmini.|Central bank rates by country and the forecast for the coming years.',
      'Bugünkü rakam BIS’ten gelir; o okunamazsa çok yakın giden gecelik piyasa faizi (OECD) gösterilir. Tahmin OECD’nindir ve yılda iki kez yenilenir: oradaki artış ya da düşüş bugünkü faize eklenir. Bazı ülkeler için tahmin yayımlanmıyor.|Today’s figure comes from BIS; if that cannot be read, the overnight market rate (OECD), which moves very close to it, is shown. The forecast is the OECD’s, updated twice a year: its rise or fall is added to today’s rate. Some countries have no published forecast.',
      'Bugün %4, OECD yıl sonuna kadar 0,5 puan düşüş bekliyor: yıl sonu tahmini %3,5.|4% today and the OECD expects a 0.5 point cut by year end: the forecast is 3.5%.',
    ),
    T(
      'senaryo',
      'Kötü, ortalama, iyi senaryo|Bad, average and good scenario',
      'Özet ve Amortisman projeksiyonundaki üç gidişat.|The three paths in the overview and payback projections.',
      'Sözleşme bitince evin kaç gün boş kaldığı, kira zammı, gider, ev değeri ve kur senaryoya göre değişir. Standart her ülke için aynıdır; beklenen enflasyon %10 ve üstündeyse kira her senaryoda enflasyon kadar artar. Rakamları Ayarlar › Projeksiyon ayarları’nda bütün ülkeler, tek ülke ya da tek para için değiştirebilirsin. Kayıtlar ve vergi değişmez.|Empty days when a lease ends, rent rises, costs, home value and rates differ by scenario. The standard is the same for every country; where expected inflation is 10% or more, rent follows inflation in every scenario. Change the figures in Settings › Projection settings for all countries, one country or one currency. Records and tax do not change.',
      'Sözleşme 30 Haziran’da bitiyor, ortalama senaryo 15 gün: yeni kira 16 Temmuz’da başlar.|The lease ends on 30 June and the average scenario says 15 days: the new rent starts on 16 July.',
    ),
    T(
      'enflasyon',
      'Enflasyon|Inflation',
      'Paranın yıllar içinde ne kadar eridiği ve önümüzdeki yıllar için tahmin.|How much money has lost over the years, with a forecast for the next ones.',
      'Kalın çizgi uygulamanın kullandığı enflasyondur; ince çizgiler öteki kaynaklardır, kesik çizgi tahmindir. Grafiğe dokununca o ayın rakamları üstte yazar. En alttaki kutulardan hangi kaynağa güveneceğini seçersin; birden fazla seçersen ortalaması alınır. Seçim bütün enflasyonlu hesapları değiştirir, kayıtlara dokunmaz.|The thick line is the inflation the app uses, thin lines are the other sources and the dashed line is a forecast. Tap the chart to read a month above it. Pick the sources you trust in the boxes at the bottom; several are averaged. The choice changes every inflation-adjusted figure, never your records.',
      '100 ₺’lik alışveriş, yılda %50 artışla bir yıl sonra 150 ₺, iki yıl sonra 225 ₺ tutar.|A ₺100 basket rising 50% a year costs ₺150 after one year and ₺225 after two.',
    ),
    T(
      'kirada',
      'Kirada olsaydım|If I had rented',
      'Oturduğun evi almanın ve benzerini kiralamanın bugüne kadarki net maliyeti. Alttaki çizgi daha ucuza gelen yoldur.|The net cost so far of buying your home and of renting a similar one. The lower line is the cheaper path.',
      'Ev almak: peşinat, masraf, taksit ve giderlerin toplamından evdeki payın (değer eksi borç) düşülür. Kirada olmak: ödeyeceğin kiradan, eve gitmeyen paranın yatırımda kazanacağı düşülür. Soldaki sayılar tutar, alttakiler aydır. Grafiğe dokununca o ayın iki maliyeti ve farkı yazar.|Buying: deposit, costs, repayments and expenses, less your share of the home (value minus debt). Renting: the rent you would have paid, less what the money not spent on the home would have earned. Amounts run up the side and months along the bottom. Tap to see both costs and the gap for a month.',
      'Eve 200.000 A$ ödedin, evdeki payın 150.000 A$: net maliyet 50.000 A$. Kirada 60.000 A$ kira ödeyip yatırımdan 25.000 A$ kazanırdın: 35.000 A$. Kirada olmak 15.000 A$ kârlı.|You paid A$200,000 and your share of the home is A$150,000: net cost A$50,000. Renting would have cost A$60,000 less A$25,000 earned: A$35,000. Renting is A$15,000 better.',
    ),
    T(
      'bilgiler',
      'Mülk bilgileri|Property details',
      'Evin adı, türü, konumu, oda sayısı ve alış bilgileri.|The home’s name, type, location, rooms and purchase details.',
      'Oda, m² ve konum yalnız piyasa kirası ve değer tahmini içindir. Alış bilgilerinde "O gün", alış fiyatının o günkü kurla karşılığıdır; "Bugünün parasıyla", o tutarın o para biriminin kendi enflasyonuyla bugüne taşınmış halidir. Evin bugünkü değeri değildir, o Değer sayfasındadır.|Rooms, size and location are only used for market estimates. Under purchase details, “That day” is the price at that day’s rate; “In today’s money” carries that amount forward with that currency’s own inflation. It is not the home’s current value, which is on the Value page.',
      '100.000 ₺’ye aldın, o gün 1 $ = 2 ₺ idi: o gün 50.000 $. O günden beri dolar enflasyonu %40 ise bugünün parasıyla 70.000 $.|You paid ₺100,000 when $1 was ₺2: $50,000 that day. With 40% US inflation since, that is $70,000 in today’s money.',
    ),
    T(
      'belge',
      'Belgeler ve Notlar|Documents & Notes',
      'Evin fiş, sözleşme gibi belgeleri ve notları tek listede.|The home’s receipts, contracts and notes in one list.',
      'Belgeler pCloud’da evin klasöründe, yıla ve aya göre durur; uygulama yerlerini kendisi düzenler. Kayda eklediğin fiş de burada görünür.|Documents live in the home’s pCloud folder by year and month; the app files them itself. Receipts attached to entries show up here too.',
      'Kasım’daki tamir faturası: Deniz Evi › 2026 › Gider Dosyaları › 11.|A November repair invoice: Deniz Evi › 2026 › Gider Dosyaları › 11.',
    ),
    T(
      'ortak',
      'Ortak gelir ve giderler|Shared entries',
      'Birden fazla evi ilgilendiren tek ödemeler.|Single payments that cover several homes.',
      'Tutarı bir kez girer, hangi evlere bölüneceğini seçersin. Her eve kendi payı yazılır ve vergide de öyle görünür.|Enter the amount once and choose the homes. Each home gets its own share, in tax too.',
      'Muhasebeciye 900 $, 3 ev: her eve 300 $ yazılır.|$900 to the accountant for 3 homes: $300 each.',
    ),
    T(
      'hatirlatma',
      'Anımsatıcılar|Reminders',
      'Yaklaşan ve geciken işler: kredi, sigorta, kira, sözleşme bitişi, depozito iadesi.|What is coming up or overdue: loans, insurance, rent, lease ends, deposit returns.',
      'Çoğu kayıtlardan kendiliğinden doğar. Kredi ve giderler gününde, yatmayan kira vadesinden 3 gün sonra çıkar. Kutuyu işaretlersen kira ya da gider Kayıtlar’daki gibi işlenir; kendi eklediğin anımsatıcı yapıldı sayılır ve geri alınabilir. Ayarlar’da kuruluysa sabah e-postası da gelir; e-postada tutar yazmaz.|Most come from your records. Loans and costs show on their day, unpaid rent 3 days after it is due. Ticking a rent or cost books it just like in Entries; your own reminder is marked done and can be undone. If set up in Settings, a morning email arrives too, without amounts.',
      'Kira ayın 1’inde; 4’üne kadar işaretlenmezse "kira gelmedi" diye çıkar.|Rent is due on the 1st; if it is not ticked by the 4th, a reminder appears.',
    ),
    T(
      'vergi',
      'Vergi hazırlığı|Tax preparation',
      'Muhasebeciye verilecek gelir ve gider dökümü.|The income and expense list for the accountant.',
      'Önce ülkeyi, sonra kişiyi seçersin; tutarlar o ülkenin para birimindedir. "Kişiler ve paylar"da evlerin yüzdesini girince herkesin beyanı ayrı çıkar. Güvence depozitosu ve ev değerleri rapora girmez. Bu bir hazırlıktır, vergi tavsiyesi değildir.|Pick the country, then the person; amounts are in that country’s currency. Enter each home’s percentages under “People and shares” to split the reports. Security deposits and home values are left out. This is preparation, not tax advice.',
      'Evin %60’ı birinin, %40’ı ötekinin; 10.000 ₺ kira gelirinin 6.000 ₺’si birincide, 4.000 ₺’si ikincide görünür.|One owns 60% and the other 40%: of ₺10,000 rent, ₺6,000 goes to the first and ₺4,000 to the second.',
    ),
    T(
      'ayarlar',
      'Ayarlar, eşitleme ve yedek|Settings, sync and backup',
      'pCloud bağlantısı, görünüm, vergi mukimliği tarihi ve yedek.|pCloud, appearance, tax residency date and backup.',
      'Cihazlar pCloud üzerinden eşitlenir; aynı kayıt iki yerde değişirse son yazılan kalır. Bu yüzden aynı evi iki cihazda aynı anda düzenleme. Yedeği içe aktarmak var olanın üstüne birleştirir, silmez. Enflasyon kaynakları Yatırım › Enflasyon’dadır.|Devices sync through pCloud; if the same record changes in two places the later one wins, so avoid editing one home on two devices at once. Importing a backup merges, it does not erase. Inflation sources are under Investment › Inflation.',
      'Telefonda bir gider girdin; bilgisayarda uygulamaya dönünce birkaç saniye içinde görünür.|Add an expense on the phone; it shows on the computer a few seconds after you return to the app there.',
    ),
  ];
  const VIEW = { ozet: 'ozet', tekrar: 'tekrar', ortak: 'ortak', lease: 'sozlesme', leaseform: 'sozlesme', tenants: 'kiraci', notlar: 'belge', yatirim: 'yatirim', mortgage: 'mortgage', hatirlat: 'hatirlatma', vergi: 'vergi', ayar: 'ayarlar' };
  const topicOf = () => {
    if (S.view === 'kayit') return S.propOpen ? 'ev' : 'kayitlar';
    if (S.view === 'yatirim') return { infl: 'enflasyon', fx: 'kur', rate: 'faiz', varlik: 'varlik' }[S.invTab] || 'yatirim';
    if (S.view === 'value') return $('#valTabs [data-vt="rent"].on') ? 'kiradeger' : 'evdeger';
    if (S.view === 'amort') return $('#amMode [data-am="years"].on') ? 'yillar' : 'amort';
    return VIEW[S.view];
  };
  const btn = id => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'help-q';
    b.dataset.help = id;
    b.textContent = '?';
    b.setAttribute('aria-label', L('Bu ekran için yardım', 'Help for this screen'));
    return b;
  };
  /** Ekran başlığının sağına aynı "?" düğmesi */
  function place() {
    const id = topicOf(),
      h = id && $('#view > .subhead h2, #view > .prop-head h2, #view > .ozet-head h2, #view > .record-heading h2, #view > .spread h2, #view > h2');
    if (!h) return;
    $$('#view .help-q:not(.plot-help)').forEach(x => x.remove());
    const row = document.createElement('div');
    if (h.parentElement.id === 'view' || h.parentElement.matches('.subhead')) {
      // Tek başına duran başlık: satıra alınır
      row.className = 'help-row';
      h.before(row);
      row.append(h);
    }
    h.parentElement.classList.add('has-help');
    h.after(btn(id));
  }
  /** Pencerelerde: <h3 data-help="konu"> */
  function modal(body) {
    const h = $('h3[data-help]', body);
    if (h) h.after(btn(h.dataset.help));
  }
  const body = t =>
    `<p>${esc(mt(t.what))}</p><h4>${L('Nasıl hesaplanır?', 'How it works')}</h4><p>${esc(mt(t.how))}</p><div class="help-eg"><b>${L('Örnek', 'Example')}</b><p>${esc(mt(t.eg))}</p></div>`;
  let from = null;
  /** id verilirse yalnız o konu, verilmezse bütün başlıklar. Kendi katmanındadır: arkadaki yarım form bozulmaz */
  function open(id) {
    const one = TOPICS.find(t => t.id === id);
    from ||= document.activeElement;
    $('#helpBox')?.remove();
    const el = document.createElement('div');
    el.id = 'helpBox';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('data-no-i18n', '');
    el.setAttribute('aria-label', L('Yardım', 'Help'));
    el.innerHTML = `<div class="help-sheet"><div class="help-head"><h3>${one ? esc(mt(one.name)) : L('Yardım', 'Help')}</h3><button type="button" class="btn small" id="helpClose">${L('Kapat', 'Close')}</button></div><div class="help-body">${
      one
        ? `${body(one)}<button type="button" class="link" id="helpAll">${L('Bütün yardım başlıkları', 'All help topics')}</button>`
        : `<p class="small muted">${L('Bir başlığa dokun. Her ekranın başlığındaki "?" da aynı yazıyı açar. Örneklerdeki evler uydurmadır.', 'Tap a heading. The “?” next to each screen title opens the same text. The homes in the examples are made up.')}</p>${TOPICS.map(t => `<details class="help-t"><summary>${esc(mt(t.name))}</summary>${body(t)}</details>`).join('')}`
    }</div></div>`;
    el.onclick = e => e.target === el && close();
    document.body.append(el);
    document.body.classList.add('help-open');
    $('#helpClose', el).onclick = close;
    if (one) $('#helpAll', el).onclick = () => open();
    $('#helpClose', el).focus({ preventScroll: true });
  }
  function close() {
    const el = $('#helpBox');
    if (!el) return false;
    el.remove();
    document.body.classList.remove('help-open');
    if (from?.isConnected) from.focus({ preventScroll: true });
    from = null;
    return true;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest?.('.help-q');
    if (!b) return;
    e.preventDefault();
    open(b.dataset.help);
  });
  // Arkadaki pencere değil, önce yardım kapansın
  document.addEventListener(
    'keydown',
    e => {
      if (e.key === 'Escape' && close()) e.stopImmediatePropagation();
    },
    true,
  );
  return { open, close, place, modal, TOPICS, mark: '<span class="help-q" aria-hidden="true">?</span>' };
})();
