import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Panel, SelectionBar } from '../../ui';
import { VORSCHLAG_FILTER, filtereVorschlag } from '../../../utils/wawiFilter';
import { wawi, useWawiStatus, useLieferanten, zahl, datum } from './wawiApi';

// Warenwirtschaft (#682): Bestellvorschlag je Lieferant. Bestand aller eigenen Lager zusammen, Vorschlag = auffüllen bis Mindest,
// Menge je Zeile änderbar (z. B. eine ganze Palette). Das Portal verschickt nichts: Text kopieren oder drucken.

const text = (lieferant, zeilen, mengen) => {
  const pos = zeilen.filter((z) => Number(mengen[z.artikelId]) > 0).map((z) => `${mengen[z.artikelId]} × ${z.bezeichnung} (${z.artikelNr})`);
  return [`Bestellung bei ${lieferant.name}, ${datum(new Date())}`, '', ...(pos.length ? pos : ['(nichts)'])].join('\n');
};

export default function Bestellvorschlag() {
  const status = useWawiStatus();
  const lieferanten = useLieferanten(!!status?.aktiv);
  const [params, setParams] = useSearchParams();
  const lieferantId = params.get('lieferant') || '';
  const [daten, setDaten] = useState(null);
  const [mengen, setMengen] = useState({});
  const [filter, setFilter] = useState('fehlt');
  const [suche, setSuche] = useState('');
  const [auswahl, setAuswahl] = useState(new Set()); // Artikel-IDs, bleibt beim Filtern und Suchen erhalten
  const [pdfLaeuft, setPdfLaeuft] = useState(false);
  const [fehler, setFehler] = useState('');
  const [kopiert, setKopiert] = useState(false);

  useEffect(() => {
    setDaten(null); setFehler(''); setKopiert(false); setAuswahl(new Set());
    if (!status?.aktiv || !lieferantId) return;
    wawi(`/bestellvorschlag?lieferant=${encodeURIComponent(lieferantId)}`)
      .then((d) => { setDaten(d); setMengen(Object.fromEntries(d.zeilen.map((z) => [z.artikelId, z.vorschlag ? String(z.vorschlag) : '']))); })
      .catch((e) => setFehler(e.message));
  }, [status?.aktiv, lieferantId]);

  const mitArtikeln = useMemo(() => lieferanten.filter((l) => l.aktiv && l.artikel > 0), [lieferanten]);
  const sichtbar = daten ? filtereVorschlag(daten.zeilen, { filter, suche, mengen }) : [];
  // Text und Druck: nur Zeilen mit Menge; sind Artikel angehakt, nur diese
  const bestellung = daten ? daten.zeilen.filter((z) => Number(mengen[z.artikelId]) > 0 && (!auswahl.size || auswahl.has(z.artikelId))) : [];
  const summe = bestellung.length;
  const alleGewaehlt = sichtbar.length > 0 && sichtbar.every((z) => auswahl.has(z.artikelId));
  const waehle = (ids, an) => { setKopiert(false); setAuswahl((alt) => { const neu = new Set(alt); ids.forEach((id) => (an ? neu.add(id) : neu.delete(id))); return neu; }); };

  if (status && !status.aktiv) return <div className="alert alert-info">Die Warenwirtschaft ist ausgeschaltet.</div>;
  if (status && !status.rechte?.buchen) return <div className="alert alert-info">Für den Bestellvorschlag fehlt das Recht „Lager buchen“.</div>;

  // Eigenes Fenster nur mit der Bestellung (ohne Menü), dann Druckdialog
  const drucken = () => {
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const pos = bestellung;
    const w = window.open('', '_blank');
    if (!w) { setFehler('Das Druckfenster wurde blockiert'); return; }
    w.document.write(`<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Bestellung ${esc(daten.lieferant.name)}</title>
      <style>body{font:14px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:6px;text-align:left}.r{text-align:right}</style></head>
      <body><h2>Bestellung bei ${esc(daten.lieferant.name)}${daten.lieferant.nummer ? ` (${esc(daten.lieferant.nummer)})` : ''}</h2><p>${esc(datum(new Date()))}</p>
      <table><thead><tr><th>Artikel</th><th>Bezeichnung</th><th class="r">Menge</th></tr></thead><tbody>
      ${pos.map((z) => `<tr><td>${esc(z.artikelNr)}</td><td>${esc(z.bezeichnung)}</td><td class="r">${esc(mengen[z.artikelId])}</td></tr>`).join('') || '<tr><td colspan="3">(nichts)</td></tr>'}
      </tbody></table></body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };

  const kopieren = async () => {
    try { await navigator.clipboard.writeText(text(daten.lieferant, bestellung, mengen)); setKopiert(true); } catch { setFehler('Kopieren ging nicht, bitte „Bestellung drucken“ nehmen'); }
  };

  const pdf = async (liste, beschreibung) => {
    setPdfLaeuft(true); setFehler('');
    try {
      const { ladePdf } = await import('../../../utils/tabellePdf');
      const jetzt = new Date();
      await ladePdf(`Bestellvorschlag ${daten.lieferant.name} ${jetzt.toLocaleDateString('sv-SE')}`, {
        titel: `Bestellvorschlag ${daten.lieferant.name}`,
        info: [`Stand ${jetzt.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} Uhr · Bestand aller eigenen Lager zusammen`, `${beschreibung} · ${liste.length} Artikel`,
          ...(daten.ungezaehlt?.length ? [`Noch nicht gezählt, zählt nicht mit: ${daten.ungezaehlt.join(', ')}`] : [])],
        spalten: [{ titel: 'Nr.', breite: 70, fett: true }, { titel: 'Artikel' }, ...['Verfügbar', 'Mindest', 'Fehlt', 'Bestellen'].map((titel) => ({ titel, breite: 60, rechts: true, fett: titel === 'Bestellen' }))],
        zeilen: liste.map((z) => [z.artikelNr, z.bezeichnung, zahl(z.verfuegbar), z.mindest == null ? '–' : zahl(z.mindest), z.fehlt > 0 ? zahl(z.fehlt) : '–', Number(mengen[z.artikelId]) > 0 ? zahl(mengen[z.artikelId]) : '–']),
      });
    } catch (e) { setFehler(`PDF ging nicht: ${e.message}`); } finally { setPdfLaeuft(false); }
  };
  const pdfListe = () => pdf(sichtbar, `${VORSCHLAG_FILTER.find((f) => f.id === filter).label}${suche.trim() ? `, Suche „${suche.trim()}“` : ''}`);
  const pdfAuswahl = () => pdf(daten.zeilen.filter((z) => auswahl.has(z.artikelId)), 'Eigene Auswahl');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Bestellvorschlag</h1>
        <div className="page-subtitle">
          <Link to="/wawi">Übersicht</Link> · Was fehlt beim Lieferanten: Bestand aller eigenen Lager zusammen gegen den Mindestbestand, aufgefüllt bis Mindest. Menge je Zeile änderbar. Es wird nichts verschickt.
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <select className="form-select" style={{ width: 'auto', minWidth: 260 }} aria-label="Lieferant" value={lieferantId}
          onChange={(e) => setParams(e.target.value ? { lieferant: e.target.value } : {})}>
          <option value="">– Lieferant wählen –</option>
          {mitArtikeln.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.artikel} Artikel)</option>)}
        </select>
        {mitArtikeln.length === 0 && lieferanten.length > 0 && <span className="ui-table-sub">Noch keinem Lieferanten Artikel zugeordnet: in der Artikelliste „Felder bearbeiten“ → Lieferant.</span>}
        {lieferanten.length === 0 && status?.rechte?.einstellungen && <span className="ui-table-sub">Noch keine Lieferanten: <Link to="/wawi/einstellungen?tab=lieferanten">Einstellungen → Lieferanten</Link> → „Aus Lexware abgleichen“.</span>}
        {daten && (
          <>
            <select className="form-select" style={{ width: 'auto' }} aria-label="Welche Artikel" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {VORSCHLAG_FILTER.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
            <input className="form-input" style={{ maxWidth: 220 }} placeholder="Artikel suchen" aria-label="Artikel suchen" value={suche} onChange={(e) => setSuche(e.target.value)} />
            <button type="button" className="btn btn-primary btn-sm" disabled={!summe} onClick={kopieren}>Bestellung kopieren ({summe})</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!summe} onClick={drucken}>Bestellung drucken ({summe})</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!sichtbar.length || pdfLaeuft} onClick={pdfListe}>{pdfLaeuft ? 'PDF …' : 'Liste als PDF'}</button>
            {kopiert && <span style={{ color: 'var(--ok-fg)' }}>✓ kopiert</span>}
          </>
        )}
      </div>

      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {daten?.ungezaehlt?.length > 0 && <div className="alert alert-info">Noch nicht gezählt, ihr Bestand zählt nicht mit: {daten.ungezaehlt.join(', ')}.</div>}

      {daten && (
        <Panel title={`${daten.lieferant.name}${daten.lieferant.nummer ? ` (${daten.lieferant.nummer})` : ''} · ${datum(new Date())}`}>
          <SelectionBar count={auswahl.size} onClear={() => { setKopiert(false); setAuswahl(new Set()); }}>
            <button type="button" className="btn" disabled={pdfLaeuft} onClick={pdfAuswahl}>Auswahl als PDF</button>
          </SelectionBar>
          <table className="ui-table">
            <thead><tr><th style={{ width: 40 }}><input type="checkbox" style={{ width: 18, height: 18, accentColor: 'var(--r)', cursor: 'pointer', display: 'block' }} aria-label="Alle angezeigten Artikel auswählen" checked={alleGewaehlt} onChange={(e) => waehle(sichtbar.map((z) => z.artikelId), e.target.checked)} /></th><th>Artikel</th><th style={{ textAlign: 'right' }}>Verfügbar</th><th style={{ textAlign: 'right' }}>Mindest</th><th style={{ textAlign: 'right' }}>Fehlt</th><th style={{ textAlign: 'right' }}>Bestellen</th></tr></thead>
            <tbody>
              {!sichtbar.length ? <tr><td colSpan={6} className="ui-table-sub">{suche.trim() || filter !== 'fehlt' ? 'Kein Artikel passt zu Suche und Filter.' : 'Es fehlt nichts. Mit dem Filter „Alle Artikel“ lässt sich trotzdem etwas dazunehmen.'}</td></tr>
                : sichtbar.map((z) => (
                  <tr key={z.artikelId} className={auswahl.has(z.artikelId) ? 'is-selected' : undefined}>
                    <td><input type="checkbox" style={{ width: 18, height: 18, accentColor: 'var(--r)', cursor: 'pointer', display: 'block' }} aria-label={`${z.artikelNr} auswählen`} checked={auswahl.has(z.artikelId)} onChange={(e) => waehle([z.artikelId], e.target.checked)} /></td>
                    <td><Link to={`/gashandel/artikel/${encodeURIComponent(z.artikelNr)}`} style={{ fontWeight: 700 }}>{z.artikelNr}</Link><div className="ui-table-sub">{z.bezeichnung}</div></td>
                    <td style={{ textAlign: 'right' }}>{zahl(z.verfuegbar)}</td>
                    <td style={{ textAlign: 'right' }}>{z.mindest == null ? <span className="ui-table-sub">–</span> : zahl(z.mindest)}</td>
                    <td style={{ textAlign: 'right', color: z.fehlt > 0 ? 'var(--err-fg)' : undefined }}>{z.fehlt > 0 ? zahl(z.fehlt) : '–'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <input className="form-input" style={{ width: 80, textAlign: 'right' }} inputMode="numeric" aria-label={`Menge ${z.artikelNr}`}
                        value={mengen[z.artikelId] ?? ''} onChange={(e) => { setKopiert(false); setMengen((m) => ({ ...m, [z.artikelId]: e.target.value.replace(/[^\d]/g, '') })); }} />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}
