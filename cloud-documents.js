'use strict';
/** pCloud'a yüklenmiş bir belgeyi indir (vergi paketi için). Köprü üzerinden okunur;
    boyut, yükleme anındaki boyutla birebir tutmalı. */
async function downloadCloudDocument(doc, expectedSize) {
  let fileid = doc.cloudFileId;
  if (!Number.isSafeInteger(Number(fileid)) || !fileid) {
    const found = await PCloud.findFile(await PCloud.ensurePath(doc.path), doc.filename);
    fileid = found?.fileid;
  }
  if (!Number.isSafeInteger(Number(fileid)) || !fileid)
    throw new Error('Belge pCloud’da bulunamadı (Crypto’ya taşınmış olabilir).');
  const bytes = await PCloud.readBytes(fileid, expectedSize);
  if (bytes.length !== expectedSize) throw new Error('Belge boyutu doğrulanamadı.');
  return bytes;
}
