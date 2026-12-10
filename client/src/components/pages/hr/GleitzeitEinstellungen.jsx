import { useState, useEffect, useCallback } from 'react';
import { Meldung, Feld } from '../content/bausteine';

// Gleitzeitkonto (#490) — Abschnitt im Mitarbeiter-Dialog, speichert eigenständig.
// Nur GF (hr.mitarbeiter): Arbeitszeitvereinbarung zählt zu den Personalstammdaten.

const WOCHENTAGE = [[1, 'Mo'], [2, 'Di'], [3, 'Mi'], [4, 'Do'], [5, 'Fr'], [6, 'Sa'], [0, 'So']];
const TAG_KURZ = Object.fromEntries(WOCHENTAGE);

const heute = () => new Date().toLocaleDateString('sv-SE');
const fmtDatum = (d) => (d ? new Date(d + 'T00:00').toLocaleDateString('de-DE') : '—');
const fmtStunden = (n) => String(n).replace('.', ',');

export function formatMinuten(min) {
  const vz = min > 0 ? '+' : min < 0 ? '−' : '';
  const abs = Math.abs(Math.round(min));
  return `${vz}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
}

// '-3:30', '-3,5', '12' -> Minuten; null wenn ungültig
function parseStunden(text) {
  const t = String(text).trim().replace('−', '-');
  if (t === '') return 0;
  const hm = t.match(/^([+-]?)(\d+):([0-5]\d)$/);
  if (hm) return (hm[1] === '-' ? -1 : 1) * (Number(hm[2]) * 60 + Number(hm[3]));
  const dez = Number(t.replace(',', '.'));
  return Number.isFinite(dez) ? Math.round(dez * 60) : null;
}

const Zeile = ({ children, knopf }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 15, color: 'var(--text1)', padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
    <span style={{ minWidth: 0 }}>{children}</span>{knopf}
  </div>
);
const Titel = ({ text = 'Gleitzeitkonto' }) => <h3 className="ui-panel-title" style={{ fontSize: 17 }}>{text}</h3>;

// teil: 'konto' (Stand, Arbeitszeit, Konto), 'freistellung' oder leer für alles untereinander.
export default function GleitzeitEinstellungen({ employeeId, teil }) {
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);

  // Konto-Formular
  const [aktiv, setAktiv] = useState(false);
  const [seit, setSeit] = useState('');
  const [saldoText, setSaldoText] = useState('0');

  // Neue Arbeitszeit
  const [abDatum, setAbDatum] = useState(heute());
  const [stdText, setStdText] = useState('40');
  const [tage, setTage] = useState([1, 2, 3, 4, 5]);

  // Neue Freistellung
  const [frVon, setFrVon] = useState('');
  const [frBis, setFrBis] = useState('');
  const [frArt, setFrArt] = useState('elternzeit');
  const [frNotiz, setFrNotiz] = useState('');

  const uebernehmen = (d) => {
    setDaten(d);
    setAktiv(d.einstellungen.aktiv);
    setSeit(d.einstellungen.seit || '');
    setSaldoText(formatMinuten(d.einstellungen.startsaldoMinuten).replace('+', '').replace('−', '-'));
    const aktuell = d.arbeitszeit[0];
    if (aktuell) { setStdText(fmtStunden(aktuell.wochenstunden)); setTage(aktuell.arbeitstage); }
  };

  const anfrage = useCallback(async (pfad = '', optionen = {}) => {
    setBusy(true); setFehler('');
    try {
      const r = await fetch(`/api/hr/gleitzeit/einstellungen/${employeeId}${pfad}`, {
        headers: { 'Content-Type': 'application/json' }, ...optionen,
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Fehler');
      uebernehmen(d);
      return true;
    } catch (e) { setFehler(e.message); return false; } finally { setBusy(false); }
  }, [employeeId]);

  useEffect(() => { anfrage(); }, [anfrage]);

  if (!daten) {
    return (
      <section style={{ display: 'grid', gap: 10 }}>
        <Titel />
        {fehler ? <Meldung msg={{ ok: false, text: fehler }} /> : <p className="ui-hint">Lädt…</p>}
      </section>
    );
  }

  const minijob = Boolean(daten.einstellungen.minijob);
  const portal = daten.einstellungen.zeiterfassungQuelle === 'portal' && !minijob;
  const saldo = parseStunden(saldoText);
  const std = Number(String(stdText).replace(',', '.'));
  const sollTag = tage.length && std > 0 ? Math.round((std * 60) / tage.length) : null;

  const kontoSpeichern = () => {
    if (saldo === null) { setFehler('Startsaldo ungültig, z. B. 12:30 oder -3,5'); return; }
    anfrage('', { method: 'PUT', body: JSON.stringify({ aktiv, seit: seit || null, startsaldoMinuten: saldo }) });
  };
  const arbeitszeitSpeichern = () => {
    anfrage('/arbeitszeit', { method: 'POST', body: JSON.stringify({ gueltigAb: abDatum, wochenstunden: std, arbeitstage: tage }) });
  };
  const freistellungSpeichern = () => {
    anfrage('/freistellung', { method: 'POST', body: JSON.stringify({ von: frVon, bis: frBis, art: frArt, notiz: frNotiz }) })
      .then((ok) => { if (ok) { setFrVon(''); setFrBis(''); setFrNotiz(''); } });
  };
  const freistellungLoeschen = (f) => {
    if (!window.confirm(`Freistellung ${fmtDatum(f.von)} bis ${fmtDatum(f.bis)} löschen? Das Konto wird für den Zeitraum neu berechnet.`)) return;
    anfrage(`/freistellung/${f.id}`, { method: 'DELETE' });
  };
  const arbeitszeitLoeschen = (ab) => {
    if (!window.confirm(`Arbeitszeit ab ${fmtDatum(ab)} löschen? Das Konto wird ab diesem Tag neu berechnet.`)) return;
    anfrage(`/arbeitszeit/${ab}`, { method: 'DELETE' });
  };

  const zeigKonto = teil !== 'freistellung';
  const zeigFrei = teil !== 'konto';

  return (
    <section className="ui-form" style={{ gap: 12 }}>
      {!teil && <Titel />}
      {zeigKonto && (<>

      {!portal && (
        <p className="ui-hint">
          Zeiterfassung läuft noch über Rentman — das Konto lässt sich erst aktivieren,
          wenn der Mitarbeiter im Portal erfasst.
        </p>
      )}

      {/* Stand */}
      <div className="ui-panel">
        <div className="ui-kz-leiste" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <div className="ui-kz"><span>Kontostand</span>
            <b style={{ color: !daten.wirksam ? 'var(--text3)' : daten.stand.minuten < 0 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>
              {daten.wirksam || daten.stand.minuten ? formatMinuten(daten.stand.minuten) : '—'} h
            </b></div>
          <div className="ui-kz"><span>Gebucht bis</span>
            <b style={{ fontSize: 18, lineHeight: '30px' }}>{daten.wirksam ? fmtDatum(daten.stand.gebuchtBis) : 'Konto nicht aktiv'}</b></div>
        </div>
      </div>

      {/* Wochenarbeitszeit */}
      <div>
        <span className="form-label">Vereinbarte Arbeitszeit</span>
        {daten.arbeitszeit.length > 0 ? daten.arbeitszeit.map((a, i) => (
          <Zeile key={a.gueltigAb} knopf={<button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => arbeitszeitLoeschen(a.gueltigAb)}>Löschen</button>}>
            <span style={{ color: i === 0 ? 'var(--text1)' : 'var(--text2)' }}>
              ab {fmtDatum(a.gueltigAb)}: <strong>{fmtStunden(a.wochenstunden)} h</strong> · {a.arbeitstage.map((t) => TAG_KURZ[t]).join(', ')}
            </span>
          </Zeile>
        )) : <p className="ui-hint">Noch keine Arbeitszeit hinterlegt.</p>}
      </div>

      <div className="ui-aktionen" style={{ alignItems: 'flex-end' }}>
        <Feld label="Gültig ab" breite={170}>
          <input className="form-input" type="date" value={abDatum} onChange={(e) => setAbDatum(e.target.value)} />
        </Feld>
        <Feld label="Stunden / Woche" breite={140}>
          <input className="form-input" inputMode="decimal" value={stdText} onChange={(e) => setStdText(e.target.value)} />
        </Feld>
        <div className="ui-chips" role="group" aria-label="Arbeitstage" style={{ paddingBottom: 3 }}>
          {WOCHENTAGE.map(([n, kurz]) => {
            const an = tage.includes(n);
            return (
              <button key={n} type="button" className="ui-chip" aria-pressed={an} style={{ padding: '6px 10px' }}
                onClick={() => setTage(an ? tage.filter((t) => t !== n) : [...tage, n])}>{kurz}</button>
            );
          })}
        </div>
      </div>
      <div className="ui-aktionen" style={{ justifyContent: 'space-between' }}>
        <span className="ui-hint">
          {sollTag !== null ? `Soll ${formatMinuten(sollTag).replace('+', '')} h pro Arbeitstag, Feiertage frei` : 'Stunden und Arbeitstage angeben'}
        </span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy || sollTag === null} onClick={arbeitszeitSpeichern}>Arbeitszeit speichern</button>
      </div>

      {/* Konto */}
      <div className="ui-aktionen" style={{ alignItems: 'flex-end' }}>
        <Feld label="Aktiv seit" breite={170}>
          <input className="form-input" type="date" value={seit} onChange={(e) => setSeit(e.target.value)} />
        </Feld>
        <Feld label="Startsaldo (h)" breite={190}>
          <input className="form-input" value={saldoText} onChange={(e) => setSaldoText(e.target.value)} placeholder="z. B. 12:30 oder -3,5"
            aria-invalid={saldo === null ? 'true' : undefined} style={saldo === null ? { borderColor: 'var(--err-fg)' } : undefined} />
        </Feld>
        <label className="ui-check" style={{ paddingBottom: 8, cursor: portal ? 'pointer' : 'not-allowed' }}>
          <input type="checkbox" checked={aktiv} disabled={!portal && !aktiv} onChange={(e) => setAktiv(e.target.checked)} />
          Konto aktiv
        </label>
      </div>
      {minijob && <Meldung msg={{ ok: false, text: 'Gesperrt: Minijobber haben kein Gleitzeitkonto, es gilt das Monatslimit.' }} />}
      {!portal && !minijob && (
        <Meldung msg={{ ok: false, text: 'Gesperrt: Die Zeiterfassung dieses Mitarbeiters läuft noch über Rentman, nicht über das Portal. Erst auf Portal umstellen lassen.' }} />
      )}
      <p className="ui-hint">
        Ab „Aktiv seit“ wird das Konto rückwirkend aus der Zeiterfassung berechnet.
        Der laufende Tag wird nach dem Tagesabschluss um 20 Uhr gebucht.
      </p>
      <div className="ui-aktionen">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={kontoSpeichern}>{busy ? 'Speichern…' : 'Gleitzeitkonto speichern'}</button>
      </div>
      </>)}
      {zeigFrei && (<>
      {/* Freistellung */}
      <div>
        <span className="form-label">Freistellung (Elternzeit, Sonderurlaub)</span>
        {daten.freistellungen?.length > 0 ? daten.freistellungen.map((f) => (
          <Zeile key={f.id} knopf={<button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => freistellungLoeschen(f)}>Löschen</button>}>
            {fmtDatum(f.von)} – {fmtDatum(f.bis)}: <strong>{f.art === 'elternzeit' ? 'Elternzeit' : 'Sonderurlaub'}</strong>{f.notiz ? ` · ${f.notiz}` : ''}
          </Zeile>
        )) : <p className="ui-hint">Keine Freistellung eingetragen.</p>}
      </div>
      <div className="ui-aktionen" style={{ alignItems: 'flex-end' }}>
        <Feld label="Von" breite={170}>
          <input className="form-input" type="date" value={frVon} onChange={(e) => setFrVon(e.target.value)} />
        </Feld>
        <Feld label="Bis" breite={170}>
          <input className="form-input" type="date" value={frBis} onChange={(e) => setFrBis(e.target.value)} />
        </Feld>
        <Feld label="Art" breite={170}>
          <select className="form-select" value={frArt} onChange={(e) => setFrArt(e.target.value)}>
            <option value="elternzeit">Elternzeit</option>
            <option value="sonderurlaub">Sonderurlaub</option>
          </select>
        </Feld>
        <Feld label="Notiz (optional)" flex="1 1 160px">
          <input className="form-input" value={frNotiz} onChange={(e) => setFrNotiz(e.target.value)} />
        </Feld>
      </div>
      <div className="ui-aktionen" style={{ justifyContent: 'space-between' }}>
        <span className="ui-hint">Soll ist in dem Zeitraum 0. Urlaubstage und Rentman bleiben unberührt.</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !frVon || !frBis} onClick={freistellungSpeichern}>Freistellung speichern</button>
      </div>

      </>)}
      {fehler && <Meldung msg={{ ok: false, text: fehler }} />}
    </section>
  );
}
