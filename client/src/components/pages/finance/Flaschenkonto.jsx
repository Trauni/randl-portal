import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { wawi, useWawiStatus, zahl, mitVorzeichen, datum } from '../wawi/wawiApi';

const heute = () => new Date().toISOString().slice(0, 10);

/**
 * #682 PR 8 / #517: Flaschenkonto eines Kunden. Pfandflaschen beim Kunden = Anfangsstand (von Hand, mit Stichtag)
 * plus die Buchungen am Zähler „Beim Kunden“ ab diesem Tag (gebucht wird ab buchen_ab aus den Lieferscheinen).
 * kundenNr: Lexware-Kundennummer zuerst.
 */
export default function Flaschenkonto({ kundenNr }) {
  const { hasArea } = useAuth();
  const darfLesen = hasArea('gashandel') || hasArea('lager.buchen');
  const darfSetzen = hasArea('lager.buchen');
  const status = useWawiStatus(darfLesen);
  const nummern = (kundenNr || []).filter(Boolean);
  const schluessel = nummern.join('|');
  const [konto, setKonto] = useState(null);
  const [fehler, setFehler] = useState('');
  const [form, setForm] = useState(null);
  const [pfand, setPfand] = useState([]);
  const [busy, setBusy] = useState(false);

  const laden = useCallback(() => {
    if (!schluessel) return;
    wawi(`/flaschenkonto?${schluessel.split('|').map((n) => `kunde=${encodeURIComponent(n)}`).join('&')}`).then(setKonto).catch((e) => setFehler(e.message));
  }, [schluessel]);
  // #685: nur mit eigenem Schalter „Flaschenkonto“ in den Einstellungen der Warenwirtschaft
  const an = !!(status?.aktiv && status?.flaschenkonto);
  useEffect(() => { if (an) laden(); }, [an, laden]);

  const oeffneFormular = (artikelNr = '') => {
    setForm({ artikel_nr: artikelNr, menge: '', stand_am: heute(), notiz: '' });
    if (!pfand.length) wawi('/flaschenkonto/pfandartikel').then((d) => setPfand(d.artikel)).catch(() => {});
  };
  const speichern = async () => {
    setBusy(true); setFehler('');
    try {
      await wawi('/flaschenkonto/anfang', 'POST', { ...form, kunde_nr: nummern[0] });
      setForm(null); laden();
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };

  if (!darfLesen || !an || !nummern.length) return null;
  return (
    <div style={{ marginTop: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.75rem', marginBottom: '.4rem' }}>
        <div style={{ fontSize: '.68rem', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Flaschenkonto (Pfandflaschen beim Kunden)</div>
        {darfSetzen && !form && <button className="btn btn-secondary btn-sm" onClick={() => oeffneFormular()}>Anfangsstand setzen</button>}
      </div>
      {fehler && <div className="alert alert-error" style={{ marginBottom: '.5rem' }}>✗ {fehler}</div>}
      {form && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: '.5rem', alignItems: 'end', background: 'var(--bg2)', padding: '.6rem', borderRadius: 8, marginBottom: '.5rem' }}>
          <label style={lab}>Pfandartikel
            <select className="form-input" value={form.artikel_nr} onChange={(e) => setForm((f) => ({ ...f, artikel_nr: e.target.value }))}>
              <option value="">wählen …</option>
              {pfand.map((p) => <option key={p.artikel_nr} value={p.artikel_nr}>{p.artikel_nr} {p.bezeichnung}</option>)}
            </select>
          </label>
          <label style={lab}>Flaschen beim Kunden
            <input className="form-input" inputMode="decimal" value={form.menge} onChange={(e) => setForm((f) => ({ ...f, menge: e.target.value }))} />
          </label>
          <label style={lab}>Stand am
            <input type="date" className="form-input" value={form.stand_am} onChange={(e) => setForm((f) => ({ ...f, stand_am: e.target.value }))} />
          </label>
          <label style={lab}>Notiz
            <input className="form-input" maxLength={200} value={form.notiz} onChange={(e) => setForm((f) => ({ ...f, notiz: e.target.value }))} placeholder="z. B. aus SER-Flaschenkonto" />
          </label>
          <span style={{ display: 'flex', gap: '.4rem' }}>
            <button className="btn btn-primary btn-sm" disabled={busy || !form.artikel_nr || form.menge === '' || !form.stand_am} onClick={speichern}>Speichern</button>
            <button className="btn btn-secondary btn-sm" onClick={() => setForm(null)}>Abbrechen</button>
          </span>
        </div>
      )}
      {!konto && !fehler && <div style={{ color: 'var(--text3)', fontSize: '.8rem' }}>Lade …</div>}
      {konto && (
        <div style={{ background: 'var(--bg2)', borderRadius: 8, overflow: 'hidden' }}>
          <table className="ui-table">
            <thead><tr><th>Pfandartikel</th><th className="r">Anfang</th><th className="r">seit dann</th><th className="r">beim Kunden</th><th>Letzte Buchung</th>{darfSetzen && <th />}</tr></thead>
            <tbody>
              {konto.zeilen.map((z) => (
                <tr key={z.artikel_id}>
                  <td><b>{z.artikel_nr}</b> <span className="ui-table-sub">{z.bezeichnung}</span></td>
                  <td className="r" title={z.anfangNotiz || undefined}>{z.anfang == null ? '–' : <>{zahl(z.anfang)}<div className="ui-table-sub">am {datum(z.anfangAm)}{z.anfangVon ? `, ${z.anfangVon}` : ''}</div></>}</td>
                  <td className="r">{mitVorzeichen(z.veraenderung)}</td>
                  <td className="r" style={{ fontWeight: 700 }}>{zahl(z.saldo)}{z.anfang == null && <div className="ui-table-sub" style={{ fontWeight: 400 }}>ohne Anfangsstand</div>}</td>
                  <td className="ui-table-sub">{datum(z.letzte)}</td>
                  {darfSetzen && <td><button className="btn btn-secondary btn-sm" onClick={() => oeffneFormular(z.artikel_nr)}>Anfang ändern</button></td>}
                </tr>
              ))}
              {!konto.zeilen.length && <tr><td colSpan={darfSetzen ? 6 : 5} style={{ color: 'var(--text3)', textAlign: 'center', padding: 14 }}>Noch keine Pfandflaschen gebucht und kein Anfangsstand.</td></tr>}
            </tbody>
          </table>
          <div className="ui-table-sub" style={{ padding: '.45rem .75rem' }}>
            Kundennummer {konto.kundeNr}. „Seit dann“ zählt die Lieferscheine ab dem Anfangsstand{konto.buchenAb ? `, gebucht wird ab ${datum(konto.buchenAb)}` : ''}.
            {!konto.zaehlerAktiv && ' Der Zähler „Beim Kunden“ ist ausgeschaltet: es kommen keine neuen Buchungen dazu.'}
          </div>
        </div>
      )}
    </div>
  );
}

const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text2)' };
