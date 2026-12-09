/**
 * Fahrer-App verteilen (#666): Release-APKs im Portal ablegen und die neueste anbieten.
 *
 * Ablage außerhalb des Webroots: FAHRER_APP_DIR, sonst <randlweb.de>/fahrer-app neben public_html. Die Dateien heißen
 * fahrer-app-<versionCode>.apk und gehen nur über die angemeldete Route /api/fahrer-app/download raus.
 * Die Angaben je Version stehen in der Tabelle fahrer_app_version (migration_fahrer_app_666.sql).
 */
const path = require('path');
const { getPool } = require('../db');

// Die App öffnet nur Adressen unter https://randlweb.de/ (dr-ser-abloese, #666). Darum fest, nicht aus APP_URL.
const DOWNLOAD_SEITE = 'https://randlweb.de/fahrer-app';

const ordner = () => process.env.FAHRER_APP_DIR || path.join(__dirname, '../../../../fahrer-app');
const dateinameFuer = (versionCode) => `fahrer-app-${versionCode}.apk`;

const ansicht = (r) => r && ({
  versionCode: Number(r.version_code), versionName: r.version_name, dateiname: r.dateiname, groesse: Number(r.groesse),
  sha256: r.sha256, hinweis: r.hinweis || null,
  hochgeladenAm: r.hochgeladen_am instanceof Date ? r.hochgeladen_am.toISOString() : r.hochgeladen_am, hochgeladenVon: r.hochgeladen_von || null,
});

const SPALTEN = 'version_code, version_name, dateiname, groesse, sha256, hinweis, hochgeladen_am, hochgeladen_von';

async function alle() {
  const [rows] = await getPool().query(`SELECT ${SPALTEN} FROM fahrer_app_version ORDER BY version_code DESC`);
  return rows.map(ansicht);
}

async function neueste() {
  const [rows] = await getPool().query(`SELECT ${SPALTEN} FROM fahrer_app_version ORDER BY version_code DESC LIMIT 1`);
  return ansicht(rows[0]) || null;
}

async function nachCode(versionCode) {
  const [rows] = await getPool().execute(`SELECT ${SPALTEN} FROM fahrer_app_version WHERE version_code = ?`, [versionCode]);
  return ansicht(rows[0]) || null;
}

async function legeAn(v) {
  await getPool().execute(
    'INSERT INTO fahrer_app_version (version_code, version_name, dateiname, groesse, sha256, hinweis, hochgeladen_von) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [v.versionCode, v.versionName, v.dateiname, v.groesse, v.sha256, v.hinweis || null, v.hochgeladenVon || null]);
  return nachCode(v.versionCode);
}

async function loesche(versionCode) {
  const [r] = await getPool().execute('DELETE FROM fahrer_app_version WHERE version_code = ?', [versionCode]);
  return r.affectedRows > 0;
}

/** Feld app für /api/fahrer/heute: { versionCode, versionName, url } oder null. */
async function fuerHeute(store = module.exports) {
  const v = await store.neueste();
  return v ? { versionCode: v.versionCode, versionName: v.versionName, url: DOWNLOAD_SEITE } : null;
}

module.exports = { DOWNLOAD_SEITE, ordner, dateinameFuer, alle, neueste, nachCode, legeAn, loesche, fuerHeute };
