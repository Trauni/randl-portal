'use strict';
// IT-Übersicht (#677): sammelt den Stand von Server, Containern, Wartung, Shop und Diensten
// und leitet daraus die Liste „Zu erledigen“ ab.
const os = require('os');
const { execFile } = require('child_process');
const wartung  = require('./itWartung');
const shopware = require('./shopwareStatus');
const dienste  = require('./itDienste');
const m365     = require('./m365Status');

const run = (cmd, args, timeout = 10000) => new Promise((resolve, reject) =>
  execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (e, out) => e ? reject(e) : resolve(out.trim())));

const n = (zahl, ein, viele) => `${zahl} ${zahl === 1 ? ein : viele}`;
const stunden = (h) => h >= 48 ? `${Math.round(h / 24)} Tage` : `${Math.round(h)} Stunden`;

/**
 * Regeln für „Zu erledigen“. d: { container, pm2, wartung, shop: { lokal, pruefung }, dienste, m365 }, jeder Teil darf fehlen.
 * Ergebnis: [{ ton: 'err'|'warn'|'mute', text, tun, ziel }], Dringendes zuerst.
 */
function aufgaben(d, jetzt = Date.now()) {
  const liste = [];
  const neu = (ton, text, tun, ziel) => liste.push({ ton, text, tun, ziel });

  for (const c of d.container || []) {
    if (c.state !== 'running' && c.state !== 'created') neu('err', `Container ${c.name} läuft nicht (${c.status || c.state}).`, 'ansehen', '/it/docker');
  }
  for (const p of d.pm2 || []) {
    if (p.status !== 'online') neu('err', `Prozess ${p.name} läuft nicht (${p.status}).`, 'ansehen', '/it/uebersicht#server');
  }
  for (const s of d.dienste || []) {
    if (!s.ok) neu('err', `${s.name} ist nicht erreichbar (${s.fehler || 'keine Antwort'}).`, 'ansehen', '/it/uebersicht#dienste');
  }

  const w = d.wartung;
  if (w) {
    if (w.disk?.used_pct >= 90) neu('err', `Die Festplatte ist zu ${w.disk.used_pct} % voll (${w.disk.available} frei).`, 'aufräumen', '/it/wartung');
    else if (w.disk?.used_pct >= 80) neu('warn', `Die Festplatte ist zu ${w.disk.used_pct} % voll (${w.disk.available} frei).`, 'aufräumen', '/it/wartung');

    for (const s of w.sicherungen || []) {
      if (!s.warn) continue;
      neu('err', s.age_hours === null ? `Sicherung ${s.label}: keine Datei gefunden.` : `Sicherung ${s.label} ist ${stunden(s.age_hours)} alt.`, 'ansehen', '/it/wartung');
    }
    for (const c of w.certificates || []) {
      if (c.days_left < 0) neu('err', `Zertifikat ${c.label} ist abgelaufen.`, 'ansehen', '/it/wartung');
      else if (c.days_left <= 7) neu('err', `Zertifikat ${c.label} läuft in ${n(c.days_left, 'Tag', 'Tagen')} ab.`, 'ansehen', '/it/wartung');
      else if (c.days_left <= 21) neu('warn', `Zertifikat ${c.label} läuft in ${c.days_left} Tagen ab.`, 'ansehen', '/it/wartung');
    }
    const u = w.container_updates;
    const mitUpdate = [...new Set([...(u?.neues_image || []), ...(u?.neue_version || []).map(x => x.name)])];
    if (mitUpdate.length) neu('warn', `${n(mitUpdate.length, 'Container hat', 'Container haben')} ein Update: ${mitUpdate.slice(0, 4).join(', ')}${mitUpdate.length > 4 ? ' …' : ''}.`, 'aktualisieren', '/it/docker');
    if (w.watchtower?.vorhanden && !w.watchtower.laeuft) neu('warn', 'Watchtower läuft nicht: Container werden nicht mehr automatisch aktualisiert.', 'ansehen', '/it/docker');
    if (w.server_pakete?.sicherheit > 0) neu('warn', `${n(w.server_pakete.sicherheit, 'Sicherheitsupdate', 'Sicherheitsupdates')} für den Server ${w.server_pakete.sicherheit === 1 ? 'steht' : 'stehen'} aus.`, 'ansehen', '/it/wartung');
    const lauf = w.aufraeumen?.timestamp ? Date.parse(w.aufraeumen.timestamp) : null;
    if (lauf && jetzt - lauf > 30 * 86400000) neu('mute', `Aufräumen lief zuletzt vor ${Math.round((jetzt - lauf) / 86400000)} Tagen.`, 'aufräumen', '/it/wartung');
  }

  const p = d.shop?.pruefung;
  if (p) {
    if (!p.eingerichtet) neu('mute', 'Die Systemprüfung des Shops ist noch nicht angebunden.', 'einrichten', '/it/uebersicht#shopware');
    else if (!p.erreichbar) neu('err', `Shopware: Systemprüfung nicht abrufbar (${p.fehler}).`, 'ansehen', '/it/uebersicht#shopware');
    else {
      if (p.kritisch > 0) neu('err', `Shopware: ${n(p.kritisch, 'kritischer Hinweis', 'kritische Hinweise')} in der Systemprüfung.`, 'ansehen', '/it/uebersicht#shopware');
      if (p.warnungen > 0) neu('warn', `Shopware: ${n(p.warnungen, 'Warnung', 'Warnungen')} in der Systemprüfung.`, 'ansehen', '/it/uebersicht#shopware');
    }
  }
  const l = d.shop?.lokal;
  if (l?.erreichbar) {
    if (!l.worker?.running) neu('err', 'Shopware: Der Worker für die Warteschlange läuft nicht.', 'ansehen', '/it/uebersicht#shopware');
    if (l.queue?.failed > 0) neu('warn', `Shopware: ${n(l.queue.failed, 'fehlgeschlagene Nachricht', 'fehlgeschlagene Nachrichten')} in der Warteschlange.`, 'ansehen', '/it/uebersicht#shopware');
    if (l.scheduledOverdue > 0) neu('warn', `Shopware: ${n(l.scheduledOverdue, 'geplante Aufgabe ist', 'geplante Aufgaben sind')} überfällig.`, 'ansehen', '/it/uebersicht#shopware');
  }

  const m = d.m365;
  if (m?.eingerichtet) {
    const ziel = '/it/uebersicht#m365';
    if (!m.erreichbar) neu('err', `Microsoft 365: Stand nicht abrufbar (${m.fehler}).`, 'ansehen', ziel);
    else {
      for (const s of m.dienste?.daten?.stoerungen || []) {
        neu(s.ton, `Microsoft 365: ${s.dienst} ${s.zustand}${s.titel ? ` – ${s.titel}` : ''}.`, 'ansehen', ziel);
      }
      const voll = m.postfaecher?.daten?.voll || [];
      const randvoll = voll.filter(p => p.pct >= 98);
      if (randvoll.length) neu('err', `Microsoft 365: ${n(randvoll.length, 'Postfach ist', 'Postfächer sind')} praktisch voll${randvoll[0].name ? ` (${randvoll.slice(0, 3).map(p => p.name).join(', ')})` : ''}.`, 'ansehen', ziel);
      if (voll.length > randvoll.length) neu('warn', `Microsoft 365: ${n(voll.length - randvoll.length, 'Postfach', 'Postfächer')} über 90 % voll.`, 'ansehen', ziel);
      for (const l of m.lizenzen?.daten || []) {
        if (l.laeuft_aus) neu('warn', `Microsoft 365: Lizenz ${l.plan} läuft aus oder ist gesperrt.`, 'ansehen', ziel);
        else if (l.frei < 0) neu('warn', `Microsoft 365: ${l.plan} ist überbelegt (${l.vergeben} von ${l.gesamt}).`, 'ansehen', ziel);
      }
      for (const a of m.meldungen?.daten?.handeln || []) {
        const tage = Math.ceil((Date.parse(a.bis) - jetzt) / 86400000);
        if (tage <= 30) neu(tage <= 7 ? 'warn' : 'mute', `Microsoft 365: Handlung nötig in ${n(tage, 'Tag', 'Tagen')} – ${a.titel}.`, 'ansehen', ziel);
      }
    }
  }

  const rang = { err: 0, warn: 1, mute: 2 };
  return liste.sort((a, b) => rang[a.ton] - rang[b.ton]);
}

async function containerListe() {
  const out = await run('docker', ['ps', '-a', '--format', '{{json .}}']);
  return out.split('\n').filter(Boolean).map(l => JSON.parse(l)).map(c => ({
    name: (c.Names || '').replace(/^\//, ''), state: c.State || '', status: c.Status || '',
  }));
}
async function pm2Liste() {
  return JSON.parse(await run('pm2', ['jlist'])).map(p => ({
    name: p.name, status: p.pm2_env.status, cpu: p.monit?.cpu ?? 0, mem: Math.round((p.monit?.memory ?? 0) / 1048576),
    seit: p.pm2_env.pm_uptime || null,
  }));
}
function server() {
  const gesamt = os.totalmem(), frei = os.freemem(), kerne = os.cpus().length;
  return {
    hostname: os.hostname(),
    laufzeit_s: Math.round(os.uptime()),
    last_pct: Math.min(Math.round(os.loadavg()[0] / kerne * 100), 100),
    ram_pct: Math.round((gesamt - frei) / gesamt * 100),
  };
}

const oder = (versprechen, ersatz) => versprechen.catch(() => ersatz);

async function laden({ frisch = false } = {}) {
  const [container, pm2, w, lokal, pruefung, d, m] = await Promise.all([
    oder(containerListe(), null),
    oder(pm2Liste(), null),
    oder(wartung.status(), null),
    oder(shopware.lokal(), null),
    oder(shopware.pruefung({ frisch }), null),
    oder(dienste.status({ frisch }), null),
    oder(m365.status({ frisch }), null),
  ]);
  const daten = { container, pm2, wartung: w, shop: { lokal, pruefung }, dienste: d, m365: m };
  return { timestamp: new Date().toISOString(), server: server(), ...daten, aufgaben: aufgaben(daten) };
}

module.exports = { laden, aufgaben };
