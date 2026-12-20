/* Mini XLSX + ZIP yazıcı — bağımlılık yok, çevrimdışı çalışır.
   Destekler: çok sayfa, metin/sayı/tarih/formül, birleştirme, sütun genişliği,
   bölme dondurma, yatay sayfa/sığdırma ve hazır stiller. */
(function (global) {
  'use strict';

  // ---------- CRC32 + ZIP (store) ----------
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(b) {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** files: [{name, data: Uint8Array}] → Blob (zip) */
  function zip(files, mime) {
    const enc = new TextEncoder();
    const now = new Date();
    const dt = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dd = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [],
      central = [];
    let off = 0;
    for (const f of files) {
      if (
        typeof f.name !== 'string' ||
        /^[\\/]|^[A-Za-z]:/.test(f.name) ||
        /[\\\x00-\x1f]/.test(f.name) ||
        f.name.split('/').some(part => !part || part === '.' || part === '..')
      ) {
        throw new Error('ZIP dosya yolu geçersiz.');
      }
      const nm = enc.encode(f.name),
        crc = crc32(f.data),
        sz = f.data.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 0x0800, true);
      h.setUint16(10, dt, true);
      h.setUint16(12, dd, true);
      h.setUint32(14, crc, true);
      h.setUint32(18, sz, true);
      h.setUint32(22, sz, true);
      h.setUint16(26, nm.length, true);
      parts.push(new Uint8Array(h.buffer), nm, f.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x0800, true);
      c.setUint16(12, dt, true);
      c.setUint16(14, dd, true);
      c.setUint32(16, crc, true);
      c.setUint32(20, sz, true);
      c.setUint32(24, sz, true);
      c.setUint16(28, nm.length, true);
      c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + sz;
    }
    const cs = central.reduce((s, x) => s + x.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, files.length, true);
    e.setUint16(10, files.length, true);
    e.setUint32(12, cs, true);
    e.setUint32(16, off, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: mime || 'application/zip' });
  }

  // ---------- Yardımcılar ----------
  const esc = s =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  function col(n) {
    let s = '';
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function parse(ref) {
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    return { c, r: +m[2] };
  }
  function serial(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
  }

  // Stil indeksleri — örnek Excel ile aynı görünüm
  const S = {
    normal: 0,
    title: 1,
    header: 2,
    text: 3,
    money: 4,
    totalLabel: 5,
    totalMoney: 6,
    dateIn: 7,
    rateIn: 8,
    inHeader: 9,
    outHeader: 10,
    moneyIn: 11,
    center: 12,
    link: 13,
    note: 14,
    todo: 15,
    grandLabel: 16,
    grandMoney: 17,
    textIn: 18,
    estText: 19,
    estMoney: 20,
    estRate: 21,
    estDate: 22,
    estTotal: 23,
  };
  const MONEY = '#,##0.00;(#,##0.00);&quot;-&quot;';
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="${MONEY}"/><numFmt numFmtId="165" formatCode="0.0000"/><numFmt numFmtId="166" formatCode="dd.mm.yyyy"/></numFmts>
<fonts count="10">
<font><sz val="10"/><name val="Arial"/></font>
<font><b/><sz val="14"/><color rgb="FF1F3A5F"/><name val="Arial"/></font>
<font><b/><sz val="10"/><name val="Arial"/></font>
<font><sz val="10"/><color rgb="FF0000FF"/><name val="Arial"/></font>
<font><sz val="10"/><color rgb="FF008000"/><name val="Arial"/></font>
<font><i/><sz val="9"/><color rgb="FF667085"/><name val="Arial"/></font>
<font><b/><sz val="11"/><name val="Arial"/></font>
<font><sz val="10"/><name val="Arial"/></font>
<font><i/><sz val="10"/><color rgb="FF808080"/><name val="Arial"/></font>
<font><b/><i/><sz val="10"/><color rgb="FF666666"/><name val="Arial"/></font>
</fonts>
<fills count="8">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE7ECF3"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDDF0E1"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF6DEDC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFC9D6E8"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FF9AA5B1"/></left><right style="thin"><color rgb="FF9AA5B1"/></right><top style="thin"><color rgb="FF9AA5B1"/></top><bottom style="thin"><color rgb="FF9AA5B1"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="24">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="2" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="165" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="164" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="164" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="6" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="8" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="165" fontId="8" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="166" fontId="8" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="9" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  class Sheet {
    constructor(name) {
      this.name = name.replace(/[\\\/\?\*\[\]:]/g, '-').slice(0, 31);
      this.cells = new Map();
      this.merges = [];
      this.cols = [];
      this.freeze = null;
      this.landscape = false;
    }
    /** value: string | number | {f:'SUM(..)'} | {date:'YYYY-MM-DD'} | null */
    set(ref, value, style = 0) {
      if (typeof value === 'string' && typeof I18N !== 'undefined') value = I18N.t(value);
      const { c, r } = parse(ref);
      const cell = { r, c, s: style };
      if (value && typeof value === 'object' && 'f' in value) cell.f = value.f;
      else if (value && typeof value === 'object' && 'date' in value) {
        cell.v = serial(value.date);
        cell.t = 'n';
      } else if (typeof value === 'number' && isFinite(value)) {
        cell.v = value;
        cell.t = 'n';
      } else if (value !== undefined && value !== null && value !== '') {
        cell.v = String(value);
        cell.t = 's';
      }
      this.cells.set(r + ',' + c, cell);
      return this;
    }
    style(range, s) {
      // aralıktaki tüm hücrelere stil (değerleri korur)
      const [a, b] = range.split(':');
      const A = parse(a),
        B = parse(b || a);
      for (let r = A.r; r <= B.r; r++)
        for (let c = A.c; c <= B.c; c++) {
          const k = r + ',' + c;
          const ex = this.cells.get(k);
          if (ex) ex.s = s;
          else this.cells.set(k, { r, c, s });
        }
      return this;
    }
    merge(range) {
      this.merges.push(range);
      return this;
    }
    width(c, w) {
      this.cols.push({ c, w });
      return this;
    }
    xml() {
      const rows = new Map();
      for (const x of this.cells.values()) {
        if (!rows.has(x.r)) rows.set(x.r, []);
        rows.get(x.r).push(x);
      }
      let o = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`;
      if (this.landscape) o += '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>';
      o += '<sheetViews><sheetView workbookViewId="0" zoomScale="90" zoomScaleNormal="90">';
      if (this.freeze) {
        const { r } = parse(this.freeze);
        o += `<pane ySplit="${r - 1}" topLeftCell="${this.freeze}" activePane="bottomLeft" state="frozen"/>`;
      }
      o += '</sheetView></sheetViews>';
      if (this.cols.length) {
        o +=
          '<cols>' +
          this.cols
            .sort((a, b) => a.c - b.c)
            .map(({ c, w }) => `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>`)
            .join('') +
          '</cols>';
      }
      o += '<sheetData>';
      for (const r of [...rows.keys()].sort((a, b) => a - b)) {
        o += `<row r="${r}">`;
        for (const x of rows.get(r).sort((a, b) => a.c - b.c)) {
          const ref = col(x.c) + x.r;
          if (x.f) o += `<c r="${ref}" s="${x.s}"><f>${esc(x.f)}</f></c>`;
          else if (x.t === 'n') o += `<c r="${ref}" s="${x.s}"><v>${x.v}</v></c>`;
          else if (x.t === 's')
            o += `<c r="${ref}" s="${x.s}" t="inlineStr"><is><t xml:space="preserve">${esc(x.v)}</t></is></c>`;
          else o += `<c r="${ref}" s="${x.s}"/>`;
        }
        o += '</row>';
      }
      o += '</sheetData>';
      if (this.merges.length)
        o +=
          `<mergeCells count="${this.merges.length}">` +
          this.merges.map(m => `<mergeCell ref="${m}"/>`).join('') +
          '</mergeCells>';
      o += '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>';
      if (this.landscape) o += '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>';
      return o + '</worksheet>';
    }
  }

  class Workbook {
    constructor() {
      this.sheets = [];
    }
    addSheet(name) {
      if (typeof I18N !== 'undefined') name = I18N.t(name);
      const s = new Sheet(name);
      this.sheets.push(s);
      return s;
    }
    toBlob() {
      const enc = new TextEncoder(),
        files = [];
      const add = (n, s) => files.push({ name: n, data: enc.encode(s) });
      const N = this.sheets.length;
      add(
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${this.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
      );
      add(
        '_rels/.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      );
      add(
        'xl/workbook.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${this.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
      );
      add(
        'xl/_rels/workbook.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${N + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      );
      add('xl/styles.xml', STYLES);
      this.sheets.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, s.xml()));
      return zip(files, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
  }

  global.MiniXLSX = { Workbook, S, col, zip };
})(typeof window !== 'undefined' ? window : globalThis);
