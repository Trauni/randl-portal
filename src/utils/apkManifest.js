/**
 * Liest package, versionCode und versionName aus einer APK (#666), ohne Fremdbibliothek.
 *
 * Eine APK ist ein ZIP. Gelesen werden nur das zentrale Verzeichnis und der Eintrag AndroidManifest.xml,
 * nicht die ganze Datei. Das Manifest liegt als binäres XML (AXML) vor: String-Pool, Ressourcen-Tabelle,
 * dann die Elemente. Gebraucht wird nur das erste Element <manifest> mit seinen Attributen.
 *
 * Grund: Beim ersten Upload stand im Formular ein höherer versionCode als in der APK; die App meldete danach
 * weiter „Update verfügbar“. Seitdem zählt nur, was in der Datei steht.
 */
const fs = require('fs');
const zlib = require('zlib');

const MANIFEST = 'AndroidManifest.xml';
const MAX_MANIFEST = 4 * 1024 * 1024;
const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

// Ressourcen-IDs aus android.R.attr, falls der Name im String-Pool fehlt (verschleierte Builds)
const ATTR_IDS = { 0x0101021b: 'versionCode', 0x0101021c: 'versionName' };

class ApkFehler extends Error {}

async function lese(fh, pos, laenge) {
  const buf = Buffer.alloc(laenge);
  const { bytesRead } = await fh.read(buf, 0, laenge, pos);
  return buf.subarray(0, bytesRead);
}

/** Rohbytes von AndroidManifest.xml aus der ZIP-Datei holen. */
async function manifestBytes(datei) {
  const fh = await fs.promises.open(datei, 'r');
  try {
    const { size } = await fh.stat();
    const endeLaenge = Math.min(size, 22 + 0xffff);
    const ende = await lese(fh, size - endeLaenge, endeLaenge);
    let eocd = -1;
    for (let i = ende.length - 22; i >= 0; i--) if (ende.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    if (eocd < 0) throw new ApkFehler('Die Datei ist kein gültiges ZIP (Verzeichnis fehlt)');

    const anzahl = ende.readUInt16LE(eocd + 10);
    const cenGroesse = ende.readUInt32LE(eocd + 12);
    const cenStart = ende.readUInt32LE(eocd + 16);
    if (cenStart + cenGroesse > size) throw new ApkFehler('Das ZIP-Verzeichnis ist beschädigt');
    const cen = await lese(fh, cenStart, cenGroesse);

    for (let p = 0, n = 0; n < anzahl && p + 46 <= cen.length; n++) {
      if (cen.readUInt32LE(p) !== CEN_SIG) throw new ApkFehler('Das ZIP-Verzeichnis ist beschädigt');
      const methode = cen.readUInt16LE(p + 10);
      const gepackt = cen.readUInt32LE(p + 20);
      const entpackt = cen.readUInt32LE(p + 24);
      const nameLaenge = cen.readUInt16LE(p + 28);
      const extraLaenge = cen.readUInt16LE(p + 30);
      const kommentarLaenge = cen.readUInt16LE(p + 32);
      const lokal = cen.readUInt32LE(p + 42);
      const name = cen.toString('utf8', p + 46, p + 46 + nameLaenge);
      p += 46 + nameLaenge + extraLaenge + kommentarLaenge;
      if (name !== MANIFEST) continue;

      if (entpackt > MAX_MANIFEST || gepackt > MAX_MANIFEST) throw new ApkFehler('AndroidManifest.xml ist unplausibel groß');
      const kopf = await lese(fh, lokal, 30);
      if (kopf.length < 30 || kopf.readUInt32LE(0) !== LOC_SIG) throw new ApkFehler('Der ZIP-Eintrag des Manifests ist beschädigt');
      const daten = await lese(fh, lokal + 30 + kopf.readUInt16LE(26) + kopf.readUInt16LE(28), gepackt);
      if (methode === 0) return daten;
      if (methode === 8) return zlib.inflateRawSync(daten, { maxOutputLength: MAX_MANIFEST });
      throw new ApkFehler(`Unbekannte Kompression im Manifest (${methode})`);
    }
    throw new ApkFehler('Die APK enthält kein AndroidManifest.xml');
  } finally {
    await fh.close();
  }
}

function stringPool(buf, start) {
  const anzahl = buf.readUInt32LE(start + 8);
  const utf8 = (buf.readUInt32LE(start + 16) & (1 << 8)) !== 0;
  const daten = start + buf.readUInt32LE(start + 20);
  const strings = [];
  for (let i = 0; i < anzahl; i++) {
    let p = daten + buf.readUInt32LE(start + 28 + i * 4);
    if (utf8) {
      if (buf[p] & 0x80) p += 2; else p += 1;          // Länge in UTF-16-Zeichen (überspringen)
      let laenge = buf[p];
      if (laenge & 0x80) { laenge = ((laenge & 0x7f) << 8) | buf[p + 1]; p += 2; } else p += 1;
      strings.push(buf.toString('utf8', p, p + laenge));
    } else {
      let laenge = buf.readUInt16LE(p);
      if (laenge & 0x8000) { laenge = ((laenge & 0x7fff) << 16) | buf.readUInt16LE(p + 2); p += 4; } else p += 2;
      strings.push(buf.toString('utf16le', p, p + laenge * 2));
    }
  }
  return strings;
}

/** Binäres AndroidManifest.xml → { package, versionCode, versionName } aus dem Element <manifest>. */
function leseManifest(buf) {
  if (buf.length < 8 || buf.readUInt16LE(0) !== 0x0003) throw new ApkFehler('AndroidManifest.xml ist kein binäres Android-XML');
  let strings = [];
  let resIds = [];
  for (let p = buf.readUInt16LE(2); p + 8 <= buf.length;) {
    const typ = buf.readUInt16LE(p);
    const groesse = buf.readUInt32LE(p + 4);
    if (groesse < 8 || p + groesse > buf.length) throw new ApkFehler('AndroidManifest.xml ist beschädigt');
    if (typ === 0x0001) strings = stringPool(buf, p);
    else if (typ === 0x0180) {
      resIds = [];
      for (let q = p + buf.readUInt16LE(p + 2); q + 4 <= p + groesse; q += 4) resIds.push(buf.readUInt32LE(q));
    } else if (typ === 0x0102) {
      const name = strings[buf.readUInt32LE(p + 20)];
      if (name !== 'manifest') throw new ApkFehler('Das erste Element im Manifest ist nicht <manifest>');
      const attrStart = p + 16 + buf.readUInt16LE(p + 24);
      const attrGroesse = buf.readUInt16LE(p + 26);
      const attrAnzahl = buf.readUInt16LE(p + 28);
      const werte = {};
      for (let i = 0; i < attrAnzahl; i++) {
        const a = attrStart + i * attrGroesse;
        const nameIdx = buf.readUInt32LE(a + 4);
        const attrName = ATTR_IDS[resIds[nameIdx]] || strings[nameIdx];
        const roh = buf.readUInt32LE(a + 8);
        const datentyp = buf[a + 15];
        const wert = buf.readUInt32LE(a + 16);
        if (datentyp === 0x03) werte[attrName] = strings[wert];
        else if (datentyp === 0x10 || datentyp === 0x11) werte[attrName] = wert;
        else if (roh !== 0xffffffff) werte[attrName] = strings[roh];
        else werte[attrName] = { datentyp, wert };
      }
      return {
        package: typeof werte.package === 'string' ? werte.package : null,
        versionCode: Number.isInteger(werte.versionCode) ? werte.versionCode : null,
        versionName: typeof werte.versionName === 'string' ? werte.versionName : null,
      };
    }
    p += groesse;
  }
  throw new ApkFehler('Im Manifest fehlt das Element <manifest>');
}

/** APK-Datei → { package, versionCode, versionName }. Wirft ApkFehler, wenn die Datei nicht lesbar ist. */
async function leseApk(datei) {
  return leseManifest(await manifestBytes(datei));
}

module.exports = { leseApk, leseManifest, manifestBytes, ApkFehler };
