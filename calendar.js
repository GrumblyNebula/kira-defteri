/* Takvime ekle (v0.2.4): olay .ics dosyası olarak verilir; iPhone "Takvime ekle" ekranını açar.
   Saat, seçilen dilimde girilir (varsayılan: evin saat dilimi) ve takvime mutlak an (UTC) olarak yazılır;
   iPhone'un takvimi bunu bulunduğun dilimde (Ayarlar > Bulunduğun saat dilimi) gösterir.
   Hiçbir veri bir sunucuya gitmez: dosya telefonda üretilir. */
'use strict';

const CAL_ALARMS = {
  '': 'Uyarı yok|No alert',
  '0': 'Olay anında|At time of event',
  '1d': '1 gün önce|1 day before',
  '1w': '1 hafta önce|1 week before',
  '30d': '30 gün önce|30 days before',
  '60d': '60 gün önce|60 days before',
};
const CAL_DURATIONS = { 1: '1 dk|1 min', 5: '5 dk|5 min', 15: '15 dk|15 min', 30: '30 dk|30 min', 60: '1 saat|1 hour' };

const longDate = (iso, loc = I18N.locale()) =>
  new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(iso + 'T00:00:00Z'),
  );

/* ---------- .ics üretimi ---------- */
const icsEsc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** RFC 5545: satırlar 75 baytı geçmez; devam satırı boşlukla başlar (UTF-8 karakter bölünmez) */
function icsFold(line) {
  const enc = new TextEncoder(),
    out = [];
  let cur = '',
    bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const icsUTC = d =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const icsDay = iso => iso.replace(/-/g, '');
const ALARM_ALLDAY = { '0': 'PT9H', '1d': '-PT15H', '1w': '-P6DT15H', '30d': '-P29DT15H', '60d': '-P59DT15H' };
const ALARM_TRIGGER = { '0': 'PT0M', '1d': '-P1D', '1w': '-P7D', '30d': '-P30D', '60d': '-P60D' };

/** ev: {uid, title, desc, date, time ('' = tüm gün), tz, minutes, alarm} */
function buildICS(ev) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mulk Defteri//TR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT'];
  lines.push('UID:' + icsEsc(ev.uid || uid()) + '@mulk-defteri');
  lines.push('DTSTAMP:' + icsUTC(new Date()));
  if (ev.time) {
    const start = zonedToDate(ev.date, ev.time, ev.tz),
      end = new Date(start.getTime() + Math.max(1, Number(ev.minutes) || 5) * 60000);
    lines.push('DTSTART:' + icsUTC(start), 'DTEND:' + icsUTC(end));
  } else {
    lines.push('DTSTART;VALUE=DATE:' + icsDay(ev.date), 'DTEND;VALUE=DATE:' + icsDay(addDays(ev.date, 1)));
    lines.push('TRANSP:TRANSPARENT');
  }
  lines.push('SUMMARY:' + icsEsc(ev.title));
  if (ev.desc) lines.push('DESCRIPTION:' + icsEsc(ev.desc));
  if (ev.alarm && ALARM_TRIGGER[ev.alarm]) {
    // Tüm gün olaylarında uyarı saat 09:00'da gelir (o gün ya da N gün önce)
    const trig = ev.time ? ALARM_TRIGGER[ev.alarm] : ALARM_ALLDAY[ev.alarm];
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc(ev.title), 'TRIGGER:' + trig, 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

/* ---------- Pencere ---------- */
/** ev: {uid, title, desc, date, time, tz, minutes, alarm} — hepsi pencerede değiştirilebilir */
function calendarDialog(ev0) {
  const ev = { time: '', minutes: 5, alarm: '', tz: homeTZ(), ...ev0 };
  openModal(
    `<h3>📅 ${L('Takvime ekle', 'Add to calendar')}</h3><div class="mlform">
    <label class="fld"><span>${L('Başlık', 'Title')}</span><input class="inp" id="cTitle" type="text" maxlength="200" value="${esc(ev.title)}"></label>
    <div class="fields2">
      <label class="fld"><span>${L('Tarih', 'Date')}</span><input class="inp" id="cDate" type="date" value="${esc(ev.date)}"></label>
      <label class="fld"><span>${L('Saat (boş = tüm gün)', 'Time (empty = all day)')}</span><input class="inp" id="cTime" type="time" value="${esc(ev.time)}"></label>
    </div>
    <label class="fld" id="cTzBox"><span>${L('Saatin girildiği dilim', 'Time zone of the time entered')}</span><select class="sel" id="cTz">${tzOptions(ev.tz)}</select></label>
    <div class="mlpreview" id="cConv"></div>
    <div class="fields2">
      <label class="fld" id="cDurBox"><span>${L('Süre', 'Duration')}</span><select class="sel" id="cDur">${Object.entries(CAL_DURATIONS)
        .map(([k, v]) => `<option value="${k}" ${+k === +ev.minutes ? 'selected' : ''}>${esc(mt(v))}</option>`)
        .join('')}</select></label>
      <label class="fld"><span>${L('Uyarı', 'Alert')}</span><select class="sel" id="cAlarm">${Object.entries(CAL_ALARMS)
        .map(([k, v]) => `<option value="${k}" ${k === ev.alarm ? 'selected' : ''}>${esc(mt(v))}</option>`)
        .join('')}</select></label>
    </div>
    <label class="fld"><span>${L('Notlar', 'Notes')}</span><textarea class="inp" id="cDesc" rows="8">${esc(ev.desc || '')}</textarea></label>
    <p class="small muted">${L('Dosya telefonda üretilir, hiçbir sunucuya gitmez. Takvim ekranı açılmazsa "Paylaş / kaydet" ile Dosyalar\'a kaydedip oradan açabilirsin.', 'The file is made on the phone and sent nowhere. If the calendar screen does not open, use "Share / save" and open it from Files.')}</p>
    <div class="row formfoot"><button class="btn" id="calNo">${L('Vazgeç', 'Cancel')}</button><button class="btn" id="cShare">${L('Paylaş / kaydet', 'Share / save')}</button><button class="btn primary" id="cOk">${L('Takvime ekle', 'Add to calendar')}</button></div></div>`,
    el => {
      const read = () => ({
        ...ev,
        title: $('#cTitle', el).value.trim() || ev.title,
        date: $('#cDate', el).value,
        time: $('#cTime', el).value,
        tz: $('#cTz', el).value,
        minutes: +$('#cDur', el).value,
        alarm: $('#cAlarm', el).value,
        desc: $('#cDesc', el).value,
      });
      const conv = () => {
        const e = read(),
          timed = !!e.time;
        $('#cTzBox', el).hidden = !timed;
        $('#cDurBox', el).hidden = !timed;
        if (!Mortgage.valid(e.date)) return ($('#cConv', el).textContent = '');
        if (!timed) return ($('#cConv', el).textContent = L(`Takvimde: ${fmtDate(e.date)} · tüm gün`, `In calendar: ${fmtDate(e.date)} · all day`));
        const at = zonedToDate(e.date, e.time, e.tz),
          home = homeTZ(),
          hd = zoneDate(home, at),
          shift = hd === e.date ? '' : hd > e.date ? L(' · ertesi gün', ' · next day') : L(' · önceki gün', ' · previous day'),
          name = (TZ_CHOICES.find(([v]) => v === home)?.[1] || home).split('|')[0].replace(/\s*\(.*\)$/, '');
        $('#cConv', el).textContent =
          e.tz === home
            ? L(`Takvimde: ${fmtDate(hd)} ${zoneTime(home, at)} (${name})`, `In calendar: ${fmtDate(hd)} ${zoneTime(home, at)} (${name})`)
            : L(`Takvimde: ${fmtDate(hd)} ${zoneTime(home, at)} (${name})${shift}`, `In calendar: ${fmtDate(hd)} ${zoneTime(home, at)} (${name})${shift}`);
      };
      ['#cDate', '#cTime', '#cTz'].forEach(s => $(s, el).addEventListener('input', conv));
      ['#cDate', '#cTime', '#cTz'].forEach(s => $(s, el).addEventListener('change', conv));
      conv();
      const file = () => {
        const e = read();
        if (!Mortgage.valid(e.date)) throw Error(L('Tarih seçin.', 'Pick a date.'));
        if (e.time && !/^\d{2}:\d{2}$/.test(e.time)) throw Error(L('Saati kontrol edin.', 'Check the time.'));
        return {
          blob: new Blob([buildICS(e)], { type: 'text/calendar;charset=utf-8' }),
          name: (safeName(e.title) || 'Takvim') + '.ics',
        };
      };
      $('#calNo', el).onclick = closeModal;
      $('#cShare', el).onclick = async () => {
        try {
          const f = file();
          await deliver(f.blob, f.name);
        } catch (err) {
          toast(err.message);
        }
      };
      $('#cOk', el).onclick = () => {
        try {
          const f = file(),
            url = URL.createObjectURL(f.blob),
            ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
          if (ios) {
            // iPhone: takvim dosyasını açmak "Takvime ekle" ekranını getirir
            const w = window.open(url, '_blank');
            if (!w) location.href = url;
          } else {
            const a = document.createElement('a');
            a.href = url;
            a.download = f.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
          }
          setTimeout(() => URL.revokeObjectURL(url), 60000);
          closeModal();
        } catch (err) {
          toast(err.message);
        }
      };
    },
  );
}

/* ---------- Olay metinleri ---------- */
const calMoney = (n, p) => fmtMoney(n, p.currency);
function tenantLine(t) {
  return tenantPeople(t)
    .map(x => {
      const extra = (x.fields || []).filter(f => f.value).map(f => `${f.name}: ${f.value}`);
      return '• ' + x.name + (extra.length ? ' · ' + extra.join(' · ') : '');
    })
    .join('\n');
}
function depositLine(p, t) {
  const rows = (t?.deposits || []).filter(x => x.kind === 'received'),
    by = {};
  for (const x of rows) {
    const k = depType(x);
    by[k] = by[k] || { sum: 0, planned: 0 };
    by[k].sum = Money.add(by[k].sum, x.amount);
    if (x.planned) by[k].planned++;
  }
  const parts = Object.entries(by).map(
    ([k, v]) =>
      depTypeShort({ type: k }) + ' ' + calMoney(v.sum, p) + (v.planned ? ` (${v.planned} ${L('taksit bekliyor', 'instalments pending')})` : ''),
  );
  return parts.length ? L('Depozito: ', 'Deposit: ') + parts.join(' · ') : '';
}
/** Önceki sözleşme aynı kiracıyla ve boşluksuz mu? */
function leaseIsRenewal(p, c) {
  return leaseData(p).leases.some(
    x => x.id !== c.id && x.tenantId === c.tenantId && x.from < c.from && leaseEnd(x) >= addDays(c.from, -1),
  );
}
function leaseSignEvent(p, c) {
  const d = leaseData(p),
    t = d.tenants.find(x => x.id === c.tenantId),
    renewal = leaseIsRenewal(p, c),
    many = tenantPeople(t).length > 1,
    rent = c.rents?.[0]?.amount,
    end = leaseEnd(c),
    lines = [
      renewal
        ? L('Halihazırdaki kiracılarla kontrat yenileme yapıldı.', 'The lease was renewed with the current tenants.')
        : many
          ? L('Yeni kiracılar ile kontrat yapıldı.', 'A lease was signed with new tenants.')
          : L('Yeni kiracı ile kontrat yapıldı.', 'A lease was signed with a new tenant.'),
      end !== '9999-12-31'
        ? L(
            `${longDate(c.from)} ve ${longDate(end)} arası için aylık ${rent ? calMoney(rent, p) : '—'} üzerinden anlaşma yapıldı.`,
            `Agreed at ${rent ? calMoney(rent, p) : '—'} per month for ${longDate(c.from)} – ${longDate(end)}.`,
          )
        : L(
            `${longDate(c.from)} tarihinden itibaren aylık ${rent ? calMoney(rent, p) : '—'} üzerinden anlaşma yapıldı (bitiş tarihi yok).`,
            `Agreed at ${rent ? calMoney(rent, p) : '—'} per month from ${longDate(c.from)} (no end date).`,
          ),
      '',
      L('Kiracılar:', 'Tenants:'),
      tenantLine(t) || '—',
    ];
  const dep = depositLine(p, t);
  if (dep) lines.push(dep);
  const changes = (c.rents || []).slice(1);
  if (changes.length)
    lines.push(
      L('Kira değişiklikleri: ', 'Rent changes: ') + changes.map(r => `${fmtDate(r.date)} → ${calMoney(r.amount, p)}`).join(' · '),
    );
  lines.push(L('Kira ödeme günü: ', 'Rent due day: ') + (c.day || Number(c.from.slice(8, 10))));
  lines.push(L('Belgeler: pCloud › ', 'Documents: pCloud › ') + docPath(p, c.from, 'contract'));
  const signed = c.signedAt ? new Date(c.signedAt) : null,
    tz = validTZ(c.signedTZ) ? c.signedTZ : propTZ(p);
  return {
    uid: 'lease-sign-' + c.id,
    title: `${p.name} - ${renewal ? L('Kontrat Yenileme', 'Lease Renewal') : L('Yeni Kontrat', 'New Lease')}`,
    desc: lines.join('\n'),
    date: signed ? zoneDate(tz, signed) : c.from,
    time: signed && c.signedTimeKnown !== false ? zoneTime(tz, signed) : '',
    tz,
    minutes: 5,
  };
}
function leaseEndEvent(p, c) {
  const t = leaseData(p).tenants.find(x => x.id === c.tenantId),
    end = leaseEnd(c);
  return {
    uid: 'lease-end-' + c.id,
    title: `${p.name} - ${L('Kontrat Bitişi', 'Lease End')}`,
    desc: [
      L(`${t?.name || '—'} ile yapılan kontrat ${longDate(end)} tarihinde sona eriyor.`, `The lease with ${t?.name || '—'} ends on ${longDate(end)}.`),
      L(`Güncel kira: aylık ${calMoney(rentAt(c, end) || c.rents?.at(-1)?.amount || 0, p)}.`, `Current rent: ${calMoney(rentAt(c, end) || c.rents?.at(-1)?.amount || 0, p)} per month.`),
      depositLine(p, t),
      L('Belgeler: pCloud › ', 'Documents: pCloud › ') + docPath(p, c.from, 'contract'),
    ]
      .filter(Boolean)
      .join('\n'),
    date: end,
    tz: propTZ(p),
    alarm: '60d',
  };
}
function leaseRaiseEvent(p, c, r) {
  const t = leaseData(p).tenants.find(x => x.id === c.tenantId),
    i = (c.rents || []).indexOf(r),
    prev = i > 0 ? c.rents[i - 1].amount : null;
  return {
    uid: 'lease-raise-' + c.id + '-' + r.date,
    title: `${p.name} - ${L('Kira Artışı', 'Rent Increase')}`,
    desc: [
      L(
        `${longDate(r.date)} itibarıyla aylık kira ${prev ? calMoney(prev, p) + ' → ' : ''}${calMoney(r.amount, p)}.`,
        `From ${longDate(r.date)} the monthly rent is ${prev ? calMoney(prev, p) + ' → ' : ''}${calMoney(r.amount, p)}.`,
      ),
      L('Kiracılar: ', 'Tenants: ') + (t?.name || '—'),
    ].join('\n'),
    date: r.date,
    tz: propTZ(p),
    alarm: '30d',
  };
}
function noteEvent(p, n) {
  const tag = n.tag && NOTE_TAGS[n.tag] ? mt(NOTE_TAGS[n.tag]) : '';
  return {
    uid: 'note-' + n.id,
    title: `${p.name} - ${n.title}`,
    desc: [n.body, tag && L('Etiket: ', 'Tag: ') + tag, n.until && L('Bitiş: ', 'Until: ') + longDate(n.until)].filter(Boolean).join('\n\n'),
    date: n.date,
    tz: propTZ(p),
  };
}
function reminderEvent(r) {
  const p = propById(r.propertyId),
    today = todayISO(),
    next = occurrences(r, today, addDays(today, 800))[0] || r.date;
  return {
    uid: 'rem-' + r.id + '-' + next,
    title: (p ? p.name + ' - ' : '') + r.title,
    desc: r.note || '',
    date: next,
    tz: p ? propTZ(p) : homeTZ(),
    alarm: '1d',
  };
}
function depositEvent(p, t, x) {
  const part = (x.note || '').match(/(\d+\/\d+)$/)?.[1];
  return {
    uid: 'dep-' + x.id,
    title: `${p.name} - ${L('Depozito Taksiti', 'Deposit Instalment')}${part ? ` (${part})` : ''}`,
    desc: [
      `${t.name} · ${depTypeShort(x)} · ${calMoney(x.amount, p)}`,
      x.planned ? L('Durum: bekleniyor', 'Status: pending') : L('Durum: alındı', 'Status: received'),
      x.note && !part ? x.note : '',
    ]
      .filter(Boolean)
      .join('\n'),
    date: x.date,
    tz: propTZ(p),
    alarm: x.planned ? '1d' : '',
  };
}
function plannedEvent(p, x) {
  return {
    uid: 'plan-' + x.r.id + '-' + x.dueDate,
    title: `${p.name} - ${x.r.desc}`,
    desc: [`${calMoney(x.r.amount, p)} · ${x.r.category || ''}`, L('Vade: ', 'Due: ') + longDate(x.dueDate)].join('\n'),
    date: x.dueDate,
    tz: propTZ(p),
    alarm: '1d',
  };
}
function pendingTxEvent(p, t) {
  return {
    uid: 'tx-' + t.id,
    title: `${p.name} - ${t.desc}`,
    desc: [`${calMoney(t.amount, p)} · ${t.category || ''}`, L('Vade: ', 'Due: ') + longDate(t.date)].join('\n'),
    date: t.date,
    tz: propTZ(p),
    alarm: '1d',
  };
}
