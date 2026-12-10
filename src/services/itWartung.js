'use strict';
// Wartungsstand des Servers (#677): Sicherungen, Zertifikate, Speicher, Docker-Protokolle, Updates, letztes Aufräumen.
const fs = require('fs').promises;
const { exec: execCb } = require('child_process');
const updates = require('./containerUpdates');

const execAsync = (cmd, timeout = 15000) =>
  new Promise((resolve, reject) =>
    execCb(cmd, { timeout, shell: '/bin/bash', maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => err ? reject(err) : resolve(stdout)
    )
  );

// taeglich: läuft jede Nacht und gilt nach 26 Stunden als überfällig. Die Portal-Sicherung entsteht nur beim Einspielen (scripts/deploy.sh).
const SICHERUNGEN = [
  { id: 'shopware', label: 'Shopware', was: 'Datenbank', dir: '/srv/backups/auto',     pattern: /^db-.*\.sql\.gz$/,     taeglich: true },
  { id: 'gas_db',   label: 'Gasshop',  was: 'Datenbank', dir: '/srv/backups/gas-auto', pattern: /^gas-db-.*\.sql\.gz$/, taeglich: true },
  { id: 'portal',   label: 'Portal',   was: 'Datenbank und Ordner, beim Einspielen', dir: process.env.PORTAL_BACKUP_DIR || '/root/portal-backups', pattern: /^portal-.*\.sql\.gz$/, taeglich: false },
];

const CERTS = [
  { label: 'Hestia Panel',        path: '/usr/local/hestia/ssl/certificate.crt' },
  { label: 'mail.randlweb.de',    path: '/home/radmin/conf/web/mail.randlweb.de/ssl/mail.randlweb.de.pem' },
  { label: 'server.randlweb.de',  path: '/home/radmin/conf/web/server.randlweb.de/ssl/server.randlweb.de.pem' },
  { label: 'randlweb.de',         path: '/home/radmin/conf/web/randlweb.de/ssl/randlweb.de.pem' },
  { label: 'shop.randl.group',    path: '/home/radmin/conf/web/shop.randl.group/ssl/shop.randl.group.pem' },
  { label: 'randl.group',         path: '/home/radmin/conf/web/randl.group/ssl/randl.group.pem' },
  { label: 'docs.randlweb.de',    path: '/home/radmin/conf/web/docs.randlweb.de/ssl/docs.randlweb.de.pem' },
  { label: 'projects.randlweb.de',path: '/home/radmin/conf/web/projects.randlweb.de/ssl/projects.randlweb.de.pem' },
  { label: 'cloud.randlweb.de',   path: '/home/radmin/conf/web/cloud.randlweb.de/ssl/cloud.randlweb.de.pem' },
];

const CLEANUP_RESULT = '/opt/scripts/cleanup-result.json';

async function latestBackupInfo(dir, pattern) {
  try {
    const files = (await fs.readdir(dir)).filter(f => pattern.test(f));
    if (files.length === 0) return { file: null, age_hours: null };
    let newest = null, newestMtime = 0;
    for (const f of files) {
      const stat = await fs.stat(`${dir}/${f}`);
      if (stat.mtimeMs > newestMtime) { newestMtime = stat.mtimeMs; newest = f; }
    }
    const ageHours = (Date.now() - newestMtime) / 3600000;
    return { file: newest, age_hours: Math.round(ageHours * 10) / 10 };
  } catch {
    return { file: null, age_hours: null };
  }
}

async function certInfo(label, certPath) {
  try {
    const out = await execAsync(`openssl x509 -enddate -noout -in "${certPath}"`);
    const match = out.match(/notAfter=(.+)/);
    if (!match) return null;
    const end = new Date(match[1]);
    return { label, days_left: Math.round((end.getTime() - Date.now()) / 86400000), ablauf: end.toISOString() };
  } catch {
    return null;
  }
}

async function diskInfo() {
  try {
    const out = await execAsync('df -h / | tail -1');
    const parts = out.trim().split(/\s+/);
    return { used_pct: parseInt(parts[4], 10), available: parts[3], total: parts[1] };
  } catch {
    return null;
  }
}

async function dockerLogSizes() {
  try {
    const out = await execAsync(
      `find /var/lib/docker/containers/ -name "*.log" -printf "%s %f\\n" | sort -rn | head -6`
    );
    const results = [];
    for (const line of out.trim().split('\n').filter(Boolean)) {
      const [sizeStr, filename] = line.trim().split(/\s+/);
      const cid = filename.replace('-json.log', '');
      try {
        const name = (await execAsync(`docker ps -a --no-trunc --filter "id=${cid}" --format "{{.Names}}"`)).trim();
        if (name) results.push({ container: name, size_bytes: parseInt(sizeStr, 10) });
      } catch { /* Container evtl. entfernt */ }
    }
    return results;
  } catch {
    return [];
  }
}

/** Zählt die Zeilen von „apt list --upgradable“. null, wenn es apt nicht gibt. */
function paketeAusListe(text) {
  const zeilen = String(text || '').split('\n').filter(z => z.includes('/') && /\[.*\]/.test(z));
  return { gesamt: zeilen.length, sicherheit: zeilen.filter(z => /-security/.test(z)).length };
}
async function serverPakete() {
  try { return paketeAusListe(await execAsync('LANG=C apt list --upgradable 2>/dev/null', 20000)); }
  catch { return null; }
}

async function aufraeumErgebnis() {
  try { return JSON.parse(await fs.readFile(CLEANUP_RESULT, 'utf-8')); }
  catch { return null; }
}

async function status() {
  const [sicherungen, disk, logs, wt, pakete, aufraeumen] = await Promise.all([
    Promise.all(SICHERUNGEN.map(async s => {
      const info = await latestBackupInfo(s.dir, s.pattern);
      return { id: s.id, label: s.label, was: s.was, taeglich: s.taeglich, ...info,
        warn: s.taeglich && (info.age_hours === null || info.age_hours > 26) };
    })),
    diskInfo(),
    dockerLogSizes(),
    updates.watchtowerStatus().catch(e => ({ vorhanden: false, fehler: e.message })),
    serverPakete(),
    aufraeumErgebnis(),
  ]);
  // Update-Prüfung aller Container (#396): nur Zähler, Details auf der Docker-Seite
  const u = updates.status();
  const certs = (await Promise.all(CERTS.map(c => certInfo(c.label, c.path)))).filter(Boolean)
    .sort((a, b) => a.days_left - b.days_left);

  return {
    timestamp: new Date().toISOString(),
    sicherungen,
    certificates: certs.map(c => ({ ...c, warn: c.days_left <= 21 })),
    disk,
    docker_log_sizes: logs,
    watchtower: wt,
    server_pakete: pakete,
    aufraeumen,
    container_updates: {
      geprueft_am: u.geprueft_am,
      laeuft: u.laeuft,
      neues_image: u.container.filter(c => c.status === 'update').map(c => c.name),
      neue_version: u.container.filter(c => c.neue_version).map(c => ({ name: c.name, image: c.image, version: c.neue_version })),
    },
  };
}

module.exports = { status, paketeAusListe, CLEANUP_RESULT };
