import { useState, useEffect, useCallback } from 'react';
import { Panel, Tabs, Tag } from '../../ui';
import { wawi, STATUS_EVENT, ORT_ART, datum, datumZeit, ORT_MIT_BESTAND } from './wawiApi';

// #682 Warenwirtschaft, Einstellungen (Recht lager.einstellungen, nur Geschäftsführung).
// Erreichbar auch, solange die Warenwirtschaft aus ist: hier wird sie eingeschaltet.

const TABS = [{ id: 'schalter', label: 'Schalter' }, { id: 'orte', label: 'Lagerorte' }];
const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, color: 'var(--text2)' };

// Was jeder Schalter tut; „kommt mit“ = noch ohne Wirkung, wird mit dem genannten Schritt änderbar
const SCHALTER_TEXT = {
  aktiv: ['Warenwirtschaft sichtbar', 'Menü „Warenwirtschaft“ statt „Artikel“, Bestände und Buchungen.'],
  standard_lager_id: ['Standard-Lager', 'Lager für Reservierungen und den Lagerverkauf am Tablet.'],
  buchen_auto: ['Automatisch buchen', 'Lieferscheine und Touren der Fahrer-App buchen sich selbst.', 'kommt mit Schritt 2'],
  buchen_ab: ['Buchen ab', 'Ab diesem Zeitpunkt werden Belege gebucht, ältere nie.', 'kommt mit Schritt 2'],
  reservieren_auto: ['Automatisch reservieren', 'Reservierungen aus Bestellungen und Touren.', 'kommt mit Schritt 4'],
  warnen: ['Warnen bei Minderbestand', 'Mitteilung, wenn ein Artikel unter den Mindestbestand fällt.', 'kommt mit Schritt 5'],
  vorlauf_tage: ['Vorlauf Lieferrhythmus', 'Tage vor dem Liefertermin, ab denen reserviert wird.', 'kommt mit Schritt 4'],
  nicht_gas_artikel: ['Artikel anderer Bereiche', 'Lexware-Artikel von Zeltverleih und Maschinenbau in den Stamm übernehmen.', 'kommt mit Schritt 9'],
};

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
        else if (s.schluessel === 'standard_lager_id') {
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

const leererOrt = { name: '', art: 'lager', fahrzeug: '' };

function OrteTab({ daten, onGeaendert }) {
  const [neu, setNeu] = useState(leererOrt);
  const [bearbeite, setBearbeite] = useState(null);
  const [fehler, setFehler] = useState('');
  const ausfuehren = async (fn) => {
    setFehler('');
    try { await fn(); onGeaendert(); } catch (e) { setFehler(e.message); }
  };
  const anlegen = () => ausfuehren(async () => { await wawi('/orte', 'POST', neu); setNeu(leererOrt); });
  const speichern = () => ausfuehren(async () => {
    const { id, name, fahrzeug, art } = bearbeite;
    await wawi(`/orte/${id}`, 'PATCH', { name, fahrzeug, ...(art ? { art } : {}) });
    setBearbeite(null);
  });
  const umschalten = (o) => ausfuehren(() => wawi(`/orte/${o.id}`, 'PATCH', { aktiv: !o.aktiv }));
  const artWahl = (wert, setze, ohneZaehler = true) => (
    <select className="form-select" value={wert} onChange={(e) => setze(e.target.value)}>
      {Object.entries(ORT_ART).filter(([k]) => !ohneZaehler || k !== 'zaehler').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)', maxWidth: 820 }}>
        Lager, Außenlager und Fahrzeuge haben einen eigenen Bestand und brauchen eine Anfangsinventur. Lieferanten (Ladebasen bei Tyczka und Drachengas) haben keinen Bestand: Wer dort lädt, lagert vom Lieferanten um.
        Einem Fahrzeug den Text geben, der in der Tour als Fahrzeug steht (zum Beispiel „RO-DR 101“), damit Touren später darauf buchen. Nicht mehr genutzte Orte deaktivieren, nicht löschen.
      </p>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}

      <Panel title="Neuer Lagerort">
        <div className="ui-panel-body" style={{ display: 'grid', gridTemplateColumns: 'minmax(160px, 2fr) minmax(140px, 1fr) minmax(140px, 1fr) auto', gap: 12, alignItems: 'end' }}>
          <label style={lab}>Name<input className="form-input" value={neu.name} onChange={(e) => setNeu((n) => ({ ...n, name: e.target.value }))} placeholder="z. B. Fahrzeug Obing" /></label>
          <label style={lab}>Art{artWahl(neu.art, (art) => setNeu((n) => ({ ...n, art })))}</label>
          <label style={lab}>Fahrzeug wie in der Tour<input className="form-input" disabled={neu.art !== 'fahrzeug'} value={neu.fahrzeug} onChange={(e) => setNeu((n) => ({ ...n, fahrzeug: e.target.value }))} placeholder="RO-DR 101" /></label>
          <button className="btn btn-primary" disabled={!neu.name.trim()} onClick={anlegen}>Anlegen</button>
        </div>
      </Panel>

      <Panel>
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Name</th><th>Art</th><th>Fahrzeug</th><th>Gezählt</th><th>Status</th><th /></tr></thead>
            <tbody>
              {daten.orte.map((o) => (bearbeite?.id === o.id ? (
                <tr key={o.id}>
                  <td><input className="form-input" aria-label="Name" value={bearbeite.name} onChange={(e) => setBearbeite((x) => ({ ...x, name: e.target.value }))} /></td>
                  <td>{o.art === 'zaehler' ? ORT_ART.zaehler : artWahl(bearbeite.art, (art) => setBearbeite((x) => ({ ...x, art })))}</td>
                  <td><input className="form-input" aria-label="Fahrzeug" value={bearbeite.fahrzeug} onChange={(e) => setBearbeite((x) => ({ ...x, fahrzeug: e.target.value }))} /></td>
                  <td colSpan={2} />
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
                  <td>{!ORT_MIT_BESTAND.includes(o.art) ? <span className="ui-table-sub">ohne Bestand</span> : o.gezaehlt_am ? datum(o.gezaehlt_am) : <Tag tone="warn">nicht gezählt</Tag>}</td>
                  <td>{o.aktiv ? <Tag tone="ok">aktiv</Tag> : <Tag>deaktiviert</Tag>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setBearbeite({ id: o.id, name: o.name, fahrzeug: o.fahrzeug || '', art: o.art === 'zaehler' ? null : o.art })}>Ändern</button>{' '}
                    <button className="btn btn-secondary btn-sm" onClick={() => umschalten(o)}>{o.aktiv ? 'Deaktivieren' : 'Aktivieren'}</button>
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

export default function WawiEinstellungen() {
  const [tab, setTab] = useState('schalter');
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState('');
  const laden = useCallback(() => { wawi('/einstellungen').then(setDaten).catch((e) => setFehler(e.message)); }, []);
  useEffect(() => { laden(); }, [laden]);

  return (
    <div style={{ maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Einstellungen Warenwirtschaft</h1>
        <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Schalter und Lagerorte. Alles Neue ist zuerst aus und wird hier Schritt für Schritt eingeschaltet.</p>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {!daten && !fehler && <div style={{ color: 'var(--text3)' }}>Lade …</div>}
      {daten && (
        <Panel>
          <Tabs items={TABS} value={tab} onChange={setTab} label="Einstellungen Warenwirtschaft" />
          <div style={{ padding: 18 }}>
            {tab === 'schalter' && <SchalterTab daten={daten} onGeaendert={laden} />}
            {tab === 'orte' && <OrteTab daten={daten} onGeaendert={laden} />}
          </div>
        </Panel>
      )}
    </div>
  );
}
