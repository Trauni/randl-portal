// HR → Mitarbeiterverwaltung: Liste, Details (Rolle, Zugriffe, Urlaub, Minijob, Gleitzeit), Anlegen, Rentman-Sync.
// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
import { useState, useEffect, useCallback } from 'react';
import { Panel, Tabs, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt, Chips, Dialog, Feld } from '../content/bausteine';
import GleitzeitEinstellungen from './GleitzeitEinstellungen';

const TAG_LABELS = [
  ['geschaeftsfuehrung', 'Geschäftsführung'],
  ['backoffice', 'Backoffice'],
  ['gashandel', 'Gashandel'],
  ['metallarbeiten', 'Maschinenbau'],
  ['zeltverleih', 'Zeltverleih'],
];
const TAG_MAP = Object.fromEntries(TAG_LABELS);
const ROLE_LABELS = { mitarbeiter: 'Mitarbeiter', freelancer: 'Freelancer', extern: 'Extern' };

const Kuerzel = ({ emp, gross }) => (
  <span aria-hidden="true" style={{
    width: gross ? 40 : 32, height: gross ? 40 : 32, borderRadius: '50%', flex: 'none',
    background: emp.active ? 'var(--r)' : 'var(--text3)', color: '#fff',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700,
  }}>{(emp.firstname?.[0] || emp.displayname?.[0] || '?').toUpperCase()}</span>
);

// ── Details ───────────────────────────────────────────────────────────────────
function MitarbeiterModal({ emp, departments, onClose, onSave }) {
  const [role, setRole] = useState(emp.role || 'mitarbeiter');
  const [tags, setTags] = useState(emp.access_tags || []);
  const [notes, setNotes] = useState(emp.notes || '');
  const [department, setDepartment] = useState(emp.department || '');
  const [newDept, setNewDept] = useState(false);
  const [pushInfo, setPushInfo] = useState(null);
  const [days, setDays] = useState(emp.vacation_days_total ?? 30);
  const [minijob, setMinijob] = useState(Boolean(Number(emp.minijob)));
  const [maxStd, setMaxStd] = useState(emp.minijob_max_stunden_monat ? String(emp.minijob_max_stunden_monat).replace('.00', '') : '');
  const [fehlerText, setFehlerText] = useState('');
  const [saving, setSaving] = useState(false);
  const [reiter, setReiter] = useState('portal');

  const taken = emp.vacation_taken || 0;
  const remaining = days - taken;

  const handleToggleActive = async () => {
    const aktiv = !!emp.active;
    const frage = aktiv
      ? `${emp.full_name || emp.displayname} deaktivieren? Das Authentik-Konto wird gesperrt, Zeit- und Urlaubsdaten bleiben erhalten.`
      : `${emp.full_name || emp.displayname} wieder aktivieren?`;
    if (!window.confirm(frage)) return;
    setSaving(true);
    try {
      const resp = await fetch(`/api/hr/employees/${emp.id}/${aktiv ? 'deaktivieren' : 'reaktivieren'}`, { method: 'POST' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setPushInfo(data.error || 'Fehlgeschlagen'); return; }
      onSave();
      if (data.authentik && data.authentik.ok === false) { setPushInfo(data.authentik.error); return; }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const resp = await fetch(`/api/hr/employees/${emp.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, accessTags: tags, vacation_days_total: days, notes, department,
          minijob, minijob_max_stunden_monat: minijob ? Number(String(maxStd).replace(',', '.')) : null })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setFehlerText(data.error || 'Speichern fehlgeschlagen'); return; }
      setFehlerText('');
      onSave();
      if (data.push && data.push.ok === false) { setPushInfo(data.push.error); return; }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog titel={emp.displayname} onClose={onClose} breite={720}>
      <div style={{ display: 'grid', gap: 16 }}>
        {/* Kopf: wer ist das, wie erreichbar, wie viel Urlaub */}
        <div className="ui-aktionen" style={{ gap: 14 }}>
          <Kuerzel emp={emp} gross />
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div className="ui-aktionen" style={{ gap: 8 }}>
              <Tag tone={emp.active ? 'ok' : 'mute'}>{emp.active ? 'Aktiv' : 'Inaktiv'}</Tag>
              {department && <span className="ui-table-sub">{department}</span>}
            </div>
            <div className="ui-table-sub" style={{ marginTop: 4, overflowWrap: 'anywhere' }} title="Aus Rentman, hier nicht änderbar">
              {emp.email || 'keine E-Mail'} · {emp.phone || 'kein Telefon'}
            </div>
          </div>
          <div title="„Genommen“ zählt alle genehmigten Urlaube dieses Jahres, auch künftige" style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1, color: remaining < 5 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>{remaining} <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text2)' }}>von {days} Urlaubstagen frei</span></div>
            <div className="ui-table-sub">{taken} genommen oder geplant</div>
          </div>
        </div>

        <div style={{ borderBottom: '1px solid var(--border)', margin: '0 -14px', padding: '0 6px' }}>
          <Tabs label="Bereiche" value={reiter} onChange={setReiter}
            items={[{ id: 'portal', label: 'Portal und Zugriffe' }, { id: 'urlaub', label: 'Urlaub und Minijob' }, { id: 'konto', label: 'Arbeitszeit und Gleitzeit' }, { id: 'freistellung', label: 'Freistellung' }]} />
        </div>

        {reiter === 'portal' && (
          <div className="ui-form">
            <div className="ui-spalten">
              <Feld label="Abteilung" breite="100%">
                {newDept ? (
                  <input className="form-input" autoFocus value={department} maxLength={100}
                    onChange={e => setDepartment(e.target.value)} placeholder="Neue Abteilung" />
                ) : (
                  <select className="form-select" value={department}
                    onChange={e => {
                      if (e.target.value === '__neu') { setNewDept(true); setDepartment(''); }
                      else setDepartment(e.target.value);
                    }}>
                    <option value="">— keine —</option>
                    {departments.map(d => <option key={d} value={d}>{d}</option>)}
                    <option value="__neu">+ Neue Abteilung…</option>
                  </select>
                )}
              </Feld>
              <Feld label="Rolle" breite="100%">
                <select className="form-select" value={role} onChange={e => setRole(e.target.value)}>
                  <option value="mitarbeiter">Mitarbeiter</option>
                  <option value="freelancer">Freelancer</option>
                  <option value="extern">Extern — kein Portal-Zugriff</option>
                </select>
              </Feld>
            </div>
            <div style={{ display: 'grid', gap: 4 }}>
              <span className="form-label" style={{ margin: 0 }}>Zugriffe</span>
              <div className="ui-chips" role="group" aria-label="Zugriffe">
                {TAG_LABELS.map(([key, label]) => {
                  const an = tags.includes(key);
                  const aus = role === 'extern';
                  return (
                    <button key={key} type="button" className="ui-chip" aria-pressed={an} disabled={aus}
                      style={aus ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                      onClick={() => setTags(an ? tags.filter(t => t !== key) : [...tags, key])}>{label}</button>
                  );
                })}
              </div>
              {role === 'extern' && <p className="ui-hint">Externe erhalten keine Portal-Bereiche.</p>}
            </div>
            <Feld label="Notiz" breite="100%">
              <textarea className="form-textarea" value={notes} onChange={e => setNotes(e.target.value)} rows={3} />
            </Feld>
          </div>
        )}

        {reiter === 'urlaub' && (
          <div className="ui-form">
            <div className="ui-panel">
              <div className="ui-kz-leiste" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                <div className="ui-kz"><span>Gesamt</span><b>{days}</b></div>
                <div className="ui-kz"><span>Genommen</span><b>{taken}</b></div>
                <div className="ui-kz"><span>Verbleibend</span><b style={{ color: remaining < 5 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>{remaining}</b></div>
              </div>
            </div>
            <p className="ui-hint">
              „Genommen“ zählt alle genehmigten Urlaube dieses Jahres, auch künftige – „Verbleibend“ ist schon um geplanten Urlaub reduziert.
            </p>
            <Feld label="Urlaubstage gesamt / Jahr" breite={220}>
              <input className="form-input" type="number" min="0" max="365" value={days} onChange={e => setDays(Number(e.target.value))} />
            </Feld>
            <label className="ui-check">
              <input type="checkbox" checked={minijob} onChange={e => setMinijob(e.target.checked)} />
              Minijob (Monatslimit statt Regeltage, kein Gleitzeitkonto)
            </label>
            {minijob && (
              <Feld label="Höchststunden pro Monat" breite={220}>
                <input className="form-input" inputMode="decimal" value={maxStd} onChange={e => setMaxStd(e.target.value)} placeholder="z. B. 43" />
              </Feld>
            )}
          </div>
        )}

        {/* Gleitzeitkonto (#490) — speichert eigenständig, bleibt beim Wechsel zwischen den beiden Reitern geladen */}
        {(reiter === 'konto' || reiter === 'freistellung') && <GleitzeitEinstellungen employeeId={emp.id} teil={reiter} />}

        {fehlerText && <Meldung msg={{ ok: false, text: fehlerText }} />}
        {pushInfo && <Meldung msg={{ ok: false, text: `Gespeichert — aber der Authentik-Push schlug fehl: ${pushInfo}` }} />}

        {(reiter === 'portal' || reiter === 'urlaub') ? (
          <div className="ui-aktionen" style={{ borderTop: '1px solid var(--border)', margin: '0 -14px -14px', padding: 14 }}>
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>{saving ? 'Speichern…' : 'Speichern'}</button>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Abbrechen</button>
            <span className="ui-hint">Speichert beide Reiter „Portal“ und „Urlaub“.</span>
            <button type="button" className={`btn ${emp.active ? 'btn-danger' : 'btn-secondary'} btn-sm`} style={{ marginLeft: 'auto' }} onClick={handleToggleActive} disabled={saving}>
              {emp.active ? 'Mitarbeiter deaktivieren' : 'Mitarbeiter reaktivieren'}
            </button>
          </div>
        ) : (
          <p className="ui-hint" style={{ borderTop: '1px solid var(--border)', margin: '0 -14px -14px', padding: 14 }}>
            Dieser Reiter speichert über seine eigenen Knöpfe, unabhängig von „Portal“ und „Urlaub“.
          </p>
        )}
      </div>
    </Dialog>
  );
}

// ── Anlegen ───────────────────────────────────────────────────────────────────
const ANLEGEN_TAGS = [['geschaeftsfuehrung', 'Geschäftsführung'], ['backoffice', 'Backoffice'], ['gashandel', 'Gashandel'],
  ['zeltverleih', 'Zeltverleih'], ['metallarbeiten', 'Maschinenbau']];

function AnlegenModal({ onClose, onCreated }) {
  const [f, setF] = useState({ firstname: '', lastname: '', email: '', role: 'mitarbeiter', vacation_days_total: 30, accessTags: [] });
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState(null);
  const [ergebnis, setErgebnis] = useState(null);
  const set = (k, v) => setF(prev => ({ ...prev, [k]: v }));

  const speichern = async () => {
    setBusy(true); setFehler(null);
    try {
      const r = await fetch('/api/hr/employees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setFehler(d.error || 'Fehlgeschlagen'); return; }
      setErgebnis(d); onCreated();
    } finally { setBusy(false); }
  };

  return (
    <Dialog titel="Mitarbeiter anlegen" onClose={onClose} breite={480}>
      {ergebnis ? (
        <div className="ui-form">
          <p style={{ margin: 0, fontSize: 15, color: 'var(--text1)' }}>
            Angelegt. {ergebnis.mailVersandt ? 'Der Link zum Passwort-Setzen wurde per E-Mail verschickt.' : 'Link zum Passwort-Setzen (einmalig weitergeben):'}
          </p>
          {!ergebnis.mailVersandt && ergebnis.recoveryLink && (
            <input className="form-input" readOnly aria-label="Link zum Passwort-Setzen" value={ergebnis.recoveryLink} onFocus={e => e.target.select()} />
          )}
          {ergebnis.warnung && <Meldung msg={{ ok: false, text: ergebnis.warnung }} />}
          {ergebnis.push && ergebnis.push.ok === false && <Meldung msg={{ ok: false, text: `Gruppen in Authentik nicht gesetzt: ${ergebnis.push.error}` }} />}
          <div className="ui-aktionen"><button type="button" className="btn btn-primary" onClick={onClose}>Schließen</button></div>
        </div>
      ) : (
        <div className="ui-form">
          <div className="ui-spalten">
            <Feld label="Vorname" breite="100%"><input className="form-input" value={f.firstname} onChange={e => set('firstname', e.target.value)} /></Feld>
            <Feld label="Nachname" breite="100%"><input className="form-input" value={f.lastname} onChange={e => set('lastname', e.target.value)} /></Feld>
          </div>
          <Feld label="E-Mail" breite="100%"><input className="form-input" type="email" value={f.email} onChange={e => set('email', e.target.value)} /></Feld>
          <div className="ui-spalten">
            <Feld label="Rolle" breite="100%">
              <select className="form-select" value={f.role} onChange={e => set('role', e.target.value)}>
                <option value="mitarbeiter">Mitarbeiter</option><option value="freelancer">Freelancer</option><option value="extern">Extern</option>
              </select>
            </Feld>
            <Feld label="Urlaubstage" breite="100%">
              <input className="form-input" type="number" value={f.vacation_days_total} onChange={e => set('vacation_days_total', Number(e.target.value))} />
            </Feld>
          </div>
          <div style={{ display: 'grid', gap: 4 }}>
            <span className="form-label" style={{ margin: 0 }}>Zugriffe</span>
            <div className="ui-chips" role="group" aria-label="Zugriffe">
              {ANLEGEN_TAGS.map(([k, l]) => (
                <button key={k} type="button" className="ui-chip" aria-pressed={f.accessTags.includes(k)}
                  onClick={() => set('accessTags', f.accessTags.includes(k) ? f.accessTags.filter(x => x !== k) : [...f.accessTags, k])}>{l}</button>
              ))}
            </div>
          </div>
          {fehler && <Meldung msg={{ ok: false, text: fehler }} />}
          <div className="ui-aktionen">
            <button type="button" className="btn btn-primary" onClick={speichern} disabled={busy}>{busy ? 'Lege an…' : 'Anlegen (Portal + Authentik)'}</button>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Abbrechen</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ── Hauptseite ────────────────────────────────────────────────────────────────
export default function Mitarbeiter() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [anlegen, setAnlegen] = useState(false);
  const [filter, setFilter] = useState('active'); // 'all' | 'active' | 'inactive'
  const [search, setSearch] = useState('');
  const [lastSync, setLastSync] = useState(null);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/hr/employees');
      const data = await res.json();
      setEmployees(Array.isArray(data) ? data : []);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    const res = await fetch('/api/hr/rentman/status');
    const data = await res.json();
    if (data.stats?.last_sync) setLastSync(data.stats.last_sync);
  }, []);

  useEffect(() => {
    loadEmployees();
    loadStatus();
  }, [loadEmployees, loadStatus]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/hr/rentman/sync', { method: 'POST' });
      const data = await res.json();
      setSyncResult(data);
      await loadEmployees();
      await loadStatus();
    } catch (err) {
      setSyncResult({ error: err.message });
    } finally {
      setSyncing(false);
    }
  };

  const filtered = employees.filter(e => {
    if (filter === 'active' && !e.active) return false;
    if (filter === 'inactive' && e.active) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        (e.displayname || '').toLowerCase().includes(q) ||
        (e.email || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q) ||
        (e.access_tags || []).some(t => (TAG_MAP[t] || t).toLowerCase().includes(q))
      );
    }
    return true;
  });

  const formatDate = d => d ? new Date(d).toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  }) : '—';

  const anzahl = { active: employees.filter(e => e.active).length, inactive: employees.filter(e => !e.active).length, all: employees.length };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Seitenkopf titel="Mitarbeiter" text={`Letzter Rentman-Sync: ${formatDate(lastSync)}`}>
        <div className="ui-aktionen">
          <button type="button" className="btn btn-secondary" onClick={handleSync} disabled={syncing}>{syncing ? 'Sync läuft…' : 'Sync mit Rentman'}</button>
          <button type="button" className="btn btn-primary" onClick={() => setAnlegen(true)}>+ Mitarbeiter anlegen</button>
        </div>
      </Seitenkopf>
      {anlegen && <AnlegenModal onClose={() => setAnlegen(false)} onCreated={loadEmployees} />}

      {syncResult && (
        <div className="ui-aktionen">
          <Meldung style={{ flex: 1 }} msg={syncResult.error
            ? { ok: false, text: `Fehler: ${syncResult.error}` }
            : { ok: true, text: `Sync abgeschlossen — ${syncResult.created} neu verknüpft, ${syncResult.updated} bereits verknüpft, ${syncResult.skipped || 0} übersprungen, ${syncResult.total} gesamt` }} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSyncResult(null)} aria-label="Meldung schließen">✕</button>
        </div>
      )}

      <Panel>
        <div className="ui-panel-head ui-form" style={{ display: 'flex' }}>
          <input className="form-input" type="search" aria-label="Mitarbeiter suchen" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Suche nach Name, E-Mail, Notiz, Zugriff…" style={{ flex: '1 1 240px', width: 'auto' }} />
          <Chips label="Status" value={filter} onChange={setFilter}
            items={[{ id: 'active', label: 'Aktiv', count: anzahl.active }, { id: 'inactive', label: 'Inaktiv', count: anzahl.inactive }, { id: 'all', label: 'Alle', count: anzahl.all }]} />
        </div>
        {loading ? <Laedt text="Lade Mitarbeiter…" /> : filtered.length === 0 ? (
          <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>
            {employees.length === 0 ? 'Keine Mitarbeiter gefunden. Bitte erst „Sync mit Rentman“ ausführen.' : 'Keine Mitarbeiter passen zu Suche und Filter.'}
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table" style={{ minWidth: 860 }}>
              <thead>
                <tr><th>Mitarbeiter</th><th>E-Mail</th><th>Telefon</th><th>Rolle und Zugriffe</th><th className="r">Urlaub</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {filtered.map((emp) => {
                  const taken = emp.vacation_taken || 0;
                  const total = emp.vacation_days_effective ?? (emp.vacation_days_total || 30);
                  const remaining = total - taken;
                  return (
                    <tr key={emp.id} style={{ opacity: emp.active ? 1 : 0.6 }}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Kuerzel emp={emp} />
                          <div>
                            <b>{emp.displayname}</b>
                            {emp.username && <div className="ui-table-sub">@{emp.username}</div>}
                          </div>
                        </div>
                      </td>
                      <td>{emp.email || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{emp.phone || '—'}</td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                          <span className="ui-table-sub" style={{ marginRight: 4 }}>{ROLE_LABELS[emp.role] || 'Mitarbeiter'}</span>
                          {(emp.access_tags || []).map(t => <Tag key={t}>{TAG_MAP[t] || t}</Tag>)}
                        </div>
                      </td>
                      <td className="r" style={{ whiteSpace: 'nowrap' }} title="Verbleibend = Anspruch minus alle genehmigten Urlaube dieses Jahres, auch künftige">
                        <b style={{ color: remaining < 5 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>{remaining}</b>
                        <span className="ui-table-sub"> / {total} Tage</span>
                      </td>
                      <td><Tag tone={emp.active ? 'ok' : 'mute'}>{emp.active ? 'Aktiv' : 'Inaktiv'}</Tag></td>
                      <td className="r"><button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(emp)}>Details</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && (
          <p className="ui-hint" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)' }}>{filtered.length} von {employees.length} Mitarbeitern</p>
        )}
      </Panel>

      {selected && (
        <MitarbeiterModal
          emp={selected}
          departments={[...new Set(employees.map(e => e.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'))}
          onClose={() => setSelected(null)}
          onSave={loadEmployees}
        />
      )}
    </div>
  );
}
