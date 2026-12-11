import { useState, useEffect, useCallback } from 'react';
import { Tag } from '../../../ui';
import { wawi, euro } from '../../wawi/wawiApi';

const BASEN = { stueck: 'je Stück', kg: 'je kg', l: 'je Liter', m: 'je Meter' };
const datum = (iso) => (iso ? iso.split('-').reverse().join('.') : '–');
const heute = () => new Date().toISOString().slice(0, 10);

/**
 * #682 PR 8: eigener Einkaufspreis des Artikels mit „gültig ab“ (nur artikel.einkauf).
 * Geht im Einstand der Warenwirtschaft vor der Preisgruppe. Jede Änderung ist ein neuer Stand, nichts wird überschrieben.
 */
export default function EigenerEkPreis({ artikel }) {
  const [daten, setDaten] = useState(null);
  const [form, setForm] = useState({ preis: '', basis: 'stueck', gueltig_ab: heute(), lieferant: '', notiz: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const nr = encodeURIComponent(artikel.artikel_nr);

  const laden = useCallback(() => {
    wawi(`/artikel/${nr}/ek-preise`).then(setDaten).catch((e) => setMsg({ fehler: e.message }));
  }, [nr]);
  useEffect(() => { laden(); }, [laden]);

  const speichern = async () => {
    setBusy(true); setMsg(null);
    try {
      await wawi(`/artikel/${nr}/ek-preise`, 'POST', form);
      setMsg({ ok: 'Einkaufspreis gespeichert.' });
      setForm((f) => ({ ...f, preis: '', notiz: '' }));
      laden();
    } catch (e) { setMsg({ fehler: e.message }); } finally { setBusy(false); }
  };

  if (!artikel.im_stamm) return null;
  return (
    <div style={{ marginTop: 26 }}>
      <h3 className="ui-panel-title" style={{ margin: '0 0 6px' }}>Eigener Einkaufspreis</h3>
      <p className="ui-table-sub" style={{ margin: '0 0 12px' }}>
        Für Artikel ohne Preisgruppe (Zubehör, Ersatzteile, technische Gase) oder mit abweichendem Preis. Die Warenwirtschaft rechnet den Einstand
        bei Abgängen zuerst mit diesem Preis, sonst mit der Preisgruppe. Ein neuer Preis ist ein neuer Stand; ältere bleiben sichtbar.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12, alignItems: 'end' }}>
        <label style={lab}>Preis netto €
          <input className="form-input" inputMode="decimal" value={form.preis} onChange={(e) => setForm((f) => ({ ...f, preis: e.target.value }))} placeholder="12,50" />
        </label>
        <label style={lab}>Basis
          <select className="form-input" value={form.basis} onChange={(e) => setForm((f) => ({ ...f, basis: e.target.value }))}>
            {Object.entries(BASEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label style={lab}>Gültig ab
          <input type="date" className="form-input" value={form.gueltig_ab} onChange={(e) => setForm((f) => ({ ...f, gueltig_ab: e.target.value }))} />
        </label>
        <label style={lab}>Lieferant
          <input className="form-input" maxLength={120} value={form.lieferant} onChange={(e) => setForm((f) => ({ ...f, lieferant: e.target.value }))} />
        </label>
        <label style={lab}>Notiz
          <input className="form-input" maxLength={200} value={form.notiz} onChange={(e) => setForm((f) => ({ ...f, notiz: e.target.value }))} />
        </label>
        <button className="btn btn-primary" onClick={speichern} disabled={busy || !form.preis || !form.gueltig_ab}>Speichern</button>
      </div>
      {msg?.fehler && <div className="alert alert-error" style={{ marginTop: 10 }}>{msg.fehler}</div>}
      {msg?.ok && <div className="alert alert-success" style={{ marginTop: 10 }}>{msg.ok}</div>}
      {daten?.jeGebindeCent != null && <p className="ui-table-sub" style={{ margin: '10px 0 0' }}>Heute je Gebinde: <b>{euro(daten.jeGebindeCent)}</b></p>}
      <div style={{ overflowX: 'auto', marginTop: 12 }}>
        <table className="ui-table">
          <thead><tr><th>Gültig ab</th><th className="r">Preis netto</th><th>Basis</th><th>Lieferant</th><th>Notiz</th><th>Erfasst</th></tr></thead>
          <tbody>
            {daten?.preise.map((p) => (
              <tr key={p.id} style={p.id === daten.aktuellId ? { fontWeight: 700 } : undefined}>
                <td>{datum(p.gueltig_ab)}{p.id === daten.aktuellId && <> <Tag tone="ok">aktuell</Tag></>}</td>
                <td className="r">{euro(p.preis_cent)}</td>
                <td>{BASEN[p.basis]}</td>
                <td>{p.lieferant || ''}</td>
                <td>{p.notiz || ''}</td>
                <td className="ui-table-sub">{p.erfasst_von}, {new Date(p.erfasst_am).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</td>
              </tr>
            ))}
            {daten && !daten.preise.length && <tr><td colSpan={6} style={{ color: 'var(--text3)', textAlign: 'center', padding: 20 }}>Noch kein eigener Preis.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'var(--text2)' };
