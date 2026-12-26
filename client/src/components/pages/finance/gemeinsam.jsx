// Gemeinsame Teile der Gashandel-Seiten Kunden, Bestellungen, Lieferrhythmus und Info-Mail (#609).
// Klassen und Farben stehen in styles/global.css.
import { useState, useRef } from 'react';

export const datumDe = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '—');
export const euro = (n) => `${Number(n).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
/** Meldungstexte beginnen mit ✓ oder ✗ → Baustein Meldung */
export const alsMeldung = (t) => (t ? { ok: t.startsWith('✓'), text: t } : null);

export const ZWEI = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px 16px' };
export const ANGABEN = { ...ZWEI, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }; // am Handy zwei Spalten
export const KASTEN = { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' };
export const H3 = { fontFamily: 'var(--font-head)', fontSize: 18, fontWeight: 700, color: 'var(--text1)', margin: '0 0 8px' };
export const CB = { width: 18, height: 18, accentColor: 'var(--r)', cursor: 'pointer', display: 'block' };
export const WARNUNG = { background: 'var(--warn-bg)', color: 'var(--warn-fg)' };

/**
 * Rückfrage vor „Schon ausgeliefert“ (#725): Der Vermerk bucht nichts, für die Abholung am Lager gibt es „Abgeholt“. Ein Beleg vom
 * Lager-Tablet kennt die Bestellung nicht: Dort wäre „Abgeholt“ ein zweiter Beleg, der Vermerk ist richtig.
 */
export const frageSchonAusgeliefert = (anzahl = 1) => window.confirm(
  `${anzahl === 1 ? 'Bestellung' : `${anzahl} Bestellungen`} als schon ausgeliefert vermerken?\n\nDas ist für Bestellungen, die mit SER gefahren wurden oder zu denen es schon einen Beleg vom Lager-Tablet gibt. `
  + 'Es wird nichts vom Lager abgebucht und nichts an Lexware übergeben.\n\nHat der Kunde selbst abgeholt und es gibt noch keinen Beleg, bitte abbrechen und „Abgeholt“ nehmen.');

/** Dialog. Schließt absichtlich nur über ✕ (nicht über Esc oder Klick daneben), damit keine Eingaben verloren gehen. */
export function Modal({ title, children, onClose, breite = 620, ebene = 200 }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title}
      style={{ position: 'fixed', inset: 0, zIndex: ebene, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 12px', overflowY: 'auto', cursor: 'default' }}>
      <div className="ui-panel" style={{ width: '100%', maxWidth: breite, boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>
        <div className="ui-panel-head" style={{ flexWrap: 'nowrap' }}>
          <h2 className="ui-panel-title" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{title}</h2>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Schließen">✕</button>
        </div>
        <div className="ui-panel-body ui-form">{children}</div>
      </div>
    </div>
  );
}

export function Angabe({ label, children }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="form-label" style={{ margin: 0 }}>{label}</div>
      <div style={{ fontSize: 15, color: 'var(--text1)', overflowWrap: 'anywhere' }}>{children || '—'}</div>
    </div>
  );
}

/** Kunde suchen und auswählen (neue Bestellung, Lieferrhythmus) */
export function KundenSuche({ titel, onSelect, onClose }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);

  const search = (val) => {
    setQ(val);
    clearTimeout(timer.current);
    if (val.length < 2) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      const r = await fetch('/api/finance/customers?q=' + encodeURIComponent(val));
      const d = await r.json();
      setResults(d.customers || []);
      setBusy(false);
    }, 300);
  };

  return (
    <Modal title={titel} onClose={onClose}>
      <input className="form-input" type="search" autoFocus aria-label="Kunden suchen" value={q} onChange={e => search(e.target.value)}
        placeholder="Name, Firma, Kundennummer, PLZ…"/>
      {busy && <span className="ui-table-sub" role="status">Suche…</span>}
      {results.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          {results.map(c => (
            <button key={c.id} type="button" className="btn btn-secondary" onClick={() => onSelect(c)}
              style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 0, textAlign: 'left', whiteSpace: 'normal' }}>
              <span style={{ fontSize: 15 }}>{c.company_name || c.name}</span>
              <span className="ui-table-sub" style={{ fontWeight: 400 }}>{c.lexware_customer_number || c.customer_number} · {c.billing_zip} {c.billing_city}</span>
            </button>
          ))}
        </div>
      )}
      {!busy && q.length >= 2 && results.length === 0 && <span className="ui-table-sub">Keine Treffer.</span>}
    </Modal>
  );
}
