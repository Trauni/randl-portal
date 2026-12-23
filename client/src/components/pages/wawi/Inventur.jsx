import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Panel, Tag, GasCylinder } from '../../ui';
import { wawi, useWawiStatus, zahl, mitVorzeichen, datum, datumZeit, ZUSTAND, ORT_MIT_BESTAND } from './wawiApi';

// Warenwirtschaft (#682, PR 7): Inventur für jeden Lagerort. Zählen mit Vorlage (Artikel mit Bestand oder Schwelle),
// „nachliefern“ (Mindest minus gezählt), Verlauf mit Detail und Liste zum Bestellen (Markdown).

const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, color: 'var(--text2)' };
const heute = () => new Date().toLocaleDateString('sv-SE');
const zahlOderNull = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));
const basis = (typ) => (typ === 'F' ? 'voll' : typ === 'P' ? 'leer' : 'stueck');
const nachliefern = (mindest, gezaehlt, reserviert) => (mindest == null || gezaehlt == null ? null : Math.max(0, mindest - (gezaehlt - (reserviert || 0))));

function Zaehlen({ ort, onGebucht }) {
  const [vorlage, setVorlage] = useState(null);
  const [werte, setWerte] = useState({});
  const [extra, setExtra] = useState([]);
  const [mitDefekt, setMitDefekt] = useState(new Set()); // Artikel, bei denen „defekt“ dazugeholt wurde (#734)
  const [neuNr, setNeuNr] = useState('');
  const [artikel, setArtikel] = useState([]);
  const [kopf, setKopf] = useState({ gezaehltVon: '', datum: heute(), notiz: '' });
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState('');
  const [meldung, setMeldung] = useState('');
  const mitReserviert = ort.art === 'aussenlager';

  const laden = useCallback(() => {
    setVorlage(null); setWerte({}); setExtra([]); setMitDefekt(new Set());
    wawi(`/inventur/vorlage?ort=${ort.id}`).then((d) => {
      setVorlage(d.zeilen);
      // „davon reserviert“ der letzten Zählung vorbelegen
      setWerte(Object.fromEntries(d.zeilen.filter((z) => z.reserviert != null).map((z) => [z.artikel_nr, { reserviert: String(z.reserviert) }])));
    }).catch((e) => setFehler(e.message));
  }, [ort.id]);
  useEffect(() => { laden(); }, [laden]);
  useEffect(() => { wawi('/artikel').then((d) => setArtikel(d.artikel)).catch(() => {}); }, []);

  const zeilen = useMemo(() => [...(vorlage || []), ...extra].map((z) => (mitDefekt.has(z.artikel_nr) && !z.zustaende.includes('defekt') ? { ...z, zustaende: [...z.zustaende, 'defekt'] } : z)), [vorlage, extra, mitDefekt]);
  const setW = (nr, f, v) => setWerte((w) => ({ ...w, [nr]: { ...w[nr], [f]: v } }));
  const gezaehlt = zeilen.filter((z) => z.zustaende.some((s) => (werte[z.artikel_nr]?.[s] ?? '') !== ''));
  const summeNach = gezaehlt.reduce((s, z) => s + (nachliefern(z.mindest, zahlOderNull(werte[z.artikel_nr]?.[basis(z.typ)]), zahlOderNull(werte[z.artikel_nr]?.reserviert)) || 0), 0);

  const hinzufuegen = () => {
    const a = artikel.find((x) => x.artikel_nr === neuNr.trim());
    if (!a) { setFehler(`Artikel ${neuNr} nicht gefunden oder ohne Bestand`); return; }
    if (zeilen.some((z) => z.artikel_nr === a.artikel_nr)) { setNeuNr(''); return; }
    setExtra((x) => [...x, { artikel_id: a.id, artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ, gasart: a.gasart, zustaende: a.zustaende, defektMoeglich: a.defektMoeglich, soll: { voll: 0, leer: 0, stueck: 0, defekt: 0 }, mindest: null, reserviert: null }]);
    setNeuNr(''); setFehler('');
  };

  const buchen = async () => {
    if (!gezaehlt.length && !window.confirm('Es ist kein Artikel gezählt. Den Ort trotzdem als gezählt markieren?')) return;
    setBusy(true); setFehler(''); setMeldung('');
    try {
      const positionen = gezaehlt.map((z) => {
        const w = werte[z.artikel_nr] || {};
        const p = { artikelNr: z.artikel_nr, grund: w.grund || '' };
        for (const s of z.zustaende) if ((w[s] ?? '') !== '') p[s] = w[s];
        if (mitReserviert && (w.reserviert ?? '') !== '') p.reserviert = w.reserviert;
        return p;
      });
      const d = await wawi('/buchungen', 'POST', { art: 'inventur', lagerOrtId: ort.id, datum: kopf.datum, gezaehltVon: kopf.gezaehltVon, notiz: kopf.notiz, gezaehlt: positionen });
      setMeldung(`Inventur gebucht: ${positionen.length} Artikel gezählt, ${d.zeilen.length} ${d.zeilen.length === 1 ? 'Differenz' : 'Differenzen'} gebucht.`);
      setKopf((k) => ({ ...k, notiz: '' }));
      laden(); onGebucht();
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };

  return (
    <Panel title={`${ort.name} zählen`}>
      <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
          <label style={lab}>Gezählt von<input className="form-input" value={kopf.gezaehltVon} onChange={(e) => setKopf((k) => ({ ...k, gezaehltVon: e.target.value }))} placeholder="leer = ich" /></label>
          <label style={lab}>Datum<input className="form-input" type="date" max={heute()} value={kopf.datum} onChange={(e) => setKopf((k) => ({ ...k, datum: e.target.value }))} /></label>
          <label style={{ ...lab, gridColumn: 'span 2' }}>Notiz<input className="form-input" maxLength={500} value={kopf.notiz} onChange={(e) => setKopf((k) => ({ ...k, notiz: e.target.value }))} /></label>
        </div>
        <span className="ui-table-sub">
          Gezählt wird nur, was eingetragen ist; eine Zeile ohne Zahl bleibt, wie sie ist. Gebucht wird die Differenz zum Soll.
          {mitReserviert && ' „Davon reserviert“: Flaschen, die schon vergeben sind; sie werden als Reservierung von Hand geführt, bis zur nächsten Zählung.'}
        </span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="ui-table">
          <thead>
            <tr>
              <th>Artikel</th><th>Zustand</th><th style={{ textAlign: 'right' }}>Soll</th><th>Gezählt</th>
              {mitReserviert && <th>davon reserviert</th>}
              <th style={{ textAlign: 'right' }}>Differenz</th><th style={{ textAlign: 'right' }}>Mindest</th><th style={{ textAlign: 'right' }}>Nachliefern</th><th>Grund</th>
            </tr>
          </thead>
          <tbody>
            {!vorlage && !fehler && <tr><td colSpan={9} style={{ color: 'var(--text3)', padding: 20 }}>Lade …</td></tr>}
            {zeilen.flatMap((z) => z.zustaende.map((s, i) => {
              const w = werte[z.artikel_nr] || {};
              const ist = zahlOderNull(w[s]);
              const diff = ist == null ? null : Math.round((ist - (z.soll[s] || 0)) * 100) / 100;
              const istBasis = s === basis(z.typ);
              const nach = istBasis ? nachliefern(z.mindest, ist, zahlOderNull(w.reserviert)) : null;
              return (
                <tr key={`${z.artikel_nr}|${s}`}>
                  {i === 0 && (
                    <td rowSpan={z.zustaende.length}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                        <GasCylinder gasart={z.gasart} typ={z.typ} />
                        <span><b>{z.artikel_nr}</b><div className="ui-table-sub">{z.bezeichnung}</div>
                          {z.defektMoeglich && !z.zustaende.includes('defekt') && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 4 }} onClick={() => setMitDefekt((m) => new Set(m).add(z.artikel_nr))}>+ Defekte zählen</button>}</span>
                      </span>
                    </td>
                  )}
                  <td className="ui-table-sub">{ZUSTAND[s]}</td>
                  <td style={{ textAlign: 'right' }}>{zahl(z.soll[s] || 0)}</td>
                  <td><input className="form-input" style={{ width: 90 }} inputMode="decimal" aria-label={`${z.artikel_nr} gezählt ${ZUSTAND[s]}`} value={w[s] ?? ''} onChange={(e) => setW(z.artikel_nr, s, e.target.value)} /></td>
                  {mitReserviert && <td>{istBasis && <input className="form-input" style={{ width: 80 }} inputMode="decimal" aria-label={`${z.artikel_nr} davon reserviert`} value={w.reserviert ?? ''} onChange={(e) => setW(z.artikel_nr, 'reserviert', e.target.value)} />}</td>}
                  <td style={{ textAlign: 'right', fontWeight: 600, color: diff ? (diff < 0 ? 'var(--err-fg)' : 'var(--ok-fg)') : undefined }}>{diff == null ? '' : diff ? mitVorzeichen(diff) : '±0'}</td>
                  <td style={{ textAlign: 'right' }} className="ui-table-sub">{istBasis && z.mindest != null ? zahl(z.mindest) : ''}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{nach == null ? '' : nach > 0 ? <Tag tone="warn">{zahl(nach)}</Tag> : '0'}</td>
                  <td>{i === 0 && <input className="form-input" style={{ minWidth: 140 }} maxLength={200} aria-label={`${z.artikel_nr} Grund`} value={w.grund ?? ''} onChange={(e) => setW(z.artikel_nr, 'grund', e.target.value)} placeholder="bei Differenz" />}</td>
                </tr>
              );
            }))}
            {vorlage && !zeilen.length && <tr><td colSpan={9} style={{ color: 'var(--text3)', padding: 20 }}>An diesem Ort ist noch nichts gebucht und keine Schwelle gesetzt. Gezählte Artikel unten hinzufügen.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="ui-panel-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <datalist id="wawi-inventur-artikel">{artikel.map((a) => <option key={a.artikel_nr} value={a.artikel_nr}>{a.bezeichnung}</option>)}</datalist>
        <input className="form-input" style={{ width: 200 }} list="wawi-inventur-artikel" placeholder="weiterer Artikel" value={neuNr} onChange={(e) => setNeuNr(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') hinzufuegen(); }} />
        <button type="button" className="btn btn-secondary btn-sm" disabled={!neuNr.trim()} onClick={hinzufuegen}>Hinzufügen</button>
        <span style={{ marginLeft: 'auto' }} className="ui-table-sub">{gezaehlt.length} gezählt{summeNach > 0 ? ` · nachliefern ${zahl(summeNach)}` : ''}</span>
        <button type="button" className="btn btn-primary" disabled={busy || !vorlage} onClick={buchen}>{busy ? 'Buche …' : 'Inventur buchen'}</button>
      </div>
      {(fehler || meldung) && (
        <div className="ui-panel-body">
          {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
          {meldung && <div style={{ color: 'var(--ok-fg)' }}>✓ {meldung}</div>}
        </div>
      )}
    </Panel>
  );
}

function Detail({ id }) {
  const [d, setD] = useState(null);
  const [fehler, setFehler] = useState('');
  useEffect(() => { wawi(`/inventuren/${id}`).then(setD).catch((e) => setFehler(e.message)); }, [id]);
  if (fehler) return <div className="alert alert-error">✗ {fehler}</div>;
  if (!d) return <div style={{ color: 'var(--text3)' }}>Lade …</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {d.kopf.notiz && <div className="ui-table-sub">Notiz: {d.kopf.notiz}</div>}
      <table className="ui-table">
        <thead><tr><th>Artikel</th><th>Zustand</th><th style={{ textAlign: 'right' }}>Soll</th><th style={{ textAlign: 'right' }}>Gezählt</th><th style={{ textAlign: 'right' }}>Differenz</th><th style={{ textAlign: 'right' }}>Reserviert</th><th style={{ textAlign: 'right' }}>Mindest</th><th style={{ textAlign: 'right' }}>Nachliefern</th><th>Grund</th></tr></thead>
        <tbody>
          {d.zeilen.map((z) => (
            <tr key={`${z.artikel_nr}|${z.zustand}`}>
              <td><b>{z.artikel_nr}</b><div className="ui-table-sub">{z.bezeichnung}</div></td>
              <td className="ui-table-sub">{ZUSTAND[z.zustand]}</td>
              <td style={{ textAlign: 'right' }}>{zahl(z.soll)}</td>
              <td style={{ textAlign: 'right' }}>{zahl(z.gezaehlt)}</td>
              <td style={{ textAlign: 'right', color: z.differenz ? (z.differenz < 0 ? 'var(--err-fg)' : 'var(--ok-fg)') : undefined }}>{z.differenz ? mitVorzeichen(z.differenz) : '±0'}</td>
              <td style={{ textAlign: 'right' }} className="ui-table-sub">{z.reserviert == null ? '' : zahl(z.reserviert)}</td>
              <td style={{ textAlign: 'right' }} className="ui-table-sub">{z.mindest == null ? '' : zahl(z.mindest)}</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>{z.nachliefern == null ? '' : zahl(z.nachliefern)}</td>
              <td className="ui-table-sub">{z.grund || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Inventur() {
  const status = useWawiStatus();
  const [params, setParams] = useSearchParams();
  const [orte, setOrte] = useState(null);
  const [verlauf, setVerlauf] = useState(null);
  const [offen, setOffen] = useState(null);
  const [fehler, setFehler] = useState('');

  useEffect(() => {
    if (!status?.aktiv) return;
    wawi('/orte').then((d) => setOrte(d.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art)))).catch((e) => setFehler(e.message));
  }, [status?.aktiv]);
  const ortId = Number(params.get('ort')) || orte?.[0]?.id || null;
  const ort = orte?.find((o) => o.id === ortId) || null;
  const ladeVerlauf = useCallback(() => {
    if (!ortId) return;
    wawi(`/inventuren?ort=${ortId}`).then((d) => setVerlauf(d.inventuren)).catch((e) => setFehler(e.message));
  }, [ortId]);
  useEffect(() => { setVerlauf(null); setOffen(null); ladeVerlauf(); }, [ladeVerlauf]);

  if (status && !status.aktiv) return <div className="alert alert-info">Die Warenwirtschaft ist ausgeschaltet.</div>;
  const kannZaehlen = !!status?.rechte?.inventur;

  return (
    <div style={{ maxWidth: 1300, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Inventur</h1>
        <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Zählen je Lagerort. Gebucht wird nur die Differenz; jede Zählung steht im Verlauf.</p>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {orte && (
        <div className="ui-chips" role="group" aria-label="Lagerort">
          {orte.map((o) => (
            <button key={o.id} type="button" className="ui-chip" aria-pressed={o.id === ortId} onClick={() => setParams({ ort: String(o.id) })}>
              {o.name}<span>{o.gezaehlt_am ? datum(o.gezaehlt_am) : 'nicht gezählt'}</span>
            </button>
          ))}
        </div>
      )}
      {ort && kannZaehlen && <Zaehlen key={ort.id} ort={ort} onGebucht={() => { ladeVerlauf(); wawi('/orte').then((d) => setOrte(d.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art)))).catch(() => {}); }} />}
      {ort && !kannZaehlen && <div className="alert alert-info">Zählen dürfen Backoffice und Gashandel. Den Verlauf kann jeder lesen.</div>}

      {ort && (
        <Panel title={`Verlauf ${ort.name}`}>
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead><tr><th>Wann</th><th>Gezählt von</th><th style={{ textAlign: 'right' }}>Positionen</th><th style={{ textAlign: 'right' }}>Differenzen</th><th style={{ textAlign: 'right' }}>Nachliefern</th><th /></tr></thead>
              <tbody>
                {!verlauf && <tr><td colSpan={6} style={{ color: 'var(--text3)', padding: 20 }}>Lade …</td></tr>}
                {(verlauf || []).flatMap((i) => [
                  <tr key={i.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{datumZeit(i.wirksam_am)}</td>
                    <td>{i.gezaehlt_von || i.von_name || '–'}{i.gezaehlt_von && i.von_name && i.gezaehlt_von !== i.von_name && <div className="ui-table-sub">gebucht von {i.von_name}</div>}</td>
                    <td style={{ textAlign: 'right' }}>{i.positionen}</td>
                    <td style={{ textAlign: 'right' }}>{i.differenzen ? <Tag tone="warn">{i.differenzen}</Tag> : '0'}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{zahl(i.nachliefern)}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOffen(offen === i.id ? null : i.id)}>{offen === i.id ? 'Zuklappen' : 'Detail'}</button>{' '}
                      <a className="btn btn-secondary btn-sm" href={`/api/wawi/inventuren/${i.id}.md`}>Liste (.md)</a>
                    </td>
                  </tr>,
                  offen === i.id && <tr key={`${i.id}-d`}><td colSpan={6}><Detail id={i.id} /></td></tr>,
                ].filter(Boolean))}
                {verlauf && !verlauf.length && <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text3)', padding: 24 }}>Noch keine Inventur an diesem Ort.</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
