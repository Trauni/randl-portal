import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Panel, Tag, AdrPlate, GasCylinder } from '../../ui';
import { BelegeZu, BelegPopup, Barzahler } from './BelegPopup';
import BelegErfassen from './BelegErfassen';
import { frageSchonAusgeliefert } from './gemeinsam';
import FahrzeugAuswahl, { fahrzeugZu } from './FahrzeugAuswahl';

// #607 Disposition (früher Tourplanung #518): Tour anlegen, offene Bestellungen zuordnen, Stopps sortieren, freigeben.
// Die Pflege der Tourvorlagen und die Ladebasen liegen seit #608 unter Einstellungen.
// Neu: Ladeliste je Tour mit Punkten nach ADR 1.1.3.6 und erwartetem Leergut (Artikelstamm).
// #639: Abschnitt „Zugeladen“ zeigt, was der Fahrer unterwegs nachgeladen hat (Ereignis tour.zugeladen der App).
// #639: Büro-Check an der beendeten Tour: Fahrzeug abgeladen, Tour erledigt, Bestand gilt als 0.
// #639: „Fahrzeugbestand“ ab dem Start: geladen samt Zuladung, geliefert, voll und Leergut an Bord, ADR-Punkte dazu.

const STATUS = {
  entwurf: { label: 'Entwurf', ton: 'mute' },
  freigegeben: { label: 'Freigegeben', ton: 'ok' },
  unterwegs: { label: 'Unterwegs', ton: 'warn' },
  beendet: { label: 'Beendet', ton: 'mute' },
  storniert: { label: 'Storniert', ton: 'err' },
};
const SCHRITTE = ['entwurf', 'freigegeben', 'unterwegs', 'beendet'];
const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const datumDe = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const zahl = (v) => Number(v).toLocaleString('de-DE', { maximumFractionDigits: 1 });
const uhrzeit = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'ohne Zeit');
const MARKIERUNG = { nach_buero_ende: 'nach Büro-Ende', nach_uebergabe: 'nach Übergabe', tour_storniert: 'Tour storniert' };

const api = async (url, methode = 'GET', body) => {
  const r = await fetch(url, { method: methode, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error(d.error || 'Fehler'), { code: d.code });
  return d;
};

const Feld = ({ label, children }) => (
  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 150, fontSize: 14, color: 'var(--text2)' }}>{label}{children}</label>
);

function Schritte({ status, erledigt }) {
  if (status === 'storniert') return <Tag tone="err">Storniert</Tag>;
  // Der fünfte Schritt ist der Büro-Check (#639): kein eigener Status, sondern ein Vermerk an der beendeten Tour.
  const aktuell = erledigt ? 'erledigt' : status;
  return (
    <ol aria-label="Status" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 0, fontSize: 14 }}>
      {[...SCHRITTE, 'erledigt'].map((s) => (
        <li key={s} aria-current={s === aktuell ? 'step' : undefined}
          style={{ borderTop: `4px solid ${s === aktuell ? 'var(--r)' : 'var(--border)'}`, paddingTop: 6, fontWeight: s === aktuell ? 700 : 400, color: s === aktuell ? 'var(--text1)' : 'var(--text2)' }}>
          {s === 'erledigt' ? 'Erledigt' : STATUS[s].label}
        </li>
      ))}
    </ol>
  );
}

function NeueTour({ fahrer, basen, fahrzeuge, onAngelegt, onFehler, onClose }) {
  const [f, setF] = useState({ datum: heute(), bezeichnung: '', employeeId: '', fahrzeug: '', ladebasisId: '' });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const anlegen = async () => {
    try {
      const t = await api('/api/fahrer-touren', 'POST', { ...f, employeeId: Number(f.employeeId), ladebasisId: f.ladebasisId ? Number(f.ladebasisId) : null });
      setF((x) => ({ ...x, bezeichnung: '' }));
      onAngelegt(t);
    } catch (e) { onFehler(e.message); }
  };
  return (
    <Panel title="Tour anlegen" actions={<button className="btn btn-secondary btn-sm" onClick={onClose}>Schließen</button>}>
      <div className="ui-panel-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <Feld label="Datum"><input className="form-input" type="date" value={f.datum} onChange={set('datum')} /></Feld>
        <Feld label="Bezeichnung"><input className="form-input" placeholder="z. B. Montag Rosenheim" value={f.bezeichnung} onChange={set('bezeichnung')} /></Feld>
        <Feld label="Fahrer"><select className="form-select" value={f.employeeId} onChange={set('employeeId')}><option value="">wählen …</option>{fahrer.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Feld>
        <Feld label="Fahrzeug"><FahrzeugAuswahl fahrzeuge={fahrzeuge} wert={f.fahrzeug} onWahl={(fahrzeug) => setF((x) => ({ ...x, fahrzeug }))} /></Feld>
        <Feld label="Ladebasis"><select className="form-select" value={f.ladebasisId} onChange={set('ladebasisId')}><option value="">keine</option>{basen.filter((b) => b.aktiv).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Feld>
        <button className="btn btn-primary" disabled={!f.bezeichnung.trim() || !f.employeeId || !f.datum} onClick={anlegen}>Tour anlegen</button>
      </div>
    </Panel>
  );
}

function AusVorlage({ vorlagen, onAngelegt, onFehler, onClose }) {
  const [vid, setVid] = useState('');
  const [datum, setDatum] = useState(heute());
  const [ergebnis, setErgebnis] = useState(null);
  const los = async () => {
    try {
      const r = await api('/api/fahrer-touren/aus-vorlage', 'POST', { vorlageId: Number(vid), datum });
      setErgebnis(r);
      onAngelegt(r.tour);
    } catch (e) { onFehler(e.message); }
  };
  return (
    <Panel title="Tour aus Vorlage" actions={<button className="btn btn-secondary btn-sm" onClick={onClose}>Schließen</button>}>
      <div className="ui-panel-body">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Feld label="Vorlage"><select className="form-select" value={vid} onChange={(e) => setVid(e.target.value)}><option value="">Vorlage wählen …</option>{vorlagen.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.kunden.length} Kunden)</option>)}</select></Feld>
          <Feld label="Datum"><input className="form-input" type="date" value={datum} onChange={(e) => setDatum(e.target.value)} /></Feld>
          <button className="btn btn-primary" disabled={!vid || !datum} onClick={los}>Tour anlegen</button>
        </div>
        {ergebnis && (
          <div className="ui-table-sub" style={{ marginTop: 10, lineHeight: 1.5 }}>
            <div style={{ color: 'var(--text2)' }}>{ergebnis.uebernommen} Bestellung(en) übernommen.</div>
            {ergebnis.ohneBestellung.length > 0 && <div>Keine offene Bestellung: {ergebnis.ohneBestellung.map((k) => k.kundeName).join(', ')}</div>}
            {ergebnis.fehler.map((f) => <div key={f.bestellId} style={{ color: 'var(--err-fg)' }}>Nicht übernommen (Kunde {f.kundeNr}): {f.grund}</div>)}
          </div>
        )}
      </div>
    </Panel>
  );
}

// #579: Der Fahrer braucht Straße und Ort für Navigation und Beleg
const ADRESSE_HINWEIS = { fehlt: 'Adresse fehlt', ohne_strasse: 'Straße fehlt' };

function Stopp({ s, index, anzahl, gesperrt, namen, abweichung, onUebernehmen, onHoch, onRunter, onEntfernen, onSpeichern, ziehen }) {
  const [edit, setEdit] = useState(null);
  // #576: Im Entwurf per Drag und Drop sortieren (die Pfeile bleiben, z. B. für Tastatur und Touch)
  const ziehbar = !gesperrt && !edit && !!ziehen;
  return (
    <li draggable={ziehbar} onDragStart={ziehbar ? (e) => ziehen.start(e, s) : undefined} onDragOver={ziehen ? (e) => ziehen.ueber(e, s) : undefined}
      onDrop={ziehen ? (e) => ziehen.ablegen(e, s) : undefined} onDragEnd={ziehen ? ziehen.ende : undefined}
      style={{ display: 'grid', gridTemplateColumns: '36px minmax(0, 1fr) auto', gap: 12, alignItems: 'start', padding: '12px 16px', borderTop: ziehen?.ziel === s.id ? '2px solid var(--r)' : '1px solid var(--border)',
        cursor: ziehbar ? 'grab' : undefined, opacity: ziehen?.quelle === s.id ? 0.45 : 1 }}>
      <span style={{ fontFamily: 'var(--font-display)', fontSize: 30, lineHeight: 1, color: 'var(--r)', textAlign: 'center' }}>{index + 1}</span>
      <div>
        <b>{s.kundeName}</b> <span className="ui-table-sub">#{s.kundeNr} · {s.auftragRef}</span> <Barzahler b={{ barzahler: s.barzahler, kundeNr: s.kundeNr, belegart: 'LS' }} />{s.status === 'storniert' && <> <Tag tone="err">Storniert</Tag></>}
        <div className="ui-table-sub">{s.adresse || ''}{s.adresseHinweis && <>{s.adresse ? ' ' : ''}<Tag tone="warn">{ADRESSE_HINWEIS[s.adresseHinweis]}</Tag></>}{s.belegFehlt && <> <span title="Der Fahrer hat den Stopp als schon erledigt gemeldet. Der Beleg liegt noch ungesendet auf dem ausgefallenen Gerät."><Tag tone="warn">Beleg fehlt noch</Tag></span></>}{s.nurTausch && <> <span title="Der Fahrer hat hier nur defekte Flaschen getauscht. Einen Lieferschein oder eine Quittung gibt es nicht, die Bestellung gilt trotzdem als erledigt."><Tag tone="info">Nur Tausch</Tag></span></>}{s.schonGeliefertTour && <> <span title={`Diese Bestellung wurde in Tour ${s.schonGeliefertTour} schon beliefert, der Beleg kam erst später an. Bitte prüfen, ob der Stopp noch nötig ist.`}><Tag tone="warn">Schon geliefert</Tag></span></>}</div>
        <div style={{ fontSize: 14, marginTop: 2 }}>{s.positionen.map((p) => (p.soll === 0 && p.leergut > 0 ? `nur ${p.leergut} Leergut ${namen[p.artikelNr] || p.artikelNr}` : `${p.soll} ${namen[p.artikelNr] || p.artikelNr}`)).join(', ')}</div>
        {edit ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: 8, marginTop: 6 }}>
            <input className="form-input" placeholder="Straße, PLZ Ort" aria-label="Adresse" value={edit.adresse} onChange={(e) => setEdit((x) => ({ ...x, adresse: e.target.value }))} style={{ gridColumn: '1 / 4' }} />
            <input className="form-input" placeholder="Lieferzeit" aria-label="Lieferzeit" value={edit.lieferzeit} onChange={(e) => setEdit((x) => ({ ...x, lieferzeit: e.target.value }))} />
            <input className="form-input" placeholder="Hinweise" aria-label="Hinweise" value={edit.hinweise} onChange={(e) => setEdit((x) => ({ ...x, hinweise: e.target.value }))} />
            <button className="btn btn-primary btn-sm" onClick={async () => { await onSpeichern(s, edit); setEdit(null); }}>OK</button>
          </div>
        ) : (
          <div className="ui-table-sub">{s.lieferzeit || 'keine Lieferzeit'}{s.hinweise ? ` · ${s.hinweise}` : ''}</div>
        )}
        {abweichung && !edit && (
          <div role="status" style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--warn-bg)', color: 'var(--warn-fg)', fontSize: 14, display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
            <span style={{ flex: '1 1 220px' }}><b>{abweichung.storniert ? 'Bestellung ist storniert' : 'Weicht von der Bestellung ab'}</b>{!abweichung.storniert && <>: {abweichung.aenderungen.join(' · ')}</>}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUebernehmen(s)}>{abweichung.storniert ? 'Aus der Tour nehmen' : 'Übernehmen'}</button>
          </div>
        )}
      </div>
      {!gesperrt && !edit && (
        <div style={{ display: 'flex', gap: 4, alignItems: 'start', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button className="btn btn-secondary btn-sm" disabled={index === 0} onClick={() => onHoch(s)} title="nach oben" aria-label="nach oben">↑</button>
          <button className="btn btn-secondary btn-sm" disabled={index === anzahl - 1} onClick={() => onRunter(s)} title="nach unten" aria-label="nach unten">↓</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setEdit({ adresse: s.adresse || '', lieferzeit: s.lieferzeit || '', hinweise: s.hinweise || '' })}>Ändern</button>
          <button className="btn btn-secondary btn-sm" onClick={() => onEntfernen(s)} title="Bestellung wird wieder frei">Entfernen</button>
        </div>
      )}
    </li>
  );
}

function OffeneBestellungen({ offen, auswahl, setAuswahl, onHinzu, aktiv, onAbgeholt, onAusgeliefert, zuletztRaus, onZurueckholen }) {
  const [q, setQ] = useState('');
  const gefiltert = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? offen.filter((b) => `${b.kundeName} ${b.kundeNr} ${b.adresse}`.toLowerCase().includes(s)) : offen;
  }, [offen, q]);
  const umschalten = (id) => setAuswahl((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  const zurTour = (klasse) => (
    <button className={`btn ${klasse}`} disabled={!aktiv || !auswahl.length} onClick={onHinzu}>{auswahl.length ? `${auswahl.length} ausgewählte zur Tour` : 'Ausgewählte zur Tour'}</button>
  );
  return (
    <div style={{ borderTop: '6px solid var(--bg0)' }}>
      <div style={{ padding: '14px 16px 8px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h3 className="ui-panel-title" style={{ marginRight: 'auto', fontSize: 20 }}>Offene Bestellungen ({offen.length})</h3>
        <input type="search" className="form-input" style={{ width: 220 }} placeholder="Kunde, Nummer oder Ort" aria-label="Bestellungen suchen" value={q} onChange={(e) => setQ(e.target.value)} />
        {/* Auch oben, damit man bei langer Liste nicht bis ganz unten scrollen muss */}
        {zurTour('btn-primary')}
        {/* #725: je Bestellung ein Beleg, darum nur einzeln */}
        <button className="btn btn-secondary" disabled={auswahl.length !== 1} onClick={onAbgeholt} title={auswahl.length > 1 ? 'Bitte nur eine Bestellung auswählen' : 'Kunde hat am Lager abgeholt: Beleg anlegen, vom Lager abbuchen, danach an Lexware'}>Abgeholt</button>
        <button className="btn btn-secondary" disabled={!auswahl.length} onClick={onAusgeliefert} title="Mit SER gefahren: nur aus dieser Liste nehmen, bucht weder Lager noch Lexware">Schon ausgeliefert{auswahl.length ? ` (${auswahl.length})` : ''}</button>
      </div>
      {zuletztRaus.length > 0 && (
        <div className="ui-table-sub" role="status" style={{ padding: '0 16px 10px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>✓ {zuletztRaus.length === 1 ? '1 Bestellung' : `${zuletztRaus.length} Bestellungen`} als ausgeliefert aus der Liste genommen.</span>
          <button className="btn btn-secondary btn-sm" onClick={onZurueckholen}>Rückgängig</button>
        </div>
      )}
      {!aktiv && <div className="ui-table-sub" style={{ padding: '0 16px 10px' }}>Zum Zuordnen eine Tour im Entwurf wählen. „Abgeholt“ und „Schon ausgeliefert“ gehen auch ohne.</div>}
      {gefiltert.map((b) => (
        <label key={b.id} style={{ display: 'grid', gridTemplateColumns: '24px minmax(0, 1fr) auto', gap: 12, alignItems: 'start', padding: '12px 16px', borderTop: '1px solid var(--border)', cursor: 'pointer' }}>
          <input type="checkbox" checked={auswahl.includes(b.id)} onChange={() => umschalten(b.id)} aria-label={`${b.kundeName || 'Bestellung'} auswählen`} style={{ width: 18, height: 18, accentColor: 'var(--r)', marginTop: 2 }} />
          <div>
            <b>{b.kundeName || '—'}</b> <span className="ui-table-sub">#{b.kundeNr || 'ohne Nr.'}</span>
            <div className="ui-table-sub">{[b.adresse, b.lieferzeit, b.hinweis].filter(Boolean).join(' · ')}</div>
            <div style={{ fontSize: 14 }}>{b.positionen.map((p) => (p.menge === 0 && p.leer > 0 ? `nur ${p.leer} Leergut ${p.artikelNr || '?'}` : `${p.menge}× ${p.artikelNr || '?'}`)).join(' · ')}</div>
          </div>
          <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
            <span className="ui-table-sub">{b.herkunft === 'mobile' ? 'Mobile' : 'Shop/Portal'}</span>
            {b.serAbgelehnt && <Tag tone="err">SER abgelehnt</Tag>}
            {b.adrFehlt?.length > 0 && <span title={`ADR-Angaben fehlen für: ${b.adrFehlt.join(', ')}`}><Tag tone="warn">ADR-Daten fehlen</Tag></span>}
          </div>
        </label>
      ))}
      {!gefiltert.length && <div className="ui-table-sub" style={{ padding: '0 16px 14px' }}>Keine offenen Bestellungen.</div>}
      <div style={{ padding: '12px 16px 16px' }}>
        {zurTour('btn-secondary')}
      </div>
    </div>
  );
}

function Ladeliste({ l }) {
  if (!l) return <Panel title="Ladeliste"><div className="ui-panel-body ui-table-sub">Tour links wählen.</div></Panel>;
  const reichen = l.ohneStopp.filter((s) => s.reicht);
  return (
    <Panel title="Ladeliste" aria-label="Ladeliste">
      <div style={{ padding: '14px 16px 4px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <AdrPlate punkte={Math.round(l.punkte)} grenze={l.grenze} />
        {l.ueber && (
          <p style={{ margin: 0, fontSize: 15 }}>
            {l.reisstBei && <>Mit Stopp {l.reisstBei.nr}{l.reisstBei.kundeName ? ` (${l.reisstBei.kundeName})` : ''} wird die Grenze überschritten. </>}
            {reichen.length > 0
              ? <>Ohne {reichen.slice(0, 3).map((s) => `Stopp ${s.nr}`).join(' oder ')} {reichen.length === 1 ? 'sind es' : 'wären es'} {reichen.slice(0, 3).map((s) => `${Math.round(s.punkte)} Punkte`).join(' bzw. ')}.</>
              : <>Auch ohne einen einzelnen Stopp bleibt die Tour über der Grenze.</>}
          </p>
        )}
        {l.unvollstaendig.length > 0 && (
          <div className="alert alert-error" style={{ margin: 0 }}>
            Für {l.unvollstaendig.join(', ')} fehlen ADR-Angaben (Faktor oder Füllmenge) im Artikelstamm. Die Punkte sind nur eine Untergrenze.
          </div>
        )}
      </div>
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
        <table className="ui-table" style={{ fontSize: 15 }}>
          <thead><tr><th>Gas</th><th className="r">Fl.</th><th className="r">Menge</th><th className="r">Punkte</th></tr></thead>
          <tbody>
            {l.zeilen.map((z) => (
              <tr key={z.artikelNr}>
                <td><span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><GasCylinder gasart={z.gasart} />{z.bezeichnung}</span></td>
                <td className="r">{z.flaschen}</td>
                <td className="r">{z.vollstaendig ? `${zahl(z.menge)} ${z.einheit === 'l' ? 'L' : 'kg'}` : '–'}</td>
                <td className="r">{z.vollstaendig ? zahl(z.punkte) : '–'}</td>
              </tr>
            ))}
            {!l.zeilen.length && <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--text3)', padding: 20 }}>Noch keine Stopps.</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ padding: '12px 16px 16px', fontSize: 14, color: 'var(--text2)' }}>
        <div>Kategorie und Menge kommen aus dem Artikelstamm. <b style={{ color: 'var(--text1)' }}>Erwartetes Leergut: {l.leergutGesamt} {l.leergutGesamt === 1 ? 'Flasche' : 'Flaschen'}.</b></div>
        {l.leergut.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>{l.leergut.map((x) => <li key={x.artikelNr}>{x.anzahl}× {x.bezeichnung}</li>)}</ul>}
        <p className="ui-table-sub" style={{ margin: '10px 0 0' }}>Punkte = Flaschen × Füllmenge × Faktor der Beförderungskategorie (1: 50, 2: 3, 3: 1), Grenze {l.grenze}. Leergut ist in der Rechnung nicht enthalten.</p>
      </div>
    </Panel>
  );
}

function Bestand({ b, check }) {
  if (!b) return null;
  return (
    <Panel title="Fahrzeugbestand" aria-label="Fahrzeugbestand">
      <div style={{ padding: '14px 16px 4px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <AdrPlate punkte={check ? 0 : Math.round(b.punkte)} grenze={b.grenze} />
        {check && (
          <p style={{ margin: 0, fontSize: 15 }}>
            <Tag tone="ok">Abgeladen</Tag> <b>Das Fahrzeug ist leer.</b> Büro-Check am {uhrzeit(check.am)}{check.von ? ` von ${check.von}` : ''}.
          </p>
        )}
        <p style={{ margin: 0, fontSize: 15 }}>
          {check ? 'Zurück ans Lager kamen' : 'An Bord:'} <b>{b.vollGesamt} voll</b>, <b>{b.leergutGesamt} leer</b>{b.defektGesamt > 0 && <>, <b>{b.defektGesamt} defekt</b></>}. Geladen {b.geladenGesamt}
          {b.zugeladenGesamt > 0 && <> (davon {b.zugeladenGesamt} zugeladen)</>}, geliefert {b.geliefertGesamt}{b.getauschtGesamt > 0 && <>, für Defekte hingestellt {b.getauschtGesamt}</>}
          {b.abgeladenGesamt > 0 && <>, {b.abgeladenGesamt} Leergut abgeladen</>}.
        </p>
        {b.unvollstaendig.length > 0 && (
          <div className="alert alert-error" style={{ margin: 0 }}>
            Für {b.unvollstaendig.join(', ')} fehlen ADR-Angaben (Faktor oder Füllmenge) im Artikelstamm. Die Punkte sind nur eine Untergrenze.
          </div>
        )}
        {b.belegeFehlen > 0 && (
          <div className="alert alert-error" style={{ margin: 0 }}>
            {b.belegeFehlen === 1 ? 'Bei 1 Stopp fehlt' : `Bei ${b.belegeFehlen} Stopps fehlt`} der Beleg vom ausgefallenen Gerät. Dafür zählt die bestellte Menge als geliefert.
          </div>
        )}
        {b.mehrGeliefert.length > 0 && (
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text2)' }}>
            Zusätzlich geliefert, ohne Ladeliste und ohne gemeldete Zuladung: {b.mehrGeliefert.map((x) => `${x.anzahl}× ${x.bezeichnung}`).join(', ')}.
          </p>
        )}
      </div>
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
        <table className="ui-table" style={{ fontSize: 15 }}>
          <thead><tr><th>Gas</th><th className="r">Geladen</th><th className="r">Geliefert</th><th className="r">{check ? 'Voll zurück' : 'Voll'}</th><th className="r">{check ? 'Leer zurück' : 'Leer'}</th><th className="r">Punkte</th></tr></thead>
          <tbody>
            {b.zeilen.map((x) => (
              <tr key={x.artikelNr ?? x.bezeichnung}>
                <td>
                  <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><GasCylinder gasart={x.gasart} />{x.bezeichnung}</span>
                  {(x.zugeladen > 0 || x.abgeladen > 0 || x.getauscht > 0 || x.defekt > 0) && (
                    <div className="ui-table-sub">{[x.zugeladen > 0 && `davon ${x.zugeladen} zugeladen`, x.abgeladen > 0 && `${x.abgeladen} Leergut abgeladen`, x.getauscht > 0 && `${x.getauscht} im Tausch hingestellt`, x.defekt > 0 && `${x.defekt} defekt ${check ? 'zurück' : 'an Bord'}`].filter(Boolean).join(' · ')}</div>
                  )}
                </td>
                <td className="r">{x.geladen}</td>
                <td className="r">{x.geliefert}</td>
                <td className="r"><b>{x.voll}</b></td>
                <td className="r">{x.leergut}</td>
                <td className="r">{check ? '0' : x.punkte == null ? '–' : zahl(x.punkte)}</td>
              </tr>
            ))}
            {!b.zeilen.length && <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text3)', padding: 20 }}>Nichts an Bord.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="ui-table-sub" style={{ margin: 0, padding: '10px 16px 16px' }}>
        Gerechnet wie in der Fahrer-App: geladen = Ladeliste plus Zuladung, voll = geladen minus geliefert laut Belegen{b.getauschtGesamt > 0 && ' und minus im Tausch hingestellt'}. Die Punkte gelten für das, was noch voll an Bord ist{b.defektGesamt > 0 && '; defekte Flaschen zählen wie volle, weil sie noch gefüllt sein können'}. Stand beim Öffnen der Tour, Belege kommen erst an, wenn das Gerät Netz hat.
      </p>
    </Panel>
  );
}

function Zugeladen({ z }) {
  if (!z?.zuladungen.length) return null;
  return (
    <Panel title="Zugeladen" aria-label="Zugeladen">
      <div style={{ padding: '14px 16px 4px', fontSize: 15 }}>
        Der Fahrer hat {z.zuladungen.length === 1 ? 'einmal' : `${z.zuladungen.length}-mal`} nachgeladen: <b>{z.zugeladenGesamt} voll auf</b>
        {z.leergutAbGesamt > 0 && <>, <b>{z.leergutAbGesamt} leer ab</b></>}.
      </div>
      {z.zuladungen.map((e) => (
        <div key={e.id} style={{ marginTop: 10 }}>
          <div style={{ padding: '0 16px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 14, color: 'var(--text2)' }}>
            <b style={{ color: 'var(--text1)' }}>{uhrzeit(e.zeit)}</b>
            {e.geraet && <span>Gerät {e.geraet}</span>}
            {e.adrPunkte != null && <span>danach {zahl(e.adrPunkte)} ADR-Punkte an Bord (laut App)</span>}
            {e.markierung && <Tag tone="warn">{MARKIERUNG[e.markierung] || e.markierung}</Tag>}
          </div>
          <div style={{ overflowX: 'auto', marginTop: 6 }}>
            <table className="ui-table" style={{ fontSize: 15 }}>
              <thead><tr><th>Artikel</th><th className="r">Voll auf</th><th className="r">Leer ab</th></tr></thead>
              <tbody>
                {e.positionen.map((p, i) => (
                  <tr key={`${p.artikelNr}-${i}`}>
                    <td>{p.bezeichnung || p.artikelNr || '–'}{p.bezeichnung && p.artikelNr && <span className="ui-table-sub"> {p.artikelNr}</span>}</td>
                    <td className="r">{p.zugeladen || '–'}</td>
                    <td className="r">{p.leergutAb || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="ui-table-sub" style={{ margin: 0, padding: '10px 16px 16px' }}>Angaben aus der Fahrer-App. Die Ladeliste zeigt nur die Planung, im Fahrzeugbestand sind die Zuladungen eingerechnet.</p>
    </Panel>
  );
}

/** #734: Defekte, die der Fahrer am Stopp getauscht hat (Ereignis stopp.tausch), mit Tauschbeleg und Unterschrift, falls verlangt. */
function Getauscht({ t, stopps, onStorno }) {
  if (!t?.tausche.length) return null;
  const kunde = (e) => { const s = stopps.find((x) => x.id === e.stoppId); return s ? s.kundeName : e.kundeName || (e.kundeNr ? `Kunde ${e.kundeNr}` : 'ohne Stopp'); };
  return (
    <Panel title="Defekte getauscht" aria-label="Defekte getauscht">
      <div style={{ padding: '14px 16px 4px', fontSize: 15 }}><b>{t.vollGesamt} voll hingestellt</b>, <b>{t.defektGesamt} defekt mitgenommen</b>.</div>
      {t.tausche.map((e) => (
        <div key={e.id} style={{ marginTop: 10 }}>
          <div style={{ padding: '0 16px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 14, color: 'var(--text2)' }}>
            <b style={{ color: 'var(--text1)' }}>{kunde(e)}</b><span>{uhrzeit(e.zeit)}</span>
            {e.geraet && <span>Gerät {e.geraet}</span>}
            {e.tbNummer && <span>Tauschbeleg {e.tbNummer}</span>}
            {e.markierung && <Tag tone="warn">{MARKIERUNG[e.markierung] || e.markierung}</Tag>}
            {e.storniert && <Tag tone="err">storniert</Tag>}
            {e.stornierbar && <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto', color: 'var(--err-fg)' }} aria-label={`Tausch bei ${kunde(e)} stornieren`} onClick={() => onStorno(e, kunde(e))}>Stornieren</button>}
          </div>
          {e.storniert && <div className="ui-table-sub" style={{ padding: '4px 16px 0' }}>Storniert {uhrzeit(e.storniert.am)}{e.storniert.von ? ` von ${e.storniert.von}` : ''}: {e.storniert.grund || '–'}</div>}
          <div style={{ overflowX: 'auto', marginTop: 6, ...(e.storniert ? { opacity: 0.55, textDecoration: 'line-through' } : {}) }}>
            <table className="ui-table" style={{ fontSize: 15 }}>
              <thead><tr><th>Artikel</th><th className="r">Voll hin</th><th className="r">Defekt zurück</th></tr></thead>
              <tbody>
                {e.positionen.map((p, i) => (
                  <tr key={`${p.artikelNr}-${i}`}>
                    <td>{p.bezeichnung || p.artikelNr || '–'}{p.bezeichnung && p.artikelNr && <span className="ui-table-sub"> {p.artikelNr}</span>}</td>
                    <td className="r">{p.voll || '–'}</td>
                    <td className="r">{p.defekt || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(e.unterschriftPng || e.unterzeichner) && (
            <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end', padding: '8px 16px 0' }}>
              {e.unterschriftPng && <img alt="Unterschrift" src={`data:image/png;base64,${e.unterschriftPng}`} style={{ maxWidth: 200, maxHeight: 70, background: '#fff', borderRadius: 6, padding: 4 }} />}
              <span className="ui-table-sub">Unterschrift: {e.unterzeichner || '–'}</span>
            </div>
          )}
        </div>
      ))}
      <p className="ui-table-sub" style={{ margin: 0, padding: '10px 16px 16px' }}>Angaben aus der Fahrer-App. Der Tausch kostet nichts, er steht auf keinem Lieferschein und geht nicht an Lexware.</p>
    </Panel>
  );
}

const PROTOKOLL_AKTION = {
  freigeben: 'freigegeben', zurueck: 'zurück in Entwurf', stornieren: 'storniert', beenden: 'im Büro beendet',
  bestellung_geaendert: 'Bestellung geändert', bestellung_storniert: 'Bestellung storniert',
  tausch_storniert: 'Tausch storniert', uebergabe: 'auf anderes Gerät umgesetzt', fahrzeug_nachgetragen: 'Fahrzeug nachgetragen',
  buero_check: 'Büro-Check', buero_check_zurueck: 'Büro-Check zurückgenommen', geloescht: 'gelöscht',
};

/** #544: Auf welchem Gerät läuft die Tour? Fällt es aus, setzt das Büro sie hier auf ein anderes um (der Fahrer kann das auch in der App). */
function GeraetDerTour({ tour, onUmgesetzt, onFehler }) {
  const [geraete, setGeraete] = useState(null);   // null = Auswahl zu
  const [ziel, setZiel] = useState('');
  useEffect(() => { setGeraete(null); setZiel(''); }, [tour.geraet?.id]);
  if (!tour.geraet) return null;
  const laeuft = tour.status === 'unterwegs';
  const umsetzbar = laeuft && tour.datum === heute(); // Geräte laden nur Touren von heute
  const oeffnen = async () => {
    try { setGeraete((await api(`/api/fahrer-touren/${tour.id}/geraete`)).filter((g) => !g.hier)); } catch (e) { onFehler(e.message); }
  };
  const umsetzen = async () => {
    const g = geraete.find((x) => String(x.id) === ziel);
    if (!g || !window.confirm(`Tour von ${tour.geraet.kennung} auf ${g.kennung} umsetzen? Auf ${tour.geraet.kennung} kann der Fahrer dann nicht mehr weiterarbeiten. Belege, die dort noch nicht gesendet sind, werden später trotzdem angenommen.`)) return;
    try { await api(`/api/fahrer-touren/${tour.id}/geraet`, 'POST', { geraetId: g.id }); await onUmgesetzt(); } catch (e) { onFehler(e.message); }
  };
  return (
    <div className="ui-table-sub" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <span>
        {laeuft ? 'Läuft auf' : 'Gerät'} <b style={{ color: 'var(--text1)' }}>{tour.geraet.kennung}</b>
        {laeuft && tour.geraet.letzterKontakt && `, letzter Kontakt ${uhrzeit(tour.geraet.letzterKontakt)}`}
        {tour.uebergabe && ` · übernommen von ${tour.uebergabe.von || '?'} am ${uhrzeit(tour.uebergabe.am)}`}
      </span>
      {umsetzbar && !geraete && <button className="btn btn-secondary btn-sm" onClick={oeffnen}>Anderes Gerät</button>}
      {umsetzbar && geraete && (geraete.length ? (
        <>
          <select className="form-select" aria-label="Neues Gerät" style={{ width: 'auto', padding: '3px 6px', fontSize: 13 }} value={ziel} onChange={(e) => setZiel(e.target.value)}>
            <option value="">Gerät wählen</option>
            {geraete.map((g) => <option key={g.id} value={g.id}>{g.kennung}{g.rolle === 'notfall' ? ' (Notfall-Handy)' : ''}{g.bezeichnung ? ` · ${g.bezeichnung}` : ''}</option>)}
          </select>
          <button className="btn btn-primary btn-sm" disabled={!ziel} onClick={umsetzen}>Umsetzen</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setGeraete(null)}>Abbrechen</button>
        </>
      ) : <span>Kein anderes gekoppeltes Gerät für diesen Fahrer. Unter Geräte koppeln.</span>)}
    </div>
  );
}

/** #727: Tour ohne Fahrzeug gestartet: hier nachtragen, der Abgleich der Warenwirtschaft bucht Ladung und Lieferscheine dann nach. */
function FahrzeugNachtragen({ tour, fahrzeuge, onNachgetragen, onFehler }) {
  const [wahl, setWahl] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  if (tour.fahrzeug || !['unterwegs', 'beendet'].includes(tour.status)) return null;
  const senden = (bestaetigt) => api(`/api/fahrer-touren/${tour.id}/fahrzeug`, 'POST', { fahrzeug: wahl, bestaetigt });
  const eintragen = async () => {
    setLaeuft(true);
    try {
      try { await senden(false); } catch (e) {
        if (e.code !== 'nachtrag_warnung') throw e;
        if (!window.confirm(`${e.message}\n\nFahrzeug trotzdem nachtragen?`)) return;
        await senden(true);
      }
      await onNachgetragen();
    } catch (e) { onFehler(e.message); } finally { setLaeuft(false); }
  };
  return (
    <div className="alert alert-info" role="status" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <span>Die Tour hat kein Fahrzeug, die Warenwirtschaft bucht Ladung und Lieferscheine deshalb nicht.</span>
      <FahrzeugAuswahl fahrzeuge={fahrzeuge} wert={wahl} onWahl={setWahl} leer="Fahrzeug wählen …" aria-label="Fahrzeug nachtragen" style={{ width: 'auto', padding: '3px 6px', fontSize: 13 }} />
      <button className="btn btn-primary btn-sm" disabled={!wahl || laeuft} onClick={eintragen}>Nachtragen</button>
    </div>
  );
}

/** #625: Vorgangsprotokoll der Tour – Büro-Aktionen mit wer, wann und Begründung. */
function Protokoll({ tourId, stand }) {
  const [zeilen, setZeilen] = useState([]);
  useEffect(() => {
    let aktiv = true;
    api(`/api/fahrer-touren/${tourId}/protokoll`).then((z) => aktiv && setZeilen(z)).catch(() => aktiv && setZeilen([]));
    return () => { aktiv = false; };
  }, [tourId, stand]);
  if (!zeilen.length) return null;
  return (
    <div style={{ padding: '0 16px 14px' }}>
      <div style={{ fontSize: '.78rem', fontWeight: 600, color: 'var(--text1)', marginBottom: '.4rem' }}>Protokoll</div>
      {zeilen.map((z) => (
        <div key={z.id} className="ui-table-sub">
          {new Date(z.am).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {PROTOKOLL_AKTION[z.aktion] || z.aktion}{z.von ? ` von ${z.von}` : ''}{z.grund ? `: ${z.grund}` : ''}
        </div>
      ))}
    </div>
  );
}

export default function Disposition() {
  const [von, setVon] = useState(heute());
  const [touren, setTouren] = useState(null);
  const [fahrer, setFahrer] = useState([]);
  const [basen, setBasen] = useState([]);
  const [fahrzeuge, setFahrzeuge] = useState(null);   // null = noch nicht geladen
  const [offen, setOffen] = useState([]);
  const [vorlagen, setVorlagen] = useState([]);
  const [tour, setTour] = useState(null);
  const [ladeliste, setLadeliste] = useState(null);
  const [zugeladen, setZugeladen] = useState(null);
  const [getauscht, setGetauscht] = useState(null);
  const [bestand, setBestand] = useState(null);
  const [kopf, setKopf] = useState(null);
  const [auswahl, setAuswahl] = useState([]);
  const [fehler, setFehler] = useState(null);
  const [abweichungen, setAbweichungen] = useState({});   // Stopps, die nicht mehr zur Bestellung passen
  const [meldung, setMeldung] = useState(null);
  const [panel, setPanel] = useState('');   // '' | neu | vorlage

  const ladeTouren = useCallback(async () => { setTouren(await api(`/api/fahrer-touren?von=${von}`)); }, [von]);
  const ladeOffen = useCallback(async () => { setOffen(await api('/api/fahrer-touren/offene-bestellungen')); }, []);
  const ladeVorlagen = useCallback(async () => { setVorlagen(await api('/api/fahrer-touren/vorlagen')); }, []);
  const ladeTour = useCallback(async (id) => {
    const [t, l, z, b, d] = await Promise.all([api(`/api/fahrer-touren/${id}`), api(`/api/fahrer-touren/${id}/ladeliste`), api(`/api/fahrer-touren/${id}/zuladungen`), api(`/api/fahrer-touren/${id}/bestand`), api(`/api/fahrer-touren/${id}/tausche`)]);
    setTour(t); setLadeliste(l); setZugeladen(z); setBestand(b); setGetauscht(d); setAbweichungen({});
    // Braucht den Shop: nachladen, damit die Tour auch ohne ihn sofort da ist
    if (['entwurf', 'freigegeben'].includes(t.status)) api(`/api/fahrer-touren/${id}/abweichungen`).then((a) => setAbweichungen((x) => ({ ...x, ...a }))).catch(() => {});
    setKopf({ employeeId: t.employeeId ?? '', fahrzeug: t.fahrzeug || '', ladebasisId: t.ladebasisId ?? '' });
  }, []);

  const sicher = useCallback(async (fn) => {
    setFehler(null); setMeldung(null);
    try { await fn(); } catch (e) { setFehler(e.message); }
  }, []);
  const alles = useCallback((id) => sicher(async () => { await Promise.all([ladeTouren(), ladeOffen(), id ? ladeTour(id) : null]); }), [sicher, ladeTouren, ladeOffen, ladeTour]);

  useEffect(() => { sicher(async () => { await ladeTouren(); }); }, [sicher, ladeTouren]);
  useEffect(() => {
    sicher(async () => {
      const [f, b, o, v] = await Promise.all([api('/api/fahrer-touren/fahrer'), api('/api/fahrer-ladebasen'), api('/api/fahrer-touren/offene-bestellungen'), api('/api/fahrer-touren/vorlagen')]);
      setFahrer(f); setBasen(b); setOffen(o); setVorlagen(v);
    });
    // Eigener Aufruf: braucht den Shop nicht und soll auch ohne ihn da sein
    api('/api/fahrer-touren/fahrzeuge').then(setFahrzeuge).catch((e) => setFehler(e.message));
  }, [sicher]);

  const entwurf = tour?.status === 'entwurf';
  // Vor dem Start gleicht der Bestand der Ladeliste; gezeigt wird er, sobald die Tour läuft oder schon etwas gebucht ist.
  const bestandSichtbar = !!bestand && (['unterwegs', 'beendet'].includes(tour?.status) || bestand.geliefertGesamt > 0 || bestand.zugeladenGesamt > 0 || bestand.abgeladenGesamt > 0 || bestand.getauschtGesamt > 0 || bestand.defektGesamt > 0);
  const stopps = tour?.stoppListe || [];
  const namen = useMemo(() => Object.fromEntries((ladeliste?.zeilen || []).map((z) => [z.artikelNr, z.bezeichnung])), [ladeliste]);
  const flaschen = ladeliste?.flaschenGesamt ?? 0;
  const kopfGeaendert = kopf && tour && (Number(kopf.employeeId) !== tour.employeeId || (kopf.fahrzeug || '') !== (tour.fahrzeug || '') || (kopf.ladebasisId === '' ? null : Number(kopf.ladebasisId)) !== (tour.ladebasisId ?? null));

  // #727: Ohne Fahrzeug oder Ladebasis lehnt auch der Server die Freigabe ab
  const fehltImKopf = entwurf ? [!tour.fahrzeug && 'Fahrzeug', !tour.ladebasisId && 'Ladebasis'].filter(Boolean) : [];
  const freigabeHinweis = !entwurf ? '' : kopfGeaendert ? 'Vor dem Freigeben den geänderten Tourkopf speichern.'
    : fehltImKopf.length ? `Zum Freigeben fehlt noch: ${fehltImKopf.join(' und ')}. Oben auswählen und speichern.` : '';
  const ohneLagerort = !!fahrzeuge && !!tour?.fahrzeug && ['entwurf', 'freigegeben', 'unterwegs'].includes(tour.status) && !fahrzeugZu(fahrzeuge, tour.fahrzeug);

  const aktion = (name, bestaetigung) => async () => {
    if (bestaetigung && !window.confirm(bestaetigung)) return;
    await sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/${name}`, 'POST'); await alles(tour.id); });
  };
  // #737: falsch erfassten Tausch stornieren, mit Begründung
  const tauschStornieren = async (e, kunde) => {
    const grund = window.prompt(`Tausch bei ${kunde} stornieren? Er bleibt sichtbar, der Bestand geht zurück. Gibt es zum Stopp keinen Beleg (auch keinen stornierten), gilt er danach nicht mehr als erledigt.\n\nBegründung (Pflicht):`);
    if (grund == null) return;
    if (grund.trim().length < 3) { setFehler('Storno abgebrochen: Bitte eine Begründung angeben.'); return; }
    await sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/tausche/${encodeURIComponent(e.id)}/storno`, 'POST', { grund: grund.trim() }); await alles(tour.id); });
  };

  // #625: Storno nur mit Begründung; sie steht im Protokoll der Tour
  const stornieren = async () => {
    const grund = window.prompt(`Tour stornieren? Die Bestellungen werden wieder frei.${tour.belege ? ` Die Tour hat ${tour.belege} Beleg${tour.belege === 1 ? '' : 'e'}, sie bleiben erhalten.` : ''}\n\nBegründung (Pflicht):`);
    if (grund == null) return;
    if (grund.trim().length < 3) { setFehler('Storno abgebrochen: Bitte eine Begründung angeben.'); return; }
    await sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/stornieren`, 'POST', { grund: grund.trim() }); await alles(tour.id); });
  };
  const verschiebe = (s, richtung) => sicher(async () => {
    const ids = stopps.map((x) => x.id);
    const i = ids.indexOf(s.id);
    [ids[i], ids[i + richtung]] = [ids[i + richtung], ids[i]];
    await api(`/api/fahrer-touren/${tour.id}/reihenfolge`, 'PUT', { stoppIds: ids });
    await alles(tour.id);
  });
  // Bestellung nach dem Einplanen geändert: Stopp auf ihren heutigen Stand bringen
  const uebernehmen = (s) => sicher(async () => {
    const r = await api(`/api/fahrer-touren/${tour.id}/stopps/${s.id}/uebernehmen`, 'POST');
    await alles(tour.id);
    if (r.achtung) setMeldung(r.text);
  });
  const hinzufuegen = () => sicher(async () => {
    await api(`/api/fahrer-touren/${tour.id}/bestellungen`, 'POST', { bestellIds: auswahl });
    setAuswahl([]);
    await alles(tour.id);
  });
  // Von Hand aus der Liste nehmen (schon gefahren) und zurückholen; Shop und SER bleiben unverändert
  const [zuletztRaus, setZuletztRaus] = useState([]);
  const vermerke = (ids, vermerk) => sicher(async () => {
    await api('/api/fahrer-touren/bestell-vermerk', 'POST', { bestellIds: ids, vermerk });
    setZuletztRaus(vermerk === 'ausgeliefert' ? ids : []);
    setAuswahl([]);
    await ladeOffen();
  });
  // #725: Kunde hat selbst abgeholt: Beleg aus der Bestellung, danach steht er mit dem Lexware-Knopf offen
  const [abholung, setAbholung] = useState(null);
  const [belegOffen, setBelegOffen] = useState(null);
  const belegZu = useCallback(() => setBelegOffen(null), []);
  const abholungEnde = (nummer) => { setAbholung(null); setBelegOffen(nummer); setAuswahl([]); setZuletztRaus([]); sicher(ladeOffen); };
  // #576: Drag und Drop der Stopps im Entwurf, gleiche API wie die Pfeile
  const [zug, setZug] = useState({ quelle: null, ziel: null });
  const ziehen = entwurf ? {
    quelle: zug.quelle, ziel: zug.ziel,
    start: (e, s) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(s.id)); setZug({ quelle: s.id, ziel: null }); },
    ueber: (e, s) => { if (zug.quelle == null) return; e.preventDefault(); if (zug.ziel !== s.id) setZug((z) => ({ ...z, ziel: s.id })); },
    ablegen: (e, s) => {
      e.preventDefault();
      const von = zug.quelle;
      setZug({ quelle: null, ziel: null });
      if (von == null || von === s.id) return;
      const ids = stopps.map((x) => x.id).filter((id) => id !== von);
      ids.splice(ids.indexOf(s.id), 0, von);   // vor dem Stopp einsetzen, auf den gezogen wurde
      sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/reihenfolge`, 'PUT', { stoppIds: ids }); await alles(tour.id); });
    },
    ende: () => setZug({ quelle: null, ziel: null }),
  } : null;
  // #575: Ladebasis auch bei freigegebener Tour ändern (eigene API, das Tablet lädt die Tour dann neu)
  const ladebasisSetzen = (wert) => sicher(async () => {
    await api(`/api/fahrer-ladebasen/touren/${tour.id}`, 'PUT', { ladebasisId: wert === '' ? null : Number(wert) });
    await alles(tour.id);
  });
  const ohneAdresse = stopps.filter((s) => s.adresseHinweis).length;
  const kopfSpeichern = () => sicher(async () => {
    await api(`/api/fahrer-touren/${tour.id}`, 'PATCH', { employeeId: Number(kopf.employeeId), fahrzeug: kopf.fahrzeug, ladebasisId: kopf.ladebasisId === '' ? null : Number(kopf.ladebasisId) });
    await alles(tour.id);
  });
  const waehleTour = (id) => { setAuswahl([]); sicher(() => ladeTour(id)); };
  const nachAnlegen = (t) => { setPanel(''); return alles(t.id); };

  return (
    <div style={{ maxWidth: 1500, display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <div style={{ marginRight: 'auto' }}>
          <h1 className="page-title">Disposition</h1>
          <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Tour anlegen, Bestellungen zuordnen, Reihenfolge festlegen, Ladeliste prüfen und freigeben. Das Tablet lädt die Tour mit „Touren neu laden“.</p>
        </div>
        <Link className="btn btn-secondary" to="/einstellungen/tourvorlagen" style={{ textDecoration: 'none' }}>Vorlagen pflegen</Link>
        <button className="btn btn-secondary" onClick={() => setPanel((p) => (p === 'vorlage' ? '' : 'vorlage'))}>Tour aus Vorlage</button>
        <button className="btn btn-primary" onClick={() => setPanel((p) => (p === 'neu' ? '' : 'neu'))}>Tour anlegen</button>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {meldung && <div className="alert alert-info" role="status">{meldung}</div>}

      {abholung && <BelegErfassen abholung={abholung} onZu={() => { setAbholung(null); sicher(ladeOffen); }} onFertig={abholungEnde} />}
      {belegOffen && <BelegPopup nummer={belegOffen} onZu={belegZu} onGeaendert={() => sicher(ladeOffen)} />}
      {panel === 'neu' && <NeueTour fahrer={fahrer} basen={basen} fahrzeuge={fahrzeuge} onFehler={setFehler} onAngelegt={nachAnlegen} onClose={() => setPanel('')} />}
      {panel === 'vorlage' && <AusVorlage vorlagen={vorlagen} onFehler={setFehler} onAngelegt={nachAnlegen} onClose={() => setPanel('')} />}

      <div className="ui-dispo">
        <nav className="ui-panel" aria-label="Touren" style={{ alignSelf: 'start' }}>
          <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="ui-panel-title" style={{ fontSize: 19 }}>Touren ab</span>
            <input type="date" className="form-input" style={{ marginLeft: 'auto', width: 'auto', padding: '5px 6px', fontSize: 13 }} aria-label="Datum" value={von} onChange={(e) => setVon(e.target.value)} />
          </div>
          {(touren || []).map((t) => (
            <button key={t.id} type="button" onClick={() => waehleTour(t.id)} aria-current={tour?.id === t.id ? 'true' : undefined}
              style={{ display: 'flex', flexDirection: 'column', gap: 2, width: '100%', textAlign: 'left', padding: '12px 14px', border: 0, borderTop: '1px solid var(--border)', background: tour?.id === t.id ? 'var(--nav-active-bg)' : 'transparent', color: 'var(--text1)', font: 'inherit', cursor: 'pointer' }}>
              <b>{datumDe(t.datum)} {t.bezeichnung}</b>
              <span className="ui-table-sub">{t.fahrerName || '—'}, {t.bueroCheck ? 'erledigt' : STATUS[t.status]?.label.toLowerCase()}, {t.stopps === 0 ? 'leer' : `${t.stopps} Stopps`}</span>
            </button>
          ))}
          {touren && !touren.length && <div className="ui-table-sub" style={{ padding: '0 14px 14px' }}>Keine Touren ab diesem Datum.</div>}
        </nav>

        <section className="ui-panel" aria-label="Tour">
          {tour ? (
            <>
              <div style={{ padding: '16px 16px 12px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '8px 14px' }}>
                  <h2 className="ui-panel-title" style={{ fontSize: 26, marginRight: 'auto' }}>{datumDe(tour.datum)} {tour.bezeichnung}</h2>
                  <span className="ui-table-sub">{flaschen} Flaschen, {stopps.length} Stopps</span>
                </div>
                <Schritte status={tour.status} erledigt={!!tour.bueroCheck} />
                {entwurf ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                    <Feld label="Fahrer"><select className="form-select" value={kopf?.employeeId ?? ''} onChange={(e) => setKopf((k) => ({ ...k, employeeId: e.target.value }))}>{fahrer.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Feld>
                    <Feld label="Fahrzeug"><FahrzeugAuswahl fahrzeuge={fahrzeuge} wert={kopf?.fahrzeug ?? ''} onWahl={(fahrzeug) => setKopf((k) => ({ ...k, fahrzeug }))} /></Feld>
                    <Feld label="Ladebasis"><select className="form-select" value={kopf?.ladebasisId ?? ''} onChange={(e) => setKopf((k) => ({ ...k, ladebasisId: e.target.value }))}><option value="">keine</option>{basen.filter((b) => b.aktiv || b.id === tour.ladebasisId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Feld>
                    {kopfGeaendert && <button className="btn btn-primary" onClick={kopfSpeichern}>Speichern</button>}
                  </div>
                ) : (
                  <div className="ui-table-sub" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                    <span>{tour.fahrerName} · {tour.fahrzeug || 'kein Fahrzeug'} · Ladebasis:</span>
                    {tour.status === 'freigegeben' ? (
                      <select className="form-select" aria-label="Ladebasis" style={{ width: 'auto', padding: '3px 6px', fontSize: 13 }} value={tour.ladebasisId ?? ''} onChange={(e) => ladebasisSetzen(e.target.value)}>
                        {!tour.ladebasisId && <option value="" disabled>wählen …</option>}{basen.filter((b) => b.aktiv || b.id === tour.ladebasisId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    ) : <span>{tour.ladebasisName || 'keine'}</span>}
                    <span>{tour.status === 'freigegeben' && ' · gesperrt'}{tour.bueroCheck && ` · Büro-Check ${uhrzeit(tour.bueroCheck.am)}${tour.bueroCheck.von ? ` von ${tour.bueroCheck.von}` : ''}`}</span>
                  </div>
                )}
                {fahrzeuge?.length === 0 && !tour.fahrzeug && ['entwurf', 'unterwegs', 'beendet'].includes(tour.status) && (
                  <div className="alert alert-info" role="status">Es gibt noch kein Fahrzeug zur Auswahl. Unter Einstellungen → Lagerorte einen Ort der Art „Fahrzeug“ mit Kennzeichen anlegen.</div>
                )}
                {ohneLagerort && (
                  <div className="alert alert-info" role="status">„{tour.fahrzeug}“ gehört zu keinem aktiven Fahrzeug-Lagerort. Die Warenwirtschaft bucht Ladung und Lieferscheine dieser Tour so nicht.</div>
                )}
                <FahrzeugNachtragen key={`fz-${tour.id}`} tour={tour} fahrzeuge={fahrzeuge} onFehler={setFehler} onNachgetragen={() => alles(tour.id)} />
                <GeraetDerTour key={tour.id} tour={tour} onFehler={setFehler} onUmgesetzt={() => alles(tour.id)} />
                {ohneAdresse > 0 && ['entwurf', 'freigegeben'].includes(tour.status) && (
                  <div className="alert alert-info" role="status">{ohneAdresse === 1 ? '1 Stopp hat' : `${ohneAdresse} Stopps haben`} keine vollständige Adresse. Der Fahrer sieht sie so auf dem Tablet und dem Beleg.{entwurf ? ' Im Stopp unter „Ändern“ nachtragen.' : ' Zum Nachtragen die Tour zurück in den Entwurf nehmen.'}</div>
                )}
              </div>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {stopps.map((s, i) => (
                  <Stopp key={s.id} s={s} index={i} anzahl={stopps.length} gesperrt={!entwurf} namen={namen} ziehen={ziehen}
                    abweichung={abweichungen[s.id]} onUebernehmen={uebernehmen}
                    onHoch={(x) => verschiebe(x, -1)} onRunter={(x) => verschiebe(x, 1)}
                    onEntfernen={(x) => sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/stopps/${x.id}`, 'DELETE'); await alles(tour.id); })}
                    onSpeichern={(x, e) => sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/stopps/${x.id}`, 'PATCH', e); await ladeTour(tour.id); })} />
                ))}
              </ol>
              {!stopps.length && <div className="ui-table-sub" style={{ padding: '0 16px 14px' }}>Noch keine Stopps. Unten Bestellungen auswählen.</div>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '14px 16px', borderTop: '1px solid var(--border)' }}>
                {tour.status === 'entwurf' && <button className="btn btn-primary" disabled={!!freigabeHinweis} onClick={aktion('freigeben')}>Freigeben</button>}
                {freigabeHinweis && <span className="ui-table-sub" role="status" style={{ alignSelf: 'center' }}>{freigabeHinweis}</span>}
                {/* #686: Ladeliste und Tourliste auf DIN A4 wie bisher aus SER, öffnet sich im neuen Tab */}
                {stopps.length > 0 && <a className="btn btn-secondary" href={`/api/fahrer-touren/${tour.id}/druck`} target="_blank" rel="noopener noreferrer">A4-Ausdruck</a>}
                {stopps.length > 0 && <button className="btn btn-secondary" onClick={() => { const n = window.prompt('Name der Vorlage', tour.bezeichnung); if (n && n.trim()) sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/als-vorlage`, 'POST', { name: n.trim() }); await ladeVorlagen(); }); }}>Als Vorlage speichern</button>}
                {tour.status === 'freigegeben' && <button className="btn btn-secondary" onClick={aktion('zurueck', 'Tour zurück in den Entwurf? Das Tablet lädt sie dann nicht mehr.')}>Zurück in Entwurf</button>}
                {['entwurf', 'freigegeben', 'unterwegs'].includes(tour.status) && (
                  <button className="btn btn-secondary" style={{ color: 'var(--err-fg)' }} onClick={stornieren}>Stornieren</button>)}
                {tour.status === 'unterwegs' && <button className="btn btn-secondary" onClick={aktion('beenden', 'Tour im Büro beenden? Nur für den Notfall, wenn das Tablet sie nicht beenden kann.')}>Im Büro beenden</button>}
                {tour.status === 'beendet' && !tour.bueroCheck && (
                  <button className="btn btn-primary" onClick={() => {
                    const anBord = bestand && (bestand.vollGesamt > 0 || bestand.leergutGesamt > 0 || bestand.defektGesamt > 0) ? ` Laut Portal sind noch ${bestand.vollGesamt} voll, ${bestand.leergutGesamt} leer und ${bestand.defektGesamt} defekt an Bord.` : '';
                    const fehlt = bestand?.belegeFehlen ? ` Achtung: Bei ${bestand.belegeFehlen} Stopp(s) fehlt noch der Beleg vom ausgefallenen Gerät. Bis er da ist, bucht die Warenwirtschaft diese Flaschen als zurück im Lager.` : '';
                    if (window.confirm(`Büro-Check: Ist das Fahrzeug abgeladen?${anBord}${fehlt} Die Tour wird als erledigt markiert, der Fahrzeugbestand gilt als 0.`)) sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/buero-check`, 'POST'); await alles(tour.id); });
                  }}>Büro-Check: Fahrzeug abgeladen</button>)}
                {tour.bueroCheck && (
                  <button className="btn btn-secondary" onClick={() => { if (window.confirm('Büro-Check zurücknehmen? Die Tour steht dann wieder auf „Beendet“.')) sicher(async () => { await api(`/api/fahrer-touren/${tour.id}/buero-check`, 'DELETE'); await alles(tour.id); }); }}>Büro-Check zurücknehmen</button>)}
                {!tour.belege && !tour.tausche && (tour.status === 'storniert' || !stopps.length) && (
                  <button className="btn btn-secondary" onClick={() => { if (window.confirm('Tour entfernen?')) sicher(async () => { await api(`/api/fahrer-touren/${tour.id}`, 'DELETE'); setTour(null); setLadeliste(null); setZugeladen(null); setBestand(null); setGetauscht(null); await alles(); }); }}>Entfernen</button>)}
              </div>
              <Protokoll tourId={tour.id} stand={`${tour.status}|${tour.version}|${tour.bueroCheck?.am || ''}`} />
              {['unterwegs', 'beendet', 'storniert'].includes(tour.status) && (
                // #644/#611: Belege der Tour; nach dem Büro-Check je Beleg „Lieferschein in Lexware erstellen“
                <div style={{ padding: '0 16px 14px' }}>
                  <BelegeZu tourIds={[tour.id]} titel="Belege der Tour" max={100} onGeaendert={() => alles(tour.id)}
                    hinweis={tour.bueroCheck || tour.status === 'storniert'
                      ? 'Beleg anklicken: Abgleich mit der Bestellung und „Lieferschein in Lexware erstellen“ (Entwurf).'
                      : 'Lieferscheine in Lexware gibt es nach dem Büro-Check (Tour abgeschlossen).'} />
                </div>
              )}
            </>
          ) : <div className="ui-panel-body ui-table-sub">Tour links wählen oder oben neu anlegen.</div>}
          <OffeneBestellungen offen={offen} auswahl={auswahl} setAuswahl={setAuswahl} onHinzu={hinzufuegen} aktiv={entwurf}
            onAbgeholt={() => setAbholung(auswahl[0])}
            onAusgeliefert={() => { if (frageSchonAusgeliefert(auswahl.length)) vermerke(auswahl, 'ausgeliefert'); }} zuletztRaus={zuletztRaus} onZurueckholen={() => vermerke(zuletztRaus, 'offen')} />
        </section>

        <aside style={{ alignSelf: 'start', display: 'flex', flexDirection: 'column', gap: 16 }}><Ladeliste l={ladeliste} />{bestandSichtbar && <Bestand b={bestand} check={tour?.bueroCheck} />}<Zugeladen z={zugeladen} /><Getauscht t={getauscht} stopps={stopps} onStorno={tauschStornieren} /></aside>
      </div>
    </div>
  );
}
