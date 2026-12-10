import { useState, useEffect, useCallback } from 'react';
import { Panel } from '../../ui';
import { Meldung, Chips, Feld } from '../content/bausteine';

/**
 * Gleitzeitkonto (#490) in der Zeiterfassung.
 *
 *   <GleitzeitKonto eigen jahr monat aktualisiert />              Meine Zeiterfassung (nur lesen)
 *   <GleitzeitKonto employeeId jahr monat aktualisiert />         Auswertung GF/Backoffice, mit Korrekturen
 *
 * `aktualisiert` ändert sich, wenn die Zeiterfassung neu geladen wurde (z. B. nach
 * einem Nachtrag) — dann wird auch das Konto neu geholt.
 * Ohne aktives Konto rendert die Komponente nichts.
 */

const MONATE_KURZ = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONATE_LANG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

function formatMinuten(min, mitVorzeichen = true) {
  const vz = !mitVorzeichen ? '' : min > 0 ? '+' : min < 0 ? '−' : '';
  const abs = Math.abs(Math.round(min));
  return `${vz}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
}

// '-3:30', '-3,5', '2' -> Minuten; null wenn ungültig
function parseStunden(text) {
  const t = String(text).trim().replace('−', '-');
  const hm = t.match(/^([+-]?)(\d+):([0-5]\d)$/);
  if (hm) return (hm[1] === '-' ? -1 : 1) * (Number(hm[2]) * 60 + Number(hm[3]));
  if (!/^[+-]?\d+([.,]\d+)?$/.test(t)) return null;
  return Math.round(Number(t.replace(',', '.')) * 60);
}

const fmtDatum = (d) => (d ? new Date(d + 'T00:00').toLocaleDateString('de-DE') : '—');
const zeitraumLabel = (z, gruppe) => {
  if (gruppe === 'woche') return 'KW ' + Number(z.split('-W')[1]);
  return MONATE_KURZ[Number(z.slice(5, 7)) - 1];
};
const farbe = (min) => (min < 0 ? 'var(--err-fg)' : min > 0 ? 'var(--ok-fg)' : 'var(--text2)');

export default function GleitzeitKonto({ eigen = false, employeeId, jahr, monat, aktualisiert }) {
  const [gruppe, setGruppe] = useState('woche');
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState(null);
  const [form, setForm] = useState({ datum: '', stunden: '', notiz: '' });
  const [busy, setBusy] = useState(false);
  const [meldung, setMeldung] = useState(null);

  const basis = eigen ? '/api/zeit/gleitzeit' : `/api/hr/zeiterfassung/mitarbeiter/${employeeId}/gleitzeit`;

  const laden = useCallback(async () => {
    if (!eigen && !employeeId) { setDaten(null); return; }
    try {
      const r = await fetch(`${basis}?jahr=${jahr}&monat=${monat}&gruppe=${gruppe}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Fehler');
      setDaten(d); setFehler(null);
    } catch (e) { setFehler(e.message); setDaten(null); }
  }, [basis, eigen, employeeId, jahr, monat, gruppe]);

  useEffect(() => { laden(); }, [laden, aktualisiert]);

  if (fehler) return <Meldung msg={{ ok: false, text: `Gleitzeitkonto: ${fehler}` }} />;
  if (!daten || !daten.aktiv && !daten.gebuchtBis) return null;

  const summe = daten.verlauf.reduce((s, v) => s + v.saldo, 0);
  const korrekturMinuten = parseStunden(form.stunden);

  const korrekturSenden = async (e) => {
    e.preventDefault();
    if (korrekturMinuten === null || korrekturMinuten === 0) { setMeldung({ ok: false, text: 'Stunden ungültig, z. B. +2:30 oder -1,5' }); return; }
    setBusy(true); setMeldung(null);
    try {
      const r = await fetch(`${basis}/korrektur`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ datum: form.datum, minuten: korrekturMinuten, notiz: form.notiz }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Fehlgeschlagen');
      setMeldung({ ok: true, text: `Korrektur ${formatMinuten(korrekturMinuten)} h gebucht.` });
      setForm({ datum: '', stunden: '', notiz: '' });
      await laden();
    } catch (err) { setMeldung({ ok: false, text: err.message }); } finally { setBusy(false); }
  };

  const korrekturLoeschen = async (k) => {
    if (!window.confirm(`Korrektur ${formatMinuten(k.minuten)} h vom ${fmtDatum(k.datum)} löschen?`)) return;
    const r = await fetch(`${basis}/korrektur/${k.id}`, { method: 'DELETE' });
    if (!r.ok) { const d = await r.json().catch(() => ({})); setMeldung({ ok: false, text: d.error || 'Löschen fehlgeschlagen' }); return; }
    await laden();
  };

  return (
    <Panel title="Gleitzeitkonto"
      actions={<Chips label="Zeitraum" value={gruppe} onChange={setGruppe}
        items={[{ id: 'woche', label: 'Wochen im Monat' }, { id: 'monat', label: `Monate ${jahr}` }]} />}>
      <div className="ui-kz ui-kz--gross" style={{ borderBottom: '1px solid var(--border)' }}>
        <span>Kontostand</span>
        <b style={{ color: farbe(daten.minuten) }}>{formatMinuten(daten.minuten)} h</b>
        <span>
          {daten.aktiv ? `gebucht bis ${fmtDatum(daten.gebuchtBis)} · heute zählt ab 20 Uhr` : 'Konto nicht mehr aktiv'}
          {daten.startsaldo ? ` · Startsaldo ${formatMinuten(daten.startsaldo)} h` : ''}
        </span>
      </div>

      {daten.verlauf.length === 0 ? (
        <p className="ui-hint" style={{ padding: 14 }}>Im gewählten Zeitraum keine Buchungen.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table" style={{ minWidth: 520 }}>
            <thead>
              <tr>
                <th>{gruppe === 'woche' ? 'Woche' : 'Monat'}</th>
                <th className="r">Soll</th><th className="r">Ist</th><th className="r">Abbau</th><th className="r">Korrektur</th><th className="r">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {daten.verlauf.map((v) => (
                <tr key={v.zeitraum}>
                  <td>{zeitraumLabel(v.zeitraum, gruppe)}</td>
                  <td className="r">{formatMinuten(v.soll, false)}</td>
                  <td className="r">{formatMinuten(v.ist, false)}</td>
                  <td className="r">{v.abbau ? formatMinuten(v.abbau) : '—'}</td>
                  <td className="r">{v.korrektur ? formatMinuten(v.korrektur) : '—'}</td>
                  <td className="r"><b style={{ color: farbe(v.saldo) }}>{formatMinuten(v.saldo)}</b></td>
                </tr>
              ))}
              <tr style={{ background: 'var(--bg2)' }}>
                {/* Saldo des Zeitraums, nicht der Kontostand (der steht oben) */}
                <td><b>Saldo {gruppe === 'woche' ? MONATE_LANG[monat - 1] : jahr}</b></td>
                <td colSpan={4} />
                <td className="r"><b style={{ color: farbe(summe) }}>{formatMinuten(summe)}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {!eigen && (
        <div className="ui-panel-body ui-form" style={{ borderTop: '1px solid var(--border)' }}>
          <h3 className="ui-panel-title" style={{ fontSize: 17 }}>Korrekturbuchung</h3>
          {daten.aktiv && (
            <form onSubmit={korrekturSenden} className="ui-aktionen" style={{ alignItems: 'flex-end' }}>
              <Feld label="Datum" breite={170}>
                <input className="form-input" type="date" required value={form.datum} onChange={(e) => setForm({ ...form, datum: e.target.value })} />
              </Feld>
              <Feld label="Stunden (±)" breite={140}>
                <input className="form-input" required placeholder="+2:30 / -1,5" value={form.stunden} onChange={(e) => setForm({ ...form, stunden: e.target.value })}
                  aria-invalid={form.stunden && korrekturMinuten === null ? 'true' : undefined}
                  style={form.stunden && korrekturMinuten === null ? { borderColor: 'var(--err-fg)' } : undefined} />
              </Feld>
              <Feld label="Grund" flex="1 1 220px">
                <input className="form-input" required maxLength={255} placeholder="z. B. Auszahlung Überstunden Oktober" value={form.notiz}
                  onChange={(e) => setForm({ ...form, notiz: e.target.value })} />
              </Feld>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Bucht…' : 'Buchen'}</button>
            </form>
          )}
          <Meldung msg={meldung} />
          {daten.korrekturen?.length > 0 ? (
            <div style={{ overflowX: 'auto' }}>
              <table className="ui-table" style={{ minWidth: 520 }}>
                <tbody>
                  {daten.korrekturen.map((k) => (
                    <tr key={k.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDatum(k.datum)}</td>
                      <td className="r"><b style={{ color: farbe(k.minuten) }}>{formatMinuten(k.minuten)}</b></td>
                      <td>{k.notiz}<br /><span className="ui-table-sub">{k.erfasst_von || 'unbekannt'}, {k.erfasst_am}</span></td>
                      <td className="r"><button type="button" className="btn btn-secondary btn-sm" onClick={() => korrekturLoeschen(k)}>Löschen</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="ui-hint">Keine Korrekturen im gewählten Zeitraum.</p>
          )}
        </div>
      )}
    </Panel>
  );
}
