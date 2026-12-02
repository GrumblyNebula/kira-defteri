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
      const r = await fetch(u.href, body ? { method: 'POST', body } : {});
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
    /** Metin dosyası oku: önce gettextfile, olmazsa getfilelink */
    async readText(fileid) {
      try {
        const c = this.conf;
        const u = new URL(`https://${c.host}/gettextfile`);
        u.searchParams.set('fileid', fileid); u.searchParams.set('access_token', c.token);
        const r = await fetch(u.href);
        const t = await r.text();
        if (r.ok && !/^\s*\{\s*"result"\s*:\s*[1-9]/.test(t)) return t;
        throw new Error('gettextfile: ' + t.slice(0, 120));
      } catch (e1) {
        const j = await this.call('getfilelink', { fileid });
        const r = await fetch(`https://${j.hosts[0]}${j.path}`);
        if (!r.ok) throw new Error('getfilelink indirme ' + r.status + ' (' + e1.message + ')');
        return r.text();
      }
    },
    async remove(fileid) { return this.call('deletefile', { fileid }); },
  };

  global.PCloud = PC;
})(window);
