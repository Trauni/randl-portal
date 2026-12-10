'use strict';
// #676 Konverter der Inhalte-Zentrale: Bildumwandlung und die Bausteine der Videoumwandlung
const test   = require('node:test');
const assert = require('node:assert');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const sharp  = require('sharp');

// Ersatz für ffmpeg: meldet Dauer und Fortschritt wie das Original und schreibt die Zieldatei (letztes Argument).
// Eine Eingabe namens „kaputt“ endet mit Fehler.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'konverter-test-'));
const FAKE = path.join(tmp, 'ffmpeg');
fs.writeFileSync(FAKE, `#!/bin/sh
[ "$1" = "-version" ] && exit 0
for a in "$@"; do aus="$a"; done
case "$*" in *kaputt*) echo "Invalid data found when processing input" >&2; exit 1;; esac
echo "  Duration: 00:00:10.00, start: 0.000000" >&2
echo "frame=1 time=00:00:05.00 bitrate=1k" >&2
sleep 0.3
echo "video" > "$aus"
exit 0
`, { mode: 0o755 });
process.env.FFMPEG_PATH = FAKE;
const k = require('../src/services/konverter');
const warte = ms => new Promise(r => setTimeout(r, ms));
async function bisFertig(id) {
  for (let i = 0; i < 100; i++) { const s = k.videoStand(id); if (s.status !== 'laeuft') return s; await warte(50); }
  throw new Error('Umwandlung endet nicht');
}

const beispiel = () => sharp({ create: { width: 3000, height: 1500, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();

test('Bild: Standard ist WebP mit höchstens 1920 px Breite', async () => {
  const b = await k.bild(await beispiel(), 'Mein Foto (1).PNG', {});
  assert.strictEqual(b.typ, 'image/webp');
  assert.strictEqual(b.name, 'Mein-Foto-1.webp');
  assert.strictEqual(b.breite, 1920);
  assert.strictEqual(b.hoehe, 960);
  assert.strictEqual((await sharp(b.data).metadata()).format, 'webp');
});

test('Bild: JPG, PNG und AVIF, Breite 0 lässt die Größe, kleine Bilder werden nicht vergrößert', async () => {
  const quelle = await beispiel();
  for (const [format, erwartet] of [['jpg', 'jpeg'], ['png', 'png'], ['avif', 'heif']]) {
    const b = await k.bild(quelle, 'a.png', { format, breite: '0' });
    assert.strictEqual((await sharp(b.data).metadata()).format, erwartet, format);
    assert.strictEqual(b.breite, 3000, format);
  }
  const klein = await k.bild(quelle, 'a.png', { format: 'jpg', breite: '9000' });
  assert.strictEqual(klein.breite, 3000);
});

test('Bild: Optionen werden begrenzt, unbekanntes Format wird abgelehnt', () => {
  assert.deepStrictEqual(k.bildOptionen({ format: 'JPG', breite: '99999', qualitaet: '5' }), { format: 'jpg', breite: 8000, qualitaet: 30 });
  assert.deepStrictEqual(k.bildOptionen({ breite: 'abc' }), { format: 'webp', breite: 1920, qualitaet: 82 });
  assert.throws(() => k.bildOptionen({ format: 'exe' }), e => e.status === 400);
});

test('Dateiname: Pfade und Sonderzeichen kommen nicht durch', () => {
  assert.strictEqual(k.stamm('../../etc/passwd'), 'passwd');
  assert.strictEqual(k.stamm('Hochzeit Seeon "2026".mov'), 'Hochzeit-Seeon-2026');
  assert.strictEqual(k.stamm(''), 'datei');
  assert.strictEqual(k.stamm('$(rm -rf).mp4'), 'rm-rf');
});

test('Video: Optionen', () => {
  assert.deepStrictEqual(k.videoOptionen({}), { format: 'mp4', hoehe: 720, ton: true });
  assert.deepStrictEqual(k.videoOptionen({ format: 'webm', hoehe: '0', ton: '0' }), { format: 'webm', hoehe: 0, ton: false });
  assert.throws(() => k.videoOptionen({ format: 'avi' }), e => e.status === 400);
  assert.throws(() => k.videoOptionen({ hoehe: '333' }), e => e.status === 400);
});

test('Video: ffmpeg-Aufruf für MP4 und WebM', () => {
  const mp4 = k.videoArgs('/tmp/ein', '/tmp/aus.mp4', { format: 'mp4', hoehe: 720, ton: true });
  assert.strictEqual(mp4[mp4.indexOf('-i') + 1], '/tmp/ein');
  assert.strictEqual(mp4.at(-1), '/tmp/aus.mp4');
  assert.ok(mp4.includes('libx264') && mp4.includes('aac') && mp4.includes('+faststart'));
  assert.strictEqual(mp4[mp4.indexOf('-vf') + 1], "scale=-2:'min(720,ih)'");
  assert.strictEqual(mp4[mp4.indexOf('-map_metadata') + 1], '-1');

  const webm = k.videoArgs('/tmp/ein', '/tmp/aus.webm', { format: 'webm', hoehe: 0, ton: false });
  assert.ok(webm.includes('libvpx-vp9') && webm.includes('-an'));
  assert.ok(!webm.includes('-vf') && !webm.includes('libopus'));
});

test('Video: Zeitangaben von ffmpeg', () => {
  assert.strictEqual(k.sekunden('00:01:02.50'), 62.5);
  assert.strictEqual(k.sekunden('01:00:00'), 3600);
  assert.strictEqual(k.sekunden('N/A'), null);
});

test('Video: unbekannte Umwandlung gibt 404', () => {
  assert.throws(() => k.videoStand('gibtsnicht'), e => e.status === 404);
  assert.throws(() => k.videoDatei('gibtsnicht'), e => e.status === 404);
});

test('Video: Umwandlung läuft, meldet Fortschritt, liefert die Datei und räumt auf', async () => {
  k.vorbereiten();
  const ein = path.join(k.TMP, 'ein-test');
  fs.writeFileSync(ein, 'x');
  const start = k.videoStarten(ein, 'Mein Film.MOV', { format: 'mp4', hoehe: '720' });
  assert.strictEqual(start.status, 'laeuft');
  assert.strictEqual(start.name, 'Mein-Film.mp4');

  // Solange eine Umwandlung läuft, wird keine zweite angenommen; deren Upload wird gelöscht
  const zweite = path.join(k.TMP, 'ein-zweite');
  fs.writeFileSync(zweite, 'x');
  assert.throws(() => k.videoStarten(zweite, 'b.mp4', {}), e => e.status === 409);
  assert.ok(!fs.existsSync(zweite));

  const ende = await bisFertig(start.id);
  assert.strictEqual(ende.status, 'fertig');
  assert.strictEqual(ende.fortschritt, 100);
  assert.ok(ende.groesse > 0);
  assert.ok(!fs.existsSync(ein), 'Upload ist nach der Umwandlung gelöscht');
  const d = k.videoDatei(start.id);
  assert.strictEqual(d.typ, 'video/mp4');
  assert.ok(fs.existsSync(d.pfad));

  k.videoLoeschen(start.id);
  assert.ok(!fs.existsSync(d.pfad));
  assert.throws(() => k.videoStand(start.id), e => e.status === 404);
});

test('Video: kaputte Datei endet als Fehler ohne Reste', async () => {
  const ein = path.join(k.TMP, 'ein-kaputt');
  fs.writeFileSync(ein, 'x');
  const start = k.videoStarten(ein, 'x.mp4', { format: 'webm' });
  const ende = await bisFertig(start.id);
  assert.strictEqual(ende.status, 'fehler');
  assert.match(ende.fehler, /nicht umgewandelt/);
  assert.throws(() => k.videoDatei(start.id), e => e.status === 404);
  k.videoLoeschen(start.id);
  await warte(100);
  assert.deepStrictEqual(fs.readdirSync(k.TMP), []);
});

test('Video: ungültige Optionen löschen den Upload', () => {
  const ein = path.join(k.TMP, 'ein-opt');
  fs.writeFileSync(ein, 'x');
  assert.throws(() => k.videoStarten(ein, 'x.mp4', { format: 'avi' }), e => e.status === 400);
  assert.ok(!fs.existsSync(ein));
});
