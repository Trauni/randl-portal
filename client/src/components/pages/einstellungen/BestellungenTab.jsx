import { useState, useEffect } from 'react';
import { Panel, Tag } from '../../ui';

// #682 Neustart: Stichtag „Bestellungen ab“. Ältere Shop-Bestellungen sind für die Tourplanung und die
// Reservierungen erledigt. Der Shop selbst bleibt unverändert, das Portal liest ihn nur.

const api = async (url, methode = 'GET', body) => {
  const r = await fetch(url, { method: methode, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Fehler');
  return d;
};

const anzeige = (wert) => {
  const [tag, zeit] = String(wert).split('T');
  return `${tag.split('-').reverse().join('.')}, ${zeit} Uhr`;
};

export default function BestellungenTab() {
  const [gespeichert, setGespeichert] = useState(undefined);
  const [wert, setWert] = useState('');
  const [fehler, setFehler] = useState('');
  const [ok, setOk] = useState(false);

  useEffect(() => {
    api('/api/fahrer-touren/einstellungen')
      .then((d) => { setGespeichert(d.bestellungenAb); setWert(d.bestellungenAb || ''); })
      .catch((e) => setFehler(e.message));
  }, []);

  const speichern = async (neu) => {
    setFehler(''); setOk(false);
    try {
      const d = await api('/api/fahrer-touren/einstellungen', 'PUT', { bestellungenAb: neu });
      setGespeichert(d.bestellungenAb); setWert(d.bestellungenAb || ''); setOk(true);
    } catch (e) { setFehler(e.message); }
  };

  if (gespeichert === undefined) return <div style={{ color: 'var(--text3)', padding: 20 }}>{fehler || 'Lade …'}</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      <Panel title="Bestellungen ab">
        <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text2)', maxWidth: 760 }}>
            Shop-Bestellungen, die vor diesem Zeitpunkt angelegt wurden, gelten für die Disposition als erledigt: Sie stehen nicht in der
            Auswahl für Touren und werden nicht reserviert. Im Shop und in SER ändert sich nichts. Gedacht für einen Neustart,
            zum Beispiel zum Geschäftsjahr. Leer = alle Bestellungen, auch alte, die im Shop schon erledigt sind.
          </p>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 15 }}>
            {gespeichert
              ? <><Tag tone="ok">gesetzt</Tag><span style={{ color: 'var(--text2)' }}>Bestellungen ab {anzeige(gespeichert)}</span></>
              : <><Tag tone="warn">kein Stichtag</Tag><span style={{ color: 'var(--text2)' }}>Auch alte, im Shop schon erledigte Bestellungen sind wählbar.</span></>}
            {ok && <Tag tone="ok">gespeichert</Tag>}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <input className="form-input" type="datetime-local" value={wert} onChange={(e) => { setWert(e.target.value); setOk(false); }} style={{ width: 240 }} />
            <button className="btn btn-primary" onClick={() => speichern(wert)} disabled={wert === (gespeichert || '')}>Speichern</button>
            {gespeichert && <button className="btn btn-secondary" onClick={() => speichern('')}>Stichtag entfernen</button>}
          </div>
        </div>
      </Panel>
    </div>
  );
}
