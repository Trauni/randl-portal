import { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import { wawi, zahl, mitVorzeichen, ZUSTAND, ORT_MIT_BESTAND, BEREICHE } from './wawiApi';

// #682 Neue Buchung: Wareneingang, Abgang, Umlagerung, Eigenverbrauch, Inventur, Schwund und Defekt,
// Tausch defekt und Defekte an Lieferant (#734). Rechts „Was diese
// Buchung bewirkt“ aus der Vorschau des Servers (dieselbe Rechnung wie beim Buchen).

const ARTEN = [
  { id: 'eingang', label: 'Wareneingang', recht: 'buchen' },
  { id: 'abgang', label: 'Abgang', recht: 'buchen' },
  { id: 'umlagerung', label: 'Umlagerung', recht: 'buchen' },
  { id: 'eigenverbrauch', label: 'Eigenverbrauch', recht: 'entnahme' },
  { id: 'inventur', label: 'Inventur', recht: 'inventur' },
  { id: 'schwund', label: 'Schwund und Defekt', recht: 'buchen' },
  { id: 'tausch', label: 'Tausch defekt', recht: 'buchen' },
  { id: 'anlieferant', label: 'Defekte an Lieferant', recht: 'buchen' },
];
// Spalten der Mengen je Art: [Überschrift menge1, menge2, menge3]
const SPALTEN = {
  eingang: ['Voll erhalten', 'Leergut mitgegeben'],
  abgang: ['Voll abgegeben', 'Leergut zurück'],
  eigenverbrauch: ['Voll / Stück entnommen', 'Leergut zurück'],
  umlagerung: ['Voll / Stück', 'Leergut zurück', 'Defekt mitgenommen'],
  schwund: ['Menge', 'davon defekt'],
  tausch: ['Voll hingestellt', 'Defekt zurück'],
  anlieferant: ['Defekte abgegeben'],
};
const MENGEN = ['menge1', 'menge2', 'menge3', 'voll', 'leer', 'stueck', 'defekt'];
const leereZeile = () => ({ schluessel: Math.random().toString(36).slice(2), artikelNr: '', menge1: '', menge2: '', menge3: '', voll: '', leer: '', stueck: '', defekt: '', soll: null });
const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, color: 'var(--text2)' };
const heute = () => new Date().toLocaleDateString('sv-SE');

export default function BuchungFormular({ rechte, orte, artikel, startArt, startOrt, onGebucht }) {
  const erlaubt = ARTEN.filter((a) => rechte[a.recht]);
  const [art, setArt] = useState(() => (erlaubt.some((a) => a.id === startArt) ? startArt : erlaubt[0]?.id));
  const [kopf, setKopf] = useState({ lagerOrtId: startOrt || '', vonOrtId: '', nachOrtId: '', datum: heute(), lieferant: '', lieferschein: '', kunde: '', beleg: '', anlass: '', gezaehltVon: '', bereich: '', zweck: '', entnommenVon: '', grund: '', projekt: '' });
  const [zeilen, setZeilen] = useState([leereZeile()]);
  const [vorschau, setVorschau] = useState(null);
  const [vorschauFehler, setVorschauFehler] = useState('');
  const [busy, setBusy] = useState(false);
  const [meldung, setMeldung] = useState('');
  const [fehler, setFehler] = useState('');

  const artikelNachNr = useMemo(() => Object.fromEntries(artikel.map((a) => [a.artikel_nr, a])), [artikel]);
  const lagerOrte = orte.filter((o) => o.aktiv && o.art !== 'zaehler');
  const zaehlOrte = orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art));
  const setK = (f) => (e) => setKopf((k) => ({ ...k, [f]: e.target.value }));

  // Inventur: Artikel mit Bestand an diesem Ort als Zeilen vorschlagen (Felder leer, Soll als Hinweis)
  const uebernehmeBestand = async () => {
    if (!kopf.lagerOrtId) return;
    setFehler('');
    try {
      const d = await wawi(`/bestand?ort=${kopf.lagerOrtId}`);
      const neu = d.zeilen.filter((z) => z.voll || z.leer || z.stueck || z.defekt)
        .map((z) => ({ ...leereZeile(), artikelNr: z.artikel_nr, soll: { voll: z.voll, leer: z.leer, stueck: z.stueck, defekt: z.defekt } }));
      setZeilen(neu.length ? [...neu, leereZeile()] : [leereZeile()]);
      if (!neu.length) setMeldung('An diesem Ort ist noch nichts gebucht. Gezählte Artikel unten eintragen.');
    } catch (e) { setFehler(e.message); }
  };

  const wechsleArt = (id) => { setArt(id); setVorschau(null); setMeldung(''); setFehler(''); setZeilen([leereZeile()]); };

  // Welche Mengenfelder der Artikel bei dieser Art hat. Gesperrte Felder zeigen nichts und zählen auch beim Senden nicht.
  const nurDefekt = art === 'tausch' || art === 'anlieferant'; // nur Füllungen
  const feldOffen = (a, f) => !!a && ({
    menge1: !nurDefekt || a.defektMoeglich, menge2: a.typ === 'F' || art === 'schwund', menge3: a.defektMoeglich, defekt: a.defektMoeglich,
  }[f] ?? a.zustaende.includes(f));
  const ohneGesperrte = (z) => {
    const a = artikelNachNr[z.artikelNr.trim()];
    return a ? Object.fromEntries(Object.entries(z).map(([f, v]) => [f, MENGEN.includes(f) && !feldOffen(a, f) ? '' : v])) : z;
  };
  const gefuellt = (z) => (art === 'inventur' ? [z.voll, z.leer, z.stueck, z.defekt].some((v) => v !== '') : [z.menge1, z.menge2, z.menge3].some((v) => v !== ''));
  const eingabe = useMemo(() => {
    const pos = zeilen.map(ohneGesperrte).filter((z) => z.artikelNr.trim() && gefuellt(z));
    const basis = { art, datum: kopf.datum, lieferant: kopf.lieferant, lieferschein: kopf.lieferschein, kunde: kopf.kunde, beleg: kopf.beleg, anlass: kopf.anlass, gezaehltVon: kopf.gezaehltVon,
      bereich: kopf.bereich, zweck: kopf.zweck, entnommenVon: kopf.entnommenVon, grund: kopf.grund, projekt: kopf.projekt };
    if (art === 'inventur') return { ...basis, lagerOrtId: Number(kopf.lagerOrtId) || null, gezaehlt: pos.map((z) => ({ artikelNr: z.artikelNr.trim(), voll: z.voll, leer: z.leer, stueck: z.stueck, defekt: z.defekt })) };
    const p = pos.map((z) => ({ artikelNr: z.artikelNr.trim(), menge1: z.menge1, menge2: z.menge2, menge3: z.menge3 }));
    if (art === 'umlagerung') return { ...basis, vonOrtId: Number(kopf.vonOrtId) || null, nachOrtId: Number(kopf.nachOrtId) || null, positionen: p };
    return { ...basis, lagerOrtId: Number(kopf.lagerOrtId) || null, positionen: p };
  }, [art, kopf, zeilen, artikelNachNr]); // eslint-disable-line react-hooks/exhaustive-deps

  const vollstaendig = art === 'umlagerung' ? eingabe.vonOrtId && eingabe.nachOrtId && eingabe.positionen.length
    : art === 'inventur' ? !!eingabe.lagerOrtId
      : art === 'eigenverbrauch' ? eingabe.lagerOrtId && kopf.bereich && eingabe.positionen.length
        : art === 'schwund' ? eingabe.lagerOrtId && kopf.grund.trim() && eingabe.positionen.length
          : eingabe.lagerOrtId && eingabe.positionen.length;

  // Vorschau mit kurzer Pause nach der letzten Eingabe
  const takt = useRef(0);
  useEffect(() => {
    if (!vollstaendig) { setVorschau(null); setVorschauFehler(''); return undefined; }
    const nr = ++takt.current;
    const t = setTimeout(() => {
      wawi('/buchungen/vorschau', 'POST', eingabe)
        .then((d) => { if (nr === takt.current) { setVorschau(d); setVorschauFehler(''); } })
        .catch((e) => { if (nr === takt.current) { setVorschau(null); setVorschauFehler(e.message); } });
    }, 350);
    return () => clearTimeout(t);
  }, [eingabe, vollstaendig]);

  const buchen = async () => {
    if (art === 'inventur' && !eingabe.gezaehlt.length
      && !window.confirm('Es ist kein Artikel gezählt. Den Ort trotzdem als gezählt markieren (zum Beispiel ein leeres Fahrzeug)?')) return;
    setBusy(true); setFehler(''); setMeldung('');
    try {
      const d = await wawi('/buchungen', 'POST', eingabe);
      setMeldung(`Gebucht: ${d.zeilen.length} ${d.zeilen.length === 1 ? 'Zeile' : 'Zeilen'} im Journal.`);
      setZeilen([leereZeile()]); setVorschau(null);
      onGebucht();
    } catch (e) { setFehler(e.message); }
    finally { setBusy(false); }
  };

  const setZ = (i, f, v) => setZeilen((zs) => {
    const neu = zs.map((z, j) => (j === i ? { ...z, [f]: v } : z));
    // immer eine leere Zeile am Ende
    if (neu[neu.length - 1].artikelNr.trim()) neu.push(leereZeile());
    return neu;
  });
  const entferne = (i) => setZeilen((zs) => (zs.length > 1 ? zs.filter((_, j) => j !== i) : [leereZeile()]));

  const ortWahl = (f, liste, label) => (
    <label style={lab}>{label}
      <select className="form-select" value={kopf[f]} onChange={setK(f)}>
        <option value="">– wählen –</option>
        {liste.map((o) => <option key={o.id} value={o.id}>{o.name}{ORT_MIT_BESTAND.includes(o.art) && !o.gezaehlt_am ? ' (nicht gezählt)' : ''}</option>)}
      </select>
    </label>
  );

  if (!erlaubt.length) return null;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
      <Panel title="Neue Buchung" style={{ flex: '999 1 620px', minWidth: 0 }}>
        <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="ui-chips" role="group" aria-label="Buchungsart">
            {erlaubt.map((a) => <button key={a.id} type="button" className="ui-chip" aria-pressed={a.id === art} onClick={() => wechsleArt(a.id)}>{a.label}</button>)}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12 }}>
            {art === 'eingang' && <>
              <label style={lab}>Lieferant<input className="form-input" value={kopf.lieferant} onChange={setK('lieferant')} placeholder="z. B. Tyczka" /></label>
              <label style={lab}>Lieferschein<input className="form-input" value={kopf.lieferschein} onChange={setK('lieferschein')} /></label>
              {ortWahl('lagerOrtId', lagerOrte.filter((o) => o.art !== 'lieferant'), 'Lagerort')}
            </>}
            {art === 'abgang' && <>
              <label style={lab}>Kunde (Nummer)<input className="form-input" value={kopf.kunde} onChange={setK('kunde')} /></label>
              <label style={lab}>Beleg<input className="form-input" value={kopf.beleg} onChange={setK('beleg')} /></label>
              {ortWahl('lagerOrtId', lagerOrte.filter((o) => o.art !== 'lieferant'), 'Lagerort')}
            </>}
            {art === 'umlagerung' && <>
              {ortWahl('vonOrtId', lagerOrte, 'Von')}
              {ortWahl('nachOrtId', lagerOrte.filter((o) => o.art !== 'lieferant'), 'Nach')}
              <label style={lab}>Anlass<input className="form-input" value={kopf.anlass} onChange={setK('anlass')} placeholder="z. B. Seeon auffüllen" /></label>
            </>}
            {art === 'eigenverbrauch' && <>
              <label style={lab}>Für Bereich
                <select className="form-select" value={kopf.bereich} onChange={setK('bereich')}>
                  <option value="">– wählen –</option>
                  {Object.entries(BEREICHE).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <label style={lab}>Zweck<input className="form-input" value={kopf.zweck} onChange={setK('zweck')} placeholder="z. B. Heizung Fest Prien" /></label>
              {ortWahl('lagerOrtId', lagerOrte.filter((o) => o.art !== 'lieferant'), 'Lagerort')}
              <label style={lab}>Entnommen von<input className="form-input" value={kopf.entnommenVon} onChange={setK('entnommenVon')} placeholder="leer = ich" /></label>
            </>}
            {art === 'schwund' && <>
              <label style={lab}>Grund<input className="form-input" value={kopf.grund} onChange={setK('grund')} placeholder="z. B. Ventil defekt" /></label>
              <label style={lab}>Projekt<input className="form-input" value={kopf.projekt} onChange={setK('projekt')} placeholder="optional" /></label>
              {ortWahl('lagerOrtId', lagerOrte.filter((o) => o.art !== 'lieferant'), 'Lagerort')}
            </>}
            {art === 'tausch' && <>
              <label style={lab}>Kunde (Nummer)<input className="form-input" value={kopf.kunde} onChange={setK('kunde')} /></label>
              <label style={lab}>Beleg<input className="form-input" value={kopf.beleg} onChange={setK('beleg')} placeholder="optional" /></label>
              {ortWahl('lagerOrtId', zaehlOrte, 'Lagerort')}
            </>}
            {art === 'anlieferant' && <>
              <label style={lab}>Lieferant<input className="form-input" value={kopf.lieferant} onChange={setK('lieferant')} placeholder="z. B. Tyczka" /></label>
              <label style={lab}>Beleg<input className="form-input" value={kopf.lieferschein} onChange={setK('lieferschein')} placeholder="optional" /></label>
              {ortWahl('lagerOrtId', zaehlOrte, 'Lagerort')}
            </>}
            {art === 'inventur' && <>
              {ortWahl('lagerOrtId', zaehlOrte, 'Lagerort')}
              <label style={lab}>Gezählt von<input className="form-input" value={kopf.gezaehltVon} onChange={setK('gezaehltVon')} /></label>
            </>}
            <label style={lab}>Datum<input className="form-input" type="date" max={heute()} value={kopf.datum} onChange={setK('datum')} /></label>
          </div>

          {art === 'inventur' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!kopf.lagerOrtId} onClick={uebernehmeBestand}>Artikel mit Bestand an diesem Ort übernehmen</button>
              <Link className="btn btn-secondary btn-sm" to={`/wawi/inventur${kopf.lagerOrtId ? `?ort=${kopf.lagerOrtId}` : ''}`}>Zur Inventur-Seite (mit Vorlage, reserviert, Verlauf)</Link>
              <span className="ui-table-sub">Gezählt wird nur, was eingetragen ist. Eine Zeile ohne Zahl bleibt, wie sie ist. Gebucht wird die Differenz zum Bestand.</span>
            </div>
          )}

          {art === 'tausch' && <span className="ui-table-sub">Kostenloser Tausch: volle Flaschen gehen ab, kaputte kommen als „defekt“ ins Lager. Die Mengen dürfen verschieden sein. Kein Preis, nichts geht an Lexware.</span>}
          {art === 'schwund' && <span className="ui-table-sub">Bucht die Ware ganz aus, auch „davon defekt“. Kaputte Flaschen, die noch im Lager stehen, in der Inventur als „defekt“ zählen.</span>}

          <datalist id="wawi-artikel">
            {artikel.map((a) => <option key={a.artikel_nr} value={a.artikel_nr}>{a.bezeichnung}</option>)}
          </datalist>
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Artikel</th>
                  {art === 'inventur'
                    ? <><th>Gezählt voll</th><th>Gezählt leer</th><th>Gezählt Stück</th><th>Gezählt defekt</th></>
                    : SPALTEN[art].map((t) => <th key={t}>{t}</th>)}
                  <th />
                </tr>
              </thead>
              <tbody>
                {zeilen.map((z, i) => {
                  const a = artikelNachNr[z.artikelNr.trim()];
                  const unbekannt = z.artikelNr.trim() && !a;
                  const zahlFeld = (f, titel, aktiv = feldOffen(a, f)) => (
                    <td><input className="form-input" inputMode="decimal" style={{ width: 110 }} aria-label={titel} disabled={!aktiv} value={aktiv ? z[f] : ''} onChange={(e) => setZ(i, f, e.target.value)}
                      placeholder={z.soll && aktiv && f in z.soll ? `Soll ${zahl(z.soll[f])}` : ''} /></td>
                  );
                  return (
                    <tr key={z.schluessel}>
                      <td style={{ minWidth: 260 }}>
                        <input className="form-input" list="wawi-artikel" aria-label="Artikelnummer" value={z.artikelNr} onChange={(e) => setZ(i, 'artikelNr', e.target.value)} placeholder="Nummer oder aus der Liste" />
                        <div className="ui-table-sub" style={{ color: unbekannt ? 'var(--err-fg)' : undefined }}>
                          {unbekannt ? 'nicht im Stamm oder ohne Bestand' : a ? `${a.bezeichnung}${a.leergut_artikel_nr && a.leergut_artikel_nr !== a.artikel_nr ? ` · Leergut auf ${a.leergut_artikel_nr}` : ''}` : ''}
                        </div>
                      </td>
                      {art === 'inventur'
                        ? <>{zahlFeld('voll', 'gezählt voll')}{zahlFeld('leer', 'gezählt leer')}{zahlFeld('stueck', 'gezählt Stück')}{zahlFeld('defekt', 'gezählt defekt')}</>
                        : <>{zahlFeld('menge1', SPALTEN[art][0])}{SPALTEN[art][1] && zahlFeld('menge2', SPALTEN[art][1])}{SPALTEN[art][2] && zahlFeld('menge3', SPALTEN[art][2])}</>}
                      <td>{(z.artikelNr || i < zeilen.length - 1) && <button type="button" className="btn btn-secondary btn-sm" aria-label="Zeile entfernen" onClick={() => entferne(i)}>✕</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" disabled={busy || !vollstaendig || !!vorschauFehler} onClick={buchen}>{busy ? 'Buche …' : art === 'inventur' ? 'Inventur buchen' : 'Buchen'}</button>
            {fehler && <span role="alert" style={{ color: 'var(--err-fg)' }}>✗ {fehler}</span>}
            {meldung && <span style={{ color: 'var(--ok-fg)' }}>✓ {meldung}</span>}
          </div>
        </div>
      </Panel>

      <Panel title="Was diese Buchung bewirkt" style={{ flex: '1 1 340px', minWidth: 0 }}>
        <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!vollstaendig && <span className="ui-table-sub">{art === 'eigenverbrauch' ? 'Bereich, Lagerort und mindestens eine Position eintragen.' : art === 'schwund' ? 'Grund, Lagerort und mindestens eine Position eintragen.' : 'Lagerort und mindestens eine Position eintragen.'}</span>}
          {vorschauFehler && <div className="alert alert-error" role="alert">✗ {vorschauFehler}</div>}
          {vorschau && !vorschau.danach.length && <span className="ui-table-sub">Keine Änderung: Alles Gezählte stimmt mit dem Bestand überein.</span>}
          {vorschau && vorschau.danach.length > 0 && (
            <table className="ui-table">
              <thead><tr><th>Artikel</th><th>Ort</th><th style={{ textAlign: 'right' }}>Änderung</th><th style={{ textAlign: 'right' }}>Bestand danach</th></tr></thead>
              <tbody>
                {vorschau.danach.map((d) => (
                  <tr key={`${d.artikelNr}-${d.lagerOrtId}-${d.zustand}`}>
                    <td><b>{d.artikelNr}</b><div className="ui-table-sub">{ZUSTAND[d.zustand]}</div></td>
                    <td className="ui-table-sub">{d.lagerOrt}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600, color: d.aenderung < 0 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>{mitVorzeichen(d.aenderung)}</td>
                    <td style={{ textAlign: 'right' }}>{zahl(d.vorher)} → <b style={{ color: d.nachher < 0 ? 'var(--err-fg)' : undefined }}>{zahl(d.nachher)}</b>{d.nachher < 0 && <> <Tag tone="err">unter null</Tag></>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {art === 'inventur' && vorschau?.gezaehlt?.length > 0 && (
            <span className="ui-table-sub">{vorschau.gezaehlt.length} gezählt, davon {vorschau.gezaehlt.filter((g) => g.differenz).length} mit Differenz.</span>
          )}
        </div>
      </Panel>
    </div>
  );
}
