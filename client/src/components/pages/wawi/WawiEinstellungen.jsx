import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Panel, Tabs, Tag } from '../../ui';
import { wawi, useWawiStatus, STATUS_EVENT, ORT_ART, datum, datumZeit, ORT_MIT_BESTAND } from './wawiApi';

// #682 Warenwirtschaft, Einstellungen (Recht lager.einstellungen, nur Geschäftsführung).
// Erreichbar auch, solange die Warenwirtschaft aus ist: hier wird sie eingeschaltet.

const TABS = [{ id: 'schalter', label: 'Schalter' }, { id: 'orte', label: 'Lagerorte' }, { id: 'schwellen', label: 'Schwellen' }, { id: 'lieferanten', label: 'Lieferanten' }, { id: 'abgleich', label: 'Abgleich' }];
const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, color: 'var(--text2)' };

// Was jeder Schalter tut; „kommt mit“ = noch ohne Wirkung, wird mit dem genannten Schritt änderbar
const SCHALTER_TEXT = {
  aktiv: ['Warenwirtschaft sichtbar', 'Menü „Warenwirtschaft“ statt „Artikel“, Bestände und Buchungen.'],
  nur_fuer: ['Nur für (Testphase)', 'Benutzernamen oder E-Mails, mit Komma getrennt. Dann sehen nur diese Personen die Warenwirtschaft (Menü, Seiten, Handy-Kacheln, Flaschenkonto); für alle anderen bleibt das Portal wie bisher. Leer = alle. Die automatischen Läufe richten sich nur nach den Schaltern, nicht nach dieser Liste.'],
  standard_lager_id: ['Standard-Lager', 'Lager für Reservierungen und den Lagerverkauf am Tablet.'],
  buchen_auto: ['Automatisch buchen', 'Lieferscheine, Barverkäufe und Touren der Fahrer-App buchen sich jede Minute selbst ins Journal.'],
  buchen_ab: ['Buchen ab', 'Belege ab diesem Zeitpunkt (Uhrzeit am Gerät) werden gebucht, ältere nie. Leer = nichts buchen. Am besten der Zeitpunkt der Anfangsinventur.'],
  reservieren_auto: ['Automatisch reservieren', 'Offene Shop-Bestellungen (am Standard-Lager) und Stopps geplanter Touren (am Lager der Ladebasis) reservieren sich alle 5 Minuten selbst. Aus: diese Reservierungen werden aufgehoben, von Hand bleibt.'],
  warnen: ['Warnen bei Minderbestand', 'Mitteilung (Inbox und Push), wenn ein Artikel die Vorwarnung erreicht oder unter den Mindestbestand fällt (nachbestellen), einmal je Unterschreitung. Empfänger nach Sparte des Artikels. Was beim Einschalten schon unterschritten ist, wird nicht nachgemeldet.'],
  vorlauf_tage: ['Vorlauf Lieferrhythmus', 'Tage vor dem Liefertermin, ab denen reserviert wird.', 'wartet auf Entscheidung zum Lieferrhythmus'],
  widmann_neu: ['Widmann über die Inventur', 'Die alte Seite „Bestände“ (Widmann) und die Kachel „Widmann zählen“ am Handy führen zur Inventur am Ort Widmann. Die alten Zählungen bleiben unter /finance/widmann-bestand?alt=1 lesbar. Erst einschalten, wenn die Funktionsliste im PR 7 im Betrieb abgehakt ist.'],
  flaschenkonto: ['Flaschenkonto', 'Pfandflaschen je Kunde in der Kundenansicht (Anfangsstand und Veränderung). Aus: der Block ist ausgeblendet; die Lieferscheine buchen trotzdem weiter auf den Zähler „Beim Kunden“, beim Einschalten ist der Stand also vollständig.'],
  bestand_typen: ['Bestand führen je Typ', 'Gilt für alle Artikel, an denen „Bestand führen“ leer ist, auch für neue. Ein Artikel mit eigenem Ja oder Nein bleibt dabei. Ohne Bestand keine Buchung, keine Reservierung, keine Warnung. Pfand aus: Leergut wird nirgends mehr gezählt (Tour, Wareneingang, Lieferschein), nur volle Flaschen.'],
  nicht_gas_artikel: ['Artikel anderer Bereiche', 'Lexware-Artikel von Zeltverleih und Maschinenbau in den Stamm übernehmen.', 'kommt mit Schritt 9'],
};

// Personenliste mit eigenem Speichern-Knopf (PR 8d)
function PersonenFeld({ wert, onSpeichern }) {
  const ich = useWawiStatus()?.ich;
  const [eingabe, setEingabe] = useState(wert || '');
  useEffect(() => setEingabe(wert || ''), [wert]);
  return (
    <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
      <input className="form-input" style={{ minWidth: 260 }} aria-label="Nur für" placeholder="leer = alle" value={eingabe} onChange={(e) => setEingabe(e.target.value)} />
      <button type="button" className="btn btn-secondary btn-sm" disabled={eingabe === (wert || '')} onClick={() => onSpeichern(eingabe)}>Speichern</button>
      {wert && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSpeichern('')}>Für alle</button>}
      {ich && <span className="ui-table-sub" style={{ alignSelf: 'center' }}>Du bist angemeldet als <b>{ich}</b></span>}
    </span>
  );
}

// Bestand führen je Typ: ein Haken je Artikeltyp, speichert sofort
const TYP_NAMEN = [['F', 'Füllung'], ['P', 'Pfand'], ['S', 'Nutzung'], ['Z', 'Zubehör'], ['V', 'Provision'], ['D', 'Dienstleistung']];
function TypenFeld({ wert, onSpeichern }) {
  const an = new Set(String(wert || '').split(',').filter(Boolean));
  const umschalten = (t) => { const n = new Set(an); if (n.has(t)) n.delete(t); else n.add(t); onSpeichern(TYP_NAMEN.map(([k]) => k).filter((k) => n.has(k)).join(',')); };
  return (
    <span style={{ display: 'inline-flex', gap: 14, flexWrap: 'wrap' }}>
      {TYP_NAMEN.map(([k, name]) => (
        <label key={k} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={an.has(k)} onChange={() => umschalten(k)} style={{ accentColor: 'var(--r)', width: 18, height: 18 }} />
          {name}
        </label>
      ))}
    </span>
  );
}

// Zeitpunkt mit eigenem Speichern-Knopf (sonst würde jeder Tastendruck speichern)
function ZeitFeld({ wert, onSpeichern }) {
  const start = wert ? wert.slice(0, 16).replace(' ', 'T') : '';
  const [eingabe, setEingabe] = useState(start);
  useEffect(() => setEingabe(start), [start]);
  return (
    <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
      <input type="datetime-local" className="form-input" style={{ width: 'auto' }} aria-label="Buchen ab" value={eingabe} onChange={(e) => setEingabe(e.target.value)} />
      <button type="button" className="btn btn-secondary btn-sm" disabled={eingabe === start} onClick={() => onSpeichern(eingabe)}>Speichern</button>
      {start && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSpeichern('')}>Leeren</button>}
    </span>
  );
}

function SchalterTab({ daten, onGeaendert }) {
  const [fehler, setFehler] = useState('');
  const setze = async (schluessel, wert) => {
    setFehler('');
    try {
      await wawi(`/einstellungen/${schluessel}`, 'PUT', { wert });
      window.dispatchEvent(new Event(STATUS_EVENT));
      onGeaendert();
    } catch (e) { setFehler(e.message); }
  };
  const lager = daten.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {daten.aus && <div className="alert alert-error" role="alert">WAWI_AUS=1 steht in der .env: Alle Schalter wirken als aus, egal was hier steht.</div>}
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {daten.schalter.map((s) => {
        const [titel, text, spaeter] = SCHALTER_TEXT[s.schluessel] || [s.schluessel, ''];
        let feld;
        if (!s.aenderbar) feld = <span className="ui-table-sub">{s.wert === '' ? '–' : s.wert === '0' ? 'aus' : s.wert}</span>;
        else if (s.schluessel === 'nur_fuer') {
          feld = <PersonenFeld wert={s.wert} onSpeichern={(w) => setze(s.schluessel, w)} />;
        } else if (s.schluessel === 'bestand_typen') {
          feld = <TypenFeld wert={s.wert} onSpeichern={(w) => setze(s.schluessel, w)} />;
        } else if (s.schluessel === 'buchen_ab') {
          feld = <ZeitFeld wert={s.wert} onSpeichern={(w) => setze(s.schluessel, w)} />;
        } else if (s.schluessel === 'standard_lager_id') {
          feld = (
            <select className="form-select" aria-label={titel} value={s.wert} onChange={(e) => setze(s.schluessel, e.target.value)}>
              <option value="">– keins –</option>
              {lager.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          );
        } else {
          feld = (
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={s.wert === '1'} onChange={(e) => setze(s.schluessel, e.target.checked ? '1' : '0')} style={{ accentColor: 'var(--r)', width: 18, height: 18 }} />
              {s.wert === '1' ? 'an' : 'aus'}
            </label>
          );
        }
        return (
          <div className="ui-feld" key={s.schluessel} style={{ opacity: s.aenderbar ? 1 : 0.6 }}>
            <span><b>{titel}</b>{spaeter && <div className="ui-table-sub">{spaeter}</div>}</span>
            <div>{feld}</div>
            <span className="ui-table-sub">{text}{s.geaendert_von && <> · zuletzt {s.geaendert_von}, {datumZeit(s.geaendert_am)}</>}</span>
          </div>
        );
      })}
    </div>
  );
}

// Lieferanten aus Lexware (#682): nur gelesen; Zuordnung am Artikel, Bestellvorschlag unter Warenwirtschaft → Bestellvorschlag
function LieferantenTab() {
  const [liste, setListe] = useState(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState('');
  const [meldung, setMeldung] = useState('');
  const laden = useCallback(() => wawi('/lieferanten').then((d) => setListe(d.lieferanten)).catch((e) => setFehler(e.message)), []);
  useEffect(() => { laden(); }, [laden]);
  const abgleichen = async () => {
    setBusy(true); setFehler(''); setMeldung('');
    try {
      const r = await wawi('/lieferanten/abgleich', 'POST');
      setMeldung(`${r.gelesen} Lieferanten aus Lexware gelesen, ${r.neu} neu${r.nichtMehrDa ? `, ${r.nichtMehrDa} nicht mehr da (inaktiv)` : ''}.`);
      laden();
    } catch (e) { setFehler(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)', maxWidth: 820 }}>
        Lieferanten kommen aus Lexware (Kontakte mit der Rolle Lieferant); Lexware wird dabei nur gelesen. Neue Lieferanten in Lexware anlegen, dann hier abgleichen.
        Zugeordnet wird am Artikel im Feld „Lieferant“, für viele auf einmal über „Felder bearbeiten“ in der Artikelliste. Den Bestellvorschlag gibt es unter <Link to="/wawi/bestellvorschlag">Warenwirtschaft → Bestellvorschlag</Link>.
      </p>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={abgleichen}>{busy ? 'Gleiche ab…' : 'Aus Lexware abgleichen'}</button>
        {meldung && <span style={{ color: 'var(--ok-fg)' }}>✓ {meldung}</span>}
        {fehler && <span style={{ color: 'var(--err-fg)' }}>✗ {fehler}</span>}
      </div>
      <Panel>
        <table className="ui-table">
          <thead><tr><th>Lieferant</th><th>Nummer</th><th style={{ textAlign: 'right' }}>Artikel</th><th>Status</th><th>Abgeglichen</th></tr></thead>
          <tbody>
            {!liste ? <tr><td colSpan={5} className="ui-table-sub">Lade…</td></tr>
              : !liste.length ? <tr><td colSpan={5} className="ui-table-sub">Noch keine Lieferanten: „Aus Lexware abgleichen“ drücken.</td></tr>
              : liste.map((l) => (
                <tr key={l.id} style={{ opacity: l.aktiv ? 1 : 0.6 }}>
                  <td style={{ fontWeight: 600 }}>{l.artikel > 0 ? <Link to={`/wawi/bestellvorschlag?lieferant=${l.id}`}>{l.name}</Link> : l.name}</td>
                  <td className="ui-table-sub">{l.nummer || '–'}</td>
                  <td style={{ textAlign: 'right' }}>{l.artikel || <span className="ui-table-sub">0</span>}</td>
                  <td>{l.aktiv ? <Tag tone="ok">aktiv</Tag> : <Tag>nicht mehr in Lexware</Tag>}</td>
                  <td className="ui-table-sub">{datumZeit(l.abgeglichen_am)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

const leererOrt = { name: '', art: 'lager', fahrzeug: '' };
// wie fahrzeugSchluessel() im Server: Leerzeichen, Bindestriche, Groß-/Kleinschreibung zählen nicht
const fzSchluessel = (t) => String(t || '').toUpperCase().replace(/[^A-Z0-9ÄÖÜ]/g, '');

function OrteTab({ daten, onGeaendert }) {
  const [neu, setNeu] = useState(leererOrt);
  const [bearbeite, setBearbeite] = useState(null);
  const [loesche, setLoesche] = useState(null);   // { ort, nach }
  const [meldung, setMeldung] = useState('');
  const [fehler, setFehler] = useState('');
  const ausfuehren = async (fn) => {
    setFehler('');
    try { await fn(); onGeaendert(); } catch (e) { setFehler(e.message); }
  };
  const anlegen = () => ausfuehren(async () => { await wawi('/orte', 'POST', neu); setNeu(leererOrt); });
  const speichern = () => ausfuehren(async () => {
    const { id, name, fahrzeug, art, geraet_id, inventur_tage } = bearbeite;
    await wawi(`/orte/${id}`, 'PATCH', { name, fahrzeug, geraet_id, ...(art ? { art } : {}), ...(inventur_tage !== undefined ? { inventur_tage } : {}) });
    setBearbeite(null);
  });
  const umschalten = (o) => ausfuehren(() => wawi(`/orte/${o.id}`, 'PATCH', { aktiv: !o.aktiv }));
  const loeschen = () => ausfuehren(async () => {
    const r = await wawi(`/orte/${loesche.ort.id}${loesche.nach ? `?nach=${encodeURIComponent(loesche.nach)}` : ''}`, 'DELETE');
    setMeldung(`${r.geloescht} gelöscht${r.schwellenNach ? `, ${r.umgezogen} Mindestbestände nach ${r.schwellenNach}` : ''}.`);
    setLoesche(null);
  });
  const lagerZiele = daten.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art) && o.id !== loesche?.ort.id);
  const zugeordnet = new Set(daten.orte.filter((o) => o.fahrzeug).map((o) => fzSchluessel(o.fahrzeug)));
  const ohneOrt = (daten.fahrzeuge || []).filter((f) => !zugeordnet.has(fzSchluessel(f.fahrzeug)));
  const artWahl = (wert, setze, ohneZaehler = true) => (
    <select className="form-select" value={wert} onChange={(e) => setze(e.target.value)}>
      {Object.entries(ORT_ART).filter(([k]) => !ohneZaehler || k !== 'zaehler').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)', maxWidth: 820 }}>
        Lager, Außenlager und Fahrzeuge haben einen eigenen Bestand und brauchen eine Anfangsinventur. Lieferanten (Ladebasen bei Tyczka und Drachengas) haben keinen Bestand: Wer dort lädt, lagert vom Lieferanten um.
        Einem Fahrzeug den Text geben, der in der Tour als Fahrzeug steht (zum Beispiel „RO-DR 101“, Leerzeichen und Bindestriche zählen nicht): Ladung und Zuladung der Tour kommen von ihrer Ladebasis auf das Fahrzeug, Lieferscheine buchen vom Fahrzeug ab, nach dem Büro-Check geht der Rest zurück zur Ladebasis. Dem Lager, an dem das Lager-Tablet steht, das Tablet zuordnen: Barverkäufe buchen dort, ohne Zuordnung auf das Standard-Lager. Ein Ort ohne Buchungen, Inventuren und Reservierungen lässt sich löschen (seine Mindestbestände ziehen dabei auf ein anderes Lager um); sonst nur deaktivieren, damit das Journal stimmt. Lieferanten wie Widmann gehören nicht hierher, sondern unter „Lieferanten“ (aus Lexware).
      </p>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {meldung && <div className="alert alert-success" role="status">✓ {meldung}</div>}
      {loesche && (
        <Panel title={`${loesche.ort.name} löschen`}>
          <div className="ui-panel-body" style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
            <label style={lab}>Mindestbestände (falls vorhanden) umziehen nach
              <select className="form-select" value={loesche.nach} onChange={(e) => setLoesche((x) => ({ ...x, nach: e.target.value }))}>
                <option value="">– keine vorhanden –</option>
                {lagerZiele.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                <option value="verwerfen">verwerfen</option>
              </select>
            </label>
            <button className="btn btn-danger btn-sm" onClick={loeschen}>Endgültig löschen</button>
            <button className="btn btn-secondary btn-sm" onClick={() => setLoesche(null)}>Abbrechen</button>
            <span className="ui-table-sub">Am Ziel schon gesetzte Werte bleiben. Hat der Ort Buchungen, lässt er sich nur deaktivieren.</span>
          </div>
        </Panel>
      )}

      <Panel title="Neuer Lagerort">
        <div className="ui-panel-body" style={{ display: 'grid', gridTemplateColumns: 'minmax(160px, 2fr) minmax(140px, 1fr) minmax(140px, 1fr) auto', gap: 12, alignItems: 'end' }}>
          <label style={lab}>Name<input className="form-input" value={neu.name} onChange={(e) => setNeu((n) => ({ ...n, name: e.target.value }))} placeholder="z. B. Fahrzeug Obing" /></label>
          <label style={lab}>Art{artWahl(neu.art, (art) => setNeu((n) => ({ ...n, art })))}</label>
          <label style={lab}>Fahrzeug wie in der Tour<input className="form-input" disabled={neu.art !== 'fahrzeug'} value={neu.fahrzeug} onChange={(e) => setNeu((n) => ({ ...n, fahrzeug: e.target.value }))} placeholder="RO-DR 101" /></label>
          <button className="btn btn-primary" disabled={!neu.name.trim()} onClick={anlegen}>Anlegen</button>
        </div>
        {ohneOrt.length > 0 && (
          <div className="ui-panel-body" style={{ borderTop: '1px solid var(--border, #e5e5e5)' }}>
            <div className="ui-table-sub" style={{ marginBottom: 8 }}>Fahrzeuge aus den Touren der letzten 60 Tage ohne Lagerort (deren Touren und Lieferscheine werden nicht gebucht). Antippen übernimmt sie ins Formular:</div>
            <div className="ui-chips">
              {ohneOrt.map((f) => (
                <button key={f.fahrzeug} type="button" className="ui-chip" aria-pressed={neu.fahrzeug === f.fahrzeug}
                  onClick={() => setNeu({ name: `Fahrzeug ${f.fahrzeug}`, art: 'fahrzeug', fahrzeug: f.fahrzeug })}>
                  {f.fahrzeug} · {f.touren} {f.touren === 1 ? 'Tour' : 'Touren'}
                </button>
              ))}
            </div>
          </div>
        )}
      </Panel>

      <Panel>
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Name</th><th>Art</th><th>Fahrzeug</th><th>Lager-Tablet</th><th>Gezählt</th><th title="Rhythmus der Inventur; danach steht der Ort unter „Inventur überfällig“">Inventur alle</th><th>Status</th><th /></tr></thead>
            <tbody>
              {daten.orte.map((o) => (bearbeite?.id === o.id ? (
                <tr key={o.id}>
                  <td><input className="form-input" aria-label="Name" value={bearbeite.name} onChange={(e) => setBearbeite((x) => ({ ...x, name: e.target.value }))} /></td>
                  <td>{o.art === 'zaehler' ? ORT_ART.zaehler : artWahl(bearbeite.art, (art) => setBearbeite((x) => ({ ...x, art })))}</td>
                  <td><input className="form-input" aria-label="Fahrzeug" value={bearbeite.fahrzeug} onChange={(e) => setBearbeite((x) => ({ ...x, fahrzeug: e.target.value }))} /></td>
                  <td>
                    <select className="form-select" aria-label="Lager-Tablet" value={bearbeite.geraet_id ?? ''} onChange={(e) => setBearbeite((x) => ({ ...x, geraet_id: e.target.value || null }))}>
                      <option value="">– keins –</option>
                      {daten.geraete.filter((g) => g.rolle === 'lager' || String(g.id) === String(bearbeite.geraet_id)).map((g) => <option key={g.id} value={g.id}>{g.kennung}{g.bezeichnung ? ` · ${g.bezeichnung}` : ''}{g.gesperrt ? ' (gesperrt)' : ''}</option>)}
                    </select>
                  </td>
                  <td />
                  <td>{bearbeite.inventur_tage !== undefined
                    ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><input className="form-input" style={{ width: 70 }} inputMode="numeric" aria-label="Inventur alle Tage" value={bearbeite.inventur_tage ?? ''} onChange={(e) => setBearbeite((x) => ({ ...x, inventur_tage: e.target.value }))} placeholder="–" /> Tage</span>
                    : <span className="ui-table-sub">–</span>}</td>
                  <td />
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-primary btn-sm" onClick={speichern}>Speichern</button>{' '}
                    <button className="btn btn-secondary btn-sm" onClick={() => setBearbeite(null)}>Abbrechen</button>
                  </td>
                </tr>
              ) : (
                <tr key={o.id} style={{ opacity: o.aktiv ? 1 : 0.6 }}>
                  <td style={{ fontWeight: 600 }}>{o.name}{o.ladebasis_id && <div className="ui-table-sub">aus Ladebasis</div>}</td>
                  <td>{ORT_ART[o.art] || o.art}</td>
                  <td>{o.fahrzeug || (o.art === 'fahrzeug' ? <Tag tone="warn">fehlt</Tag> : <span className="ui-table-sub">–</span>)}</td>
                  <td className="ui-table-sub">{o.geraet_id ? (daten.geraete.find((g) => g.id === o.geraet_id)?.kennung || `Gerät ${o.geraet_id}`) : '–'}</td>
                  <td>{!ORT_MIT_BESTAND.includes(o.art) ? <span className="ui-table-sub">ohne Bestand</span> : o.gezaehlt_am ? datum(o.gezaehlt_am) : <Tag tone="warn">nicht gezählt</Tag>}</td>
                  <td className="ui-table-sub">{o.inventur_tage ? `${o.inventur_tage} Tage` : '–'}</td>
                  <td>{o.aktiv ? <Tag tone="ok">aktiv</Tag> : <Tag>deaktiviert</Tag>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setBearbeite({ id: o.id, name: o.name, fahrzeug: o.fahrzeug || '', geraet_id: o.geraet_id ?? null, art: o.art === 'zaehler' ? null : o.art, inventur_tage: ORT_MIT_BESTAND.includes(o.art) ? (o.inventur_tage ?? '') : undefined })}>Ändern</button>{' '}
                    <button className="btn btn-secondary btn-sm" onClick={() => umschalten(o)}>{o.aktiv ? 'Deaktivieren' : 'Aktivieren'}</button>
                    {o.art !== 'zaehler' && <>{' '}<button className="btn btn-secondary btn-sm" onClick={() => { setMeldung(''); setLoesche({ ort: o, nach: '' }); }}>Löschen</button></>}
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

const STAND = { gebucht: ['mute', 'Hinweis'], teilweise: ['warn', 'teilweise'], uebersprungen: ['warn', 'übersprungen'], fehler: ['err', 'Fehler'] };
const zahlText = (z) => `${z.gebucht} gebucht, ${z.teilweise} teilweise, ${z.uebersprungen} übersprungen, ${z.fehler} mit Fehler`;
const laufText = (r) => (r ? `${r.geprueft} geprüft, ${r.gebucht} gebucht (${r.zeilen} Zeilen), ${r.uebersprungen} übersprungen, ${r.fehler} Fehler` : '–');

function AbgleichTab() {
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);
  const laden = useCallback(() => { wawi('/abgleich').then(setDaten).catch((e) => setFehler(e.message)); }, []);
  useEffect(() => { laden(); }, [laden]);
  const jetzt = async () => {
    setBusy(true); setFehler('');
    try { await wawi('/abgleich/jetzt', 'POST'); laden(); } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };
  if (!daten) return <div style={{ color: 'var(--text3)' }}>{fehler || 'Lade …'}</div>;
  const l = daten.letzterLauf;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)', maxWidth: 820 }}>
        Der Abgleich bucht jede Minute Lieferscheine, Barverkäufe und Touren der Fahrer-App ins Journal (höchstens 50 Belege und 20 Touren auf einmal).
        Touren: Ladung ab „unterwegs“ und Zuladungen von der Ladebasis aufs Fahrzeug, nach dem Büro-Check „Fahrzeug abgeladen“ der Rest zurück zur Ladebasis.
        Gebucht wird immer nur der Unterschied zwischen Quelle und Journal: Korrekturen, Stornos und ein gelöschter Büro-Check gleichen sich so von selbst aus.
        Fehlt eine Zuordnung (Fahrzeug, Ladebasis, Lager-Tablet, Anfangsinventur), bleibt die Quelle liegen und wird alle 10 Minuten erneut versucht.
      </p>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <span>Letzter Lauf: {!l ? 'noch keiner seit dem Neustart' : l.aus ? `${datumZeit(l.am)}, ausgeschaltet` : l.fehlgeschlagen ? <span style={{ color: 'var(--err-fg)' }}>{datumZeit(l.am)}, fehlgeschlagen: {l.fehlgeschlagen}</span>
          : `${datumZeit(l.am)}: Belege ${laufText(l.belege)}; Touren ${laufText(l.touren)}`}</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={jetzt}>{busy ? 'Läuft …' : 'Jetzt abgleichen'}</button>
      </div>
      <div className="ui-table-sub">Belege bisher: {zahlText(daten.zahlen.beleg)}. Touren bisher: {zahlText(daten.zahlen.tour)}.</div>
      <Panel title="Nicht oder nur teilweise gebucht, Hinweise">
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Quelle</th><th>Stand</th><th>Grund</th><th>Geprüft</th></tr></thead>
            <tbody>
              {daten.offen.map((b) => (
                <tr key={`${b.quelle}-${b.quelle_ref}`}>
                  <td style={{ fontWeight: 600 }}>{b.quelle === 'tour' ? `Tour ${b.quelle_ref}` : b.quelle_ref}</td>
                  <td><Tag tone={STAND[b.stand]?.[0]}>{STAND[b.stand]?.[1] || b.stand}</Tag></td>
                  <td>{b.grund}</td>
                  <td className="ui-table-sub">{datumZeit(b.geprueft_am)}</td>
                </tr>
              ))}
              {!daten.offen.length && <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--text3)', padding: 20 }}>Alles gebucht.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

// Eine Zeile Mindest/Melde mit eigenem Speichern; leer = keine (Artikel: dann gilt die Gruppe)
function SchwellenFelder({ mindest, melde, platzhalter, onSpeichern }) {
  const start = { mindest: mindest ?? '', melde: melde ?? '' };
  const [w, setW] = useState(start);
  const [fehler, setFehler] = useState('');
  useEffect(() => setW({ mindest: mindest ?? '', melde: melde ?? '' }), [mindest, melde]);
  const geaendert = String(w.mindest) !== String(start.mindest) || String(w.melde) !== String(start.melde);
  const speichern = async () => {
    setFehler('');
    try { await onSpeichern(w); } catch (e) { setFehler(e.message); }
  };
  return (
    <>
      <td><input className="form-input" style={{ width: 80 }} inputMode="decimal" aria-label="Mindest (darunter nachbestellen)" placeholder={platzhalter?.mindest ?? ''} value={w.mindest} onChange={(e) => setW((x) => ({ ...x, mindest: e.target.value }))} /></td>
      <td><input className="form-input" style={{ width: 80 }} inputMode="decimal" aria-label="Vorwarnung (optional)" placeholder={platzhalter?.melde ?? ''} value={w.melde} onChange={(e) => setW((x) => ({ ...x, melde: e.target.value }))} /></td>
      <td>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!geaendert} onClick={speichern}>Speichern</button>
        {fehler && <div style={{ color: 'var(--err-fg)', fontSize: 13 }}>{fehler}</div>}
      </td>
    </>
  );
}

// PR 7: Gas und Mindestbestand der alten Widmann-Liste als Einzelwerte am Ort Widmann übernehmen
function WidmannUebernahme({ onUebernommen }) {
  const [v, setV] = useState(null);
  const [wahl, setWahl] = useState({});
  const [fehler, setFehler] = useState('');
  const [meldung, setMeldung] = useState('');
  const [offen, setOffen] = useState(false);
  useEffect(() => {
    if (!offen) return;
    wawi('/widmann').then((d) => { setV(d); setWahl(Object.fromEntries(d.zeilen.map((z) => [z.itemId, z.artikelNr || '']))); }).catch((e) => setFehler(e.message));
  }, [offen]);
  const uebernehmen = async () => {
    setFehler(''); setMeldung('');
    try {
      const r = await wawi('/widmann/uebernehmen', 'POST', { zuordnung: Object.entries(wahl).map(([itemId, artikelNr]) => ({ itemId: Number(itemId), artikelNr })) });
      setMeldung(`${r.uebernommen} Mindestbestände übernommen.`);
      onUebernommen();
    } catch (e) { setFehler(e.message); }
  };
  if (!offen) {
    return <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => setOffen(true)}>Aus der Widmann-Liste übernehmen …</button></div>;
  }
  return (
    <Panel title="Aus der Widmann-Liste übernehmen">
      <div className="ui-panel-body ui-table-sub">
        Jedes Gas der alten Liste (Gashandel → Bestände) bekommt einen Stamm-Artikel. Vorgeschlagen über die Lexware-Nummer, sonst den gleichen Namen.
        Übernommen wird der Mindestbestand als Einzelwert am Ort Widmann; eine Vorwarnung bleibt, wenn sie nicht darunter liegt. Die alte Liste bleibt unverändert.
      </div>
      {fehler && <div className="ui-panel-body"><div className="alert alert-error" role="alert">✗ {fehler}</div></div>}
      {meldung && <div className="ui-panel-body" style={{ color: 'var(--ok-fg)' }}>✓ {meldung}</div>}
      {!v && !fehler && <div className="ui-panel-body" style={{ color: 'var(--text3)' }}>Lade …</div>}
      {v && (
        <>
          <table className="ui-table">
            <thead><tr><th>Gas (Widmann-Liste)</th><th style={{ textAlign: 'right' }}>Mindest</th><th>Stamm-Artikel</th><th>Heute am Ort</th></tr></thead>
            <tbody>
              {v.zeilen.map((z) => (
                <tr key={z.itemId}>
                  <td>{z.name}{z.lexware && <div className="ui-table-sub">Lexware {z.lexware}</div>}</td>
                  <td style={{ textAlign: 'right' }}>{z.mindestbestand}</td>
                  <td>
                    <select className="form-select" aria-label={`Artikel für ${z.name}`} value={wahl[z.itemId] ?? ''} onChange={(e) => setWahl((w) => ({ ...w, [z.itemId]: e.target.value }))}>
                      <option value="">– nicht übernehmen –</option>
                      {v.artikel.map((a) => <option key={a.artikel_nr} value={a.artikel_nr}>{a.artikel_nr} · {a.bezeichnung}</option>)}
                    </select>
                    {z.wie && <div className="ui-table-sub">vorgeschlagen über {z.wie === 'nummer' ? 'die Lexware-Nummer' : 'den Namen'}</div>}
                  </td>
                  <td className="ui-table-sub">{z.bisher ? `Mindest ${z.bisher.mindest ?? '–'}, Vorwarnung ${z.bisher.melde ?? '–'}` : '–'}</td>
                </tr>
              ))}
              {!v.zeilen.length && <tr><td colSpan={4} style={{ color: 'var(--text3)' }}>Die Widmann-Liste ist leer.</td></tr>}
            </tbody>
          </table>
          <div className="ui-panel-body"><button type="button" className="btn btn-primary" disabled={!Object.values(wahl).some(Boolean)} onClick={uebernehmen}>Übernehmen</button></div>
        </>
      )}
    </Panel>
  );
}

function SchwellenTab({ daten }) {
  const lager = daten.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art));
  const [ortId, setOrtId] = useState(lager[0]?.id ?? null);
  const [s, setS] = useState(null);
  const [fehler, setFehler] = useState('');
  const [suche, setSuche] = useState('');
  const laden = useCallback(() => {
    if (!ortId) return;
    wawi(`/schwellen?ort=${ortId}`).then(setS).catch((e) => setFehler(e.message));
  }, [ortId]);
  useEffect(() => { laden(); }, [laden]);
  const speichern = (basis) => async (w) => { await wawi('/schwellen', 'PUT', { ...basis, lager_ort_id: ortId, ...w }); laden(); };

  if (!lager.length) return <div style={{ color: 'var(--text3)' }}>Kein Lager angelegt.</div>;
  // Gruppenbaum: Sparte, darunter ihre Gruppen
  const sparten = s ? s.gruppen.filter((g) => g.parent_id == null) : [];
  const kinder = (id) => s.gruppen.filter((g) => g.parent_id === id);
  const q = suche.trim().toLowerCase();
  const artikel = s ? s.artikel.filter((a) => !q || a.artikel_nr.toLowerCase().includes(q) || String(a.bezeichnung || '').toLowerCase().includes(q)) : [];
  const herkunft = (a, f) => (a.wirksam?.herkunft?.[f] === 'gruppe' ? a.wirksam[f] : null);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)', maxWidth: 820 }}>
        Je Lagerort, gegen „verfügbar“ (Bestand minus reserviert). <b>Mindest:</b> so viele sollen da sein; fällt der Bestand darunter, kommt „Nachbestellen“. Beispiel: Mindest 2 → bei 1 nachbestellen. <b>Vorwarnung</b> (optional, nicht unter Mindest): ein Hinweis schon vorher, wenn verfügbar die Zahl erreicht. Leer lassen, wenn ihr keine Vorwarnung braucht.
        Die Vorgabe einer Sparte oder Gruppe gilt für alle Artikel darunter; ein Wert am Artikel geht vor. Leer heißt: keine Schwelle.
      </p>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      <div className="ui-chips" role="group" aria-label="Lagerort">
        {lager.map((o) => <button key={o.id} type="button" className="ui-chip" aria-pressed={o.id === ortId} onClick={() => setOrtId(o.id)}>{o.name}</button>)}
      </div>
      {lager.find((o) => o.id === ortId)?.schluessel === 'widmann' && <WidmannUebernahme onUebernommen={laden} />}
      {s && !s.ort.gezaehlt_am && <div className="alert alert-info">{s.ort.name} ist noch nicht gezählt: Schwellen lassen sich setzen, gewarnt wird erst nach der Anfangsinventur.</div>}
      {s && (
        <Panel title="Vorgaben je Sparte und Gruppe">
          <table className="ui-table">
            <thead><tr><th>Sparte / Gruppe</th><th>Mindest (darunter nachbestellen)</th><th>Vorwarnung (optional)</th><th /></tr></thead>
            <tbody>
              {sparten.flatMap((sp) => [sp, ...kinder(sp.id)]).map((g) => (
                <tr key={g.id}>
                  <td style={{ paddingLeft: g.parent_id == null ? undefined : 28, fontWeight: g.parent_id == null ? 700 : 400 }}>{g.name}</td>
                  <SchwellenFelder mindest={g.mindest} melde={g.melde} onSpeichern={speichern({ gruppe_id: g.id })} />
                </tr>
              ))}
              {!s.gruppen.length && <tr><td colSpan={4} style={{ color: 'var(--text3)' }}>Keine Artikelgruppen angelegt.</td></tr>}
            </tbody>
          </table>
        </Panel>
      )}
      {s && (
        <Panel title="Einzelwerte am Artikel">
          <div className="ui-panel-body"><input className="form-input" style={{ maxWidth: 300 }} placeholder="Artikel suchen" value={suche} onChange={(e) => setSuche(e.target.value)} /></div>
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead><tr><th>Artikel</th><th>Mindest (darunter nachbestellen)</th><th>Vorwarnung (optional)</th><th /></tr></thead>
              <tbody>
                {artikel.slice(0, 200).map((a) => (
                  <tr key={a.id}>
                    <td><span style={{ fontWeight: 700 }}>{a.artikel_nr}</span><div className="ui-table-sub">{a.bezeichnung}</div></td>
                    <SchwellenFelder mindest={a.mindest} melde={a.melde} platzhalter={{ mindest: herkunft(a, 'mindest'), melde: herkunft(a, 'melde') }} onSpeichern={speichern({ artikel_id: a.id })} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ui-panel-body ui-table-sub">Grau im Feld: Vorgabe aus der Gruppe. {artikel.length > 200 ? `Erste 200 von ${artikel.length}, bitte suchen.` : ''}</div>
        </Panel>
      )}
    </div>
  );
}

export default function WawiEinstellungen() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'schalter';
  const setTab = (id) => setParams({ tab: id });
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState('');
  const laden = useCallback(() => { wawi('/einstellungen').then(setDaten).catch((e) => setFehler(e.message)); }, []);
  useEffect(() => { laden(); }, [laden]);

  return (
    <div style={{ maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Einstellungen Warenwirtschaft</h1>
        <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Schalter, Lagerorte und Schwellen. Alles Neue ist zuerst aus und wird hier Schritt für Schritt eingeschaltet.</p>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {!daten && !fehler && <div style={{ color: 'var(--text3)' }}>Lade …</div>}
      {daten && (
        <Panel>
          <Tabs items={TABS} value={tab} onChange={setTab} label="Einstellungen Warenwirtschaft" />
          <div style={{ padding: 18 }}>
            {tab === 'schalter' && <SchalterTab daten={daten} onGeaendert={laden} />}
            {tab === 'orte' && <OrteTab daten={daten} onGeaendert={laden} />}
            {tab === 'schwellen' && <SchwellenTab daten={daten} />}
            {tab === 'lieferanten' && <LieferantenTab />}
            {tab === 'abgleich' && <AbgleichTab />}
          </div>
        </Panel>
      )}
    </div>
  );
}
