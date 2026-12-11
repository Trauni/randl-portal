import { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Panel, Tabs, GasCylinder } from '../../ui';
import { wawi, useWawiStatus } from './wawiApi';

// Warenwirtschaft (#682, PR 5): Pflegeliste. Leergewicht direkt in der Liste nachtragen (über den Artikelstamm,
// Recht artikel.bearbeiten, mit Protokoll). Bilder kommen mit Schritt 8.

const TABS = [{ id: 'leergewicht', label: 'Ohne Leergewicht' }, { id: 'lagerort', label: 'An keinem Lager' }, { id: 'bild', label: 'Ohne Bild' }];

function LeergewichtZeile({ a, darf, onGespeichert }) {
  const [wert, setWert] = useState('');
  const [fehler, setFehler] = useState('');
  const [busy, setBusy] = useState(false);
  const speichern = async () => {
    const n = Number(String(wert).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) { setFehler('Zahl ab 0'); return; }
    setBusy(true); setFehler('');
    try {
      const r = await fetch('/api/finance/artikelstamm/aendern', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nummern: [a.artikel_nr], werte: { leergewicht_kg: n } }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Fehler ${r.status}`);
      onGespeichert(a.artikel_nr);
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };
  return (
    <tr>
      <td>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <GasCylinder gasart={a.gasart} typ={a.typ} />
          <span><Link to={`/gashandel/artikel/${encodeURIComponent(a.artikel_nr)}`} style={{ fontWeight: 700 }}>{a.artikel_nr}</Link><div className="ui-table-sub">{a.bezeichnung}</div></span>
        </span>
      </td>
      <td className="ui-table-sub">{a.typ === 'P' ? 'Pfandartikel' : 'Füllung'}{a.fuellgewicht_kg != null ? ` · Füllung ${Number(a.fuellgewicht_kg)} kg` : ''}</td>
      <td>
        {darf ? (
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            <input className="form-input" style={{ width: 90 }} inputMode="decimal" aria-label={`Leergewicht ${a.artikel_nr}`} placeholder="kg" value={wert}
              onChange={(e) => setWert(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && wert) speichern(); }} />
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !wert} onClick={speichern}>Speichern</button>
            {fehler && <span style={{ color: 'var(--err-fg)', fontSize: 13 }}>{fehler}</span>}
          </span>
        ) : <span className="ui-table-sub">fehlt</span>}
      </td>
    </tr>
  );
}

export default function Pflege() {
  const status = useWawiStatus();
  const [params, setParams] = useSearchParams();
  const liste = TABS.some((t) => t.id === params.get('liste')) ? params.get('liste') : 'leergewicht';
  const [artikel, setArtikel] = useState(null);
  const [fehler, setFehler] = useState('');
  const laden = useCallback(() => {
    setArtikel(null);
    wawi(`/pflege?liste=${liste}`).then((d) => setArtikel(d.artikel)).catch((e) => setFehler(e.message));
  }, [liste]);
  useEffect(() => { if (status?.aktiv) laden(); }, [status?.aktiv, laden]);

  if (status && !status.aktiv) return <div className="alert alert-info">Die Warenwirtschaft ist ausgeschaltet.</div>;
  const darf = !!status?.rechte?.artikelBearbeiten;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Artikel pflegen</h1>
        <div className="page-subtitle"><Link to="/wawi">Übersicht</Link> · Lücken im Artikelstamm, die Warenwirtschaft und Fahrer-App brauchen.</div>
      </div>
      <Tabs items={TABS} value={liste} onChange={(id) => setParams({ liste: id })} label="Pflegeliste" />
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      <Panel>
        {liste === 'leergewicht' && (
          <div className="ui-panel-body ui-table-sub">
            Leergewicht (Tara) der Flasche in kg, für das Ladungsgewicht in der Fahrer-App. 0 eintragen, wenn der Artikel keine eigene Flasche hat.
            {!darf && ' Eintragen dürfen Personen mit dem Recht „Artikel bearbeiten“.'}
          </div>
        )}
        {liste === 'lagerort' && (
          <div className="ui-panel-body ui-table-sub">
            Diese Artikel führen Bestand, wurden aber noch an keinem Lager oder Außenlager gebucht. Entweder mit der Inventur oder einem Wareneingang an ihren Lagerort buchen
            (<Link to="/wawi/buchungen">Buchungen</Link>), oder im Artikel „Bestand führen: nein“ setzen.
          </div>
        )}
        {liste === 'bild' && (
          <div className="ui-panel-body ui-table-sub">
            Aktive Artikel mit Bestandsführung ohne Foto. Im Artikel unter dem Reiter „Bilder“ hochladen.
            {!darf && ' Hochladen dürfen Personen mit dem Recht „Artikel bearbeiten“.'}
          </div>
        )}
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Artikel</th><th>Art</th>{liste === 'leergewicht' && <th>Leergewicht</th>}</tr></thead>
            <tbody>
              {!artikel && !fehler && <tr><td colSpan={3} style={{ color: 'var(--text3)', padding: 20 }}>Lade …</td></tr>}
              {artikel?.map((a) => (liste === 'leergewicht'
                ? <LeergewichtZeile key={a.artikel_nr} a={a} darf={darf} onGespeichert={(nr) => setArtikel((x) => x.filter((y) => y.artikel_nr !== nr))} />
                : (
                  <tr key={a.artikel_nr}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                        <GasCylinder gasart={a.gasart} typ={a.typ} />
                        <span><Link to={`/gashandel/artikel/${encodeURIComponent(a.artikel_nr)}${liste === 'bild' ? '?reiter=bilder' : ''}`} style={{ fontWeight: 700 }}>{a.artikel_nr}</Link><div className="ui-table-sub">{a.bezeichnung}</div></span>
                      </span>
                    </td>
                    <td className="ui-table-sub">Typ {a.typ}</td>
                  </tr>
                )))}
              {artikel && !artikel.length && <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--text3)', padding: 24 }}>Alles gepflegt.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
