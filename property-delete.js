/* Mülkü tamamen sil (v0.2.2).
   Evin bütün kayıtları, kredileri, tekrarlayanları, hatırlatmaları, kiracıları, notları ve belgeleri birlikte silinir.
   pCloud'daki mülk klasörü sıradaki eşitlemede içindekilerle birlikte silinir (Sync.folderOps). */
'use strict';

/** Silinecekleri say (onay ekranı için). Sanal "bekleyen" kredi satırları sayılmaz. */
async function propertyFootprint(p) {
  const mine = async (store, f = () => true) =>
    (await DB.all(store)).filter(x => !x.deleted && x.propertyId === p.id && f(x));
  const ld = leaseData(p);
  return {
    tx: (await mine('tx')).length,
    docs: (await mine('docs', d => !d.sharedId)).length,
    loans: (await mine('loans')).length,
    recurring: (await mine('recurring')).length,
    reminders: (await mine('reminders')).length,
    tenants: ld.tenants.length,
    leases: ld.leases.length,
    notes: (p.notes || []).filter(n => !n.deleted).length,
  };
}

/** Asıl silme. Vergi kilidi bu işlemde aranmaz: ev bütünüyle kaldırılıyor. */
async function purgeProperty(p) {
  const now = Date.now(),
    tomb = x => ({ ...x, deleted: true, updatedAt: now });
  const mine = async store => (await DB.all(store)).filter(x => !x.deleted && x.propertyId === p.id);
  await DB.insertRaw('tx', (await mine('tx')).map(tomb), true);
  for (const store of ['loans', 'recurring', 'reminders']) await DB.insertRaw(store, (await mine(store)).map(tomb), true);
  for (const d of await mine('docs')) if (!d.sharedId) await DB.put('docs', markDocDeleted(d));
  const fresh = (await DB.get('props', p.id)) || p;
  await DB.put('props', tomb(fresh));
  const path = String(fresh.folder || '').trim();
  if (path) {
    const m = (await DB.get('meta', 'cloudFolderOps')) || { id: 'cloudFolderOps', list: [] };
    m.list = [...(m.list || []).filter(x => x.path !== path), { path, propertyId: p.id, at: now }];
    await DB.put('meta', m);
  }
  await purgeOrphanDocs(); // ortak gider belgeleri başka eve aktarılır ya da (grup bittiyse) silinir
  await loadAll();
  Sync.schedule();
  GoogleRem.schedule();
}

/** Onay ekranı: uyarı, sayım, evin adını yazarak onay. */
async function propertyDeleteDialog(p) {
  const f = await propertyFootprint(p),
    line = (n, tr, en) => (n ? `<li>${n} ${L(tr, en)}</li>` : ''),
    cloud = PCloud.conf?.token && PCloud.conf?.folderId !== undefined;
  openModal(
    `<h3>${esc(p.name)} ${L('tamamen silinsin mi?', '— delete completely?')}</h3>
    <div class="alert danger-alert"><b>${L('Geri alınamaz.', 'This cannot be undone.')}</b> ${L(
      `pCloud'daki <b>${esc(p.folder || p.name)}</b> klasörü de içindeki bütün dosyalarla birlikte silinecek (Excel'ler ve elle koyduğun dosyalar dahil).`,
      `The pCloud folder <b>${esc(p.folder || p.name)}</b> will also be deleted with every file in it (including Excel files and files you put there yourself).`,
    )}</div>
    <ul class="small">${
      line(f.tx, 'gelir/gider kaydı', 'entries') +
      line(f.docs, 'belge', 'documents') +
      line(f.loans, 'kredi', 'loans') +
      line(f.tenants, 'kiracı', 'tenants') +
      line(f.leases, 'sözleşme', 'leases') +
      line(f.recurring, 'tekrarlayan kalem', 'recurring items') +
      line(f.reminders, 'hatırlatma', 'reminders') +
      line(f.notes, 'not', 'notes') ||
      `<li>${L('Evin kendisi', 'The property itself')}</li>`
    }</ul>
    ${cloud ? '' : `<p class="small muted">${L('pCloud şu an bağlı değil; klasör, bağlanıp eşitlendiğinde silinir.', 'pCloud is not connected; the folder is deleted on the next sync.')}</p>`}
    <label class="fld"><span>${L('Onaylamak için evin adını yaz', 'Type the property name to confirm')}: <b>${esc(p.name)}</b></span><input class="inp" id="pdName" type="text" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <div class="row formfoot"><button class="btn" id="pdNo">${L('Vazgeç', 'Cancel')}</button><button class="btn danger" id="pdYes" disabled>${L('Tamamen sil', 'Delete completely')}</button></div>`,
    el => {
      const norm = x => x.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
      $('#pdName', el).oninput = e => ($('#pdYes', el).disabled = norm(e.target.value) !== norm(p.name));
      $('#pdNo', el).onclick = closeModal;
      $('#pdYes', el).onclick = async e => {
        const btn = e.currentTarget;
        if (norm($('#pdName', el).value) !== norm(p.name)) return;
        btn.disabled = true;
        try {
          await purgeProperty(p);
          closeModal();
          if (S.propId === p.id) S.propId = null;
          S.propOpen = null;
          S.view = 'kayit';
          Nav.replace();
          toast(L(`${p.name} silindi`, `${p.name} deleted`));
          render();
        } catch (err) {
          toast(err.message);
          btn.disabled = false;
        }
      };
    },
  );
}
