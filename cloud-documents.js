'use strict';
async function downloadCloudDocument(document, sizeLimit) {
      const fileid = document.cloudFileId ?? (await PCloud.findFile(await PCloud.ensurePath(document.path), document.filename))?.fileid;
      if (!Number.isSafeInteger(Number(fileid)) || !fileid) throw new Error('Belge pCloud’da bulunamadı.');
      const link = await PCloud.call('getfilelink', { fileid });
      const host = link.hosts?.[0];
      if (typeof host !== 'string' || !/^[a-z0-9.-]+\.pcloud\.com$/i.test(host) ||
          typeof link.path !== 'string' || !link.path.startsWith('/')) throw new Error('Geçersiz belge adresi.');
      const url = new URL(`https://${host}${link.path}`);
      const response = await fetch(url, { cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
      if (!response.ok || !response.body) throw new Error('Belge indirilemedi.');
      const reader = response.body.getReader();
      const chunks = [];
      let length = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > sizeLimit) {
          await reader.cancel();
          throw new Error('Belge boyutu beklenen değeri aştı.');
        }
        chunks.push(value);
      }
      if (length !== sizeLimit) throw new Error('Belge boyutu doğrulanamadı.');
      return new Uint8Array(await new Blob(chunks).arrayBuffer());
    }
