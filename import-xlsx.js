'use strict';

const RentalImport = (() => {
  const months = [
    'ocak',
    'şubat',
    'mart',
    'nisan',
    'mayıs',
    'haziran',
    'temmuz',
    'ağustos',
    'eylül',
    'ekim',
    'kasım',
    'aralık',
  ];
  const normalize = value =>
    String(value ?? '')
      .trim()
      .toLocaleLowerCase('tr');

  async function readArchive(file) {
    if (!file.size || file.size > 12 * 1024 * 1024)
      throw new Error('En fazla 12 MB büyüklüğünde bir Excel dosyası seç.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer);
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < Math.max(0, bytes.length - 65557)) throw new Error('Excel dosyası okunamadı.');
    const entries = new Map();
    let offset = view.getUint32(end + 16, true);
    const count = view.getUint16(end + 10, true);
    if (count > 256) throw new Error('Excel dosyasında çok fazla bölüm var.');
    const decoder = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('Excel dizini geçersiz.');
      const nameLength = view.getUint16(offset + 28, true);
      const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
      entries.set(name, {
        method: view.getUint16(offset + 10, true),
        packed: view.getUint32(offset + 20, true),
        size: view.getUint32(offset + 24, true),
        local: view.getUint32(offset + 42, true),
      });
      offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    let total = 0;
    return async name => {
      const entry = entries.get(name);
      if (!entry) return null;
      if (entry.size > 2 * 1024 * 1024 || (total += entry.size) > 16 * 1024 * 1024)
        throw new Error('Excel açma boyutu sınırı aşıldı.');
      const local = entry.local;
      if (view.getUint32(local, true) !== 0x04034b50) throw new Error('Excel bölümü geçersiz.');
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      if (start + entry.packed > bytes.length) throw new Error('Excel bölümü eksik.');
      const data = bytes.subarray(start, start + entry.packed);
      let xmlBytes = data;
      if (entry.method === 8) {
        const reader = new Blob([data])
          .stream()
          .pipeThrough(new DecompressionStream('deflate-raw'))
          .getReader();
        xmlBytes = new Uint8Array(entry.size);
        let written = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (written + value.length > entry.size) {
            await reader.cancel();
            throw new Error('Excel açma boyutu doğrulanamadı.');
          }
          xmlBytes.set(value, written);
          written += value.length;
        }
        if (written !== entry.size) throw new Error('Excel bölümü eksik.');
      } else if (entry.method !== 0 || data.length !== entry.size)
        throw new Error('Excel sıkıştırma biçimi desteklenmiyor.');
      const xml = new DOMParser().parseFromString(decoder.decode(xmlBytes), 'application/xml');
      if (xml.querySelector('parsererror') || xml.doctype) throw new Error('Excel XML bölümü geçersiz.');
      return xml;
    };
  }

  function readRows(sheet, strings) {
    return Array.from(sheet.getElementsByTagNameNS('*', 'row'), row => {
      const values = {};
      for (const cell of row.getElementsByTagNameNS('*', 'c')) {
        const key = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const stored = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent;
        const type = cell.getAttribute('t');
        if (key)
          values[key] =
            type === 's'
              ? strings[Number(stored)]
              : type === 'inlineStr'
                ? Array.from(cell.getElementsByTagNameNS('*', 't'), el => el.textContent).join('')
                : stored === undefined
                  ? ''
                  : !type || type === 'n'
                    ? Number(stored)
                    : stored;
      }
      return values;
    });
  }

  function legacyRows(rows, month, year) {
    const records = [];
    const header = rows.findIndex(
      r =>
        ['A', 'B'].some(key => normalize(r[key]) === 'açıklama') &&
        ['D', 'E'].some(key => normalize(r[key]) === 'açıklama'),
    );
    if (header < 0)
      throw new Error(
        'Aylık sayfa biçimi tanınmadı. Beklenen düzen gelir ve giderin yan yana olduğu eski defter.',
      );
    const shifted = normalize(rows[header].B) === 'açıklama';
    const [inLabel, inAmount, outLabel, outAmount] = shifted ? ['B', 'C', 'E', 'F'] : ['A', 'B', 'D', 'E'];
    for (const row of rows.slice(header + 1)) {
      if ([row[inLabel], row[outLabel]].some(value => normalize(value) === 'toplam')) break;
      for (const [type, label, amount] of [
        ['in', row[inLabel], row[inAmount]],
        ['out', row[outLabel], row[outAmount]],
      ]) {
        const desc = String(label ?? '').trim();
        if (!desc && (amount === '' || amount === undefined)) continue;
        if (!desc || !Number.isFinite(amount) || amount < 0)
          throw new Error('Bir işlem satırında açıklama veya sayısal tutar eksik.');
        if (!amount) continue;
        records.push({
          type,
          desc,
          amount,
          date: `${year}-${String(month).padStart(2, '0')}-01`,
          monthOnly: true,
        });
      }
    }
    return records;
  }

  async function read(file, year) {
    const archive = await readArchive(file);
    const [book, links, shared] = await Promise.all([
      archive('xl/workbook.xml'),
      archive('xl/_rels/workbook.xml.rels'),
      archive('xl/sharedStrings.xml'),
    ]);
    if (!book || !links) throw new Error('Excel çalışma kitabı eksik.');
    const targets = new Map(
      Array.from(links.getElementsByTagNameNS('*', 'Relationship'), link => [
        link.getAttribute('Id'),
        link.getAttribute('Target'),
      ]),
    );
    const strings = shared
      ? Array.from(shared.getElementsByTagNameNS('*', 'si'), item =>
          Array.from(item.getElementsByTagNameNS('*', 't'), el => el.textContent).join(''),
        )
      : [];
    const records = [];
    for (const sheet of book.getElementsByTagNameNS('*', 'sheet')) {
      const month = months.indexOf(normalize(sheet.getAttribute('name'))) + 1;
      if (!month) continue;
      const target = targets.get(sheet.getAttribute('r:id'));
      const path = target?.startsWith('/') ? target.slice(1) : `xl/${target}`;
      if (!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path)) throw new Error('Geçersiz Excel sayfa yolu.');
      const page = await archive(path);
      if (!page) throw new Error('Aylık sayfa bulunamadı.');
      const rows = readRows(page, strings);
      const heading = rows.find(row => [row.A, row.B].some(value => normalize(value) === months[month - 1]));
      const printedYear = Number(heading?.D || heading?.F);
      if (printedYear >= 1900 && printedYear <= 2200 && printedYear !== year)
        throw new Error('Seçilen yıl ve Excel başlığı farklı.');
      records.push(...legacyRows(rows, month, year));
    }
    if (!records.length) throw new Error('İçe alınabilecek aylık işlem bulunamadı.');
    return records;
  }

  return { read, legacyRows };
})();
