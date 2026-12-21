/* Notlar (v0.2.2): her eve tarihli not, etiket, dosya eki, sabitleme, isteğe bağlı bitiş tarihi ve hatırlatma.
   Notlar mülk kaydında (p.notes) durur; silinen not mezar taşı olarak kalır ki eşitlemede geri gelmesin.
   Hatırlatma, hatırlatmalar deposunda noteId ile bağlı bir kayıttır: e-postaya sadece not başlığı ve ev adı gider. */
'use strict';

const NOTE_TAGS = {
  '': 'Etiket yok|No tag',
  hoa: 'HOA|HOA',
  maint: 'Bakım|Maintenance',
  tenant: 'Kiracı|Tenant',
  bank: 'Banka|Bank',
  tax: 'Vergi|Tax',
  other: 'Diğer|Other',
};
const NOTE_PREVIEW = 10;

const liveNotes = p => (Array.isArray(p?.notes) ? p.notes : []).filter(n => n && n.id && !n.deleted);
const noteActive = (n, today = todayISO()) => !!n.until && n.date <= today && today <= n.until;
const noteExpired = (n, today = todayISO()) => !!n.until && n.until < today;
const noteReminder = n => D.reminders.find(r => r.noteId === n.id);
const noteDocs = n => D.docs.filter(d => d.noteId === n.id);

/** Sıralama: sabitlenenler (yeni üstte) → aktifler (bitişi en yakın üstte) → diğerleri (yeni üstte). */
function sortNoteItems(items, today = todayISO()) {
  const rank = x => (x.n.pinned ? 0 : noteActive(x.n, today) ? 1 : 2);
  return [...items].sort((a, b) => {
    const ra = rank(a),
      rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 1) return a.n.until.localeCompare(b.n.until);
    return b.n.date.localeCompare(a.n.date) || (b.n.updatedAt || 0) - (a.n.updatedAt || 0);
  });
}
function noteItems(props) {
  return props.flatMap(p => liveNotes(p).map(n => ({ p, n })));
}

function noteRow({ p, n }, showProp) {
  const today = todayISO(),
    tags = [];
  if (n.pinned) tags.push(`<span class="tag pin">📌 ${L('sabit', 'pinned')}</span>`);
  if (noteActive(n, today)) tags.push(`<span class="tag in">${L('aktif · bitiş', 'active · until')} ${fmtDate(n.until)}</span>`);
  else if (noteExpired(n, today)) tags.push(`<span class="tag">${L('süresi doldu', 'expired')}</span>`);
  else if (n.until && n.date > today) tags.push(`<span class="tag">${fmtDate(n.date)} ${L('başlar', 'starts')}</span>`);
  if (n.tag && NOTE_TAGS[n.tag]) tags.push(`<span class="tag">${esc(mt(NOTE_TAGS[n.tag]))}</span>`);
  const rem = noteReminder(n),
    docs = noteDocs(n).length;
  return `<div class="note-row clickable${n.pinned || noteActive(n, today) ? ' note-top' : ''}" data-note="${esc(p.id)}|${esc(n.id)}">
    <div class="note-main"><div class="t" data-no-i18n>${esc(n.title)}</div>
    ${n.body ? `<div class="note-body" data-no-i18n>${esc(n.body)}</div>` : ''}
    <div class="s">${fmtDate(n.date)}${showProp ? ' · ' + esc(p.name) : ''}${rem && rem.active !== false ? ` · ⏰ ${fmtDate(rem.date)}` : ''}${docs ? ` · 📎 ${docs}` : ''}</div>
    ${tags.length ? `<div class="note-tags">${tags.join('')}</div>` : ''}</div><span class="muted">›</span></div>`;
}

/** Not akışı: üstte sabit/aktif notlar, sonra hatırlatmalar, sonra diğer notlar. */
function notesFeedHTML(items, reminderHTML, { showProp = false, limit = 0, expanded = false, moreId = '' } = {}) {
  const today = todayISO(),
    sorted = sortNoteItems(items, today),
    top = sorted.filter(x => x.n.pinned || noteActive(x.n, today)),
    rest = sorted.filter(x => !(x.n.pinned || noteActive(x.n, today))),
    shown = limit && !expanded ? rest.slice(0, limit) : rest;
  return `${top.length ? `<div class="card note-card">${top.map(x => noteRow(x, showProp)).join('')}</div>` : ''}
    ${reminderHTML || ''}
    ${
      rest.length
        ? `<div class="card note-card">${shown.map(x => noteRow(x, showProp)).join('')}${
            limit && rest.length > limit
              ? `<button class="link note-more" id="${moreId}">${expanded ? L('Daha az göster', 'Show less') : `${L('Hepsini göster', 'Show all')} (${rest.length})`}</button>`
              : ''
          }</div>`
        : top.length
          ? ''
          : `<div class="card"><div class="empty" style="padding:10px">${L('Henüz not yok', 'No notes yet')}</div></div>`
    }`;
}
function bindNoteRows(root = document) {
  $$('[data-note]', root).forEach(
    x =>
      (x.onclick = () => {
        const [pid, nid] = x.dataset.note.split('|'),
          p = propById(pid);
        p && noteForm(p, liveNotes(p).find(n => n.id === nid));
      }),
  );
}

/** Özet'teki bölüm: bütün evlerin notları + önümüzdeki 14 günün hatırlatmaları. */
function ozetNotesHTML() {
  return `<div class="section-title spread"><span>${L('Notlar ve hatırlatmalar', 'Notes and reminders')}</span><span class="row" style="gap:6px"><button class="btn small" id="noteNewOz">+ ${L('Not', 'Note')}</button><button class="btn small" id="remAll">${L('Hatırlatmalar', 'Reminders')}</button></span></div>
    ${notesFeedHTML(noteItems(D.props), remindersCardHTML(), { showProp: true, limit: NOTE_PREVIEW, expanded: !!S.ozNotesAll, moreId: 'ozNotesMore' })}`;
}
function bindOzetNotes() {
  bindNoteRows($('#view'));
  $('#noteNewOz') &&
    ($('#noteNewOz').onclick = () => {
      const p = propById(S.propId) || D.props[0];
      p && noteForm(p, null, { choose: true });
    });
  $('#ozNotesMore') &&
    ($('#ozNotesMore').onclick = () => {
      S.ozNotesAll = !S.ozNotesAll;
      render();
    });
}

/** Evin Notlar bölümü */
function notesView() {
  const p = propById(S.propOpen || S.propId);
  if (!p) return subBack();
  const today = todayISO(),
    next = c => occurrences(c, today, addDays(today, 800))[0] || null,
    rems = D.reminders
      .filter(r => r.propertyId === p.id && r.active !== false && next(r))
      .sort((a, b) => next(a).localeCompare(next(b)));
  const remHTML = rems.length
    ? `<div class="card">${rems
        .map(
          c =>
            `<div class="due clickable" data-rem="${esc(c.id)}"><div><div class="t" data-no-i18n>⏰ ${esc(c.title)}</div><div class="s">${fmtDate(next(c))}${next(c) === today ? ' · ' + L('bugün', 'today') : ''}${c.noteId ? ' · ' + L('nottan', 'from note') : ''}</div></div><span class="muted">›</span></div>`,
        )
        .join('')}</div>`
    : '';
  $('#view').innerHTML =
    sectionHead(p, L('Notlar', 'Notes')) +
    `<div class="row" style="gap:8px;margin:4px 0 10px"><button class="btn primary" id="noteNew">+ ${L('Not', 'Note')}</button><button class="btn" id="remNewProp">+ ${L('Hatırlatma', 'Reminder')}</button></div>` +
    notesFeedHTML(noteItems([p]), remHTML) +
    `<p class="muted small">${L('Sabitlenen notlar ve bitiş tarihine kadar aktif notlar en üstte durur (Özet\'te de). Hatırlatma e-postasına sadece not başlığı ve ev adı gider.', 'Pinned notes and notes active until their end date stay on top (also on Summary). Reminder e-mails contain only the note title and property name.')}</p>`;
  $('#subBack').onclick = subBack;
  bindNoteRows($('#view'));
  $('#noteNew').onclick = () => noteForm(p);
  $('#remNewProp').onclick = () => reminderForm({ propertyId: p.id });
  $$('[data-rem]').forEach(x => (x.onclick = () => openReminder(x.dataset.rem)));
}
/** Hatırlatmayı aç: nota bağlıysa notu, değilse hatırlatma formunu */
function openReminder(id) {
  const r = D.reminders.find(x => x.id === id);
  if (!r) return;
  const p = r.noteId && propById(r.propertyId),
    n = p && liveNotes(p).find(x => x.id === r.noteId);
  if (n) return noteForm(p, n);
  reminderForm(r);
}

async function saveNotes(pid, fn) {
  const fresh = await DB.get('props', pid);
  if (!fresh || fresh.deleted) throw Error(L('Ev bulunamadı.', 'Property not found.'));
  await save('props', { ...fresh, notes: fn(Array.isArray(fresh.notes) ? fresh.notes : []) });
}

/** Not formu. choose: ev seçimi gösterilir (Özet'ten eklerken). */
function noteForm(p0, old = null, { choose = false } = {}) {
  const n = { date: todayISO(), title: '', body: '', tag: '', pinned: false, until: '', ...(old || {}) },
    rem = old ? noteReminder(old) : null,
    docs = old ? noteDocs(old) : [];
  openModal(
    `<h3>${old ? L('Notu düzenle', 'Edit note') : L('Yeni not', 'New note')}</h3>
    <div class="mlform">
    ${choose && !old ? `<label class="fld"><span>${L('Ev', 'Property')}</span><select class="sel" id="nProp">${propertyOptions(D.props, p0.id)}</select></label>` : `<p class="small muted" style="margin:0 0 8px">${esc(p0.name)}</p>`}
    <div class="fields2"><label class="fld"><span>${L('Tarih', 'Date')}</span><input class="inp" type="date" id="nDate" value="${esc(n.date)}"></label>
    <label class="fld"><span>${L('Etiket', 'Tag')}</span><select class="sel" id="nTag">${Object.entries(NOTE_TAGS)
      .map(([k, v]) => `<option value="${k}" ${k === (n.tag || '') ? 'selected' : ''}>${esc(mt(v))}</option>`)
      .join('')}</select></label></div>
    <label class="fld"><span>${L('Başlık', 'Title')}</span><input class="inp" id="nTitle" type="text" maxlength="120" value="${esc(n.title)}" placeholder="${L('Örn. HOA toplantısı – Zoom şifresi için ticket açıldı', 'E.g. HOA meeting – ticket opened for Zoom password')}"></label>
    <label class="fld"><span>${L('Not', 'Note')}</span><textarea class="inp" id="nBody" rows="5" maxlength="5000">${esc(n.body || '')}</textarea></label>
    <label class="checks"><label><input type="checkbox" id="nPin" ${n.pinned ? 'checked' : ''}> 📌 ${L('Sabitle (en üstte dursun)', 'Pin (keep on top)')}</label></label>
    <label class="fld"><span>${L('Bitiş tarihi (isteğe bağlı) — o güne kadar aktif, en üstte', 'End date (optional) — active and on top until then')}</span><input class="inp" type="date" id="nUntil" value="${esc(n.until || '')}"></label>
    <label class="checks"><label><input type="checkbox" id="nRem" ${rem && rem.active !== false ? 'checked' : ''}> ⏰ ${L('Hatırlat', 'Remind me')}</label></label>
    <div class="fields2" id="nRemBox" ${rem && rem.active !== false ? '' : 'hidden'}><label class="fld"><span>${L('Hatırlatma tarihi', 'Reminder date')}</span><input class="inp" type="date" id="nRemDate" value="${esc(rem?.date || n.until || n.date)}"></label>
    <label class="fld"><span>${L('Kaç gün önce (virgülle)', 'Days before (comma separated)')}</span><input class="inp" id="nRemOff" inputmode="numeric" value="${esc(rem ? offsetsOf(rem).join(', ') : '0')}"></label></div>
    <div class="section-title">${L('Ekler', 'Attachments')}</div>
    <div id="nDocs">${
      docs
        .map(
          d =>
            `<div class="spread doc-row"><button class="link document-name" data-ndopen="${esc(d.id)}">${esc(d.filename)}</button><button class="btn small danger" data-nddel="${esc(d.id)}">${L('Sil', 'Delete')}</button></div>`,
        )
        .join('') || `<p class="small muted">${L('Ek yok', 'No attachments')}</p>`
    }</div>
    <label class="fld"><span>${L('Dosya ekle (PDF / fotoğraf)', 'Add file (PDF / photo)')}</span><input class="inp" type="file" id="nFiles" multiple accept="application/pdf,image/*"></label>
    <p class="small muted">${L('Şifre gibi bilgileri nota yazma: notlar pCloud\'a eşitlenir.', 'Do not store passwords in notes: notes sync to pCloud.')}</p>
    <div class="row formfoot">${old ? `<button class="btn danger" id="nDel">${L('Sil', 'Delete')}</button><button class="btn" id="nCal">📅 ${L('Takvime ekle', 'Add to calendar')}</button>` : ''}<button class="btn" id="nNo">${L('Vazgeç', 'Cancel')}</button><button class="btn primary" id="nSave">${L('Kaydet', 'Save')}</button></div>
    </div>`,
    el => {
      $('#nNo', el).onclick = closeModal;
      $('#nCal', el) && ($('#nCal', el).onclick = () => calendarDialog(noteEvent(p0, old)));
      $('#nRem', el).onchange = e => ($('#nRemBox', el).hidden = !e.target.checked);
      $$('[data-ndopen]', el).forEach(
        b =>
          (b.onclick = async () => {
            try {
              const d = await DB.get('docs', b.dataset.ndopen);
              await deliver(d.blob || new Blob([await downloadCloudDocument(d, d.size)], { type: d.mime }), d.filename);
            } catch (e) {
              toast(e.message);
            }
          }),
      );
      $$('[data-nddel]', el).forEach(
        b =>
          (b.onclick = async () => {
            if (!confirm(L('Ek silinsin mi? pCloud\'daki dosya da silinir.', 'Delete attachment? The pCloud file is deleted too.'))) return;
            await deleteDoc(b.dataset.nddel);
            b.closest('.doc-row').remove();
            toast(L('Ek silindi', 'Attachment deleted'));
          }),
      );
      $('#nSave', el).onclick = async e => {
        const btn = e.currentTarget,
          p = choose && !old ? propById($('#nProp', el).value) : propById(p0.id),
          date = $('#nDate', el).value,
          title = $('#nTitle', el).value.trim().replace(/\s+/g, ' '),
          until = $('#nUntil', el).value,
          remOn = $('#nRem', el).checked,
          remDate = $('#nRemDate', el).value,
          files = [...($('#nFiles', el).files || [])];
        if (!p) return toast(L('Ev seç.', 'Choose a property.'));
        if (!Mortgage.valid(date)) return toast(L('Geçerli bir tarih seç.', 'Choose a valid date.'));
        if (!title) return toast(L('Başlık gerekli.', 'Title required.'));
        if (until && (!Mortgage.valid(until) || until < date))
          return toast(L('Bitiş tarihi notun tarihinden önce olamaz.', 'End date cannot be before the note date.'));
        let offsets = [0];
        if (remOn) {
          if (!Mortgage.valid(remDate)) return toast(L('Hatırlatma tarihi seç.', 'Choose a reminder date.'));
          const parts = $('#nRemOff', el).value.trim().split(/[\s,;]+/).filter(Boolean);
          if (parts.some(x => !/^\d{1,3}$/.test(x) || +x > 730)) return toast(L('Gün sayıları 0–730 olmalı.', 'Days must be 0–730.'));
          offsets = parts.length ? [...new Set(parts.map(Number))].sort((a, b) => b - a) : [0];
        }
        const checked = [];
        try {
          for (const f of files) checked.push({ f, doc: await checkedDocument(f) });
        } catch (err) {
          return toast(err.message);
        }
        btn.disabled = true;
        try {
          const note = {
            ...(old || {}),
            id: old?.id || uid(),
            date,
            title,
            body: $('#nBody', el).value.trim(),
            tag: $('#nTag', el).value,
            pinned: $('#nPin', el).checked,
            until: until || '',
            createdBy: old?.createdBy || who(),
            updatedAt: Date.now(),
          };
          if (old) note.editedBy = who();
          await saveNotes(p.id, list => [...list.filter(x => x.id !== note.id), note]);
          if (remOn)
            await save('reminders', {
              ...(rem || {}),
              id: rem?.id || uid(),
              noteId: note.id,
              propertyId: p.id,
              title,
              date: remDate,
              repeat: 'none',
              offsets,
              active: true,
            });
          else if (rem) await softDelete('reminders', { ...rem });
          for (const { f, doc } of checked) {
            const id = uid(),
              name = safeName(f.name.replace(/\.[^.]+$/, '')) || L('Not eki', 'Note file');
            await save('docs', {
              id,
              propertyId: p.id,
              noteId: note.id,
              kind: 'note',
              date,
              path: docPath(p, date, 'note'),
              filename: `${date}_${name}_${id.slice(0, 8)}.${doc.extension}`,
              mime: doc.mime,
              size: f.size,
              blob: doc.blob,
              status: 'pending',
              createdBy: who(),
              createdAt: Date.now(),
            });
          }
          // Tarih değiştiyse eski eklerin yeri de değişir (yıl klasörü)
          for (const d of noteDocs(note)) if (d.date !== date) await updateNoteDocDate(d.id, p, date);
          closeModal();
          toast(L('Not kaydedildi', 'Note saved'));
          render();
        } catch (err) {
          toast(err.message);
          btn.disabled = false;
        }
      };
      old &&
        ($('#nDel', el).onclick = async () => {
          const nd = noteDocs(old).length;
          if (
            !(await confirmBox(
              L(
                `Not silinsin mi?${nd ? ` ${nd} ek de pCloud'dan silinir.` : ''}${rem ? ' Hatırlatması da silinir.' : ''}`,
                `Delete note?${nd ? ` ${nd} attachment(s) are deleted from pCloud too.` : ''}${rem ? ' Its reminder is deleted too.' : ''}`,
              ),
            ))
          )
            return;
          for (const d of noteDocs(old)) await deleteDoc(d.id);
          if (rem) await softDelete('reminders', { ...rem });
          await saveNotes(p0.id, list => [
            ...list.filter(x => x.id !== old.id),
            { id: old.id, date: old.date, deleted: true, updatedAt: Date.now() },
          ]);
          toast(L('Not silindi', 'Note deleted'));
          render();
        });
    },
  );
}

/** Not eki: notun tarihi değişince belgenin tarihi ve olması gereken klasörü güncellenir (pCloud'da taşınır). */
async function updateNoteDocDate(id, p, date) {
  const d = await DB.get('docs', id);
  if (!d || d.deleted) return;
  const from = d.path;
  d.date = date;
  d.path = docPath(p, date, 'note');
  if (from !== d.path && d.cloudFileId && d.status === 'cloud') {
    d.cloudFromPath = d.cloudFromPath || from;
    d.cloudOp = 'move';
  }
  await save('docs', d);
}
