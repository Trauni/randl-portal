/**
 * Fahrer-App verteilen (#666): Download der neuesten Release-APK und Upload im Büro. Session (normaler Portal-Login).
 *
 *   GET    /api/fahrer-app                 { neueste, darfHochladen, versionen? } – versionen nur für darfHochladen
 *   GET    /api/fahrer-app/download        neueste APK als Datei (404, solange keine hochgeladen ist)
 *   POST   /api/fahrer-app                 multipart: datei (.apk), hinweis? – nur darfHochladen
 *   DELETE /api/fahrer-app/:versionCode    Version samt Datei entfernen (Fehlgriff beim Hochladen) – nur darfHochladen
 *
 * Die Datei liegt außerhalb des Webroots (services/fahrerApp.js) und geht nur über diese Route raus.
 * versionCode muss größer sein als alle schon hochgeladenen: Die Geräte vergleichen nur ihn mit der eigenen Version.
 * versionCode, versionName und package kommen aus der APK selbst (AndroidManifest.xml), nicht aus dem Formular:
 * Beim ersten Upload (09.12.2026) stand im Formular ein höherer versionCode als in der Datei, die App meldete danach
 * weiter „Update verfügbar“. Ist das Manifest nicht lesbar oder das package nicht de.randl.fahrer, wird abgelehnt.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { FahrerFehler } = require('../../../services/fahrerKrypto');
const { sicher } = require('./index');
const { leseApk, ApkFehler } = require('../../../utils/apkManifest');

const MAX_BYTES = 200 * 1024 * 1024;
const VERSION_NAME = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,39}$/;
const ZIP_KOPF = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // APK ist ein ZIP
const PAKET = 'de.randl.fahrer';

async function sha256Von(datei) {
  const hash = crypto.createHash('sha256');
  for await (const stueck of fs.createReadStream(datei)) hash.update(stueck);
  return hash.digest('hex');
}

async function kopfVon(datei) {
  const fh = await fs.promises.open(datei, 'r');
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(4), 0, 4, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * @param {object} deps
 * @param {object} deps.store     services/fahrerApp.js (alle, neueste, nachCode, legeAn, loesche, dateinameFuer)
 * @param {() => string} deps.ordner  Ablage der APKs
 * @param {(req) => boolean} deps.darfHochladen
 */
function erstelleFahrerAppRouter({ store, ordner, darfHochladen }) {
  const router = express.Router();

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        try {
          const tmp = path.join(ordner(), '.tmp');
          fs.mkdirSync(tmp, { recursive: true });
          cb(null, tmp);
        } catch (err) { cb(err); }
      },
      filename: (_req, _file, cb) => cb(null, crypto.randomBytes(12).toString('hex')),
    }),
    limits: { fileSize: MAX_BYTES, files: 1 },
  }).single('datei');

  const nurHochladen = (req) => {
    if (!darfHochladen(req)) throw new FahrerFehler(403, 'keine_berechtigung', 'Hochladen dürfen nur Geschäftsführung und Backoffice');
  };

  router.get('/', sicher(async (req, res) => {
    const darf = darfHochladen(req);
    const neueste = await store.neueste();
    res.json({ neueste, darfHochladen: darf, ...(darf ? { versionen: await store.alle() } : {}) });
  }));

  router.get('/download', sicher(async (req, res) => {
    const v = await store.neueste();
    if (!v) throw new FahrerFehler(404, 'keine_app', 'Es ist noch keine Fahrer-App hochgeladen');
    const datei = path.join(ordner(), v.dateiname);
    if (!fs.existsSync(datei)) throw new FahrerFehler(404, 'datei_fehlt', 'Die Datei der Fahrer-App fehlt auf dem Server');
    res.download(datei, `randl-fahrer-app-${v.versionName}.apk`, {
      headers: { 'Content-Type': 'application/vnd.android.package-archive', 'Cache-Control': 'no-store' },
    });
  }));

  router.post('/', (req, res, next) => {
    // vor dem Upload prüfen, damit ohne Recht keine Datei auf der Platte landet
    if (!darfHochladen(req)) return res.status(403).json({ error: 'Hochladen dürfen nur Geschäftsführung und Backoffice', code: 'keine_berechtigung' });
    upload(req, res, (fehler) => sicher(async () => {
      const tmp = req.file?.path;
      try {
        if (fehler?.code === 'LIMIT_FILE_SIZE') throw new FahrerFehler(400, 'zu_gross', 'Die Datei ist größer als 200 MB');
        if (fehler) throw fehler;
        if (!req.file) throw new FahrerFehler(400, 'ungueltig', 'Keine Datei gewählt');
        if (!/\.apk$/i.test(req.file.originalname || '')) throw new FahrerFehler(400, 'ungueltig', 'Nur .apk-Dateien');
        if (!(await kopfVon(tmp)).equals(ZIP_KOPF)) throw new FahrerFehler(400, 'ungueltig', 'Die Datei ist keine APK');

        let manifest;
        try {
          manifest = await leseApk(tmp);
        } catch (err) {
          if (err instanceof ApkFehler || err instanceof RangeError || err?.code?.startsWith?.('Z_')) {
            throw new FahrerFehler(400, 'apk_unlesbar', `Die APK lässt sich nicht lesen: ${err.message}`);
          }
          throw err;
        }
        if (manifest.package !== PAKET) {
          throw new FahrerFehler(400, 'falsche_app', `Das ist nicht die Fahrer-App (package ${manifest.package || 'fehlt'}, erwartet ${PAKET})`);
        }
        const { versionCode, versionName } = manifest;
        if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) throw new FahrerFehler(400, 'apk_unlesbar', 'In der APK steht kein gültiger versionCode');
        if (!versionName || !VERSION_NAME.test(versionName)) throw new FahrerFehler(400, 'apk_unlesbar', `In der APK steht kein gültiger versionName (${versionName || 'fehlt'})`);
        const hinweis = String(req.body?.hinweis ?? '').trim().slice(0, 500) || null;

        const bisher = await store.neueste();
        if (bisher && versionCode <= bisher.versionCode) {
          throw new FahrerFehler(409, 'version_zu_alt', `versionCode muss größer als ${bisher.versionCode} (${bisher.versionName}) sein`);
        }

        const dateiname = store.dateinameFuer(versionCode);
        const ziel = path.join(ordner(), dateiname);
        const sha256 = await sha256Von(tmp);
        await fs.promises.rename(tmp, ziel);
        const user = req.session?.user || {};
        try {
          const v = await store.legeAn({
            versionCode, versionName, dateiname, groesse: req.file.size, sha256, hinweis,
            hochgeladenVon: user.fullName || user.username || null,
          });
          console.log(`[Fahrer-App] ${versionName} (${versionCode}) hochgeladen von ${user.username || '?'}, ${req.file.size} Bytes`);
          res.status(201).json(v);
        } catch (err) {
          await fs.promises.rm(ziel, { force: true });
          throw err;
        }
      } finally {
        if (tmp) await fs.promises.rm(tmp, { force: true }).catch(() => {});
      }
    })(req, res, next));
  });

  router.delete('/:versionCode', sicher(async (req, res) => {
    nurHochladen(req);
    const v = await store.nachCode(Number(req.params.versionCode));
    if (!v) throw new FahrerFehler(404, 'nicht_gefunden', 'Version nicht gefunden');
    await store.loesche(v.versionCode);
    await fs.promises.rm(path.join(ordner(), v.dateiname), { force: true });
    console.log(`[Fahrer-App] ${v.versionName} (${v.versionCode}) entfernt von ${req.session?.user?.username || '?'}`);
    res.status(204).end();
  }));

  return router;
}

module.exports = { erstelleFahrerAppRouter, MAX_BYTES };
