'use strict';
// Konverter der Inhalte-Zentrale (#676): Bilder mit sharp, Videos mit ffmpeg.
// Nichts wird dauerhaft gespeichert: Bilder gehen direkt zurück, Videos liegen höchstens eine Stunde im Temp-Ordner.
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const sharp  = require('sharp');

const FFMPEG  = process.env.FFMPEG_PATH || 'ffmpeg';
const TMP     = path.join(os.tmpdir(), 'portal-konverter');
const HALTBAR = 60 * 60 * 1000;

const BILD_FORMATE  = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', avif: 'image/avif' };
const VIDEO_FORMATE = { mp4: 'video/mp4', webm: 'video/webm' };
const VIDEO_HOEHEN  = [0, 480, 720, 1080];   // 0 = Original

const fehler = (text, status = 400) => Object.assign(new Error(text), { status });
const zahl = (v, min, max, std) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : std; };
// Dateiname ohne Endung, nur harmlose Zeichen (für Content-Disposition und Temp-Dateien)
const stamm = name => (path.parse(String(name || 'datei')).name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'datei');

// ── Bilder ───────────────────────────────────────────────────────────
function bildOptionen(body = {}) {
  const format = String(body.format || 'webp').toLowerCase();
  if (!BILD_FORMATE[format]) throw fehler('Unbekanntes Bildformat');
  return { format, breite: zahl(body.breite, 0, 8000, 1920), qualitaet: zahl(body.qualitaet, 30, 100, 82) };
}

async function bild(buffer, name, body) {
  const o = bildOptionen(body);
  let img = sharp(buffer, { failOn: 'none' }).rotate();   // nach EXIF drehen; Metadaten (GPS) fallen beim Schreiben weg
  if (o.breite) img = img.resize({ width: o.breite, withoutEnlargement: true });
  if (o.format === 'jpg') img = img.flatten({ background: '#ffffff' }).jpeg({ quality: o.qualitaet, mozjpeg: true });
  else if (o.format === 'png') img = img.png({ compressionLevel: 9 });
  else if (o.format === 'avif') img = img.avif({ quality: o.qualitaet });
  else img = img.webp({ quality: o.qualitaet });
  const { data, info } = await img.toBuffer({ resolveWithObject: true });
  return { data, name: `${stamm(name)}.${o.format}`, typ: BILD_FORMATE[o.format], breite: info.width, hoehe: info.height };
}

// ── Videos ───────────────────────────────────────────────────────────
let ffmpegStand = null;
function ffmpegDa() {
  if (ffmpegStand && Date.now() - ffmpegStand.zeit < 60000) return ffmpegStand.da;
  let da = false;
  try { da = spawnSync(FFMPEG, ['-version'], { timeout: 5000, stdio: 'ignore' }).status === 0; } catch { da = false; }
  ffmpegStand = { da, zeit: Date.now() };
  return da;
}

function videoOptionen(body = {}) {
  const format = String(body.format || 'mp4').toLowerCase();
  if (!VIDEO_FORMATE[format]) throw fehler('Unbekanntes Videoformat');
  const hoehe = zahl(body.hoehe, 0, 1080, 720);
  if (!VIDEO_HOEHEN.includes(hoehe)) throw fehler('Unbekannte Auflösung');
  return { format, hoehe, ton: !(body.ton === '0' || body.ton === false || body.ton === 'false') };
}

// Aufruf als Liste, nie über eine Shell: Dateinamen können so nichts einschleusen.
function videoArgs(eingang, ausgang, o) {
  const args = ['-hide_banner', '-nostdin', '-y', '-i', eingang, '-map', '0:v:0', '-map_metadata', '-1'];
  if (o.ton) args.push('-map', '0:a:0?');
  if (o.hoehe) args.push('-vf', `scale=-2:'min(${o.hoehe},ih)'`);
  if (o.format === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1');
    args.push(...(o.ton ? ['-c:a', 'libopus', '-b:a', '96k'] : ['-an']));
  } else {
    args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
    args.push(...(o.ton ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']));
  }
  args.push(ausgang);
  return args;
}

// „00:01:02.50“ → Sekunden
function sekunden(t) {
  const m = /(\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(t || '');
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : null;
}

const jobs = new Map();
const weg = datei => { if (datei) try { fs.rmSync(datei, { force: true }); } catch { /* schon weg */ } };

function raeumen(id) {
  const j = jobs.get(id);
  if (!j) return;
  if (j.prozess && j.status === 'laeuft') { j.abgebrochen = true; j.prozess.kill('SIGKILL'); }
  clearTimeout(j.timer);
  weg(j.eingang); weg(j.ausgang);
  jobs.delete(id);
}

function videoStarten(eingang, name, body) {
  if (!ffmpegDa()) { weg(eingang); throw fehler('ffmpeg ist auf dem Server nicht installiert', 503); }
  if ([...jobs.values()].some(j => j.status === 'laeuft')) { weg(eingang); throw fehler('Es läuft schon eine Umwandlung. Bitte warten, bis sie fertig ist.', 409); }
  let o;
  try { o = videoOptionen(body); } catch (e) { weg(eingang); throw e; }
  const id = crypto.randomBytes(12).toString('hex');
  const ausgang = path.join(TMP, `${id}.${o.format}`);
  const j = { id, status: 'laeuft', fortschritt: 0, dauer: null, eingang, ausgang, name: `${stamm(name)}.${o.format}`, typ: VIDEO_FORMATE[o.format], log: '', gestartet: Date.now() };
  jobs.set(id, j);

  const p = spawn(FFMPEG, videoArgs(eingang, ausgang, o), { stdio: ['ignore', 'ignore', 'pipe'] });
  j.prozess = p;
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', text => {
    j.log = (j.log + text).slice(-4000);
    if (j.dauer == null) { const d = /Duration:\s*([\d:.]+)/.exec(j.log); if (d) j.dauer = sekunden(d[1]); }
    const z = [...text.matchAll(/time=([\d:.]+)/g)].pop();
    if (z && j.dauer) j.fortschritt = Math.min(99, Math.round((sekunden(z[1]) / j.dauer) * 100));
  });
  const ende = (ok, text) => {
    if (j.status !== 'laeuft') return;
    weg(j.eingang); j.eingang = null; j.prozess = null;
    if (ok) { j.status = 'fertig'; j.fortschritt = 100; try { j.groesse = fs.statSync(ausgang).size; } catch { j.groesse = 0; } }
    else { j.status = 'fehler'; j.fehler = text; weg(ausgang); }
    j.timer = setTimeout(() => raeumen(id), HALTBAR);
    j.timer.unref();
  };
  p.on('error', e => ende(false, `ffmpeg ließ sich nicht starten: ${e.message}`));
  p.on('close', code => ende(code === 0, j.abgebrochen ? 'Abgebrochen' : 'Das Video konnte nicht umgewandelt werden. Ist die Datei ein gültiges Video?'));
  return videoStand(id);
}

function videoStand(id) {
  const j = jobs.get(String(id));
  if (!j) throw fehler('Umwandlung nicht gefunden oder schon gelöscht', 404);
  return { id: j.id, status: j.status, fortschritt: j.fortschritt, name: j.name, groesse: j.groesse || null, fehler: j.fehler || null };
}
function videoDatei(id) {
  const j = jobs.get(String(id));
  if (!j || j.status !== 'fertig' || !fs.existsSync(j.ausgang)) throw fehler('Datei nicht gefunden oder schon gelöscht', 404);
  return { pfad: j.ausgang, name: j.name, typ: j.typ };
}

// Beim Start alte Reste entfernen (z. B. nach einem Neustart mitten in einer Umwandlung)
function vorbereiten() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  return TMP;
}

module.exports = { TMP, BILD_FORMATE, VIDEO_FORMATE, bildOptionen, bild, ffmpegDa, videoOptionen, videoArgs, sekunden, stamm,
  videoStarten, videoStand, videoDatei, videoLoeschen: raeumen, vorbereiten };
