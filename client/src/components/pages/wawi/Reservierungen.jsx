import { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Panel, Tag, GasCylinder } from '../../ui';
import { wawi, useWawiStatus, zahl, datum, datumZeit, ORT_MIT_BESTAND } from './wawiApi';

// Warenwirtschaft (#682, PR 4): offene Reservierungen, nicht gedeckte zuerst. Reserviert mindert nie den Bestand.

const QUELLE = { shop: 'Shop', tour: 'Tour', hand: 'von Hand', rhythmus: 'Lieferrhythmus' };
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const leer = () => ({ artikel_nr: '', menge: '', lager_ort_id: '', faellig_am: heute(), kunde_name: '', notiz: '' });
const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'var(--text2)' };

function Zaehler({ wert, text, tone }) {
  return (
    <div className="ui-panel" style={{ padding: '12px 16px', minWidth: 150, flex: '1 1 150px' }}>
      <div style={{ fontSize: 24, fontWeight: 700, color: tone === 'err' ? 'var(--err-fg)' : undefined }}>{wert}</div>
      <div className="ui-table-sub">{text}</div>
    </div>
  );
}

function Ausloeser({ z }) {
  if (z.quelle === 'tour') return <span><Link to="/gashandel/disposition">Tour {z.tour_id}</Link>{z.bestell_id && <div className="ui-table-sub">aus Bestellung</div>}</span>;
  if (z.quelle === 'shop') return <span>Shop-Bestellung<div className="ui-table-sub" title={z.quelle_ref}>{String(z.quelle_ref).slice(0, 8)}</div></span>;
  return <span>{QUELLE[z.quelle] || z.quelle}{z.von_name && <div className="ui-table-sub">{z.von_name}</div>}</span>;
}

function Stand({ z }) {
  if (z.gedeckt === true) return <Tag tone="ok">gedeckt</Tag>;
  if (z.gedeckt === false) return <span><Tag tone="err">nicht gedeckt</Tag><div className="ui-table-sub" style={{ color: 'var(--err-fg)' }}>{zahl(z.verfuegbar)} verfügbar</div></span>;
  return <Tag tone="mute">{z.grund || '–'}</Tag>;
}

function VonHand({ orte, artikel, onFertig }) {
  const [e, setE] = useState(leer);
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);
  const setze = (k) => (ev) => setE((x) => ({ ...x, [k]: ev.target.value }));
  const speichern = async () => {
    setBusy(true); setFehler('');
    try { await wawi('/reservierungen', 'POST', e); setE(leer()); onFertig(); } catch (err) { setFehler(err.message); } finally { setBusy(false); }
  };
  return (
    <Panel title="Von Hand reservieren">
      <div className="ui-panel-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, alignItems: 'end' }}>
        <label style={lab}>Artikel
          <input className="form-input" list="wawi-res-artikel" value={e.artikel_nr} onChange={setze('artikel_nr')} placeholder="Artikelnummer" />
          <datalist id="wawi-res-artikel">{artikel.map((a) => <option key={a.artikel_nr} value={a.artikel_nr}>{a.bezeichnung}</option>)}</datalist>
        </label>
        <label style={lab}>Menge<input className="form-input" inputMode="decimal" value={e.menge} onChange={setze('menge')} /></label>
        <label style={lab}>Lagerort
          <select className="form-select" value={e.lager_ort_id} onChange={setze('lager_ort_id')}>
            <option value="">– wählen –</option>
            {orte.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <label style={lab}>Fällig am<input type="date" className="form-input" value={e.faellig_am} onChange={setze('faellig_am')} /></label>
        <label style={lab}>Kunde oder Anlass<input className="form-input" value={e.kunde_name} onChange={setze('kunde_name')} placeholder="z. B. Sommerfest Prien" /></label>
        <label style={lab}>Notiz<input className="form-input" value={e.notiz} onChange={setze('notiz')} /></label>
        <button type="button" className="btn btn-primary" disabled={busy || !e.artikel_nr || !e.menge || !e.lager_ort_id} onClick={speichern}>Reservieren</button>
      </div>
      {fehler && <div className="ui-panel-body"><div className="alert alert-error" role="alert">✗ {fehler}</div></div>}
      <div className="ui-panel-body ui-table-sub" style={{ paddingTop: 0 }}>Von Hand reserviert verfällt 3 Tage nach dem Fälligkeitstag von selbst.</div>
    </Panel>
  );
}

export default function Reservierungen() {
  const status = useWawiStatus();
  const [params, setParams] = useSearchParams();
  const ortFilter = params.get('ort') || '';
  const [daten, setDaten] = useState(null);
  const [orte, setOrte] = useState([]);
  const [artikel, setArtikel] = useState([]);
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);
  const darfBuchen = !!status?.rechte?.buchen;

  const laden = useCallback(() => {
    wawi(`/reservierungen${ortFilter ? `?ort=${ortFilter}` : ''}`).then(setDaten).catch((e) => setFehler(e.message));
  }, [ortFilter]);
  useEffect(() => {
    if (!status?.aktiv) return;
    laden();
    wawi('/orte').then((d) => setOrte(d.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art)))).catch(() => {});
    if (darfBuchen) wawi('/artikel').then((d) => setArtikel(d.artikel)).catch(() => {});
  }, [status?.aktiv, laden, darfBuchen]);

  const aktualisieren = async () => {
    setBusy(true); setFehler('');
    try { await wawi('/reservierungen/jetzt', 'POST'); laden(); } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };
  const aufheben = async (id) => {
    setFehler('');
    try { await wawi(`/reservierungen/${id}/aufheben`, 'POST'); laden(); } catch (e) { setFehler(e.message); }
  };

  if (status && !status.aktiv) return <div className="alert alert-info">Die Warenwirtschaft ist ausgeschaltet.</div>;
  const z = daten?.zahlen;
  const l = daten?.lauf?.letzterLauf;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Reservierungen</h1>
        <div className="page-subtitle">Was für Bestellungen, Touren und von Hand zurückgelegt ist. Reserviert mindert nie den Bestand, nur „verfügbar“.</div>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {daten && !daten.automatisch && <div className="alert alert-info">Automatisch reservieren ist ausgeschaltet (Einstellungen → Schalter). Es zählen nur Reservierungen von Hand.</div>}

      {z && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <Zaehler wert={z.offeneAuftraege} text="offene Shop-Bestellungen" />
          <Zaehler wert={zahl(z.reserviert7Tage)} text="reserviert, fällig in 7 Tagen" />
          <Zaehler wert={z.aufTour} text="geplante Touren" />
          <Zaehler wert={z.heuteErfuellt} text="heute erfüllt" />
          {z.nichtGedeckt > 0 && <Zaehler wert={z.nichtGedeckt} text="nicht gedeckt" tone="err" />}
        </div>
      )}

      <Panel>
        <div className="ui-panel-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <select className="form-select" style={{ width: 'auto' }} aria-label="Lagerort" value={ortFilter} onChange={(e) => setParams(e.target.value ? { ort: e.target.value } : {})}>
            <option value="">Alle Lagerorte</option>
            {orte.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <span className="ui-table-sub" style={{ marginLeft: 'auto' }}>
            {l?.am ? `Zuletzt aktualisiert ${datumZeit(l.am)}${l.shop === 'nicht erreichbar' ? ' · Shop nicht erreichbar' : ''}` : 'Seit dem Neustart noch nicht aktualisiert'}
          </span>
          {darfBuchen && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={aktualisieren}>{busy ? 'Läuft …' : 'Jetzt aktualisieren'}</button>}
        </div>
        {l?.hinweise?.length > 0 && <div className="ui-panel-body"><div className="alert alert-info">{l.hinweise.join(' · ')}</div></div>}
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Fällig</th><th>Auslöser</th><th>Kunde</th><th>Artikel</th><th style={{ textAlign: 'right' }}>Menge</th><th>Lagerort</th><th>Stand</th><th /></tr></thead>
            <tbody>
              {!daten && <tr><td colSpan={8} style={{ color: 'var(--text3)', padding: 20 }}>Lade …</td></tr>}
              {daten?.zeilen.map((r) => (
                <tr key={r.id} style={r.gedeckt === false ? { background: 'color-mix(in srgb, var(--err-fg) 7%, transparent)' } : undefined}>
                  <td style={{ whiteSpace: 'nowrap', color: r.faellig_am < heute() ? 'var(--err-fg)' : undefined }}>{datum(r.faellig_am)}</td>
                  <td><Ausloeser z={r} /></td>
                  <td>{r.kunde_name || '–'}{r.kunde_nr && <div className="ui-table-sub">{r.kunde_nr}</div>}{r.notiz && <div className="ui-table-sub">{r.notiz}</div>}</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                      <GasCylinder gasart={r.gasart} typ={r.typ} />
                      <span><Link to={`/gashandel/artikel/${encodeURIComponent(r.artikel_nr)}`} style={{ fontWeight: 700 }}>{r.artikel_nr}</Link><div className="ui-table-sub">{r.bezeichnung}</div></span>
                    </span>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{zahl(r.menge)}</td>
                  <td>{r.ort}</td>
                  <td><Stand z={r} /></td>
                  <td>{darfBuchen && r.quelle === 'hand' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => aufheben(r.id)}>Aufheben</button>}</td>
                </tr>
              ))}
              {daten && !daten.zeilen.length && <tr><td colSpan={8} style={{ textAlign: 'center', color: 'var(--text3)', padding: 24 }}>Nichts reserviert.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>

      {darfBuchen && <VonHand orte={orte} artikel={artikel} onFertig={laden} />}

      <Panel title="Wann reserviert wird">
        <div className="ui-panel-body" style={{ fontSize: 14, color: 'var(--text2)', display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 860 }}>
          <div><strong>Shop:</strong> jede offene Bestellung (wie in der Disposition) am Standard-Lager, fällig am Bestelltag. Die Bestellungen werden alle 5 Minuten gelesen, nie geändert.</div>
          <div><strong>Tour:</strong> Stopps geplanter Touren (Entwurf, freigegeben) am Lager der Ladebasis, fällig am Tourdatum. Kommt eine Bestellung in eine Tour, ersetzt die Tour ihre Shop-Reservierung.</div>
          <div><strong>Erfüllt</strong> ist eine Reservierung, wenn die Bestellung als „ausgeliefert“ vermerkt ist oder die Tour losfährt (dann ist die Ware geladen). <strong>Aufgehoben</strong> bei Storno. Von Hand: <strong>verfallen</strong> 3 Tage nach Fälligkeit.</div>
          <div><strong>Nicht gedeckt:</strong> Bestand am Lagerort reicht nicht, verteilt nach Fälligkeit (früheste zuerst). Ohne Anfangsinventur lässt sich das nicht sagen.</div>
          <div><strong>Lieferrhythmus:</strong> noch nicht; der Shop liefert nur die Woche, keinen Tag und keine verbindlichen Mengen.</div>
        </div>
      </Panel>
    </div>
  );
}
