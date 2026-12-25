import { useState, useEffect } from 'react';
import { Tag } from '../../ui';

// #516 Beleg der Fahrer-App als Popup, dazu eine kurze Belegliste für Kunden- und Bestellansicht.
// Gemeinsam genutzt von Belege, Kunden und Bestellungen. Recht fahrer.geraete: ohne Recht bleibt die Liste leer.

const api = async (url, method = 'GET', body) => {
  const r = await fetch(url, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Fehler'); e.status = r.status; throw e; }
  return d;
};

export const zeit = (iso, mitDatum = true) => (iso ? new Date(iso).toLocaleString('de-DE', { ...(mitDatum ? { day: '2-digit', month: '2-digit' } : {}), hour: '2-digit', minute: '2-digit' }) : '–');
const datum = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '–');
export const euro = (c) => (c == null ? '–' : `${(Number(c) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
export const zahl = (v) => (v == null ? '' : Number(v).toLocaleString('de-DE', { maximumFractionDigits: 2 }));

export const TYPEN = {
  'tour.gestartet': 'Tour gestartet', 'tour.beendet': 'Tour beendet', 'stopp.nicht_angetroffen': 'Nicht ausgeliefert', 'stopp.schon_erledigt': 'Schon erledigt (Beleg auf anderem Gerät)',
  'beleg.erstellt': 'Beleg erstellt', 'beleg.storniert': 'Barverkauf storniert', 'tour.zugeladen': 'Ware zugeladen', 'stopp.tausch': 'Defekt getauscht', 'tausch.storniert': 'Tausch storniert',
};
export const MARKIERUNG = {
  nach_buero_ende: 'nach Büro-Ende', nach_uebergabe: 'nach Übergabe', tour_storniert: 'Tour storniert',
  tour_unbekannt: 'Tour unbekannt', fremde_tour: 'fremde Tour', ohne_tour: 'ohne Tour',
};

// Am Lager-Tablet und am PC (#724) gehört ein Beleg nie zu einer Tour. BV von dort heißt Barverkauf, von der Tour Quittung (#558).
export const ohneTourNormal = (rolle) => rolle === 'lager' || rolle === 'buero';
export const belegName = (b) => (b.belegart !== 'BV' ? 'Lieferschein' : ohneTourNormal(b.geraetRolle) ? 'Barverkauf' : 'Quittung');

export function Markierung({ b }) {
  if (!b.markierung || (b.markierung === 'ohne_tour' && ohneTourNormal(b.geraetRolle))) return null;
  return <Tag tone="warn">{MARKIERUNG[b.markierung] || b.markierung}</Tag>;
}

/** #646: Beleg, den der Fahrer unterwegs ohne Bestellung angelegt hat. Kein Fehler, nur ein Hinweis fürs Büro. */
export function OhneBestellung({ b }) {
  return b.ohneBestellung ? <Tag>ohne Bestellung</Tag> : null;
}

/** #574: Ware abgestellt, ohne Kunde vor Ort; der Fahrer hat unterschrieben. Mit Abstellort, wenn er erfasst ist. */
export function Abgestellt({ b }) {
  if (!b.abgestellt) return null;
  return <Tag tone="warn">abgestellt{b.abstellort ? `: ${b.abstellort}` : ''}</Tag>;
}

/** #735: Barzahler laut Kundenstamm. Unbekannt nur am Lieferschein, dort zählt es vor der Übergabe an Lexware. */
export function Barzahler({ b }) {
  if (b.barzahler === true) return <Tag tone="warn">Barzahler</Tag>;
  if (b.barzahler == null && b.belegart === 'LS' && b.kundeNr) return <Tag>Barzahler unbekannt</Tag>;
  return null;
}

/** #669: im Büro korrigiert */
export function Korrigiert({ b }) {
  return b.korrigiert ? <Tag tone="warn">korrigiert</Tag> : null;
}

const mengeDe = (x) => String(x).replace('.', ',');
/** „Propan 11 kg: geliefert 3 → 2, Leergut 3 → 2“ (wie im Server, fahrerBelegKorrektur.aenderungText) */
function aenderungText(a) {
  const t = [];
  if (a.vorher.geliefert !== a.nachher.geliefert) t.push(`geliefert ${mengeDe(a.vorher.geliefert)} → ${mengeDe(a.nachher.geliefert)}`);
  if (a.vorher.leergut !== a.nachher.leergut) t.push(`Leergut ${mengeDe(a.vorher.leergut)} → ${mengeDe(a.nachher.leergut)}`);
  return `${a.bezeichnung}: ${t.join(', ')}`;
}

/** #644/#519: an Lexware übergeben (Lieferschein-Entwurf) oder letzte Übergabe gescheitert. */
export function LexwareStatus({ b }) {
  if (b.lexware?.id) return <Tag tone="ok">in Lexware</Tag>;
  if (b.lexware?.fehler) return <Tag tone="err">Lexware-Fehler</Tag>;
  return null;
}

// #672: Lexware gibt Kundenpreise über die API nicht heraus und setzt ohne Preis 0,00 € ein (Test 10.12.2026).
// Deshalb geht der Listenpreis mit, und das Büro passt Sonderpreise im Entwurf an.
const SONDERPREIS_HINWEIS = 'Preise sind die Listenpreise aus Lexware. Hat der Kunde Sonderpreise, im Lexware-Entwurf prüfen und anpassen.';

const auffaellig = { background: 'var(--warn-bg)', color: 'var(--warn-fg)', fontWeight: 600 };

/**
 * #644/#611: Abgleich bestellt ↔ geliefert ↔ Leergut, die geplanten Lexware-Zeilen und der Knopf
 * „Lieferschein in Lexware erstellen“ (Entwurf). Erst nach dem Abschluss der Tour (Büro-Check).
 */
function LexwareLieferschein({ nummer, stand, onGeaendert }) {
  const [v, setV] = useState(null);
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState(null);
  const laden = () => api(`/api/fahrer-belege/${encodeURIComponent(nummer)}/lexware`).then(setV).catch((e) => setFehler(e.message));
  useEffect(() => { setV(null); setFehler(''); setMeldung(null); laden(); }, [nummer, stand]); // eslint-disable-line react-hooks/exhaustive-deps
  if (fehler) return <div className="alert alert-error">Lexware-Lieferschein: {fehler}</div>;
  if (!v) return <div style={{ color: 'var(--text3)' }}>Lexware-Abgleich lädt …</div>;
  if (!v.moeglich) return null;

  // #735: Barzahler nur nach ausdrücklicher Rückfrage; der Server verlangt die Bestätigung auch
  const barFrage = v.barzahler === true ? 'ja' : v.barzahler === false ? null : 'unbekannt';
  const erstellen = async () => {
    const vorweg = barFrage === 'ja' ? 'ACHTUNG, BARZAHLER: Hat der Kunde schon bar bezahlt, bekommt er so zusätzlich eine Rechnung.\n\nTrotzdem '
      : barFrage ? 'ACHTUNG: Ob der Kunde Barzahler ist, ist gerade nicht feststellbar. Bitte im Kundenmodul prüfen.\n\nTrotzdem ' : '';
    if (!window.confirm(`${vorweg}Lieferschein als Entwurf in Lexware anlegen? Danach wird die Shop-Bestellung auf fertig gesetzt.`)) return;
    setLaeuft(true); setMeldung(null);
    try {
      const r = await api(`/api/fahrer-belege/${encodeURIComponent(nummer)}/lexware`, 'POST', { barzahlerBestaetigt: barFrage });
      const best = { fertig: ' Die Shop-Bestellung ist jetzt fertig.', war_fertig: ' Die Shop-Bestellung war schon fertig.', keine: '', fehler: ` ${r.hinweis || ''}` }[r.bestellung] || '';
      setMeldung({ fehler: r.bestellung === 'fehler', text: `Entwurf in Lexware angelegt. Bitte dort prüfen (Sonderpreise des Kunden) und abschließen.${best}` });
    } catch (e) { setMeldung({ fehler: true, text: e.message }); }
    setLaeuft(false);
    await laden();
    onGeaendert?.();
  };

  const s = v.status || {};
  const abw = v.abgleich.some((z) => z.abweichungMenge || z.abweichungLeergut || z.nichtBestellt);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div style={{ fontWeight: 600 }}>Lieferschein in Lexware</div>
      {v.abgleich.length > 0 && v.abgleich[0].bestellt != null && (
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Abgleich</th><th style={{ textAlign: 'right' }}>Bestellt</th><th style={{ textAlign: 'right' }}>Geliefert</th><th style={{ textAlign: 'right' }}>Leergut erwartet</th><th style={{ textAlign: 'right' }}>Leergut zurück</th></tr></thead>
            <tbody>
              {v.abgleich.map((z, i) => (
                <tr key={i}>
                  <td>{z.bezeichnung}<div className="ui-table-sub">{z.artikelNr}{z.nichtBestellt ? ' · nicht bestellt' : ''}</div></td>
                  <td style={{ textAlign: 'right' }}>{zahl(z.bestellt)}</td>
                  <td style={{ textAlign: 'right', ...(z.abweichungMenge ? auffaellig : {}) }}>{zahl(z.geliefert)}</td>
                  <td style={{ textAlign: 'right' }}>{zahl(z.leergutErwartet)}</td>
                  <td style={{ textAlign: 'right', ...(z.abweichungLeergut ? auffaellig : {}) }}>{zahl(z.leergut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ui-table-sub" style={{ marginTop: 4 }}>{abw ? 'Gelb: weicht von der Bestellung ab. Weniger geliefert als bestellt: der Rest verfällt, die Bestellung gilt trotzdem als erledigt.' : 'Geliefert wie bestellt.'}</div>
        </div>
      )}
      {s.lexwareId ? (
        <div className="alert alert-info" role="status">
          ✓ An Lexware übergeben am {zeit(s.am)}{s.von ? ` von ${s.von}` : ''} (Entwurf). Sonderpreise des Kunden prüfen und in Lexware abschließen.
          {s.barzahler && <div>{s.barzahler === 'ja' ? 'Der Kunde war Barzahler' : 'Barzahler war nicht feststellbar'}, die Übergabe wurde{s.von ? ` von ${s.von}` : ''} bestätigt.</div>}
          {s.bestellungFertigAm && <div>Shop-Bestellung auf fertig gesetzt am {zeit(s.bestellungFertigAm)}.</div>}
          {s.bestellungFehler && <div style={{ color: 'var(--err-fg)' }}>{s.bestellungFehler}</div>}
        </div>
      ) : (
        <>
          {v.zeilen.length > 0 && (
            <div>
              <div className="ui-table-sub" style={{ marginBottom: 4 }}>So geht der Lieferschein an Lexware{v.kunde?.name ? ` (Kunde ${v.kunde.name}${v.kunde.lexwareNr ? `, ${v.kunde.lexwareNr}` : ''})` : ''}:</div>
              <table className="ui-table">
                <thead><tr><th>Position</th><th style={{ textAlign: 'right' }}>Menge</th><th style={{ textAlign: 'right' }}>Listenpreis netto</th></tr></thead>
                <tbody>
                  {v.zeilen.map((z, i) => (
                    <tr key={i}>{z.art === 'text'
                      ? <td colSpan={3} style={{ fontStyle: 'italic' }}>{z.name}</td>
                      : <><td>{z.name}</td><td style={{ textAlign: 'right' }}>{zahl(z.menge)} {z.einheit}</td><td style={{ textAlign: 'right' }}>{z.nettoPreis == null ? '' : `${Number(z.nettoPreis).toLocaleString('de-DE', { minimumFractionDigits: 2 })} € netto`}</td></>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="ui-table-sub" style={{ marginTop: 4 }}>{SONDERPREIS_HINWEIS}</div>
            </div>
          )}
          {v.hinweise?.map((x) => <div key={x} className="alert alert-info">{x}</div>)}
          {v.sperren.length > 0 && <div className="alert alert-error">{v.sperren.map((x, i) => <div key={i}>{x}</div>)}</div>}
          {s.fehler && <div className="alert alert-error">Letzter Versuch am {zeit(s.fehlerAm)} gescheitert: {s.fehler}</div>}
          {barFrage === 'ja' && <div className="alert alert-error"><b>Barzahler.</b> Hat der Kunde bar bezahlt, gehört dieser Lieferschein nicht an Lexware: Er bekäme zusätzlich eine Rechnung.</div>}
          {barFrage === 'unbekannt' && <div className="alert alert-info">Ob der Kunde Barzahler ist, ist gerade nicht feststellbar. Bitte vor der Übergabe im Kundenmodul prüfen.</div>}
          <div><button className="btn btn-primary" disabled={!v.kannErstellen || laeuft} onClick={erstellen}>{laeuft ? 'Wird angelegt …' : 'Lieferschein in Lexware erstellen'}</button></div>
        </>
      )}
      {meldung && <div className={`alert ${meldung.fehler ? 'alert-error' : 'alert-info'}`} role="status">{meldung.text}</div>}
    </div>
  );
}

/** #669: Menge mit Büro-Korrektur: korrigierter Wert, der unterschriebene durchgestrichen daneben. */
function Menge({ wert, korr }) {
  if (korr == null) return zahl(wert);
  return <><span style={{ textDecoration: 'line-through', color: 'var(--text3)', marginRight: 6 }}>{zahl(wert)}</span><b style={{ color: 'var(--warn-fg)' }}>{zahl(korr)}</b></>;
}

function BelegInhalt({ nummer, onZu, onGeaendert }) {
  const [b, setB] = useState(null);
  const [fehler, setFehler] = useState('');
  const [bearbeiten, setBearbeiten] = useState(null); // #669: { werte: { [id]: { geliefert, leergut } }, grund }
  const [aktionFehler, setAktionFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const neu = () => api(`/api/fahrer-belege/${encodeURIComponent(nummer)}`).then(setB).catch((e) => setFehler(e.message));
  useEffect(() => { setB(null); setBearbeiten(null); setAktionFehler(''); neu(); }, [nummer]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return <div style={{ color: 'var(--text3)', padding: 8 }}>{fehler || 'Lade …'}</div>;
  const bv = b.belegart === 'BV';
  const aenderbar = !bv && b.aenderbar?.moeglich;
  const stornierbar = b.stornierbar?.moeglich;
  const vomPc = b.geraetRolle === 'buero'; // #724: ohne Unterschrift erfasst

  const korrigierenStarten = () => {
    setAktionFehler('');
    setBearbeiten({
      grund: '',
      werte: Object.fromEntries(b.positionen.map((p) => [p.id, { geliefert: String(p.geliefertKorr ?? p.geliefert), leergut: String(p.leergutKorr ?? p.leergut) }])),
    });
  };
  const setWert = (id, feld) => (e) => setBearbeiten((x) => ({ ...x, werte: { ...x.werte, [id]: { ...x.werte[id], [feld]: e.target.value } } }));
  const nachAenderung = async () => { setBearbeiten(null); await neu(); onGeaendert?.(); };
  const korrekturSpeichern = async () => {
    setLaeuft(true); setAktionFehler('');
    try {
      const positionen = b.positionen.map((p) => ({
        id: p.id, geliefert: Number(String(bearbeiten.werte[p.id].geliefert).replace(',', '.')), leergut: Number(String(bearbeiten.werte[p.id].leergut).replace(',', '.')),
      }));
      await api(`/api/fahrer-belege/${encodeURIComponent(b.nummer)}/korrektur`, 'POST', { grund: bearbeiten.grund, positionen });
      await nachAenderung();
    } catch (e) { setAktionFehler(e.message); }
    setLaeuft(false);
  };
  const stornieren = async () => {
    const quittung = bv && !ohneTourNormal(b.geraetRolle); // #737: der Stopp bleibt erledigt, wie beim Storno eines Lieferscheins
    const grund = window.prompt(`${belegName(b)} ${b.nummer} stornieren? ${quittung ? 'Sie' : 'Er'} bleibt sichtbar${bv ? ' und zählt nicht mehr zur Bar-Summe' : ', geht aber nicht mehr an Lexware'}.${vomPc && b.bestellung ? ' Die Bestellung ist danach wieder offen.' : ''}${quittung ? ' Die Ware kommt zurück in den Bestand. Der Stopp in der Tour bleibt als beliefert stehen.' : ''}\n\nBegründung (Pflicht):`);
    if (grund == null) return;
    setLaeuft(true); setAktionFehler('');
    try {
      await api(`/api/fahrer-belege/${encodeURIComponent(b.nummer)}/storno`, 'POST', { grund });
      await nachAenderung();
    } catch (e) { setAktionFehler(e.message); }
    setLaeuft(false);
  };

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontWeight: 600, fontSize: 17, color: 'var(--text1)', paddingRight: 40 }}>{belegName(b)} {b.nummer}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 14, color: 'var(--text2)' }}>
          <span>{zeit(b.erstelltAm)} · Gerät {b.geraet}{vomPc ? ` · erfasst von ${b.verkaeufer || '?'}` : b.verkaeufer ? ` · Verkäufer ${b.verkaeufer}` : b.fahrer ? ` · Fahrer ${b.fahrer}` : ''}{b.lagerort ? ` · Lager ${b.lagerort}` : ''}{b.tour ? ` · Tour ${b.tour.name}` : ''}{b.bestellung ? ` · Bestellung ${b.bestellung.ref || `#${String(b.bestellung.id).slice(-8).toUpperCase()}`}` : ''}</span>
          {b.storniertAm && <Tag tone="err">storniert</Tag>}<OhneBestellung b={b} /><Abgestellt b={b} /><Markierung b={b} /><Korrigiert b={b} /><Barzahler b={b} /><LexwareStatus b={b} />
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            {!bearbeiten && <>
              {aenderbar && <button className="btn btn-secondary btn-sm" disabled={laeuft} onClick={korrigierenStarten}>Korrigieren</button>}
              {stornierbar && <button className="btn btn-secondary btn-sm" disabled={laeuft} style={{ color: 'var(--err-fg)' }} onClick={stornieren}>Stornieren</button>}
            </>}
            <a className="btn btn-secondary btn-sm" href={`/api/fahrer-belege/${encodeURIComponent(b.nummer)}/pdf`} target="_blank" rel="noreferrer">PDF</a>
            <button className="btn btn-secondary btn-sm" onClick={onZu}>Schließen</button>
          </span>
        </div>
        <div style={{ fontSize: 15 }}>Kunde: <b>{b.kunde || (b.kundeNr ? `Kunde ${b.kundeNr}` : bv ? 'ohne Kunde' : '–')}</b>{b.kundeNr && b.kunde ? ` (${b.kundeNr})` : ''}
          {b.ohneBestellung && b.kundeAdresse && <div className="ui-table-sub">{b.kundeAdresse}</div>}</div>
        {b.storniertAm && (
          <div className="alert alert-error">Storniert am {zeit(b.storniertAm)}{b.stornoVon ? ` im Büro von ${b.stornoVon}` : b.stornoVerkaeufer ? ` von ${b.stornoVerkaeufer}` : ''}: {b.stornoGrund || '–'}</div>
        )}
        {b.korrigiert && !bearbeiten && (
          <div className="alert alert-info" role="status">Im Büro korrigiert am {zeit(b.korrigiert.am)}{b.korrigiert.von ? ` von ${b.korrigiert.von}` : ''}: {b.korrigiert.grund || '–'}. Durchgestrichen: {vomPc ? 'wie zuerst erfasst' : 'was der Kunde unterschrieben hat'}.</div>
        )}
        {aktionFehler && <div className="alert alert-error" role="alert">{aktionFehler}</div>}
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Artikel</th>{!bv && <th style={{ textAlign: 'right' }}>Bestellt</th>}<th style={{ textAlign: 'right' }}>{bv ? 'Menge' : 'Geliefert'}</th><th style={{ textAlign: 'right' }}>Leer</th>
              {bv && <><th style={{ textAlign: 'right' }}>Einzel netto</th><th style={{ textAlign: 'right' }}>Gesamt netto</th></>}</tr></thead>
            <tbody>
              {b.positionen.map((p, i) => (
                <tr key={p.id ?? i}>
                  <td>{p.bezeichnung}<div className="ui-table-sub">{p.artikelNr}</div></td>
                  {!bv && <td style={{ textAlign: 'right' }}>{zahl(p.soll)}</td>}
                  {bearbeiten ? <>
                    <td style={{ textAlign: 'right' }}><input className="form-input" inputMode="decimal" aria-label={`Geliefert ${p.bezeichnung}`} style={{ width: 80, textAlign: 'right', padding: '3px 6px' }} value={bearbeiten.werte[p.id].geliefert} onChange={setWert(p.id, 'geliefert')} /><div className="ui-table-sub">{vomPc ? 'erfasst' : 'unterschr.'} {zahl(p.geliefert)}</div></td>
                    <td style={{ textAlign: 'right' }}><input className="form-input" inputMode="decimal" aria-label={`Leergut ${p.bezeichnung}`} style={{ width: 80, textAlign: 'right', padding: '3px 6px' }} value={bearbeiten.werte[p.id].leergut} onChange={setWert(p.id, 'leergut')} /><div className="ui-table-sub">{vomPc ? 'erfasst' : 'unterschr.'} {zahl(p.leergut)}</div></td>
                  </> : <>
                    <td style={{ textAlign: 'right' }}><Menge wert={p.geliefert} korr={p.geliefertKorr} /></td><td style={{ textAlign: 'right' }}><Menge wert={p.leergut} korr={p.leergutKorr} /></td>
                  </>}
                  {bv && <><td style={{ textAlign: 'right' }}>{euro(p.preisNettoCent)}</td><td style={{ textAlign: 'right' }}>{p.preisNettoCent == null ? '–' : euro(Math.round(p.geliefert * p.preisNettoCent))}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {bearbeiten && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'var(--text2)', flex: '1 1 320px' }}>Begründung der Korrektur (Pflicht)
              <input className="form-input" value={bearbeiten.grund} maxLength={500} placeholder="z. B. Fahrer hat 3 statt 2 eingetippt, laut Telefonat mit Kunde" onChange={(e) => setBearbeiten((x) => ({ ...x, grund: e.target.value }))} />
            </label>
            <button className="btn btn-primary" disabled={laeuft || bearbeiten.grund.trim().length < 3} onClick={korrekturSpeichern}>{laeuft ? 'Speichert …' : 'Korrektur speichern'}</button>
            <button className="btn btn-secondary" disabled={laeuft} onClick={() => { setBearbeiten(null); setAktionFehler(''); }}>Abbrechen</button>
            <div className="ui-table-sub" style={{ flexBasis: '100%' }}>{vomPc ? 'Die zuerst erfassten Mengen bleiben' : 'Der unterschriebene Beleg bleibt'} erhalten. Bestand, Abgleich und Lexware-Lieferschein nehmen die korrigierten Mengen.</div>
          </div>
        )}
        {bv && b.summen && (
          <div style={{ alignSelf: 'flex-end', minWidth: 240, fontSize: 14, display: 'grid', gridTemplateColumns: '1fr auto', gap: '2px 16px' }}>
            <span>Summe netto</span><span style={{ textAlign: 'right' }}>{euro(b.summen.nettoCent)}</span>
            {b.summen.saetze.map((x) => [<span key={`l${x.satz}`}>MwSt. {x.satz} %</span>, <span key={`w${x.satz}`} style={{ textAlign: 'right' }}>{euro(x.mwstCent)}</span>])}
            <b>{b.storniertAm ? 'Betrag (storniert)' : 'Bar bezahlt'}</b><b style={{ textAlign: 'right' }}>{euro(b.summen.bruttoCent)}</b>
          </div>
        )}
        {(b.unterschriftPng || b.unterzeichner) && (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end' }}>
            {b.unterschriftPng && <img alt="Unterschrift" src={`data:image/png;base64,${b.unterschriftPng}`} style={{ maxWidth: 260, maxHeight: 90, background: '#fff', borderRadius: 6, padding: 4 }} />}
            <span style={{ fontSize: 14, color: 'var(--text2)' }}>{vomPc ? `Erhalten von: ${b.unterzeichner} (ohne Unterschrift)` : `Unterschrift: ${b.unterzeichner || '–'}`}</span>
          </div>
        )}
        {!bv && !b.storniertAm && !bearbeiten && <LexwareLieferschein nummer={b.nummer} stand={b.korrigiert?.am || ''} onGeaendert={() => { neu(); onGeaendert?.(); }} />}
        {b.korrekturen?.length > 0 && (
          <div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Änderungen im Büro</div>
            <table className="ui-table">
              <thead><tr><th>Zeit</th><th>Wer</th><th>Was</th><th>Begründung</th></tr></thead>
              <tbody>
                {b.korrekturen.map((k) => (
                  <tr key={k.id}>
                    <td>{zeit(k.am)}</td><td>{k.von || '–'}</td>
                    <td>{k.art === 'storno' ? <Tag tone="err">storniert</Tag> : (k.aenderungen || []).map((a, i) => <div key={i}>{aenderungText(a)}</div>)}</td>
                    <td>{k.grund}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Verlauf</div>
          <table className="ui-table">
            <thead><tr><th>Eingang</th><th>Gerätezeit</th><th>Vorgang</th><th>Gerät</th><th>Ergebnis</th></tr></thead>
            <tbody>
              {b.verlauf.map((v) => (
                <tr key={v.id}>
                  <td>{zeit(v.eingegangenAm)}</td><td>{zeit(v.geraetZeit)}</td><td>{TYPEN[v.typ] || v.typ}</td><td>{v.geraet}</td>
                  <td>{v.status === 'ok' ? <Tag tone="ok">angenommen</Tag> : <><Tag tone="err">abgelehnt</Tag> <span className="ui-table-sub">{v.fehlerText || v.fehlerCode}</span></>}</td>
                </tr>
              ))}
              {!b.verlauf.length && <tr><td colSpan={5} style={{ color: 'var(--text3)' }}>Kein Vorgang gespeichert.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** Beleg im Popup: bleibt an der Stelle, an der man in der Liste ist. Esc oder Klick daneben schließt. */
export function BelegPopup({ nummer, onZu, onGeaendert }) {
  useEffect(() => {
    const taste = (e) => { if (e.key === 'Escape') onZu(); };
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [onZu]);
  if (!nummer) return null;
  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) onZu(); }} role="dialog" aria-modal="true"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.7)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ position: 'relative', background: 'var(--bg1)', border: '1px solid var(--border)', borderRadius: 10, padding: '1.25rem 1.5rem', width: '100%', maxWidth: 900, maxHeight: '90vh', overflowY: 'auto' }}>
        <button onClick={onZu} aria-label="Schließen" style={{ position: 'absolute', top: 12, right: 12, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text2)', cursor: 'pointer', padding: '.2rem .55rem', fontSize: '.8rem' }}>✕</button>
        <BelegInhalt nummer={nummer} onZu={onZu} onGeaendert={onGeaendert} />
      </div>
    </div>
  );
}

/**
 * Kurze Belegliste zu Kunden (kundenNr: Lexware- und SER-Nummer) oder Bestellungen (bestellIds). Klick öffnet das Popup.
 * Ohne Recht fahrer.geraete (403) wird nichts angezeigt.
 */
export function BelegeZu({ kundenNr = [], bestellIds = [], tourIds = [], titel = 'Belege der Fahrer-App', max = 20, hinweis = null, onGeaendert = null }) {
  const kn = kundenNr.filter(Boolean).join(','), bi = bestellIds.filter(Boolean).join(','), ti = tourIds.filter(Boolean).join(',');
  const [belege, setBelege] = useState(null);
  const [verboten, setVerboten] = useState(false);
  const [offen, setOffen] = useState(null);
  const [stand, setStand] = useState(0);
  useEffect(() => {
    if (!kn && !bi && !ti) { setBelege([]); return; }
    let aktiv = true;
    const q = new URLSearchParams({ ...(kn ? { kunde: kn } : {}), ...(bi ? { bestellung: bi } : {}), ...(ti ? { tour: ti } : {}) });
    api(`/api/fahrer-belege/zu?${q}`).then((d) => aktiv && setBelege(d.belege || []))
      .catch((e) => { if (!aktiv) return; if (e.status === 403 || e.status === 401) setVerboten(true); setBelege([]); });
    return () => { aktiv = false; };
  }, [kn, bi, ti, stand]);
  if (verboten) return null;
  return (
    <div style={{ marginTop: '1rem' }}>
      <div style={{ fontSize: '.78rem', fontWeight: 600, color: 'var(--text1)', marginBottom: '.5rem' }}>{titel}{belege ? ` (${belege.length})` : ''}</div>
      {hinweis && <div className="ui-table-sub" style={{ marginBottom: '.5rem' }}>{hinweis}</div>}
      {!belege ? <div style={{ color: 'var(--text3)', fontSize: '.8rem' }}>Lade …</div>
        : !belege.length ? <div style={{ color: 'var(--text3)', fontSize: '.8rem' }}>Keine Belege.</div> : (
          <div style={{ background: 'var(--bg2)', borderRadius: 8, overflow: 'hidden' }}>
            {belege.slice(0, max).map((b) => (
              <div key={b.nummer} onClick={() => setOffen(b.nummer)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOffen(b.nummer); }}
                style={{ display: 'flex', justifyContent: 'space-between', gap: '.75rem', padding: '.45rem .75rem', borderBottom: '1px solid rgba(255,255,255,.04)', alignItems: 'center', cursor: 'pointer' }}>
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontFamily: 'DM Mono, monospace', fontSize: '.72rem', color: 'var(--text1)' }}>{b.nummer}</span>
                  <span style={{ fontSize: '.78rem', color: 'var(--text2)', marginLeft: '.5rem' }}>{datum(b.erstelltAm)} · {belegName(b)}{b.tour ? ` · ${b.tour.name}` : ''}</span>
                </div>
                <div style={{ display: 'flex', gap: '.4rem', alignItems: 'center', whiteSpace: 'nowrap', fontSize: '.78rem', color: 'var(--text2)' }}>
                  <span>{zahl(b.menge)} / {zahl(b.leergut)} leer</span>
                  {b.belegart === 'BV' && <span style={{ textDecoration: b.storniertAm ? 'line-through' : undefined }}>{euro(b.bruttoCent)}</span>}
                  {b.storniertAm && <Tag tone="err">storniert</Tag>}
                  <Abgestellt b={b} /><Korrigiert b={b} /><Barzahler b={b} /><LexwareStatus b={b} />
                </div>
              </div>
            ))}
            {belege.length > max && <div style={{ padding: '.4rem .75rem', fontSize: '.75rem', color: 'var(--text3)' }}>… und {belege.length - max} weitere unter Gashandel → Belege</div>}
          </div>
        )}
      {offen && <BelegPopup nummer={offen} onZu={() => setOffen(null)} onGeaendert={() => { setStand((x) => x + 1); onGeaendert?.(); }} />}
    </div>
  );
}
