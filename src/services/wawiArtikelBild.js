/**
 * Artikelbilder (#682, PR 8). Muster wie services/metallDatei.js:
 *   <ARTIKEL_BILD_DIR>/<Artikelnummer>/2026-12-11_143012_Flasche.jpg
 *   <ARTIKEL_BILD_DIR>/<Artikelnummer>/.vorschau/2026-12-11_143012_Flasche.jpg    (640 px)
 *   <ARTIKEL_BILD_DIR>/<Artikelnummer>/_geloescht/…                                (weich gelöscht)
 *   <ARTIKEL_BILD_DIR>/.tmp/                                                       (multer, vor dem Verschieben)
 * Nur Fotos (JPEG, PNG, WebP, HEIC), Typ aus der Endung und den ersten Bytes. Die Bilder des Shops bleiben getrennt.
 */
const fs = require('fs/promises');
const path = require('path');
const { getPool } = require('../db');
const { sichererName, disposition } = require('./metallDatei');

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_DATEIEN = 10;
const VORSCHAU_PX = 640;
const NR_RE = /^[A-Za-z0-9_-]{1,16}$/;

const JPEG = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const PNG = (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const WEBP = (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
const HEIF = (b) => b.subarray(4, 8).toString('latin1') === 'ftyp';
const TYPEN = { jpg: ['image/jpeg', JPEG], jpeg: ['image/jpeg', JPEG], png: ['image/png', PNG], webp: ['image/webp', WEBP], heic: ['image/heic', HEIF], heif: ['image/heif', HEIF] };

function fehler(status, message) { const e = new Error(message); e.status = status; return e; }

function basisOrdner() {
  const dir = process.env.ARTIKEL_BILD_DIR;
  if (!dir || !path.isAbsolute(dir)) throw fehler(503, 'Bildablage nicht eingerichtet (ARTIKEL_BILD_DIR)');
  return dir;
}

/** Pfad relativ zum Ablageordner auflösen; nie außerhalb (Schutz gegen ../) */
function absolut(rel) {
  const basis = path.resolve(basisOrdner());
  const abs = path.resolve(basis, String(rel || ''));
  if (!abs.startsWith(basis + path.sep)) throw fehler(404, 'Bild nicht gefunden');
  return abs;
}

/** Echter Typ aus den ersten Bytes (die Endung lügt manchmal: die Shop-Bilder sind PNG und WebP mit Endung .jpg). */
function typAusInhalt(b) {
  if (JPEG(b)) return { ext: 'jpg', mime: 'image/jpeg' };
  if (PNG(b)) return { ext: 'png', mime: 'image/png' };
  if (WEBP(b)) return { ext: 'webp', mime: 'image/webp' };
  if (HEIF(b)) return { ext: 'heic', mime: 'image/heic' };
  return null;
}

function typAus(name) {
  const ext = (/\.([^./\\]+)$/.exec(String(name || '')) || [])[1]?.toLowerCase() || '';
  const t = TYPEN[ext];
  return t ? { ext, mime: t[0], pruefe: t[1] } : null;
}

async function ersteBytes(datei) {
  const fh = await fs.open(datei, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
}

async function baueVorschau(quelle, ziel) {
  try {
    const sharp = require('sharp');
    await fs.mkdir(path.dirname(ziel), { recursive: true });
    await sharp(quelle).rotate().resize(VORSCHAU_PX, VORSCHAU_PX, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toFile(ziel);   // transparente PNG: weiß statt schwarz
    return true;
  } catch (err) {
    console.warn('[Artikelbild] Keine Vorschau für', path.basename(quelle) + ':', err.message);
    return false;
  }
}

async function freierName(ordner, name) {
  const ext = path.extname(name);
  const stamm = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 100; i++) {
    const k = i === 1 ? name : `${stamm}-${i}${ext}`;
    try { await fs.access(path.join(ordner, k)); } catch { return k; }
  }
  throw fehler(409, 'Kein freier Dateiname');
}

async function ladeArtikel(nr) {
  const n = String(nr || '').trim();
  if (!NR_RE.test(n)) throw fehler(404, 'Artikel nicht gefunden');
  const [[a]] = await getPool().query('SELECT id, artikel_nr FROM gas_artikel WHERE artikel_nr = ?', [n]);
  if (!a) throw fehler(404, 'Artikel nicht im Stamm');
  return a;
}

const SPALTEN = 'id, artikel_id, artikel_nr, dateiname, mime_typ, groesse_bytes, reihenfolge, vorschaubild, hochgeladen_von, hochgeladen_am, vorschau_pfad IS NOT NULL AS hat_vorschau';

async function liste(nr) {
  const a = await ladeArtikel(nr);
  const [rows] = await getPool().query(
    `SELECT ${SPALTEN} FROM artikel_bild WHERE artikel_id = ? AND geloescht_am IS NULL ORDER BY vorschaubild DESC, reihenfolge, id`, [a.id]);
  return rows.map((r) => ({ ...r, vorschaubild: !!r.vorschaubild, hat_vorschau: !!r.hat_vorschau }));
}

/**
 * Hochgeladene Dateien (multer, schon in .tmp) prüfen, in den Artikelordner verschieben und eintragen.
 * Ungültige werden übersprungen und gemeldet. Das erste Bild eines Artikels wird sein Vorschaubild.
 */
async function speichere(nr, dateien, user = {}, { jetzt = new Date() } = {}) {
  const liste_ = Array.isArray(dateien) ? dateien : [];
  try {
    if (!liste_.length) throw fehler(400, 'Kein Bild ausgewählt');
    if (liste_.length > MAX_DATEIEN) throw fehler(400, `Höchstens ${MAX_DATEIEN} Bilder auf einmal`);
    const a = await ladeArtikel(nr);
    const ordner = absolut(a.artikel_nr);
    await fs.mkdir(ordner, { recursive: true });
    const pool = getPool();
    const [[{ n, maxR }]] = await pool.query(
      'SELECT SUM(vorschaubild) AS n, COALESCE(MAX(reihenfolge), 0) AS maxR FROM artikel_bild WHERE artikel_id = ? AND geloescht_am IS NULL', [a.id]);
    let hatVorschaubild = Number(n) > 0;
    let reihenfolge = Number(maxR);
    const von = (user.fullName || user.username || '').slice(0, 255) || null;
    const gespeichert = []; const abgelehnt = [];
    for (const d of liste_) {
      const anzeige = path.basename(String(d.originalname || 'Bild').replace(/\\/g, '/')).slice(0, 255);
      if (!typAus(anzeige)) { abgelehnt.push({ dateiname: anzeige, grund: 'nur JPEG, PNG, WebP oder HEIC' }); continue; }
      if (!(d.size > 0)) { abgelehnt.push({ dateiname: anzeige, grund: 'Datei ist leer' }); continue; }
      if (d.size > MAX_BYTES) { abgelehnt.push({ dateiname: anzeige, grund: 'größer als 15 MB' }); continue; }
      // Entscheidend ist der Inhalt: ein erlaubtes Bildformat wird mit seiner richtigen Endung gespeichert, alles andere abgelehnt
      const t = typAusInhalt(await ersteBytes(d.path));
      if (!t) { abgelehnt.push({ dateiname: anzeige, grund: 'Inhalt ist kein JPEG, PNG, WebP oder HEIC' }); continue; }
      const richtig = typAus(anzeige).mime === t.mime || (t.ext === 'heic' && /\.hei[cf]$/i.test(anzeige)) ? anzeige : anzeige.replace(/\.[^.]+$/, '') + '.' + t.ext;
      const name = await freierName(ordner, sichererName(richtig, jetzt));
      const ziel = path.join(ordner, name);
      await fs.rename(d.path, ziel);
      const rel = `${a.artikel_nr}/${name}`;
      const vRel = `${a.artikel_nr}/.vorschau/${name.replace(/\.[^.]+$/, '')}.jpg`;
      const vorschau = (await baueVorschau(ziel, absolut(vRel))) ? vRel : null;
      reihenfolge += 10;
      try {
        const [res] = await pool.query(
          `INSERT INTO artikel_bild (artikel_id, artikel_nr, dateiname, pfad, vorschau_pfad, mime_typ, groesse_bytes, reihenfolge, vorschaubild, hochgeladen_von)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [a.id, a.artikel_nr, richtig, rel, vorschau, t.mime, d.size, reihenfolge, hatVorschaubild ? 0 : 1, von]);
        hatVorschaubild = true;
        gespeichert.push({ id: res.insertId, dateiname: richtig });
      } catch (err) {
        await fs.rm(ziel, { force: true });
        if (vorschau) await fs.rm(absolut(vorschau), { force: true });
        throw err;
      }
    }
    return { gespeichert, abgelehnt };
  } finally {
    await Promise.all(liste_.map((d) => d.path && fs.rm(d.path, { force: true }).catch(() => {})));
  }
}

async function ladeBild(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw fehler(404, 'Bild nicht gefunden');
  const [[b]] = await getPool().query('SELECT * FROM artikel_bild WHERE id = ? AND geloescht_am IS NULL', [n]);
  if (!b) throw fehler(404, 'Bild nicht gefunden');
  return b;
}

/** Ein Bild zum Vorschaubild des Artikels machen (die anderen verlieren es). */
async function setzeVorschaubild(id) {
  const b = await ladeBild(id);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('UPDATE artikel_bild SET vorschaubild = 0 WHERE artikel_id = ? AND id <> ?', [b.artikel_id, b.id]);
    await conn.query('UPDATE artikel_bild SET vorschaubild = 1 WHERE id = ?', [b.id]);
    await conn.commit();
  } catch (err) { await conn.rollback().catch(() => {}); throw err; } finally { conn.release(); }
  return { ok: true };
}

/** Weich löschen: Datei nach _geloescht, Zeile bleibt mit geloescht_am. War es das Vorschaubild, übernimmt das nächste. */
async function loesche(id, user = {}) {
  const b = await ladeBild(id);
  const ziel = `${b.artikel_nr}/_geloescht/${path.basename(b.pfad)}`;
  try {
    await fs.mkdir(path.dirname(absolut(ziel)), { recursive: true });
    await fs.rename(absolut(b.pfad), absolut(ziel));
  } catch (err) { console.warn('[Artikelbild] Datei nicht verschoben:', err.message); }
  const pool = getPool();
  await pool.query('UPDATE artikel_bild SET geloescht_am = NOW(), geloescht_von = ?, vorschaubild = 0, pfad = ? WHERE id = ?',
    [(user.fullName || user.username || '').slice(0, 255) || null, ziel, b.id]);
  if (b.vorschaubild) {
    const [[naechstes]] = await pool.query('SELECT id FROM artikel_bild WHERE artikel_id = ? AND geloescht_am IS NULL ORDER BY reihenfolge, id LIMIT 1', [b.artikel_id]);
    if (naechstes) await pool.query('UPDATE artikel_bild SET vorschaubild = 1 WHERE id = ?', [naechstes.id]);
  }
  return { ok: true };
}

/** Datei oder Vorschau zum Senden. HEIC ohne Vorschau zeigt der Browser nicht: dann Download. */
async function oeffne(id, { vorschau = false } = {}) {
  const b = await ladeBild(id);
  if (vorschau && b.vorschau_pfad) return { abs: absolut(b.vorschau_pfad), mime: 'image/jpeg', dateiname: b.dateiname.replace(/\.[^.]+$/, '') + '.jpg', inline: true };
  if (vorschau && !['image/jpeg', 'image/png', 'image/webp'].includes(b.mime_typ)) throw fehler(404, 'Keine Vorschau');
  return { abs: absolut(b.pfad), mime: b.mime_typ, dateiname: b.dateiname, inline: ['image/jpeg', 'image/png', 'image/webp'].includes(b.mime_typ) };
}

function sendeDatei(res, a) {
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Disposition', disposition(a.dateiname, a.inline));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  return new Promise((resolve, reject) => {
    res.sendFile(a.abs, { dotfiles: 'allow' }, (err) => (err ? reject(Object.assign(err, { status: err.status || err.statusCode || 500 })) : resolve()));
  });
}

/** Vorschaubild je Artikelnummer (für die Ansicht „Bilder“ der Artikelliste): { nr: { id, anzahl } } */
async function vorschaubilder() {
  const [rows] = await getPool().query(
    `SELECT artikel_nr, MAX(CASE WHEN vorschaubild = 1 THEN id END) AS id, COUNT(*) AS anzahl
       FROM artikel_bild WHERE geloescht_am IS NULL GROUP BY artikel_nr`);
  return Object.fromEntries(rows.map((r) => [r.artikel_nr, { id: r.id == null ? null : Number(r.id), anzahl: Number(r.anzahl) }]));
}

module.exports = { MAX_BYTES, MAX_DATEIEN, basisOrdner, typAus, liste, speichere, setzeVorschaubild, loesche, oeffne, sendeDatei, vorschaubilder };
