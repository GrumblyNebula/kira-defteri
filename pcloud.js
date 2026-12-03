/* pCloud bağlantısı — OAuth token akışı (client secret YOK).
   Uygulama sadece sahte hesaba paylaşılmış "Kira Defteri" klasöründe çalışır. */
(function (global) {
  'use strict';
  const CLIENT_ID = 'IfAWCVITi0B';
  const DATA_DIR = '_veri';
  const DATA_FILE = 'kira-defteri.json';

  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  class PCError extends Error { constructor(code, msg) { super(`pCloud ${code}: ${msg}`); this.code = code; } }

  const PC = {
    CLIENT_ID, DATA_DIR, DATA_FILE,
    get conf() { return ls.get('pcloud') || {}; },
    set conf(v) { ls.set('pcloud', v); },
    connected() { return !!this.conf.token; },
    redirectUri() { return new URL('./', location.href).href.split('#')[0].split('?')[0]; },

    login() {
      const state = Math.random().toString(36).slice(2);
      ls.set('pcloudState', state);
      const u = new URL('https://my.pcloud.com/oauth2/authorize');
      u.searchParams.set('client_id', CLIENT_ID);
      u.searchParams.set('response_type', 'token');
      u.searchParams.set('redirect_uri', this.redirectUri());
      u.searchParams.set('state', state);
      location.href = u.href;
    },
    /** Giriş dönüşünü yakala (#access_token=...). true dönerse yeni bağlanıldı. */
    handleRedirect() {
      if (!location.hash.includes('access_token=')) return false;
      const h = new URLSearchParams(location.hash.slice(1));
      history.replaceState(null, '', location.pathname + location.search);
      const want = ls.get('pcloudState'); ls.set('pcloudState', null);
      if (want && h.get('state') !== want) throw new Error('Giriş doğrulanamadı (state uyuşmuyor). Tekrar dene.');
      const host = h.get('hostname') || (h.get('locationid') === '2' ? 'eapi.pcloud.com' : 'api.pcloud.com');
      this.conf = { token: h.get('access_token'), host, uid: h.get('uid'), connectedAt: Date.now() };
      return true;
    },
    disconnect() { this.conf = {}; this._ids = {}; },

    async call(method, params = {}, body) {
      const c = this.conf; if (!c.token) throw new Error('pCloud bağlı değil');
      const u = new URL(`https://${c.host}/${method}`);
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
      u.searchParams.set('access_token', c.token);
      const r = await fetch(u.href, body ? { method: 'POST', body, referrerPolicy: 'no-referrer' } : { referrerPolicy: 'no-referrer' });
      const j = await r.json();
      if (j.result !== 0) {
        if (j.result === 2094 || j.result === 1000 || j.result === 2000) { /* geçersiz token */ }
        throw new PCError(j.result, j.error || 'bilinmeyen hata');
      }
      return j;
    },

    async userinfo() { return this.call('userinfo'); },
    async rootFolders() {
      const j = await this.call('listfolder', { folderid: 0 });
      return (j.metadata.contents || []).filter((x) => x.isfolder);
    },
    /** Paylaşılan klasörü bul: adı "Kira Defteri" olan (yoksa null) */
    async findAppFolder() {
      const fs = await this.rootFolders();
      return fs.find((f) => f.name.toLocaleLowerCase('tr') === 'kira defteri') || null;
    },
    setFolder(f) { const c = this.conf; c.folderId = f.folderid; c.folderName = f.name; this.conf = c; this._ids = {}; },

    _ids: {},
    /** Uygulama klasörünün altında "a/b/c" yolunu oluştur, son klasör id'sini döndür */
    async ensurePath(rel) {
      const root = this.conf.folderId; if (root === undefined) throw new Error('pCloud klasörü seçilmedi');
      let id = root, acc = '';
      for (const seg of rel.split('/').filter(Boolean)) {
        acc += '/' + seg;
        if (this._ids[acc]) { id = this._ids[acc]; continue; }
        const j = await this.call('createfolderifnotexists', { folderid: id, name: seg });
        id = j.metadata.folderid; this._ids[acc] = id;
      }
      return id;
    },
    async findFile(folderid, name) {
      const j = await this.call('listfolder', { folderid });
      return (j.metadata.contents || []).find((x) => !x.isfolder && x.name === name) || null;
    },
    async upload(folderid, filename, blob) {
      const fd = new FormData(); fd.append('file', blob, filename);
      const j = await this.call('uploadfile', { folderid, filename, nopartial: 1 }, fd);
      return j.metadata[0];
    },
    /** Okuma yöntemleri — sırayla denenir; çalışan hatırlanır */
    bridge() { const b = ls.get('workerUrl'); return b ? String(b).replace(/\/+$/, '') : ''; },
    readMethods: {
      async kopru(fileid) {
        const b = PC.bridge(); if (!b) throw new Error('köprü adresi girilmedi');
        const c = PC.conf;
        const r = await fetch(`${b}/read?host=${encodeURIComponent(c.host)}&fileid=${fileid}`, { headers: { Authorization: 'Bearer ' + c.token }, referrerPolicy: 'no-referrer' });
        if (!r.ok) { let m = 'HTTP ' + r.status; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
        return r.text();
      },
      async getfilelink(fileid) {
        const j = await PC.call('getfilelink', { fileid });
        const r = await fetch(`https://${j.hosts[0]}${j.path}`, { referrerPolicy: 'no-referrer' });
        if (!r.ok) throw new Error('indirme ' + r.status);
        return r.text();
      },
      async gettextfile_param(fileid) {
        const c = PC.conf; const u = new URL(`https://${c.host}/gettextfile`);
        u.searchParams.set('fileid', fileid); u.searchParams.set('access_token', c.token);
        return PC._textOrErr(await fetch(u.href, { referrerPolicy: 'no-referrer' }));
      },
      async gettextfile_header(fileid) {
        const c = PC.conf; const u = new URL(`https://${c.host}/gettextfile`);
        u.searchParams.set('fileid', fileid);
        return PC._textOrErr(await fetch(u.href, { referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + c.token } }));
      },
      async gettextfile_auth(fileid) {
        const c = PC.conf; const u = new URL(`https://${c.host}/gettextfile`);
        u.searchParams.set('fileid', fileid); u.searchParams.set('auth', c.token);
        return PC._textOrErr(await fetch(u.href, { referrerPolicy: 'no-referrer' }));
      },
    },
    async _textOrErr(r) {
      const t = await r.text();
      const m = /^\s*\{\s*"result"\s*:\s*([1-9]\d*)[\s\S]*?"error"\s*:\s*"([^"]*)"/.exec(t);
      if (m) throw new Error(`pCloud ${m[1]}: ${m[2]}`);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return t;
    },
    async readText(fileid) {
      const names = Object.keys(this.readMethods);
      const pref = ls.get('pcloudRead');
      const order = pref && names.includes(pref) ? [pref, ...names.filter((n) => n !== pref)] : names;
      const errs = [];
      for (const n of order) {
        try { const t = await this.readMethods[n](fileid); if (pref !== n) ls.set('pcloudRead', n); return t; }
        catch (e) { errs.push(`${n}: ${e.message}`); }
      }
      throw new Error('Dosya okunamadı — ' + errs.join(' | '));
    },
    async remove(fileid) { return this.call('deletefile', { fileid }); },
  };

  global.PCloud = PC;
})(window);
