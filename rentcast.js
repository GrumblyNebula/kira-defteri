/* Cihazlar arası küçük ortak dosya ve RentCast (v0.46.0)
   Shared: pCloud'da _veri/ortak.json. AU vergi mukimliği başlangıcı, RentCast sorgu sayacı ve gelen rakamlar.
           Satırlar kimlikle birleşir; telefon ve bilgisayar aynı anda yazsa da hiçbiri kaybolmaz.
   RentCast (ABD): ikinci görüş. Rakamları ev kaydına, tahmine, gelire ve vergiye karışmaz.
           Ayda bir kendiliğinden sorar; ayda en çok RC_LIMIT sorgu gider, sonrası kilitlidir.
   Anahtar yalnız bu cihazdadır; ortak dosyaya, yedeğe ve koda yazılmaz. */
'use strict';
const RC_LIMIT = 9;
const Shared = {
  st: null, // {id, resident:{v, at}, log:[{id, m, at, p, k, s}], rc:[{id, d, p, k, v, lo, hi}]}   s: 0 gönderildi, 1 sayıldı, 2 ücretsiz
  clean(o) {
    const obj = x => x && typeof x === 'object' && !Array.isArray(x),
      id = x => typeof x === 'string' && /^[\w-]{1,128}$/.test(x),
      num = x => typeof x === 'number' && Number.isFinite(x),
      opt = x => x == null || num(x),
      rows = (a, ok) => [...new Map((Array.isArray(a) ? a : []).filter(x => obj(x) && id(x.id) && ok(x)).map(x => [x.id, x])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    return {
      id: 'shared',
      resident: obj(o?.resident) && num(o.resident.at) && (o.resident.v === '' || Mortgage.valid(o.resident.v)) ? { v: o.resident.v, at: o.resident.at } : { v: '', at: 0 },
      log: rows(o?.log, x => /^\d{4}-\d{2}$/.test(x.m) && num(x.at) && [0, 1, 2].includes(x.s)),
      rc: rows(o?.rc, x => Mortgage.valid(x.d) && ['value', 'rent', 'zip'].includes(x.k) && typeof x.p === 'string' && x.p.length <= 128 && opt(x.v) && opt(x.lo) && opt(x.hi) && opt(x.s)),
    };
  },
  merge(a, b) {
    const by = new Map(a.log.map(x => [x.id, x]));
    for (const x of b.log) if (!by.has(x.id) || x.s > by.get(x.id).s) by.set(x.id, x);
    const now = mIdx(todayISO());
    return this.clean({
      resident: b.resident.at > a.resident.at || (b.resident.at === a.resident.at && b.resident.v > a.resident.v) ? b.resident : a.resident,
      log: [...by.values()].filter(x => now - mIdx(x.m) < 14),
      rc: [...a.rc, ...b.rc].filter(x => now - mIdx(x.d) < 61),
    });
  },
  async load() {
    if (this.st) return;
    const st = this.clean(await DB.get('meta', 'shared'));
    // 0.45 ve öncesi: tarih yalnız bu cihazdaydı
    const old = store('auResidentFrom');
    if (!st.resident.at && Mortgage.valid(old)) st.resident = { v: old, at: 1 };
    this.st ||= st;
  },
  async put(st) {
    this.st = st;
    store('auResidentFrom', st.resident.v || null);
    await DB.put('meta', st);
  },
  async setResident(v) {
    await this.load();
    await this.put({ ...this.st, resident: { v, at: Date.now() } });
    Sync.schedule();
  },
  /** Oku, birleştir, gerekiyorsa yaz. Uzak dosya okunamazsa hata verir: sayaç bilinmeden sorgu gitmesin */
  async sync(vid) {
    await this.load();
    const name = 'ortak.json',
      f = await PCloud.findFile(vid, name),
      txt = x => JSON.stringify([x.resident, x.log, x.rc]);
    let remote = null;
    if (f) {
      const j = JSON.parse(await PCloud.readText(f.fileid));
      if (j?.app !== 'kira-defteri-ortak') throw Error(L('ortak dosya tanınmadı', 'unknown shared file'));
      remote = this.clean(j);
    }
    const before = txt(this.st),
      next = remote ? this.merge(this.st, remote) : this.st,
      changed = txt(next) !== before;
    if (changed) await this.put(next);
    if ((!remote && (next.resident.at || next.log.length || next.rc.length)) || (remote && txt(next) !== txt(remote))) {
      const { id, ...o } = next;
      await PCloud.upload(vid, name, new Blob([JSON.stringify({ app: 'kira-defteri-ortak', ...o })], { type: 'application/json' }));
    }
    return changed ? 1 : 0;
  },
};

const RC_TYPE = { house: 'Single Family', condo: 'Condo', townhouse: 'Townhouse', apartment: 'Apartment', unit: 'Apartment', studio: 'Apartment', duplex: 'Multi-Family', villa: 'Single Family' };
const RentCast = {
  busy: false,
  month: () => todayISO().slice(0, 7),
  used() {
    const m = this.month();
    return (Shared.st?.log || []).filter(x => x.m === m && x.s !== 2).length;
  },
  left() {
    return Math.max(0, RC_LIMIT - this.used());
  },
  key: () => store('rentcastKey') || '',
  home: p => Countries.normalize(p.country) === 'US' && useOf(p) !== 'land' && !p.archived,
  address(p) {
    const a = String(specOf(p).addr || '').trim();
    return a && !/\d{5}(-\d{4})?$/.test(a) && zipOf(p) ? `${a}, ${zipOf(p)}` : a;
  },
  zip(p) {
    return zipOf(p) || (/(\d{5})(-\d{4})?$/.exec(this.address(p)) || [])[1] || '';
  },
  last(p, k) {
    return (Shared.st?.rc || []).filter(x => x.k === k && x.p === (k === 'zip' ? 'z' + this.zip(p) + '-' + (specOf(p).beds ?? '') : p.id)).sort((a, b) => a.d.localeCompare(b.d) || a.id.localeCompare(b.id)).at(-1) || null;
  },
  due(p, k) {
    return this.last(p, k)?.d.slice(0, 7) !== this.month();
  },
  query(p) {
    const s = specOf(p),
      q = { address: this.address(p), propertyType: RC_TYPE[p.propertyType] || 'Single Family' };
    if (s.beds != null) q.bedrooms = s.beds;
    // Ayrı tuvalet, ABD'de yarım banyo sayılır
    if (s.baths != null) q.bathrooms = s.baths + (s.wcs > 0 ? 0.5 * s.wcs : 0);
    if (s.m2net) q.squareFootage = Math.round(s.m2net * 10.7639);
    return q;
  },
  /** İki sekme aynı anda sormasın */
  lock(fn) {
    return navigator.locks?.request ? navigator.locks.request('rentcast', fn) : fn();
  },
  async share() {
    if (!PCloud.connected() || PCloud.conf.folderId === undefined) return;
    await Shared.sync(await PCloud.ensurePath(PCloud.DATA_DIR));
  },
  /** Sayaçta yer ayır: önce ortak dosyayla birleşir, yer varsa yazar, sonra sorgu gider */
  async take(jobs) {
    // Bu tarayıcının öteki sekmesi yazmış olabilir
    Shared.st = Shared.merge(Shared.st, Shared.clean(await DB.get('meta', 'shared')));
    try {
      await this.share();
    } catch (e) {
      throw Error(L('Ortak sorgu sayacı okunamadı, bu yüzden sorgu gönderilmedi. Önce eşitlemeyi dene. ', 'The shared query counter could not be read, so nothing was sent. Try syncing first. ') + e.message);
    }
    if (jobs.length > this.left()) throw Error(L(`Bu ay ${this.used()}/${RC_LIMIT} sorgu kullanıldı; yeterli hak kalmadı.`, `${this.used()}/${RC_LIMIT} queries used this month; not enough left.`));
    const rows = jobs.map(j => ({ id: uid(), m: this.month(), at: Date.now(), p: j.p.id, k: j.k, s: 0 }));
    await Shared.put(Shared.clean({ ...Shared.st, log: [...Shared.st.log, ...rows] }));
    await this.share();
    // Sınıra yakınken öteki cihaz da tam şu an yazmış olabilir: bekle, yeniden oku. Önce yazan geçer.
    if (PCloud.connected() && this.used() + rows.length > RC_LIMIT - 2) {
      for (let i = 0; i < 2; i++) {
        await new Promise(r => setTimeout(r, 1500));
        await this.share();
      }
      const mine = new Set(rows.map(r => r.id)),
        queue = Shared.st.log.filter(x => x.m === this.month() && x.s !== 2).sort((x, y) => x.at - y.at || x.id.localeCompare(y.id));
      if (queue.slice(RC_LIMIT).some(x => mine.has(x.id))) {
        await Shared.put(Shared.clean({ ...Shared.st, log: Shared.st.log.map(x => (mine.has(x.id) ? { ...x, s: 2 } : x)) }));
        await this.share().catch(console.warn);
        throw Error(L(`Öteki cihaz da şu an sordu; ayda ${RC_LIMIT} sınırı aşılmasın diye bu sorgu gönderilmedi.`, `Another device asked at the same moment; not sent, to stay within ${RC_LIMIT} a month.`));
      }
    }
    return rows;
  },
  async settle(row, s, result) {
    const st = Shared.st;
    await Shared.put(Shared.clean({ ...st, log: st.log.map(x => (x.id === row.id && x.s < s ? { ...x, s } : x)), rc: result ? [...st.rc, result] : st.rc }));
  },
  async ask(path, q) {
    let r;
    try {
      r = await fetch(`https://api.rentcast.io/v1/${path}?${new URLSearchParams(q)}`, { headers: { 'X-Api-Key': this.key(), Accept: 'application/json' }, referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() });
    } catch {
      // Cevap gelmedi: karşıda sayılmış olabilir, sayaçta kalır
      throw Object.assign(Error(L('RentCast tarayıcıya cevap vermedi. Sorgu sayılmış olabileceği için sayaçta kaldı.', 'RentCast did not answer. The query stays on the counter because it may have been billed.')), { stop: true });
    }
    if (!r.ok) {
      const c = r.status;
      throw Object.assign(
        Error(c === 401 || c === 403 ? L('RentCast anahtarı kabul etmedi.', 'RentCast rejected the key.') : c === 404 ? L('RentCast bu adres için rakam bulamadı.', 'RentCast has no figure for this address.') : c === 429 ? L('RentCast çok sık sorulduğunu söylüyor; biraz sonra dene.', 'RentCast says too many requests; try later.') : `RentCast: HTTP ${c}`),
        { free: true, stop: c !== 404 && c !== 400 },
      );
    }
    return r.json();
  },
  async job(p, k) {
    const num = x => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null),
      row = { id: uid(), d: todayISO(), p: p.id, k };
    if (k === 'zip') {
      const z = await this.ask('markets', { zipCode: this.zip(p), dataType: 'All', historyRange: 1 }),
        pick = (o, f) => num((o?.dataByBedrooms || []).find(x => x.bedrooms === specOf(p).beds)?.[f]) || num(o?.[f]);
      return { ...row, p: 'z' + this.zip(p) + '-' + (specOf(p).beds ?? ''), v: pick(z?.rentalData, 'medianRent'), s: pick(z?.saleData, 'medianPrice') };
    }
    const a = await this.ask(k === 'rent' ? 'avm/rent/long-term' : 'avm/value', this.query(p)),
      f = k === 'rent' ? ['rent', 'rentRangeLow', 'rentRangeHigh'] : ['price', 'priceRangeLow', 'priceRangeHigh'];
    if (!num(a?.[f[0]])) throw Error(L('RentCast cevap verdi ama rakam yok.', 'RentCast answered without a figure.'));
    return { ...row, v: num(a[f[0]]), lo: num(a[f[1]]), hi: num(a[f[2]]) };
  },
  /** jobs: [{p, k}]. Dönüş: {done, errors} */
  async run(jobs) {
    if (this.busy) throw Error(L('RentCast sorgusu sürüyor.', 'A RentCast query is already running.'));
    this.busy = true;
    try {
      return await this.lock(async () => {
        await Shared.load();
        const rows = await this.take(jobs),
          errors = [];
        let done = 0,
          stop = false;
        for (let i = 0; i < jobs.length; i++) {
          if (stop) {
            await this.settle(rows[i], 2); // hiç gönderilmedi
            continue;
          }
          try {
            const x = await this.job(jobs[i].p, jobs[i].k);
            await this.settle(rows[i], 1, x);
            done++;
          } catch (e) {
            await this.settle(rows[i], e.free ? 2 : 1);
            stop = !!e.stop;
            errors.push({ ...jobs[i], msg: e.message });
          }
        }
        await this.share().catch(() => Sync.schedule());
        return { done, errors };
      });
    } finally {
      this.busy = false;
    }
  },
  /** Ayda bir, kendiliğinden. İlk sorguyu her zaman kişi başlatır */
  async auto() {
    if (this.busy || !this.key() || !store('rcOK') || navigator.onLine === false || Sync.error) return 0;
    await Shared.load();
    const skip = store('rcSkip') || {},
      m = this.month(),
      homes = D.props.filter(p => this.home(p) && this.address(p)),
      jobs = [];
    for (const k of ['value', 'rent']) for (const p of homes) if (this.due(p, k) && skip[p.id + k] !== m) jobs.push({ p, k });
    const zips = new Set();
    for (const p of homes) {
      const z = this.zip(p) + '-' + (specOf(p).beds ?? '');
      if (/^\d{5}/.test(z) && !zips.has(z) && this.due(p, 'zip') && skip['z' + z] !== m) jobs.push({ p, k: 'zip', z: 'z' + z });
      zips.add(z);
    }
    jobs.splice(this.left());
    if (!jobs.length) return 0;
    const { done, errors } = await this.run(jobs);
    // Rakam vermeyen adresi bu ay yeniden sorma
    store('rcSkip', Object.fromEntries([...Object.entries(skip).filter(([, v]) => v === m), ...errors.map(e => [e.z || e.p.id + e.k, m])]));
    if (done && S.view === 'value') softRender();
    return done;
  },
};

/* ---------- Kart: Ev Değeri ve Kira Değeri sekmelerinde ---------- */
function rcMeterHTML() {
  const n = Math.min(RC_LIMIT, RentCast.used());
  return `<div class="rc-meter${n >= RC_LIMIT ? ' full' : ''}" role="img" aria-label="${L(`Bu ay ${RC_LIMIT} sorgudan ${n} tanesi kullanıldı`, `${n} of ${RC_LIMIT} queries used this month`)}"><span class="rc-dots" aria-hidden="true">${Array.from({ length: RC_LIMIT }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span><b>${n}/${RC_LIMIT}</b><span class="small muted">${n >= RC_LIMIT ? L('bu ayki hak bitti, ay başında açılır', 'used up; opens again next month') : L('bu ayki sorgu', 'queries this month')}</span></div>`;
}
function rcCardHTML(p, kind) {
  if (!RentCast.home(p) || !Shared.st) return '';
  const x = RentCast.last(p, kind),
    z = RentCast.last(p, 'zip'),
    zv = kind === 'rent' ? z?.v : z?.s,
    set = RentCast.key() && RentCast.address(p),
    A = kind === 'rent' ? Market.rentAnchors(p) : null,
    mine = kind === 'rent' ? (A.list.length ? Market.rent(p, todayISO(p), A)?.v : null) : Market.value(p, todayISO(p))?.v,
    d = x?.v && mine ? Math.round((x.v / mine - 1) * 100) : null,
    M = v => mkMoney(v, 'USD');
  return `<div class="spread section-title"><h3>${L('İkinci görüş: RentCast', 'Second opinion: RentCast')}</h3></div><div class="card" id="rcCard">
    ${x ? `<h3 class="rc-big">${M(x.v)}${kind === 'rent' ? ` / ${L('ay', 'month')}` : ''}</h3><p class="small muted">${x.lo && x.hi ? `${L('Aralık', 'Range')} ${M(x.lo)} – ${M(x.hi)} · ` : ''}${fmtDate(x.d)}</p>${d === null ? '' : `<p class="small">${Math.abs(d) <= 3 ? L('Yukarıdaki tahminle aynı düzeyde.', 'In line with the estimate above.') : d > 0 ? L(`Yukarıdaki tahminden %${d} yüksek.`, `${d}% above the estimate above.`) : L(`Yukarıdaki tahminden %${-d} düşük.`, `${-d}% below the estimate above.`)}</p>`}` : `<p class="small muted">${set ? L('Henüz sorulmadı.', 'Not asked yet.') : L('Anahtarını ve evin tam adresini girince ayda bir kendiliğinden sorar.', 'Enter your key and the full address; it then asks once a month by itself.')}</p>`}
    ${zv ? ms(kind === 'rent' ? `${RentCast.zip(p)} ilanlarının ortancası (kira)|Median listing in ${RentCast.zip(p)} (rent)` : `${RentCast.zip(p)} ilanlarının ortancası (satılık)|Median listing in ${RentCast.zip(p)} (sale)`, M(zv)) : ''}
    ${rcMeterHTML()}
    <div class="row mk-acts">${set ? `<button type="button" class="btn small" id="rcNow" ${RentCast.left() < 2 || RentCast.busy ? 'disabled' : ''}>${RentCast.busy ? L('Soruluyor…', 'Asking…') : L('Şimdi yenile · 2 sorgu', 'Refresh now · 2 queries')}</button>` : ''}<button type="button" class="btn small" id="rcSet">${set ? L('RentCast ayarı', 'RentCast settings') : L('RentCast’i kur', 'Set up RentCast')}</button></div>
    <p class="small muted">${L('Yalnız kıyas içindir; ana tahmini ve kayıtları değiştirmez.', 'For comparison only; it never changes the main estimate or your records.')}</p></div>`;
}
async function rcRefresh(p) {
  const { done, errors } = await RentCast.run([{ p, k: 'value' }, { p, k: 'rent' }]);
  if (done) {
    store('rcOK', true);
    const skip = store('rcSkip') || {};
    delete skip[p.id + 'value'];
    delete skip[p.id + 'rent'];
    store('rcSkip', skip);
  }
  if (S.view === 'value') softRender();
  if (!done) throw Error(errors[0]?.msg || 'RentCast');
  toast(errors.length ? errors[0].msg : L('RentCast rakamları geldi', 'RentCast figures received'), errors.length ? 6000 : 2600);
  // Öteki evlerin bu ayki sorgusu da sırasını alsın
  RentCast.auto().catch(console.warn);
}
function bindRcCard(p) {
  if ($('#rcSet')) $('#rcSet').onclick = () => rentCastForm(p);
  if ($('#rcNow'))
    $('#rcNow').onclick = async e => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = L('Soruluyor…', 'Asking…');
      try {
        await rcRefresh(p);
      } catch (err) {
        toast(err.message, 6000);
        if (S.view === 'value') render();
      }
    };
}
function rentCastForm(p) {
  const s = specOf(p);
  openModal(
    `<h3 data-help="rentcast">RentCast · ${esc(p.name)}</h3><div class="mlform"><p class="small muted">${L(`Adresin ve oda bilgilerin rentcast.io’ya gider, karşılığında tahmini değer ve kira gelir. Ayda bir kendiliğinden sorar; telefon ve bilgisayar birlikte ayda en çok ${RC_LIMIT} sorgu gönderir, sonrası kilitlidir.`, `Your address and room details go to rentcast.io, which returns an estimated value and rent. It asks once a month; phone and computer together send at most ${RC_LIMIT} queries a month, then it locks.`)}</p>
    ${rcMeterHTML()}
    <label class="fld"><span>${L('API anahtarı (yalnız bu cihazda durur)', 'API key (kept on this device only)')}</span><input class="inp" id="ml_rcKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(RentCast.key())}"></label>
    ${field('rcAddr', 'Tam adres (sokak, daire, şehir, eyalet, ZIP)|Full address (street, unit, city, state, ZIP)', s.addr || '', 'text')}
    <div class="mlpreview" id="rcOut" aria-live="polite"></div>
    <div class="row formfoot">${mb('exit', 'Kapat|Close') + mb('rcSave', 'Yalnız kaydet|Save only') + mb('rcGet', 'Kaydet ve sor (2 sorgu)|Save and ask (2 queries)', 'primary')}</div></div>`,
    root => {
      mc('exit', requestCloseModal);
      const keep = async () => {
        const key = mv('rcKey').trim(),
          addr = mv('rcAddr').trim().replace(/\s+/g, ' ');
        if (!key || !addr) throw Error(L('Anahtar ve adres gerekli.', 'Key and address are required.'));
        if (addr.length > 160) throw Error(L('Adres çok uzun.', 'The address is too long.'));
        store('rentcastKey', key);
        const fresh = propById(p.id);
        if ((specOf(fresh).addr || '') !== addr) await save('props', { ...fresh, spec: { ...specOf(fresh), addr } });
        $('#modalBody').dataset.dirty = '';
        return propById(p.id);
      };
      mc('rcSave', async () => {
        await keep();
        closeModal();
        toast(L('Kaydedildi', 'Saved'));
        render();
      });
      mc('rcGet', async () => {
        const fresh = await keep(),
          out = $('#rcOut', root);
        out.textContent = L('Soruluyor…', 'Asking…');
        try {
          await rcRefresh(fresh);
          closeModal();
          render();
        } catch (e) {
          out.textContent = '';
          const m = $('.rc-meter', root);
          if (m) m.outerHTML = rcMeterHTML();
          throw e;
        }
      });
    },
  );
}
