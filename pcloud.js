/* pCloud bağlantısı — OAuth token akışı (client secret YOK).
   Uygulama sadece "Mülk Defteri" (eski adıyla "Kira Defteri") klasöründe çalışır. */
(function (global) {
  'use strict';
  const CLIENT_ID = 'IfAWCVITi0B';
  const DATA_DIR = '_veri';
  const DATA_FILE = 'kira-defteri.json';

  const ls = {
    get(k) {
      try {
        return JSON.parse(localStorage.getItem(k));
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
  };

  const API_HOSTS = ['api.pcloud.com', 'eapi.pcloud.com'];
  const randomState = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  /** Cevap gelmeyen istek eşitlemeyi sonsuza dek bekletmesin. Yüklemede süre dosya boyuna göre uzar (en az 20 KB/sn varsayılır). */
  const timeLimit = (bytes = 0) =>
    typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(45000 + Math.round(bytes / 20)) : undefined;
  const timedOut = e => e?.name === 'TimeoutError' || e?.name === 'AbortError';
  const lateError = method => Object.assign(new Error(`pCloud zamanında cevap vermedi (${method})`), { late: true });
  class PCError extends Error {
    constructor(code, msg) {
      super(`pCloud ${code}: ${msg}`);
      this.code = code;
    }
  }

  const PC = {
    CLIENT_ID,
    DATA_DIR,
    DATA_FILE,
    async restore() {
      const c = ls.get('pcloud') || {};
      if (c.token) {
        this.conf = c;
        await this.persist();
        return;
      }
      const box = await DB.get('meta', 'pcVault');
      if (box && box.uid === c.uid && box.at === c.connectedAt && box.host === c.host) {
        try {
          this.secret = new TextDecoder().decode(
            await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, box.key, box.data),
          );
        } catch {
          this.secret = '';
        }
      }
    },
    async persist() {
      const c = this.conf;
      if (!c.token) return DB.put('meta', { id: 'pcVault' });
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(c.token),
      );
      return DB.put('meta', { id: 'pcVault', at: c.connectedAt, host: c.host, uid: c.uid, key, iv, data });
    },
    get conf() {
      return { ...ls.get('pcloud'), token: this.secret || '' };
    },
    set conf(v) {
      const { token, ...rest } = v;
      this.secret = token || '';
      ls.set('pcloud', rest);
    },
    connected() {
      return !!this.conf.token;
    },
    redirectUri() {
      return new URL('./', location.href).href.split('#')[0].split('?')[0];
    },

    login() {
      const state = randomState();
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
      const want = ls.get('pcloudState');
      ls.set('pcloudState', null);
      // Bu cihazda başlatılmamış bir giriş dönüşünü asla kabul etme (başkasının hazırladığı bağlantıya karşı koruma)
      if (!want || h.get('state') !== want)
        throw new Error('Giriş doğrulanamadı. Ayarlar > pCloud ile bağlan üzerinden tekrar dene.');
      const host = h.get('hostname') || (h.get('locationid') === '2' ? 'eapi.pcloud.com' : 'api.pcloud.com');
      const token = h.get('access_token');
      if (!API_HOSTS.includes(host)) throw new Error('Beklenmeyen pCloud sunucusu: ' + host);
      if (!token || !/^[A-Za-z0-9._~-]{10,}$/.test(token))
        throw new Error('pCloud geçersiz bir anahtar döndürdü. Tekrar dene.');
      this.conf = { token, host, uid: h.get('uid'), connectedAt: Date.now() };
      return true;
    },
    disconnect() {
      this.conf = {};
      this._ids = {};
      return this.persist();
    },

    async call(method, params = {}, body) {
      const c = this.conf;
      if (!c.token) throw new Error('pCloud bağlı değil');
      if (!API_HOSTS.includes(c.host))
        throw new Error('pCloud sunucusu geçersiz; bağlantıyı kesip yeniden bağlan.');
      const u = new URL(`https://${c.host}/${method}`);
      for (const [k, v] of Object.entries(params))
        if (v !== undefined && v !== null) u.searchParams.set(k, v);

      // Anahtar başlıkta değil POST gövdesinde gider: pCloud'un CORS izni 'Authorization' başlığını kapsamıyor,
      // Firefox ve Edge isteği daha göndermeden durduruyor. Gövdede olduğu için adrese de yazılmaz.
      const form = body ? new FormData() : new URLSearchParams();
      form.append('access_token', c.token); // pCloud: alanlar dosyadan önce gelmeli
      if (body) for (const [k, v] of body) form.append(k, v);

      let r,
        size = 0;
      if (body) for (const v of body.values()) size += v.size || 0;
      try {
        r = await fetch(u.href, {
          signal: timeLimit(size),
          method: 'POST',
          body: form,
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        });
      } catch (e) {
        if (timedOut(e)) throw lateError(method);
        throw new Error(`pCloud'a ulaşılamadı (${method}): ${e.message}`);
      }
      let j;
      try {
        j = await r.json();
      } catch (e) {
        if (timedOut(e)) throw lateError(method);
        throw new Error(`pCloud beklenmeyen yanıt verdi (${method}, HTTP ${r.status})`);
      }
      if (j.result !== 0) {
        if (j.result === 2094 || j.result === 1000 || j.result === 2000) {
          /* geçersiz token */
        }
        throw new PCError(j.result, j.error || 'bilinmeyen hata');
      }
      return j;
    },

    async userinfo() {
      return this.call('userinfo');
    },
    async rootFolders() {
      const j = await this.call('listfolder', { folderid: 0 });
      return (j.metadata.contents || []).filter(x => x.isfolder);
    },
    /** Uygulama klasörünü bul: "Mülk Defteri" ya da eski adı "Kira Defteri" (yoksa null) */
    async findAppFolder() {
      const fs = await this.rootFolders();
      const names = ['mülk defteri', 'kira defteri'];
      for (const n of names) {
        const f = fs.find(x => x.name.toLocaleLowerCase('tr') === n);
        if (f) return f;
      }
      return null;
    },
    setFolder(f) {
      const c = this.conf;
      c.folderId = f.folderid;
      c.folderName = f.name;
      this.conf = c;
      this._ids = {};
    },

    _ids: {},
    /** Uygulama klasörünün altında "a/b/c" yolunu oluştur, son klasör id'sini döndür */
    async ensurePath(rel) {
      const root = this.conf.folderId;
      if (root === undefined) throw new Error('pCloud klasörü seçilmedi');
      let id = root,
        acc = '';
      for (const seg of rel.split('/').filter(Boolean)) {
        acc += '/' + seg;
        if (this._ids[acc]) {
          id = this._ids[acc];
          continue;
        }
        const j = await this.call('createfolderifnotexists', { folderid: id, name: seg });
        id = j.metadata.folderid;
        this._ids[acc] = id;
      }
      return id;
    },
    /** "a/b/c" yolunun klasör id'si; klasör yoksa null (hiçbir şey oluşturmaz) */
    /** Bu oturumda silinen klasörler: pCloud bir süre listede göstermeye devam edebilir */
    goneFolders: new Set(),
    async findPath(rel) {
      const root = this.conf.folderId;
      if (root === undefined) throw new Error('pCloud klasörü seçilmedi');
      let id = root,
        acc = '';
      for (const seg of rel.split('/').filter(Boolean)) {
        acc += '/' + seg;
        if (this._ids[acc]) {
          id = this._ids[acc];
          continue;
        }
        let j;
        try {
          j = await this.call('listfolder', { folderid: id });
        } catch (e) {
          if (e.code === 2005) return null; // klasör silinmiş (liste gecikmeli göstermiş olabilir)
          throw e;
        }
        const f = (j.metadata.contents || []).find(x => x.isfolder && x.name === seg && !this.goneFolders.has(x.folderid));
        if (!f) return null;
        id = f.folderid;
        this._ids[acc] = id;
      }
      return id;
    },
    async findFile(folderid, name) {
      const j = await this.call('listfolder', { folderid });
      return (j.metadata.contents || []).find(x => !x.isfolder && x.name === name) || null;
    },
    async upload(folderid, filename, blob) {
      const fd = new FormData();
      fd.append('file', blob, filename);
      const j = await this.call('uploadfile', { folderid, filename, nopartial: 1 }, fd);
      return j.metadata[0];
    },
    ownBridge: () => (location.protocol === 'https:' && !/(^|\.)github\.io$/.test(location.hostname) ? location.origin + '/kopru' : ''),
    /** Okuma yöntemleri — sırayla denenir; çalışan hatırlanır */
    bridge() {
      const b = ls.get('workerUrl');
      // Uygulama kendi adresinden sunuluyorsa köprü de oradadır; ayrıca girilmiş adres varsa o geçerlidir
      if (!b) return PC.ownBridge();
      if (b !== ls.get('approvedBridge')) return '';
      try {
        const u = new URL(String(b));
        return u.protocol === 'https:' ? (u.origin + u.pathname).replace(/\/+$/, '') : '';
      } catch {
        return '';
      }
    },
    /** Dosyayı bayt olarak oku (köprü üzerinden; tarayıcıdan doğrudan okuma pCloud'da engelli) */
    async readBytes(fileid, maxBytes = 100 * 1024 * 1024) {
      const b = PC.bridge();
      if (!b) throw new Error('Köprü adresi girilmedi (Ayarlar > Köprü ve kurlar)');
      if (!Number.isSafeInteger(Number(fileid))) throw new Error('Geçersiz dosya numarası');
      const c = PC.conf;
      const r = await fetch(`${b}/read?host=${encodeURIComponent(c.host)}&fileid=${Number(fileid)}`, {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + c.token },
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
      if (!r.ok || !r.body) {
        let m = 'HTTP ' + r.status;
        try {
          m = (await r.json()).error || m;
        } catch {}
        throw new Error(m);
      }
      const reader = r.body.getReader();
      const chunks = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > maxBytes) {
          await reader.cancel();
          throw new Error('Dosya beklenenden büyük');
        }
        chunks.push(value);
      }
      return new Uint8Array(await new Blob(chunks).arrayBuffer());
    },
    readMethods: {
      async kopru(fileid) {
        const b = PC.bridge();
        if (!b) throw new Error('köprü adresi girilmedi');
        const c = PC.conf;
        const r = await fetch(`${b}/read?host=${encodeURIComponent(c.host)}&fileid=${fileid}`, {
          signal: timeLimit(),
          redirect: 'error',
          headers: { Authorization: 'Bearer ' + c.token },
          referrerPolicy: 'no-referrer',
        });
        if (!r.ok) {
          let m = 'HTTP ' + r.status;
          try {
            m = (await r.json()).error || m;
          } catch {}
          throw new Error(m);
        }
        return r.text();
      },
      async getfilelink(fileid) {
        const j = await PC.call('getfilelink', { fileid });
        const r = await fetch(`https://${j.hosts[0]}${j.path}`, { referrerPolicy: 'no-referrer', signal: timeLimit() });
        if (!r.ok) throw new Error('indirme ' + r.status);
        return r.text();
      },

      /** Son çare; başlıkla çalışır, yalnız iPhone'da (pCloud bu yöntemde anahtarı gövdeden kabul etmiyor) */
      async gettextfile_header(fileid) {
        if (!API_HOSTS.includes(PC.conf.host)) throw Error('Invalid host');
        const c = PC.conf;
        const u = new URL(`https://${c.host}/gettextfile`);
        u.searchParams.set('fileid', fileid);
        return PC._textOrErr(
          await fetch(u.href, {
            signal: timeLimit(),
            redirect: 'error',
            referrerPolicy: 'no-referrer',
            headers: { Authorization: 'Bearer ' + c.token },
          }),
        );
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
      const order = pref && names.includes(pref) ? [pref, ...names.filter(n => n !== pref)] : names;
      const errs = [];
      for (const n of order) {
        try {
          const t = await this.readMethods[n](fileid);
          if (pref !== n) ls.set('pcloudRead', n);
          return t;
        } catch (e) {
          errs.push(`${n}: ${e.message}`);
        }
      }
      throw new Error('Dosya okunamadı — ' + errs.join(' | '));
    },
    async remove(fileid) {
      return this.call('deletefile', { fileid });
    },
  };

  global.PCloud = PC;
})(window);
