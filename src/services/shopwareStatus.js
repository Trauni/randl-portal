'use strict';
// Zustand des Shopware-Shops (#677), nur lesend.
// 1. lokal(): Warteschlange, Worker, überfällige Aufgaben und Redis direkt aus den Containern (wie bisher).
// 2. pruefung(): die Systemprüfung des Plugins FroshTools über die Admin-API (GET, Recht frosh_tools:read).
//    Dafür braucht es im Shop eine Integration; ihre Daten stehen in .env: SW_API_URL, SW_API_CLIENT_ID, SW_API_CLIENT_SECRET.
const { exec: execCb } = require('child_process');

const execAsync = (cmd) => new Promise((res, rej) =>
  execCb(cmd, { timeout: 10000 }, (e, o) => e ? rej(e.message) : res(o.trim()))
);

const basis = () => (process.env.SW_API_URL || '').trim().replace(/\/+$/, '');
const eingerichtet = () => !!(basis() && process.env.SW_API_CLIENT_ID && process.env.SW_API_CLIENT_SECRET);

const STUFE = { STATE_ERROR: 'err', STATE_WARNING: 'warn', STATE_INFO: 'info', STATE_OK: 'ok' };
const RANG = { err: 0, warn: 1, info: 2 };

/**
 * Macht aus den Antworten von FroshTools eine kurze Liste.
 * bereiche: { health: [...], performance: [...], daten: [...] }, jeder Eintrag { id, state, snippet, current, recommended, acknowledgement }.
 * Im Shop bestätigte Punkte zählen nicht mehr als offen.
 */
function zusammenfassen(bereiche) {
  const punkte = [];
  let gesamt = 0;
  for (const [bereich, liste] of Object.entries(bereiche || {})) {
    if (!Array.isArray(liste)) continue;
    for (const p of liste) {
      if (!p || typeof p !== 'object') continue;
      gesamt++;
      const stufe = STUFE[p.state] || 'info';
      if (stufe === 'ok') continue;
      punkte.push({
        id: String(p.id || ''),
        bereich,
        stufe,
        text: String(p.snippet || p.id || '').replace(/<[^>]*>/g, '').trim(),
        ist: String(p.current ?? ''),
        soll: String(p.recommended ?? ''),
        bestaetigt: !!p.acknowledgement,
      });
    }
  }
  punkte.sort((a, b) => (a.bestaetigt - b.bestaetigt) || (RANG[a.stufe] - RANG[b.stufe]));
  const offen = punkte.filter(p => !p.bestaetigt);
  return {
    geprueft: gesamt,
    kritisch: offen.filter(p => p.stufe === 'err').length,
    warnungen: offen.filter(p => p.stufe === 'warn').length,
    hinweise: offen.filter(p => p.stufe === 'info').length,
    punkte,
  };
}

let token = null; // { wert, bis }

async function anmelden(holen) {
  if (token && token.bis > Date.now() + 30000) return token.wert;
  const r = await holen(`${basis()}/api/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: process.env.SW_API_CLIENT_ID, client_secret: process.env.SW_API_CLIENT_SECRET }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 400 ? 'Anmeldung am Shop abgelehnt (Integration prüfen)' : `Anmeldung am Shop fehlgeschlagen (HTTP ${r.status})`);
  const d = await r.json();
  token = { wert: d.access_token, bis: Date.now() + (Number(d.expires_in) || 600) * 1000 };
  return token.wert;
}

/** Liest einen Teil der Systemprüfung. Fehlt er in der installierten Version (404), kommt null zurück. */
async function teil(holen, pfad) {
  const t = await anmelden(holen);
  const r = await holen(`${basis()}/api/_action/frosh-tools/${pfad}`, {
    headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (r.status === 404) return null;
  if (r.status === 403) throw new Error('Der Integration fehlt das Recht „frosh_tools:read“');
  if (r.status === 401) { token = null; throw new Error('Anmeldung am Shop abgelaufen, bitte neu prüfen'); }
  if (!r.ok) throw new Error(`Shop antwortet mit HTTP ${r.status}`);
  return r.json();
}

const ALTER_MS = 5 * 60 * 1000;
let stand = null; // { zeit, daten }

/** Systemprüfung aus FroshTools, höchstens alle 5 Minuten neu. frisch=true erzwingt eine neue Abfrage. */
async function pruefung({ frisch = false, holen = fetch } = {}) {
  if (!eingerichtet()) return { eingerichtet: false };
  if (!frisch && stand && Date.now() - stand.zeit < ALTER_MS) return stand.daten;
  let daten;
  try {
    const health = await teil(holen, 'health/status');
    if (health === null) throw new Error('FroshTools antwortet nicht (Plugin aktiv?)');
    const [performance, datenPruefung] = await Promise.all([
      teil(holen, 'performance/status').catch(() => null),
      teil(holen, 'data-integrity/status').catch(() => null),
    ]);
    daten = { eingerichtet: true, erreichbar: true, geprueft_am: new Date().toISOString(), admin: `${basis()}/admin#/frosh/tools/index/index`,
      ...zusammenfassen({ health, performance, daten: datenPruefung }) };
  } catch (e) {
    const text = e.name === 'TimeoutError' ? 'Shop antwortet nicht (Zeitüberschreitung)' : (e.cause?.code ? `Shop nicht erreichbar (${e.cause.code})` : e.message);
    daten = { eingerichtet: true, erreichbar: false, geprueft_am: new Date().toISOString(), fehler: text };
  }
  stand = { zeit: Date.now(), daten };
  return daten;
}

/** Werte direkt aus den Shop-Containern. Fehlt ein Container, bleibt der jeweilige Wert leer. */
async function lokal() {
  const out = {};

  out.worker = { running: false, pid: null, uptime: null };
  try {
    const ps = await execAsync("docker exec sw_worker ps aux | grep 'messenger:consume' | grep -v grep");
    if (ps) {
      const parts = ps.trim().split(/\s+/);
      out.worker = { running: true, pid: parts[1], uptime: parts[9] };
    }
  } catch {}

  out.queue = { async: 0, low_priority: 0, failed: 0 };
  try {
    const stats = await execAsync('docker exec sw_php php bin/console messenger:stats --no-ansi 2>/dev/null');
    for (const line of stats.split('\n')) {
      const m = line.match(/\|\s+(async|low_priority|failed)\s+\|\s+(\d+)\s+\|/);
      if (m) out.queue[m[1]] = parseInt(m[2]);
    }
    out.erreichbar = true;
  } catch { out.erreichbar = false; }

  out.scheduledOverdue = 0;
  try {
    const result = await execAsync(
      `docker exec sw_mysql mysql -ushopware -p'${process.env.SW_DB_PASSWORD || ''}' shopware -sN -e "SELECT COUNT(*) FROM scheduled_task WHERE next_execution_time < NOW() AND status='scheduled';" 2>/dev/null`
    );
    out.scheduledOverdue = parseInt(result) || 0;
  } catch {}

  out.containers = {};
  const containerNames = ['sw_php', 'sw_worker', 'sw_mysql', 'sw_redis', 'sw_elasticsearch', 'sw_nginx'];
  try {
    const stats = await execAsync(
      `docker stats --no-stream --format "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}" ${containerNames.join(' ')} 2>/dev/null`
    );
    for (const line of stats.split('\n').filter(Boolean)) {
      const [name, cpu, mem] = line.split('|');
      out.containers[name] = { cpu: cpu?.replace('%', '').trim(), mem: mem?.split('/')[0].trim() };
    }
  } catch {}

  out.redis = { usedMemory: '–', hitRate: '–' };
  try {
    const info = await execAsync('docker exec sw_redis redis-cli info stats 2>/dev/null');
    const hits = info.match(/keyspace_hits:(\d+)/)?.[1];
    const misses = info.match(/keyspace_misses:(\d+)/)?.[1];
    const memInfo = await execAsync('docker exec sw_redis redis-cli info memory 2>/dev/null');
    const mem = memInfo.match(/used_memory_human:([^\r\n]+)/)?.[1]?.trim();
    if (hits && misses) {
      const total = parseInt(hits) + parseInt(misses);
      out.redis.hitRate = total > 0 ? Math.round(parseInt(hits) / total * 100) + '%' : '–';
    }
    if (mem) out.redis.usedMemory = mem;
  } catch {}

  return out;
}

module.exports = { pruefung, lokal, zusammenfassen, eingerichtet, _zuruecksetzen: () => { token = null; stand = null; } };
