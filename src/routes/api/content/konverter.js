'use strict';
// Konverter für Bilder und Videos (Inhalte-Zentrale, #676) – siehe src/services/konverter.js
const router    = require('express').Router();
const multer    = require('multer');
const crypto    = require('crypto');
const konverter = require('../../../services/konverter');

const TMP = konverter.vorbereiten();
const BILD_MAX  = 40 * 1024 * 1024;
const VIDEO_MAX = 1024 * 1024 * 1024;

const bildUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: BILD_MAX, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = /^image\//i.test(file.mimetype) || /\.(jpe?g|png|webp|avif|gif|tiff?|heic|heif)$/i.test(file.originalname);
    cb(ok ? null : Object.assign(new Error('Das ist kein Bild'), { status: 400 }), ok);
  },
});
const videoUpload = multer({
  storage: multer.diskStorage({ destination: TMP, filename: (_req, _file, cb) => cb(null, `ein-${crypto.randomBytes(12).toString('hex')}`) }),
  limits: { fileSize: VIDEO_MAX, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = /^video\//i.test(file.mimetype) || /\.(mp4|mov|m4v|avi|mkv|webm|mts|3gp)$/i.test(file.originalname);
    cb(ok ? null : Object.assign(new Error('Das ist kein Video'), { status: 400 }), ok);
  },
});

const fehler = (res, e, max) => {
  if (e.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Datei zu groß (höchstens ${max})` });
  if (!e.status) console.error('[Konverter]', e);
  res.status(e.status || 500).json({ error: e.status ? e.message : 'Umwandlung fehlgeschlagen' });
};
const anhang = name => `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

router.get('/status', (_req, res) => res.json({ ffmpeg: konverter.ffmpegDa(), bildMaxMB: BILD_MAX / 1048576, videoMaxMB: VIDEO_MAX / 1048576 }));

router.post('/bild', (req, res) => {
  bildUpload.single('datei')(req, res, async err => {
    if (err) return fehler(res, err, '40 MB');
    if (!req.file) return res.status(400).json({ error: 'Keine Datei ausgewählt' });
    try {
      const b = await konverter.bild(req.file.buffer, req.file.originalname, req.body);
      res.set({ 'Content-Type': b.typ, 'Content-Disposition': anhang(b.name), 'X-Bild-Breite': String(b.breite), 'X-Bild-Hoehe': String(b.hoehe), 'Cache-Control': 'no-store' });
      res.send(b.data);
    } catch (e) {
      if (!e.status && /unsupported image format|Input buffer|bad seek|corrupt|heif/i.test(e.message)) { e.status = 400; e.message = 'Das Bild konnte nicht gelesen werden'; }
      fehler(res, e);
    }
  });
});

router.post('/video', (req, res) => {
  videoUpload.single('datei')(req, res, err => {
    if (err) return fehler(res, err, '1 GB');
    if (!req.file) return res.status(400).json({ error: 'Keine Datei ausgewählt' });
    try { res.json(konverter.videoStarten(req.file.path, req.file.originalname, req.body)); }
    catch (e) { fehler(res, e); }
  });
});
router.get('/video/:id', (req, res) => { try { res.json(konverter.videoStand(req.params.id)); } catch (e) { fehler(res, e); } });
router.get('/video/:id/datei', (req, res) => {
  try {
    const d = konverter.videoDatei(req.params.id);
    res.set({ 'Content-Type': d.typ, 'Content-Disposition': anhang(d.name), 'Cache-Control': 'no-store' });
    res.sendFile(d.pfad);
  } catch (e) { fehler(res, e); }
});
router.delete('/video/:id', (req, res) => { konverter.videoLoeschen(String(req.params.id)); res.json({ ok: true }); });

module.exports = router;
