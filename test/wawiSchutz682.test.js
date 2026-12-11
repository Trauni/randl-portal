/**
 * Schutz-Skript der Warenwirtschaft (#682, PR 0): scripts/wawi-schutz.sh in einem Wegwerf-Repo.
 * Ohne Datenbank, ohne Netz; braucht nur git und bash.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SKRIPT = path.join(__dirname, '..', 'scripts', 'wawi-schutz.sh');
const angelegt = [];
after(() => { for (const d of angelegt) fs.rmSync(d, { recursive: true, force: true }); });

function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function schreibe(dir, datei, inhalt) {
  fs.mkdirSync(path.dirname(path.join(dir, datei)), { recursive: true });
  fs.writeFileSync(path.join(dir, datei), inhalt);
}

/** Repo mit main-Stand und Branch feat/test; gibt das Verzeichnis zurück. */
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wawi-schutz-'));
  angelegt.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  schreibe(dir, 'src/routes/api/finance/shopClient.js', 'module.exports = {};\n');
  schreibe(dir, 'src/services/fahrerTouren.js', 'module.exports = {};\n');
  schreibe(dir, 'src/services/wawiLager.js', 'module.exports = {};\n');
  schreibe(dir, 'migration_alt_1.sql', 'CREATE TABLE IF NOT EXISTS alt (id INT);\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'basis');
  git(dir, 'checkout', '-q', '-b', 'feat/test');
  return dir;
}
function pruefe(dir, env = {}) {
  const r = spawnSync('bash', [SKRIPT], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, text: r.stdout + r.stderr };
}

test('unveränderter Branch und harmlose neue Dateien: OK', () => {
  const dir = repo();
  assert.equal(pruefe(dir).code, 0);
  schreibe(dir, 'src/services/wawiAbgleich.js', "const { getPool } = require('../db');\n");
  schreibe(dir, 'migration_wawi_lager_682.sql',
    '-- Legt neue Tabellen an, ändert nichts, kein DROP, kein DELETE FROM.\nCREATE TABLE IF NOT EXISTS lager_ort (id INT);\nALTER TABLE gas_artikel ADD COLUMN IF NOT EXISTS bestand_fuehren TINYINT(1) NULL;\n');
  const r = pruefe(dir);
  assert.equal(r.code, 0, r.text);
});

test('Probe-Änderung an shopClient.js schlägt an, auch nicht eingecheckt', () => {
  const dir = repo();
  fs.appendFileSync(path.join(dir, 'src/routes/api/finance/shopClient.js'), '// probe\n');
  const r = pruefe(dir);
  assert.equal(r.code, 1);
  assert.match(r.text, /geschützte Datei geändert: src\/routes\/api\/finance\/shopClient\.js/);
});

test('geschützte Datei in einem Commit und neue Datei unter fahrer/ schlagen an', () => {
  const dir = repo();
  fs.appendFileSync(path.join(dir, 'src/services/fahrerTouren.js'), '// x\n');
  schreibe(dir, 'src/routes/api/fahrer/neu.js', '// neu\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'aenderung');
  const r = pruefe(dir);
  assert.equal(r.code, 1);
  assert.match(r.text, /src\/services\/fahrerTouren\.js/);
  assert.match(r.text, /src\/routes\/api\/fahrer\/neu\.js/);
});

test('freigegebene Ausnahme lässt die Datei durch und wird genannt', () => {
  const dir = repo();
  fs.appendFileSync(path.join(dir, 'src/services/fahrerTouren.js'), '// x\n');
  const r = pruefe(dir, { WAWI_AUSNAHME: 'src/services/fahrerTouren.js' });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /Freigegebene Ausnahmen/);
});

test('verbotene Aufrufe in neuen Zeilen unter src/ schlagen an', () => {
  const faelle = [
    "const { Pool } = require('pg');",
    'const pool = gasPool();',
    'await lexware.createArticle(daten);',
    'await lexware.updateArticle(id, daten);',
    "await shopFetch('/admin/webshop-orders', { method: 'GET' });",
  ];
  for (const zeile of faelle) {
    const dir = repo();
    fs.appendFileSync(path.join(dir, 'src/services/wawiLager.js'), zeile + '\n');
    const r = pruefe(dir);
    assert.equal(r.code, 1, `nicht erkannt: ${zeile}`);
    assert.match(r.text, /verbotener Aufruf in src\/services\/wawiLager\.js/);
  }
});

test('schreibender shopFetch über mehrere Zeilen schlägt an, lesender nicht', () => {
  const dir = repo();
  schreibe(dir, 'src/services/wawiReservierung.js', "const x = await shopFetch('/admin/webshop-orders?limit=50');\n");
  assert.equal(pruefe(dir).code, 0);
  fs.appendFileSync(path.join(dir, 'src/services/wawiReservierung.js'), "await shopFetch('/admin/x', {\n  method: 'PATCH',\n});\n");
  const r = pruefe(dir);
  assert.equal(r.code, 1);
  assert.match(r.text, /schreibender Shop-Aufruf/);
});

test('nicht additive neue Migration schlägt an', () => {
  const faelle = [
    'DROP TABLE alt;',
    'ALTER TABLE gas_artikel RENAME COLUMN a TO b;',
    'ALTER TABLE gas_artikel MODIFY preis INT;',
    'DELETE FROM gas_artikel WHERE 1;',
    'ALTER TABLE fahrer_beleg ADD COLUMN IF NOT EXISTS x INT;',
    'CREATE TABLE IF NOT EXISTS lager_bewegung (artikel_id INT, FOREIGN KEY (artikel_id) REFERENCES gas_artikel(id));',
    'CREATE TABLE IF NOT EXISTS lager_bewegung (ls VARCHAR(20), FOREIGN KEY (ls) REFERENCES fahrer_beleg(ls_nummer));',
  ];
  for (const sql of faelle) {
    const dir = repo();
    schreibe(dir, 'migration_wawi_test_682.sql', `-- Test\n${sql}\n`);
    const r = pruefe(dir);
    assert.equal(r.code, 1, `nicht erkannt: ${sql}`);
    assert.match(r.text, /nicht additive Migration migration_wawi_test_682\.sql/);
  }
});

test('Änderung an einer vorhandenen Migration schlägt an', () => {
  const dir = repo();
  fs.appendFileSync(path.join(dir, 'migration_alt_1.sql'), 'CREATE TABLE IF NOT EXISTS neu (id INT);\n');
  const r = pruefe(dir);
  assert.equal(r.code, 1);
  assert.match(r.text, /vorhandene Migration geändert oder gelöscht \(M\): migration_alt_1\.sql/);
});

test('unbekannter Vergleichsstand: Exit 2', () => {
  const dir = repo();
  assert.equal(pruefe(dir, { WAWI_BASIS: 'gibtsnicht' }).code, 2);
});
