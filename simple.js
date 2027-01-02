/* Basit görünüm (v0.45.0): aynı bilgiyi daha anlaşılır anlatır, hiçbir şeyi kaldırmaz.
   - Ekranın başına düz bir cümle ve iki üç ana rakam koyar.
   - Uzun bölümleri yerinde, adı ve ne işe yaradığı yazılı kapalı başlıklara çevirir.
   - Birkaç terimi yalnız ekranda sadeleştirir; kayıtlara, Excel'e ve e-postaya dokunmaz.
   Ayar cihaza özeldir (store 'simple'). Ekranlar önce her zamanki gibi çizilir, sonra Simple.* çağrılır. */
'use strict';
const Simple = (() => {
  const opened = new Set(); // bu oturumda açılan başlıklar; ekran yeniden çizilince açık kalır
  let on = false;
  try {
    on = JSON.parse(localStorage.getItem('simple')) === true;
  } catch {}

  /* ---------- Sade terimler (yalnız ekranda, birebir eşleşen metinler) ---------- */
  const WORDS = {
    Amortisman: 'Kendini ödeme',
    Payback: 'Paid back so far',
    Mortgage: 'Ev kredisi|Home loan',
    '+ Mortgage': '+ Ev kredisi|+ Home loan',
    'Kalan anapara': 'Kalan borç',
    'Remaining principal': 'Left to pay',
    'Güncel tahmini borç': 'Kalan borç (tahmini)',
    'Estimated current debt': 'Left to pay (estimate)',
    'Ödenen anapara': 'Borçtan düşen',
    'Principal paid': 'Taken off the debt',
    'Kayıtlı faiz payı': 'Faize giden',
    'Recorded interest portion': 'Went to interest',
    'Sıradaki açık taksit': 'Sıradaki taksit',
    'Next open payment': 'Next payment',
    'Kalan taksit toplamı': 'Kalan taksitlerin toplamı',
    'Remaining instalments total': 'All remaining payments',
    'Tahmini kalan borç · plan sonu': 'Son taksitten sonra kalan',
    'Projected residual': 'Left after the last payment',
    'Offset tasarrufu · tahmin': 'Offset ile kazanılan faiz (tahmini)',
    'Estimated offset savings': 'Interest saved by offset (estimate)',
    'Bugüne kadar tahmini kesilen faiz': 'Bugüne kadar ödenen faiz (tahmini)',
    'Estimated interest charged to date': 'Interest so far (estimate)',
    'Tahmini öz sermaye': 'Borç düşünce size kalan',
    'Estimated equity': 'Yours after the debt',
    'Güncel piyasa değeri': 'Evin bugünkü değeri',
    'Current market value': 'What the home is worth today',
    Simülasyon: 'Deneme yap',
    Simulate: 'Try it out',
  };
  /** Başka yerde başka anlama gelebilenler: yalnız amortisman özet kartında */
  const IN_CARD = {
    'Elimizden çıkan': 'Harcanan',
    'Elimize geçen': 'Gelen',
    Açık: 'Kalan',
    Gap: 'To go',
    Dönüş: 'Fark',
    Return: 'Difference',
  };
  const word = (s, card) => {
    const w = card && Object.hasOwn(IN_CARD, s) ? IN_CARD[s] : Object.hasOwn(WORDS, s) ? WORDS[s] : null;
    return w && mt(w);
  };
  const swap = node => {
    const v = node.nodeValue,
      at = node.parentElement,
      k = at?.tagName === 'H2' ? v.trim().split(' · ').at(-1) : v.trim(), // "Ev adı · Amortisman" başlığında yalnız son parça
      w = k && word(k, !!at?.closest('.inv-hero, .inv-total'));
    if (w && w !== k && !at?.closest('[data-no-i18n], .ledger, .due, .drill-list, .note-row, .history-row, option')) node.nodeValue = v.slice(0, v.lastIndexOf(k)) + w + v.slice(v.lastIndexOf(k) + k.length);
  };
  function words(root) {
    if (root.nodeType === 3) return swap(root);
    if (root.nodeType !== 1) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode()); ) swap(n);
  }
  const watch = new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(words)));
  function listen() {
    watch.disconnect();
    if (on) for (const id of ['view', 'modalBody']) watch.observe(document.getElementById(id), { childList: true, subtree: true });
  }

  /* ---------- Parçalar ---------- */
  const pct = v => (I18N.lang === 'en' ? Math.round(v * 100) + '%' : '%' + Math.round(v * 100));
  const whole = (v, cur) => fmtMoney(Math.round(v), cur).replace(/[,.]00(?=\D*$)/, '');
  const month = d => `${AYLAR[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  /** Yıla "-de/-da/-te/-ta" eki: 2031'de, 2030'da, 2033'te */
  function inYear(y) {
    y = +y;
    const one = ['', 'de', 'de', 'te', 'te', 'te', 'da', 'de', 'de', 'da'][y % 10],
      ten = ['', 'da', 'de', 'da', 'ta', 'de', 'ta', 'te', 'de', 'da'][Math.floor(y / 10) % 10];
    return `${y}'${one || ten || 'de'}`;
  }
  /** Başlık kutusu: cümleler (HTML) ve ana rakamlar [[ad, değer, sınıf]] */
  function head(anchor, says, tiles = []) {
    if (!on || !anchor) return;
    $('#view .sv-head')?.remove(); // arka arkaya iki çizimde ikinci kez eklenmesin
    const el = document.createElement('section');
    el.className = 'card sv-head';
    el.innerHTML = `${says
      .filter(Boolean)
      .map((s, i) => `<p class="${i ? 'small muted' : 'sv-say'}">${s}</p>`)
      .join('')}${tiles.length ? `<div class="sv-tiles">${tiles.map(([l, v, c = '']) => `<div><span>${l}</span><b class="${c}">${v}</b></div>`).join('')}</div>` : ''}<button type="button" class="link sv-full">${L('Tam görünüme geç', 'Switch to full view')}</button>`;
    $('.sv-full', el).onclick = () => {
      set(false);
      toast(L('Tam görünüm açık. Basit görünüm Ayarlar’da.', 'Full view is on. Simple view is in Settings.'), 4000);
    };
    anchor.after(el);
    return el;
  }
  /** Var olan parçaları yerinde kapalı bir başlığın içine alır (düğümler taşınır, düğmeleri çalışmaya devam eder) */
  function fold(els, title, desc, key = title) {
    els = els.filter(Boolean);
    if (!on || !els.length || els[0].closest('.sv-fold')) return;
    const d = document.createElement('details'),
      id = S.view + '|' + key;
    d.className = 'card sv-fold';
    d.innerHTML = `<summary><span><b>${title}</b>${desc ? `<small>${desc}</small>` : ''}</span></summary><div class="sv-body"></div>`;
    d.open = opened.has(id);
    d.addEventListener('toggle', () => (d.open ? opened.add(id) : opened.delete(id)));
    els[0].before(d);
    $('.sv-body', d).append(...els);
    return d;
  }
  /** "section-title + kartlar" düzenindeki bölümleri başlık başlık katlar */
  const ABOUT = {
    'Dört birimde dönüş|Return in four units': 'Aynı hesap TL, dolar, Avustralya doları ve altınla|The same sum in lira, US dollars, Australian dollars and gold',
    'Para nereye gitti|Where the money went': 'Peşinat, masraf, vergi, faiz: ne kadar ödendi|Deposit, costs, taxes, interest: how much was paid',
    'Birikimli|Cumulative': 'Harcanan ve gelen paranın yıllar içindeki çizgisi|Money spent and received over the years, as a line',
    'Vazgeçilen kira|Rent given up': 'Yakınlar otururken alınmayan kira|Rent not collected while relatives lived there',
    'Barınma hizmeti|Shelter value': 'Burada oturmayıp kiralasaydınız ne öderdiniz|What you would have paid to rent instead',
    'Peşinat orada kalsaydı|Had the deposit stayed there': 'Ev yerine altında, dövizde ya da bankada dursaydı|If it had stayed in gold, currency or the bank',
    'Kredi|Loan': 'Borcun ne kadarı bitti|How much of the loan is paid',
    'Gelir ve harcama|Income and spending': 'Her yıl gelen ve giden para|Money in and out, year by year',
  };
  function sections(box) {
    if (!on || !box) return;
    const about = Object.entries(ABOUT).map(([k, v]) => [mt(k), mt(v)]);
    for (const t of $$(':scope > .section-title', box)) {
      const name = (t.firstChild?.nodeValue || t.textContent).trim(),
        els = [];
      for (let n = t.nextElementSibling; n && n.classList.contains('card') && !n.classList.contains('sv-fold'); n = n.nextElementSibling) els.push(n);
      if (!els.length) continue;
      const extra = $('small', t)?.textContent.trim();
      t.remove();
      fold(els, esc(name) + (extra ? ` <span class="muted">${esc(extra)}</span>` : ''), about.find(a => a[0] === name)?.[1] || '', name);
    }
  }

  /* ---------- Ekranlar ---------- */
  function ozet(all, due, scopeName, proj) {
    if (!on) return;
    const top = $('#view .ozet-head');
    const net = all.inA - all.outA,
      m = v => whole(v, 'AUD'),
      late = due.filter(d => d.late).length;
    head(
      top,
      [
        proj
          ? L(`Her şey planlandığı gibi giderse bu dönemde <b>${m(all.inA)}</b> gelir, <b>${m(all.outA)}</b> gider.`, `If all goes to plan, <b>${m(all.inA)}</b> comes in and <b>${m(all.outA)}</b> goes out in this period.`)
          : L(`Bu dönemde <b>${m(all.inA)}</b> geldi, <b>${m(all.outA)}</b> gitti. ${net >= 0 ? `Elde <b>${m(net)}</b> kaldı.` : `Gider, gelirden <b>${m(-net)}</b> fazla.`}`, `In this period <b>${m(all.inA)}</b> came in and <b>${m(all.outA)}</b> went out. ${net >= 0 ? `<b>${m(net)}</b> is left.` : `Spending is <b>${m(-net)}</b> above income.`}`),
        due.length
          ? L(`${due.length} kayıt onay bekliyor${late ? `, ${late} tanesi gecikmiş` : ''}. Para geçtiyse aşağıdan "Yattı" ya da "Ödendi"ye dokun.`, `${due.length} ${due.length === 1 ? 'entry is' : 'entries are'} waiting${late ? `, ${late} of them late` : ''}. If the money moved, tap “Received” or “Paid” below.`)
          : L('Onay bekleyen kayıt yok.', 'Nothing is waiting for confirmation.'),
        `${scopeName} · ${L('Avustralya doları olarak, kredi taksitleri dahil, ev alış ödemeleri hariç.', 'in Australian dollars; loan payments included, purchase payments excluded.')}`,
      ],
    );
  }
  function ozetEnd() {
    if (!on) return;
    const box = $('#view > section.mlcard:last-child');
    if (box && !$('.late', box)) fold([box], L('Evlerin toplam değeri ve borcu', 'Total value and debt'), L('Para birimine göre: değer, borç, geriye kalan', 'By currency: value, debt and what is left'), 'pf');
  }
  function yatirim(rows, tOut, tGot, o) {
    if (!on || !rows.length) return;
    head($('#view > .help-row, #view > h2'), [
      rows.some(r=>r.z.partial) ? L('Eksik veriler var. Aşağıdaki toplamlar yalnız hesaplanabilen tutarları içerir.', 'Some data is missing. The totals cover only amounts that can be calculated.') : L(`Bütün evlere <b>${fmtUnit(tOut, o.unit)}</b> harcandı, <b>${fmtUnit(tGot, o.unit)}</b> karşılığı var.`, `<b>${fmtUnit(tOut, o.unit)}</b> was spent on all homes, <b>${fmtUnit(tGot, o.unit)}</b> is there in return.`),
      (o.value ? L('Karşılık: gelen kiralar ve evlerin bugünkü değeri.', 'In return: rent received plus what the homes are worth today.') : L('Karşılık: yalnız gelen kiralar.', 'In return: rent received only.')) +
        ' ' +
        L('Aşağıdaki halka dolunca o ev kendine harcanan parayı çıkarmış demektir. Ayrıntı için eve dokun.', 'A full ring below means the home has earned back what was spent on it. Tap a home for details.'),
    ]);
    controls();
  }
  function inflation(cur) {
    if (!on || cur === 'XAU') return;
    const w = InflView.used(cur, InflView.last(cur)),
      m = v => fmtMoney(Math.round(v), cur).replace(/[,.]00(?=\D*$)/, '');
    head($('#view > .help-row, #view > h2'), [
      L(`Fiyatlar son bir yılda <b>${pctTxt(w, 0)}</b> arttı.`, `Prices rose <b>${pctTxt(w, 0)}</b> over the last year.`),
      L(`Geçen yıl ${m(1000)} ile alınanı bugün almak için ${m(1000 * (1 + w / 100))} gerekir.`, `What ${m(1000)} bought a year ago now costs ${m(1000 * (1 + w / 100))}.`),
    ]);
    fold([$('#infSrc'), $('#extraCard')], L('Kaynaklar ve ayarlar', 'Sources and settings'), L('Hangi kurumun rakamı kullanılsın, tahminler, elle giriş', 'Whose figures to use, forecasts, manual entry'), 'infsrc');
  }
  /** Birim ve enflasyon seçimi: seçili olan başlıkta yazar */
  function controls() {
    const o = invPrefs(),
      seg = $('#invUnit'),
      unit = o.unit === 'XAU' ? L('altın', 'gold') : o.unit;
    fold([seg, $('.inv-checks')], L('Hesap nasıl yapılsın?', 'How should this be worked out?'), `${unit} · ${o.value ? L('evin değeri dahil', 'home value included') : L('evin değeri hariç', 'home value excluded')}${o.unit === 'XAU' ? '' : ' · ' + (o.infl ? L('enflasyon hesaba katılıyor', 'adjusted for inflation') : L('enflasyon hesaba katılmıyor', 'not adjusted for inflation'))}`, 'ctl');
  }
  function amort(p, z, o) {
    if (!on) return;
    const hasValue = o.value && z.value != null,
      use = useOf(p),
      left = z.outTotal - z.gotTotal;
    let say;
    if (z.partial) say = L('Eksik veriler yüzünden bu evin geri dönüş oranı henüz hesaplanamıyor.', 'Missing data prevents a payback calculation for this home.');
    else if (!z.outTotal) say = L('Bu ev için henüz harcama girilmemiş.', 'No spending has been entered for this home yet.');
    else if (left <= 0) say = hasValue ? L('Gelen para ve evin bugünkü değeri, eve harcanan parayı <b>karşılıyor</b>.', 'Money received plus today’s home value <b>covers</b> what was spent.') : L('Bu ev, kendine harcanan parayı <b>çıkardı</b>.', 'This home has <b>earned back</b> what was spent on it.');
    else if (hasValue) say = L(`Gelen para ve evin bugünkü değeri, harcanan paranın <b>${pct(z.ratio)}</b> kadarını karşılıyor.`, `Money received plus today’s home value covers <b>${pct(z.ratio)}</b> of what was spent.`);
    else say = L(`Bu eve harcanan paranın <b>${pct(z.ratio)}</b> kadarı geri geldi.`, `<b>${pct(z.ratio)}</b> of the money spent on this home has come back.`);
    if (left > 0 && z.payback && z.payback !== 'done') say += L(` Böyle giderse tahminen <b>${inYear(z.payback.slice(0, 4))}</b> tamamlanır.`, ` At this pace it should be complete around <b>${z.payback.slice(0, 4)}</b>.`);
    head(
      $('#amMode') || $('#view > .help-row, #view > h2'),
      [
        say,
        [
          use === 'own' ? L('Oturduğunuz ev olduğu için kira geliri yok.', 'You live here, so there is no rent.') : '',
          z.debt ? L('Harcanan paraya kalan kredi borcu da dahil.', 'Spending includes the loan still to be paid.') : '',
          o.value && z.value == null ? L('Evin bugünkü değeri girilmemiş.', 'No current value has been entered.') : '',
        ]
          .filter(Boolean)
          .join(' '),
      ],
    );
    controls();
    sections($('#invBody'));
    projection($('#pjBox'), L('İleride ne olur?', 'What happens next?'), L('Kira, zam ve değer değişirse ev ne zaman kendini öder; dene, kayıtlar değişmez', 'Try different rents and prices to see when it pays back; no records change'));
  }
  const projection = (box, title, desc) => box?.firstElementChild && fold([box], title, desc, 'pj');
  function years(z) {
    if (!on || $('#view .sv-head')) return sections($('#invBody'));
    head($('#amMode'), [
      z.rows?.length && Number.isFinite(z.avg)
        ? L(`Bu ev, enflasyonu düştükten sonra yılda ortalama <b>${yrPct(Math.abs(z.avg))}</b> ${z.avg >= 0 ? 'kazandırdı' : 'kaybettirdi'}.`, `After inflation, this home ${z.avg >= 0 ? 'gained' : 'lost'} <b>${yrPct(Math.abs(z.avg))}</b> a year on average.`)
        : L('Yıl yıl kazancı görmek için evin alış fiyatı ve tarihi gerekli.', 'The purchase price and date are needed to see each year’s gain.'),
      z.rows?.length ? L('Her çubuk bir yıl. Yukarı çıkan yıl kazanç, aşağı inen yıl kayıp. Ayrıntı için çubuğa dokun.', 'Each bar is a year: up is a gain, down is a loss. Tap a bar for details.') : '',
    ]);
    sections($('#invBody'));
  }
  function loan(p, loans) {
    if (!on) return;
    const money = v => whole(v, p.currency),
      open = loans.filter(l => !l.closed && !plans.get(l.id)?.error),
      parts = [],
      debt = open.reduce((s, l) => Money.add(s, loanDebt(l)), 0);
    let next = null;
    for (const l of open) {
      const name = open.length > 1 ? `${esc(l.name)}: ` : '',
        x = plans.get(l.id).rows.find(r => !r.actual && r.date >= l.track && r.amount);
      if (x && (!next || (x.scheduled || x.date) < (next.scheduled || next.date))) next = x;
      if (!(loanDebt(l) > 0.5)) {
        parts.push(name + L('Borç bitmiş.', 'Paid off.'));
        continue;
      }
      let b = null;
      try {
        b = pjLoanInit(p, l, {});
      } catch {}
      if (!b?.end) parts.push(name + L(`<b>${money(loanDebt(l))}</b> borç kaldı.`, `<b>${money(loanDebt(l))}</b> is left to pay.`));
      else if (b.annuity) parts.push(name + L(`<b>${b.next.length} taksit</b> kaldı, <b>${AYLAR[+b.end.slice(5, 7) - 1]} ${inYear(b.end.slice(0, 4))}</b> bitiyor.`, `<b>${b.next.length} payments</b> left, ending <b>${month(b.end)}</b>.`));
      else if (b.residual > 1) parts.push(name + L(`<b>${money(loanDebt(l))}</b> borç kaldı. Bu ödemeyle planın sonunda borç bitmiyor.`, `<b>${money(loanDebt(l))}</b> is left. At this payment it is not cleared by the end of the plan.`));
      else parts.push(name + L(`Şimdiki ödeme ve faizle tahminen <b>${AYLAR[+b.end.slice(5, 7) - 1]} ${inYear(b.end.slice(0, 4))}</b> bitiyor.`, `At today’s payment and rate it should end around <b>${month(b.end)}</b>.`) +
        (l.maturity ? L(` Sözleşmedeki bitiş <b>${AYLAR[+l.maturity.slice(5, 7) - 1]} ${l.maturity.slice(0, 4)}</b> (${loanFinishWord({ months: pjMonths(b.end, l.maturity) })}).`, ` The contract ends <b>${month(l.maturity)}</b> (${loanFinishWord({ months: pjMonths(b.end, l.maturity) })}).`) : ''));
    }
    if (!parts.length) parts.push(L('Bu evin açık kredisi yok.', 'This home has no open loan.'));
    head(
      $('#view > .spread'),
      [parts.join('<br>')],
      open.length
        ? [...(open.length > 1 ? [[L('Toplam kalan borç', 'Total left to pay'), money(debt)]] : []), ...(next ? [[L('Sıradaki taksit', 'Next payment'), money(next.amount)], [L('Ödeme günü', 'Due'), fmtDate(next.scheduled || next.date)]] : [])]
        : [],
    );
    for (const c of $$('#view > section.mlcard')) {
      const hero = $('.mlhero', c);
      if (!hero) continue;
      const els = [];
      for (let n = hero.nextElementSibling; n && n !== c.lastElementChild; n = n.nextElementSibling) if (!n.matches('.alert, .late') && !$('.alert, .late', n)) els.push(n);
      fold(els, L('Bütün rakamlar', 'All the figures'), L('Faiz oranı, ödenen faiz, son taksit tarihi ve diğerleri', 'Rate, interest paid, last payment date and more'), 'fig');
    }
    projection($('#pjBox'), L('Daha çok ödersek ne olur?', 'What if we pay more?'), L('Ödemeyi ya da bitiş tarihini değiştir, farkı gör; kayıtlar değişmez', 'Change the payment or end date and see the difference; no records change'));
  }
  /** Kart sonradan geldiği için loans.js ayrıca çağırır */
  function rentInstead(box) {
    if (on && box?.firstElementChild && !box.closest('.sv-fold')) fold([box], L('Kirada otursaydık?', 'What if we had rented?'), L('Bu evi almak mı, kirada oturup parayı değerlendirmek mi daha iyi olurdu', 'Would buying or renting and investing have been better'), 'ri');
  }
  function property(p, yearMode, sum, waiting, mo) {
    if (!on) return;
    const m = v => whole(v, p.currency),
      net = sum.in - sum.out;
    head($('#view > .prop-head'), [
      `${yearMode ? L('Bu dönemde', 'In this period') : `${esc(mo.name)} ${mo.y}:`} ` +
        (sum.in || sum.out
          ? L(`<b>${m(sum.in)}</b> geldi, <b>${m(sum.out)}</b> gitti, ${net >= 0 ? `<b>${m(net)}</b> kaldı.` : `gider <b>${m(-net)}</b> fazla.`}`, `<b>${m(sum.in)}</b> came in, <b>${m(sum.out)}</b> went out, ${net >= 0 ? `<b>${m(net)}</b> is left.` : `spending is <b>${m(-net)}</b> higher.`}`)
          : L('onaylanmış kayıt yok.', 'no confirmed entries.')),
      yearMode
        ? L('Bir ayın kayıtlarını görmek için aşağıdan ay seç.', 'Pick a month below to see its entries.')
        : waiting
          ? L(`${waiting} kayıt onay bekliyor. Para geçtiyse yanındaki kutuyu işaretle.`, `${waiting} ${waiting === 1 ? 'entry is' : 'entries are'} waiting. Tick the box if the money moved.`)
          : L('Yeni bir gelir ya da gider için "+ Kayıt"a dokun.', 'Tap “+ Entry” to add income or an expense.'),
    ]);
  }
  function value(p, latest, debt, tab) {
    if (!on) return;
    const m = v => whole(v, p.currency);
    if (tab === 'rent')
      return void head($('#view > .subhead'), [
        L('Bu evi bugün kiraya versek <b>piyasada kaça gider</b>, burada o yazar. Aldığımız kira Sözleşmeler’dedir.', 'What this home <b>would rent for on the market today</b>. The rent we receive is under Leases.'),
        L('Benzer bir evin kirasını duyunca "Kira değeri ekle"ye dokun.', 'Tap “Add rental value” when you hear what a similar home rents for.'),
      ]);
    head($('#view > .subhead'), [
      latest
        ? L(`Bu evin değeri <b>${m(latest.amount)}</b> (${fmtDate(latest.date)}).`, `This home is worth <b>${m(latest.amount)}</b> (${fmtDate(latest.date)}).`) + (debt > 0.5 ? L(` Kredi borcu düşünce <b>${m(latest.amount - debt)}</b> kalıyor.`, ` After the loan, <b>${m(latest.amount - debt)}</b> is left.`) : '')
        : L('Evin bugünkü değeri henüz girilmemiş.', 'No current value has been entered yet.'),
      L('Emlakçıdan ya da ilanlardan yeni bir rakam duyunca "Değer ekle"ye dokun.', 'Tap “Add value” when you hear a new figure from an agent or listings.'),
    ]);
  }
  function lease(p) {
    if (!on) return;
    const today = todayISO(p),
      c = leasesOf(p).filter(x => leaseState(p, x, today) === 'active').at(-1),
      t = c && leaseData(p).tenants.find(x => x.id === c.tenantId),
      end = c && leaseEnd(c);
    head($('#view > .subhead'), [
      c
        ? L(`Şu an ${t ? `<b data-no-i18n>${esc(t.name)}</b> oturuyor` : 'kiracı var'}, kira <b>${whole(rentAt(c, today), p.currency)}</b>. ${end === '9999-12-31' ? 'Bitiş tarihi yok.' : `Sözleşme <b>${fmtDate(end)}</b> günü bitiyor.`}`, `${t ? `<b data-no-i18n>${esc(t.name)}</b> lives here now` : 'There is a tenant now'}, rent <b>${whole(rentAt(c, today), p.currency)}</b>. ${end === '9999-12-31' ? 'No end date.' : `The lease ends on <b>${fmtDate(end)}</b>.`}`)
        : L('Şu an geçerli bir kira sözleşmesi görünmüyor.', 'There is no current lease.'),
      L('Kira kayıtları sözleşmeden kendiliğinden oluşur, ayrıca girmen gerekmez.', 'Rent entries come from the lease automatically; no need to add them.'),
    ]);
  }
  function tax(owner) {
    if (!on) return;
    const h = $('#view > .record-heading');
    head(h, [L('Seçtiğin ülke ve yıl için <b>muhasebeciye verilecek gelir ve gider dökümü</b>.', 'The <b>income and expense list for the accountant</b>, for the country and year you pick.'), L('Önce ülkeyi, sonra kişiyi seç. "Excel ve belgeleri indir" bütün paketi hazırlar.', 'Pick the country, then the person. “Download Excel and documents” prepares the whole package.')]);
    const card = $('#taxCard'),
      keep = $('.fields2', card),
      last = $('#taxExport').closest('.row'),
      els = [...card.children].filter(e => e !== keep && e !== last);
    fold(els, L('Rapor ayarları', 'Report settings'), L('Hangi evler, kredi nasıl görünsün, dönem kilidi', 'Which homes, how loans appear, period lock'), 'set');
  }
  /** Kısa tanıtım cümlesi yeten ekranlar */
  const INTRO = {
    kayit: 'Kayıtlarını görmek ya da yeni kayıt girmek için <b>eve dokun</b>.|<b>Tap a home</b> to see its entries or add a new one.',
    kayit2: 'Kartın altındaki rakam, seçili dönemde gelenden gideni çıkarınca kalan paradır.|The figure on each card is money in minus money out for the period.',
    tenants: 'Bu evin <b>şimdiki ve eski kiracıları</b>, iletişim bilgileri ve depozitoları.|<b>Current and past tenants</b> of this home, their contacts and deposits.',
    notlar: 'Bu evin <b>belgeleri ve notları</b> tek listede.|This home’s <b>documents and notes</b> in one list.',
    hatirlat: '<b>Yaklaşan ve geciken işler.</b> Üsttekilere önce bak.|<b>Upcoming and overdue tasks.</b> Start from the top.',
  };
  /** render() sonunda: başlığı olmayan ekrana tanıtım cümlesi */
  function after() {
    if (!on) return;
    const k = S.view;
    if (k === 'lease' && propById(S.propOpen)) return lease(propById(S.propOpen));
    if (!INTRO[k] || $('#view > .sv-head') || (k === 'kayit' && S.propOpen)) return;
    const a = $('#view > .record-heading') || $('#view > .subhead') || $('#view h2')?.closest('#view > *');
    head(a, [mt(INTRO[k]), INTRO[k + '2'] ? mt(INTRO[k + '2']) : '']);
  }
  /** Kayıt formu: alanların hepsi durur; tutar öne gelir, her alanın altında kısa açıklama */
  function txForm(el) {
    if (!on) return;
    const hint = (at, tr, en) => at && at.insertAdjacentHTML('beforeend', `<small class="sv-hint">${L(tr, en)}</small>`),
      fld = id => $('#' + id, el)?.closest('.fld'),
      amt = fld('fAmt'),
      date = $('.transaction-date', el);
    if (amt && date) {
      const calc = $('#fAmtCalc', el);
      date.before(amt);
      if (calc) amt.after(calc);
    }
    hint(fld('fProp'), 'Para hangi evle ilgili?', 'Which home is it for?');
    hint(amt, 'Bankada görünen tutar.', 'The amount shown at the bank.');
    hint(fld('fDate'), 'Bugün değilse gerçek günü seç.', 'Pick the real day if not today.');
    hint(fld('fCat'), 'Emin değilsen "Diğer" kalsın.', 'Leave “Other” if unsure.');
    hint(fld('fDesc'), 'Sonra tanıyacağın kısa bir ad.', 'A short name you will recognise later.');
    $('.confirm-box', el)?.insertAdjacentHTML('afterend', `<small class="sv-hint">${L('Para gerçekten geçtiyse işaretli olsun. İşaretsizse toplamlara girmez, onay bekler.', 'Keep it ticked if the money has moved. Unticked entries wait and are not counted.')}</small>`);
    hint(fld('fFile'), 'İstersen fişin fotoğrafını ekle; zorunlu değil.', 'Add a photo of the receipt if you like; optional.');
  }

  function set(v) {
    on = !!v;
    store('simple', on);
    listen();
    render();
  }
  const settingsHTML = () =>
    `<label class="mlcheck"><input type="checkbox" id="aSimple" ${on ? 'checked' : ''}> <span>${L('Basit görünüm', 'Simple view')}<small class="sv-hint">${L('Ekranlar düz bir cümleyle başlar, ayrıntılar başlıkların altında durur. Yalnız bu cihazda.', 'Screens open with a plain sentence; details sit under headings. This device only.')}</small></span></label>`;
  function bindSettings() {
    $('#aSimple').onchange = e => {
      const y = scrollY;
      set(e.target.checked);
      scrollTo(0, y);
    };
  }
  document.addEventListener('DOMContentLoaded', listen);
  return { get on() { return on; }, set, after, ozet, ozetEnd, yatirim, inflation, amort, years, loan, rentInstead, property, value, lease, tax, txForm, settingsHTML, bindSettings, inYear };
})();
