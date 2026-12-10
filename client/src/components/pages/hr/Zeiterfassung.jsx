import { useState, useEffect, useCallback } from 'react';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt, Chips, Feld } from '../content/bausteine';
import GleitzeitKonto from './GleitzeitKonto';

/**
 * Zeiterfassung — Spiegel der Rentman-Daten, nur lesend.
 *
 * Zwei Einsatzarten:
 *   <Zeiterfassung />              Auswertung, mit Mitarbeiterauswahl (Bereich hr.zeitauswertung)
 *   <Zeiterfassung eigen />        eigene Zeiten, ohne Auswahl      (Bereich zeit.eigen)
 *
 * Alle Dauern kommen in Sekunden aus der API.
 * Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
 */

const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
                'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const hhmm = (sek) => {
  const s = Math.max(0, Math.round(Number(sek) || 0));
  return String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor((s % 3600) / 60)).padStart(2, '0');
};

const urlaubMeldungText = (liste) => {
  if (!liste || !liste.length) return '';
  return ' ' + liste.map((u) => {
    if (u.fehler) return `Urlaub ab ${u.von}: Neuberechnung fehlgeschlagen (${u.fehler})`;
    const alt = u.altSekunden != null ? hhmm(u.altSekunden) : '?';
    return `Urlaub ab ${u.von} neu berechnet: ${alt} → ${hhmm(u.neuSekunden)} pro Tag`;
  }).join(' · ');
};

const datum = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
    + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
};

/**
 * Urlaubsabgleich mit Rentman.
 *
 * Zeigt Urlaube, die noch nicht sauber in Rentman stehen: entweder nie
 * uebertragen (dann fehlen die Stunden komplett) oder noch mit einem
 * vorlaeufigen Wert, obwohl der Urlaub schon begonnen hat. Normalerweise
 * erledigt das der naechtliche Job um 03:00 — diese Liste macht sichtbar,
 * wenn er es nicht getan hat.
 */
function UrlaubsAbgleich() {
  const [zeilen, setZeilen] = useState(null);
  const [laeuft, setLaeuft] = useState(null);
  const [meldung, setMeldung] = useState(null);

  const laden = useCallback(async () => {
    try {
      const r = await fetch('/api/hr/zeiterfassung/urlaub-abgleich');
      const d = await r.json();
      setZeilen(Array.isArray(d) ? d : []);
    } catch {
      setZeilen([]);
    }
  }, []);

  useEffect(() => { laden(); }, [laden]);

  const neuBerechnen = async (z) => {
    const alt = z.stunden_sekunden ? hhmm(z.stunden_sekunden) : 'noch nichts';
    const warnung = z.vergangen
      ? '\n\nAchtung: Dieser Urlaub liegt in der Vergangenheit. Ist der Monat '
        + 'bereits abgerechnet, aenderst du damit einen ausgezahlten Betrag.'
      : '';
    const text = `${z.full_name}\nUrlaub ${z.von} bis ${z.bis}\n`
      + `Bisher angerechnet: ${alt} pro Tag\n\n`
      + `Der Wert wird aus den 13 Wochen vor dem ${z.von} neu berechnet `
      + `und nach Rentman geschrieben.${warnung}\n\nFortfahren?`;
    if (!window.confirm(text)) return;

    setLaeuft(z.id);
    setMeldung(null);
    try {
      const r = await fetch(`/api/hr/zeiterfassung/urlaub/${z.id}/neuberechnen`, { method: 'POST' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Fehlgeschlagen');
      setMeldung({
        ok: true,
        text: `${z.full_name}: ${hhmm(d.schnitt)} pro Tag aus ${d.bemessung.tage} Arbeitstagen `
          + `(${d.bemessung.von} bis ${d.bemessung.bis}), Rentman-Antrag ${d.leaverequestId}`
          + (d.vorlaeufig ? ' — bleibt vorlaeufig, endgueltig am ersten Urlaubstag' : ''),
      });
      await laden();
    } catch (e) {
      setMeldung({ ok: false, text: e.message });
    } finally {
      setLaeuft(null);
    }
  };

  if (zeilen === null) return null;

  return (
    <Panel title="Urlaubsabgleich mit Rentman">
      <div className="ui-panel-body" style={{ display: 'grid', gap: 12, borderBottom: zeilen.length ? '1px solid var(--border)' : 0 }}>
        <p className="ui-hint">
          Urlaubstage werden mit dem Durchschnitt der 13 Wochen vor Urlaubsbeginn vergütet.
          Der Wert wird am ersten Urlaubstag automatisch endgültig gesetzt. Hier stehen die Fälle,
          bei denen das noch aussteht.
        </p>
        <Meldung msg={meldung} />
        {zeilen.length === 0 && <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)' }}>Alles abgeglichen. Kein Urlaub wartet auf eine Berechnung.</p>}
      </div>
      {zeilen.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table" style={{ minWidth: 640 }}>
            <thead>
              <tr><th>Mitarbeiter</th><th>Zeitraum</th><th className="r">Angerechnet</th><th>Grund</th><th /></tr>
            </thead>
            <tbody>
              {zeilen.map((z) => (
                <tr key={z.id}>
                  <td><b>{z.full_name}</b></td>
                  <td>{z.von} – {z.bis}{z.vergangen && <span className="ui-table-sub" style={{ marginLeft: 8 }}>vergangen</span>}</td>
                  <td className="r">{z.stunden_sekunden ? hhmm(z.stunden_sekunden) : '—'}</td>
                  <td><Tag>{z.grund}</Tag></td>
                  <td className="r">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => neuBerechnen(z)} disabled={laeuft === z.id}>
                      {laeuft === z.id ? 'rechnet…' : 'Neu berechnen'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export default function Zeiterfassung({ eigen = false }) {
  const heute = new Date();
  const [jahr, setJahr] = useState(heute.getFullYear());
  const [monat, setMonat] = useState(heute.getMonth() + 1);
  const [mitarbeiter, setMitarbeiter] = useState([]);
  const [empId, setEmpId] = useState('');
  const [daten, setDaten] = useState(null);
  const [laden, setLaden] = useState(false);
  const [fehler, setFehler] = useState(null);
  const [manuellOffen, setManuellOffen] = useState(false);
  const [manuellForm, setManuellForm] = useState({ tag: '', start: '', ende: '', pauseMinuten: '' });
  // Profil: "Automatisch 30 Minuten Pause buchen" -> Pausenfeld vorbefüllt
  const [autoPause, setAutoPause] = useState(false);
  useEffect(() => {
    fetch('/api/profile').then(r => (r.ok ? r.json() : null)).then(pf => {
      if (!pf || !Number(pf.auto_pause_30)) return;
      setAutoPause(true);
      setManuellForm(f => (f.pauseMinuten === '' ? { ...f, pauseMinuten: '30' } : f));
    }).catch(() => {});
  }, []);
  const [manuellBusy, setManuellBusy] = useState(false);
  const [manuellMeldung, setManuellMeldung] = useState(null);
  const [fremdOffen, setFremdOffen] = useState(false);
  const [fremdTyp, setFremdTyp] = useState('arbeitszeit');
  const [fremdForm, setFremdForm] = useState({ tag: '', start: '', ende: '', pauseMinuten: '', stunden: '' });
  const [fremdBusy, setFremdBusy] = useState(false);
  const [fremdMeldung, setFremdMeldung] = useState(null);
  const [bearbeitenId, setBearbeitenId] = useState(null);
  const [bearbeitenForm, setBearbeitenForm] = useState({ tag: '', start: '', ende: '', pauseMinuten: '' });
  const [bearbeitenBusy, setBearbeitenBusy] = useState(false);
  const [bearbeitenMeldung, setBearbeitenMeldung] = useState(null);

  // Mitarbeiterliste nur für die Auswertung
  useEffect(() => {
    if (eigen) return;
    fetch('/api/hr/zeiterfassung/mitarbeiter')
      .then(r => r.json())
      .then(d => {
        if (Array.isArray(d)) setMitarbeiter(d);
      })
      .catch(() => {});
  }, [eigen]);

  const laden_ = useCallback(async () => {
    if (!eigen && !empId) { setDaten(null); return; }
    setLaden(true);
    setFehler(null);
    try {
      const url = eigen
        ? `/api/zeit?jahr=${jahr}&monat=${monat}`
        : `/api/hr/zeiterfassung?employee_id=${empId}&jahr=${jahr}&monat=${monat}`;
      const res = await fetch(url);
      const d = await res.json();
      if (!res.ok) {
        setFehler(d.hinweis ? `${d.error} — ${d.hinweis}` : (d.error || 'Unbekannter Fehler'));
        setDaten(null);
      } else {
        setDaten(d);
      }
    } catch (e) {
      setFehler(e.message);
      setDaten(null);
    } finally {
      setLaden(false);
    }
  }, [eigen, empId, jahr, monat]);

  useEffect(() => { laden_(); }, [laden_]);

  const manuellSenden = async (e) => {
    e.preventDefault();
    setManuellBusy(true);
    setManuellMeldung(null);
    try {
      const start = `${manuellForm.tag}T${manuellForm.start}:00`;
      const ende = `${manuellForm.tag}T${manuellForm.ende}:00`;
      const res = await fetch('/api/zeit/manuell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tag: manuellForm.tag, start, ende,
          pauseMinuten: Number(manuellForm.pauseMinuten || 0),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Fehlgeschlagen');
      setManuellMeldung({ ok: true, text: 'Eintrag gespeichert.' });
      setManuellForm({ tag: '', start: '', ende: '', pauseMinuten: autoPause ? '30' : '' });
      setManuellOffen(false);
      await laden_();
    } catch (err) {
      setManuellMeldung({ ok: false, text: err.message });
    } finally {
      setManuellBusy(false);
    }
  };

  const fremdSenden = async (e) => {
    e.preventDefault();
    setFremdBusy(true);
    setFremdMeldung(null);
    try {
      const body = fremdTyp === 'krankheit'
        ? { tag: fremdForm.tag, typ: 'krankheit', stunden: Number(fremdForm.stunden || 0) }
        : {
            tag: fremdForm.tag,
            start: `${fremdForm.tag}T${fremdForm.start}:00`,
            ende: `${fremdForm.tag}T${fremdForm.ende}:00`,
            pauseMinuten: Number(fremdForm.pauseMinuten || 0),
          };
      const res = await fetch(`/api/hr/zeiterfassung/mitarbeiter/${empId}/zeit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.hinweis ? `${d.error} — ${d.hinweis}` : (d.error || 'Fehlgeschlagen'));
      setFremdMeldung({ ok: true, text: 'Eintrag gespeichert.' + urlaubMeldungText(d.urlaubNeuberechnet) });
      setFremdForm({ tag: '', start: '', ende: '', pauseMinuten: '', stunden: '' });
      setFremdOffen(false);
      await laden_();
    } catch (err) {
      setFremdMeldung({ ok: false, text: err.message });
    } finally {
      setFremdBusy(false);
    }
  };

  const bearbeitenOeffnen = async (e) => {
    setBearbeitenMeldung(null);
    try {
      const res = await fetch(`/api/hr/zeiterfassung/zeit/${e.zeitEintragId}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Fehlgeschlagen');
      setBearbeitenId(e.zeitEintragId);
      setBearbeitenForm({
        tag: d.start.slice(0, 10),
        start: d.start.slice(11, 16),
        ende: d.ende ? d.ende.slice(11, 16) : '',
        pauseMinuten: String(d.pauseMinuten),
      });
    } catch (err) {
      setBearbeitenMeldung({ ok: false, text: err.message });
    }
  };

  const bearbeitenSenden = async (e) => {
    e.preventDefault();
    setBearbeitenBusy(true);
    setBearbeitenMeldung(null);
    try {
      const start = `${bearbeitenForm.tag}T${bearbeitenForm.start}:00`;
      const ende = `${bearbeitenForm.tag}T${bearbeitenForm.ende}:00`;
      const res = await fetch(`/api/hr/zeiterfassung/zeit/${bearbeitenId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start, ende, pauseMinuten: Number(bearbeitenForm.pauseMinuten || 0) }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Fehlgeschlagen');
      setBearbeitenId(null);
      setBearbeitenMeldung({ ok: true, text: 'Eintrag korrigiert.' + urlaubMeldungText(d.urlaubNeuberechnet) });
      await laden_();
    } catch (err) {
      setBearbeitenMeldung({ ok: false, text: err.message });
    } finally {
      setBearbeitenBusy(false);
    }
  };

  const jahre = [];
  for (let j = heute.getFullYear() + 1; j >= heute.getFullYear() - 4; j--) jahre.push(j);

  const heuteIso = new Date().toISOString().slice(0, 10);
  const eintraege = daten?.eintraege || [];
  const minijob = daten?.mitarbeiter?.minijob?.maxStunden > 0 ? daten.mitarbeiter.minijob.maxStunden : null;
  const minijobAnteil = minijob ? daten.summe / (minijob * 3600) : 0;
  const zeitFelder = (form, setForm) => (
    <>
      <Feld label="Start" breite={130}>
        <input className="form-input" type="time" required value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} />
      </Feld>
      <Feld label="Ende" breite={130}>
        <input className="form-input" type="time" required value={form.ende} onChange={e => setForm({ ...form, ende: e.target.value })} />
      </Feld>
      <Feld label="Pause (Minuten)" breite={140}>
        <input className="form-input" type="number" min="0" step="5" value={form.pauseMinuten} onChange={e => setForm({ ...form, pauseMinuten: e.target.value })} />
      </Feld>
    </>
  );
  const tagFeld = (form, setForm) => (
    <Feld label="Tag" breite={170}>
      <input className="form-input" type="date" required max={heuteIso} value={form.tag} onChange={e => setForm({ ...form, tag: e.target.value })} />
    </Feld>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Seitenkopf
        titel={eigen ? 'Meine Zeiterfassung' : 'Zeiterfassung (Auswertung)'}
        text={(daten?.mitarbeiter?.zeiterfassung_quelle && daten.mitarbeiter.zeiterfassung_quelle !== 'portal'
          ? 'Erfasst in Rentman, ins Portal übernommen.'
          : 'Erfasst im Portal, Rentman wird nur noch als Kopie mitgeführt.') + ' Pausen sind in der Zeit bereits abgezogen.'}
      >
        <div className="ui-form ui-aktionen">
          {!eigen && (
            <select className="form-select" aria-label="Mitarbeiter" value={empId} onChange={e => setEmpId(e.target.value)} style={{ width: 240 }}>
              <option value="">— Mitarbeiter wählen —</option>
              {mitarbeiter.map(m => (
                <option key={m.id} value={m.id}>{m.name}{m.active ? '' : ' (inaktiv)'}</option>
              ))}
            </select>
          )}
          <select className="form-select" aria-label="Monat" value={monat} onChange={e => setMonat(Number(e.target.value))} style={{ width: 150 }}>
            {MONATE.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select className="form-select" aria-label="Jahr" value={jahr} onChange={e => setJahr(Number(e.target.value))} style={{ width: 110 }}>
            {jahre.map(j => <option key={j} value={j}>{j}</option>)}
          </select>
        </div>
      </Seitenkopf>

      {fehler && <Meldung msg={{ ok: false, text: fehler }} />}

      {!eigen && !empId && !fehler && (
        <Panel><p style={{ margin: 0, padding: 20, fontSize: 15, color: 'var(--text2)' }}>Bitte oben einen Mitarbeiter wählen.</p></Panel>
      )}

      {!laden && daten && (
        <Panel>
          <div className="ui-kz-leiste">
            <div className="ui-kz ui-kz--gross"><span>Arbeitszeit</span><b>{hhmm(daten.summe)}</b>
              <span>{MONATE[daten.monat - 1]} {daten.jahr}{minijob ? ` · Minijob bis ${String(minijob).replace('.', ',')} h` : ''}</span></div>
            <div className="ui-kz ui-kz--gross"><span>Einträge</span><b>{eintraege.length}</b>
              <span>{eintraege.filter(e => e.zaehlt === false).length ? `${eintraege.filter(e => e.zaehlt === false).length} zählen nicht mit` : 'alle zählen mit'}</span></div>
            <div className="ui-kz ui-kz--gross"><span>Aktivitäten</span><b>{hhmm(daten.aktivitaetenSumme)}</b>
              <span>in der Arbeitszeit enthalten</span></div>
          </div>
        </Panel>
      )}

      {eigen && manuellOffen && (
        <Panel title="Zeit manuell nachtragen">
          <form onSubmit={manuellSenden} className="ui-form ui-panel-body">
            <div className="ui-aktionen" style={{ alignItems: 'flex-end' }}>
              {tagFeld(manuellForm, setManuellForm)}
              {zeitFelder(manuellForm, setManuellForm)}
              <button type="submit" className="btn btn-primary" disabled={manuellBusy}>{manuellBusy ? 'Speichert…' : 'Speichern'}</button>
            </div>
          </form>
        </Panel>
      )}
      {eigen && <Meldung msg={manuellMeldung} />}

      {!eigen && empId && fremdOffen && (
        <Panel title="Zeit für Mitarbeiter erfassen">
          <form onSubmit={fremdSenden} className="ui-form ui-panel-body">
            <Chips label="Art des Eintrags" value={fremdTyp} onChange={setFremdTyp}
              items={[{ id: 'arbeitszeit', label: 'Arbeitszeit' }, { id: 'krankheit', label: 'Krankentag' }]} />
            <div className="ui-aktionen" style={{ alignItems: 'flex-end' }}>
              {tagFeld(fremdForm, setFremdForm)}
              {fremdTyp === 'krankheit' ? (
                <Feld label="Stunden" breite={130}>
                  <input className="form-input" type="number" required min="0.5" max="24" step="0.5"
                    value={fremdForm.stunden} onChange={e => setFremdForm({ ...fremdForm, stunden: e.target.value })} />
                </Feld>
              ) : zeitFelder(fremdForm, setFremdForm)}
              <button type="submit" className="btn btn-primary" disabled={fremdBusy}>{fremdBusy ? 'Speichert…' : 'Speichern'}</button>
            </div>
          </form>
        </Panel>
      )}
      {!eigen && empId && <Meldung msg={fremdMeldung} />}

      {/* Gleitzeitkonto (#490) — erscheint nur, wenn für den Mitarbeiter eines aktiv ist */}
      {(eigen || empId) && (
        <GleitzeitKonto eigen={eigen} employeeId={empId} jahr={jahr} monat={monat} aktualisiert={daten} />
      )}

      {laden && <Laedt text="Lade…" />}

      {/* Ohne geladenen Monat (z. B. nach einem Fehler) bleibt das Nachtragen trotzdem erreichbar */}
      {!laden && !daten && (eigen || empId) && (
        <div>
          {eigen
            ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setManuellOffen(v => !v)}>{manuellOffen ? 'Nachtragen schließen' : '+ Zeit manuell nachtragen'}</button>
            : <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFremdOffen(v => !v)}>{fremdOffen ? 'Erfassen schließen' : '+ Zeit für Mitarbeiter erfassen'}</button>}
        </div>
      )}

      {!laden && daten && (
        <Panel title={`${MONATE[daten.monat - 1]} ${daten.jahr}`}
          actions={eigen
            ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setManuellOffen(v => !v)}>{manuellOffen ? 'Nachtragen schließen' : '+ Zeit manuell nachtragen'}</button>
            : <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFremdOffen(v => !v)}>{fremdOffen ? 'Erfassen schließen' : '+ Zeit für Mitarbeiter erfassen'}</button>}>
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th>Von</th><th>Bis</th>
                  <th className="r">Arbeitszeit</th><th className="r">Pause</th><th className="r">Gesamtzeit</th><th className="r">davon Aktivitäten</th>
                  <th>Art</th>
                </tr>
              </thead>
              <tbody>
                {eintraege.length === 0 && (
                  <tr><td colSpan={7} style={{ padding: '22px 12px', color: 'var(--text2)' }}>Keine Einträge in diesem Monat.</td></tr>
                )}
                {eintraege.map((e) => {
                  const bearbeitet = !eigen && bearbeitenId === e.zeitEintragId;
                  return (
                    <tr key={e.id} style={{ opacity: e.zaehlt === false ? 0.6 : 1, background: bearbeitet ? 'var(--bg2)' : undefined }}>
                      <td style={{ whiteSpace: 'nowrap' }}>{datum(e.start)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{datum(e.end)}</td>
                      <td className="r"><b>{hhmm(e.dauer)}</b></td>
                      <td className="r">{e.pause ? hhmm(e.pause) : '—'}</td>
                      <td className="r">{hhmm((e.dauer || 0) + (e.pause || 0))}</td>
                      <td className="r">
                        {e.aktivitaeten > 0 ? (
                          <span title={e.aktivitaetenDetails.map(a => `${a.beschreibung || 'Aktivität'}: ${hhmm(a.dauer)}`).join('\n')}>
                            {hhmm(e.aktivitaeten)}
                          </span>
                        ) : '—'}
                      </td>
                      <td>
                        {bearbeitet ? (
                          <form onSubmit={bearbeitenSenden} className="ui-aktionen" style={{ gap: 6 }}>
                            <input className="form-input" type="time" required aria-label="Start" value={bearbeitenForm.start}
                              onChange={ev => setBearbeitenForm({ ...bearbeitenForm, start: ev.target.value })} style={{ width: 110 }} />
                            <span aria-hidden="true">–</span>
                            <input className="form-input" type="time" required aria-label="Ende" value={bearbeitenForm.ende}
                              onChange={ev => setBearbeitenForm({ ...bearbeitenForm, ende: ev.target.value })} style={{ width: 110 }} />
                            <input className="form-input" type="number" min="0" step="5" aria-label="Pause in Minuten" title="Pause in Minuten" value={bearbeitenForm.pauseMinuten}
                              onChange={ev => setBearbeitenForm({ ...bearbeitenForm, pauseMinuten: ev.target.value })} style={{ width: 76 }} />
                            <button type="submit" className="btn btn-primary btn-sm" disabled={bearbeitenBusy}>{bearbeitenBusy ? '…' : 'Speichern'}</button>
                            <button type="button" className="ui-link" onClick={() => setBearbeitenId(null)}>Abbrechen</button>
                          </form>
                        ) : (
                          <span className="ui-aktionen" style={{ gap: 8 }}>
                            <Tag>{e.typ || (e.quelle === 'portal' ? 'Gearbeitet' : '—')}</Tag>
                            {!e.zaehlt && e.zaehlt !== undefined && <span className="ui-table-sub">zählt nicht</span>}
                            {!eigen && e.zeitEintragId && <button type="button" className="ui-link" onClick={() => bearbeitenOeffnen(e)}>Bearbeiten</button>}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr style={{ background: 'var(--bg2)' }}>
                  <td colSpan={2}><b>Gesamt {MONATE[daten.monat - 1]} {daten.jahr}</b></td>
                  <td className="r">
                    <b>{hhmm(daten.summe)}</b>
                    {minijob && (
                      <span style={{ marginLeft: 8 }}>
                        <Tag tone={minijobAnteil >= 1 ? 'err' : minijobAnteil >= 0.9 ? 'warn' : 'mute'}>von {String(minijob).replace('.', ',')} h (Minijob)</Tag>
                      </span>
                    )}
                  </td>
                  <td /><td />
                  <td className="r"><b>{hhmm(daten.aktivitaetenSumme)}</b></td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="ui-hint" style={{ padding: '12px 14px', borderTop: '1px solid var(--border)' }}>
            {daten.gleitzeitKonto
              ? 'In die Summe zählen: Gearbeitet und Korrektur. Urlaub, Krankheit, Kompensation und Feiertag werden angezeigt, aber nicht mitgerechnet (für das Gleitzeitkonto sind sie neutral).'
              : 'In die Summe zählen: Gearbeitet, Urlaub, Korrektur und Krankheitstage. Kompensation und Feiertag werden angezeigt, aber nicht mitgerechnet.'}
            {' '}
            Die Aktivitätenzeit ist in der registrierten Zeit bereits enthalten.
          </p>
        </Panel>
      )}

      <Meldung msg={bearbeitenMeldung} />

      {!eigen && <UrlaubsAbgleich />}
    </div>
  );
}
