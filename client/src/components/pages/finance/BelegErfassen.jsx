import { useState, useEffect, useRef } from 'react';
import { Modal, KASTEN, ZWEI } from './gemeinsam';
import { euro } from './BelegPopup';

// #724 Beleg am PC: Lieferschein oder Barverkauf ohne Tablet, zu einer offenen Bestellung oder frei.
// Danach läuft er wie ein Beleg vom Lager-Tablet: Lagerabgang, Belegliste, Sammelmail (Barverkauf), „an Lexware“ (Lieferschein).
// #725 „Abgeholt“: Aus Bestellungen und Disposition geöffnet steht die Bestellung fest (abholung = ihre ID). Ohne sie wird dann
// nichts gespeichert, sonst entstünde ein freier Beleg und die Bestellung bliebe offen.

const api = async (url, method = 'GET', body) => {
  const r = await fetch(url, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Fehler');
  return d;
};
const zahl = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
// crypto.randomUUID gibt es nur über HTTPS; das Portal läuft im Haus auch über HTTP
const neueUuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

function Feld({ label, children }) {
  return <label style={{ display: 'block' }}><span className="form-label">{label}</span>{children}</label>;
}

/** Suchfeld mit Trefferliste darunter. suche(q) → [{ key, titel, sub }] */
function Suche({ label, platzhalter, suche, onWahl }) {
  const [q, setQ] = useState('');
  const [treffer, setTreffer] = useState(null);
  const lauf = useRef(0);
  useEffect(() => {
    const nr = ++lauf.current;
    if (q.trim().length < 2) { setTreffer(null); return undefined; }
    const t = setTimeout(async () => {
      try { const r = await suche(q.trim()); if (nr === lauf.current) setTreffer(r); } catch (e) { if (nr === lauf.current) setTreffer({ fehler: e.message }); }
    }, 200);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <input className="form-input" type="search" aria-label={label} placeholder={platzhalter} value={q} onChange={(e) => setQ(e.target.value)} />
      {treffer?.fehler && <div className="alert alert-error" style={{ marginTop: 6 }}>{treffer.fehler}</div>}
      {Array.isArray(treffer) && (
        <div style={{ ...KASTEN, marginTop: 6, padding: 4, maxHeight: 220, overflowY: 'auto' }}>
          {treffer.map((t) => (
            <button key={t.key} type="button" className="btn btn-ghost" onClick={() => { onWahl(t.wert); setQ(''); setTreffer(null); }}
              style={{ width: '100%', flexDirection: 'column', alignItems: 'flex-start', gap: 0, textAlign: 'left', whiteSpace: 'normal' }}>
              <span style={{ fontSize: 15 }}>{t.titel}</span><span className="ui-table-sub" style={{ fontWeight: 400 }}>{t.sub}</span>
            </button>
          ))}
          {!treffer.length && <div className="ui-table-sub" style={{ padding: 8 }}>Keine Treffer.</div>}
        </div>
      )}
    </div>
  );
}

export default function BelegErfassen({ onZu, onFertig, abholung = null }) {
  const [form, setForm] = useState(null);           // Lagerorte, Artikel, Schalter Barverkauf
  const [art, setArt] = useState('LS');
  const [ortId, setOrtId] = useState('');
  const [bestellungen, setBestellungen] = useState(null); // null = lädt, { fehler } = nicht geladen
  const [laedtBestellung, setLaedtBestellung] = useState(abholung); // gewählte ID, solange die Bestellung noch lädt
  const wahl = useRef(0);
  const [bestellung, setBestellung] = useState(null);
  const [kunde, setKunde] = useState(null);
  const [zeilen, setZeilen] = useState([]);         // [{ artikelNr, bezeichnung, mitLeergut, preisNettoCent, mwstSatz, soll?, geliefert, leergut }]
  const [empfaenger, setEmpfaenger] = useState('');
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const vorgang = useRef(neueUuid());               // bleibt gleich, bis gespeichert ist: zweimal Klicken gibt keinen zweiten Beleg

  const bestellungenLaden = () => {
    setBestellungen(null);
    api('/api/fahrer-touren/offene-bestellungen').then(setBestellungen).catch((e) => setBestellungen({ fehler: e.message }));
  };
  const bestellungWaehlen = async (id) => {
    const nr = ++wahl.current; // späte Antworten einer früheren Wahl verwerfen
    setFehler(''); setLaedtBestellung(id || null);
    if (!id) { setBestellung(null); setKunde(null); setZeilen([]); return; }
    try {
      const b = await api(`/api/fahrer-pc-belege/bestellung/${encodeURIComponent(id)}`);
      if (nr !== wahl.current) return;
      setBestellung(b); setKunde(b.kunde);
      setZeilen(b.positionen.map((p) => ({ ...p, geliefert: String(p.geliefert), leergut: String(p.leergut) })));
    } catch (e) { if (nr === wahl.current) setFehler(e.message); }
    if (nr === wahl.current) setLaedtBestellung(null);
  };
  useEffect(() => {
    if (abholung) bestellungWaehlen(abholung); else bestellungenLaden();
    api('/api/fahrer-pc-belege/formular').then((f) => { setForm(f); setOrtId(f.vorschlagId ? String(f.vorschlagId) : ''); }).catch((e) => setFehler(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const titel = abholung ? `Abgeholt: Beleg zur Bestellung #${abholung.slice(-8).toUpperCase()}` : 'Neuer Beleg am PC';
  if (!form) return <Modal title={titel} onClose={onZu}>{fehler ? <div className="alert alert-error">{fehler}</div> : 'Lade …'}</Modal>;

  const bv = art === 'BV';
  const ort = form.lagerorte.find((o) => String(o.id) === ortId);
  const artikelDazu = (a) => setZeilen((z) => (z.some((x) => x.artikelNr === a.artikelNr) ? z : [...z, { ...a, geliefert: '1', leergut: a.mitLeergut ? '1' : '0' }]));
  const setWert = (nr, feld) => (e) => setZeilen((z) => z.map((x) => (x.artikelNr === nr ? { ...x, [feld]: e.target.value } : x)));

  const artikelSuche = async (q) => {
    const worte = q.toLowerCase().split(/\s+/);
    return form.artikel.filter((a) => { const t = `${a.artikelNr} ${a.bezeichnung}`.toLowerCase(); return worte.every((w) => t.includes(w)); }).slice(0, 30)
      .map((a) => ({ key: a.artikelNr, wert: a, titel: a.bezeichnung, sub: `${a.artikelNr}${bv ? ` · ${a.preisNettoCent == null ? 'ohne Preis' : `${euro(a.preisNettoCent)} netto`}` : ''}` }));
  };
  const kundenSuche = async (q) => (await api(`/api/fahrer-pc-belege/kunden?q=${encodeURIComponent(q)}`))
    .map((k) => ({ key: k.kundeNr, wert: k, titel: k.name, sub: `${k.kundeNr}${k.adresse ? ` · ${k.adresse}` : ''}${k.barzahler ? ' · Barzahler' : ''}` }));

  // Vorschau der Summe; verbindlich rechnet der Server mit den Preisen aus dem Artikelstamm
  const saetze = {};
  if (bv) for (const z of zeilen) { const c = Math.round((zahl(z.geliefert) || 0) * (z.preisNettoCent || 0)); saetze[z.mwstSatz ?? 0] = (saetze[z.mwstSatz ?? 0] || 0) + c; }
  const netto = Object.values(saetze).reduce((s, c) => s + c, 0);
  const brutto = netto + Object.entries(saetze).reduce((s, [satz, c]) => s + Math.round(c * Number(satz) / 100), 0);

  const ungueltig = zeilen.some((z) => !(zahl(z.geliefert || 0) >= 0) || !(zahl(z.leergut || 0) >= 0));
  const fehlt = laedtBestellung ? 'Bestellung lädt …' : abholung && !bestellung ? 'Bestellung nicht geladen' : !ort ? 'Lagerort wählen' : !bv && !kunde ? 'Kunde wählen' : !zeilen.length ? 'Artikel erfassen' : ungueltig ? 'Mengen prüfen' : null;
  const speichern = async () => {
    setFehler(''); setLaeuft(true);
    try {
      const r = await api('/api/fahrer-pc-belege', 'POST', {
        vorgang: vorgang.current, art, lagerOrtId: Number(ortId), bestellId: bestellung?.id || null, kundeNr: kunde?.kundeNr || null, empfaenger,
        positionen: zeilen.map((z) => ({ artikelNr: z.artikelNr, geliefert: zahl(z.geliefert || 0), leergut: zahl(z.leergut || 0) })),
      });
      onFertig(r.nummer);
    } catch (e) { setFehler(e.message); setLaeuft(false); }
  };

  return (
    <Modal title={titel} onClose={onZu} breite={760}>
      {abholung && <p className="ui-hint" style={{ margin: 0 }}>Mengen und Leergut an das anpassen, was der Kunde wirklich mitgenommen und gebracht hat. Beim Speichern wird vom gewählten Lager abgebucht und die Bestellung ist im Portal erledigt, ein Rest verfällt. {bv ? 'Im Shop wird sie dabei nicht auf fertig gesetzt.' : 'An Lexware geht der Lieferschein erst mit dem Knopf im Beleg, der sich danach öffnet. Dabei wird die Bestellung auch im Shop fertig.'} SER erfährt davon nichts: Eine schon übermittelte Bestellung bleibt dort stehen.</p>}
      <div role="radiogroup" aria-label="Art des Belegs" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {[['LS', 'Lieferschein'], ['BV', 'Barverkauf']].map(([id, name]) => (
          <button key={id} type="button" role="radio" aria-checked={art === id} className={`btn ${art === id ? 'btn-primary' : 'btn-secondary'}`} disabled={id === 'BV' && !form.barverkauf} onClick={() => setArt(id)}>{name}</button>
        ))}
        {!form.barverkauf && <span className="ui-table-sub">Barverkauf am PC ist ausgeschaltet (Einstellungen → Lagerverkauf).</span>}
      </div>

      <div style={ZWEI}>
        {!abholung && <Feld label="Bestellung (wahlweise)">
          <select className="form-select" value={laedtBestellung || bestellung?.id || ''} onChange={(e) => bestellungWaehlen(e.target.value)}>
            <option value="">{!bestellungen ? 'lädt …' : bestellungen.fehler ? 'nicht geladen' : 'ohne Bestellung'}</option>
            {(Array.isArray(bestellungen) ? bestellungen : []).map((b) => <option key={b.id} value={b.id}>{b.kundeName || b.kundeNr} · #{b.id.slice(-8).toUpperCase()}{b.angelegt ? ` · ${new Date(b.angelegt).toLocaleDateString('de-DE')}` : ''}</option>)}
          </select>
        </Feld>}
        <Feld label="Vom Lager">
          <select className="form-select" value={ortId} onChange={(e) => setOrtId(e.target.value)}>
            <option value="">bitte wählen</option>
            {form.lagerorte.map((o) => <option key={o.id} value={o.id}>{o.name}{o.gezaehlt ? '' : ' (nicht gezählt)'}</option>)}
          </select>
        </Feld>
      </div>
      {bestellungen?.fehler && <div className="alert alert-error">Offene Bestellungen nicht geladen: {bestellungen.fehler} <button type="button" className="btn btn-secondary btn-sm" onClick={bestellungenLaden}>Neu laden</button></div>}
      {ort && !ort.gezaehlt && <div className="alert alert-info">{ort.name} ist noch nicht gezählt. Der Beleg wird gespeichert, aber nicht vom Bestand abgebucht.</div>}
      {abholung && !bestellung && !laedtBestellung && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => bestellungWaehlen(abholung)}>Bestellung neu laden</button></div>}
      {bestellung?.hinweis && <div className="ui-table-sub">Hinweis der Bestellung: {bestellung.hinweis}</div>}

      {(!abholung || bestellung) && <>
      <div>
        <div className="form-label">Kunde{bv ? ' (wahlweise)' : ''}</div>
        {kunde ? (
          <div style={{ ...KASTEN, display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <div><b>{kunde.name}</b><div className="ui-table-sub">{kunde.kundeNr}{kunde.adresse ? ` · ${kunde.adresse}` : ''}</div></div>
            {!bestellung && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setKunde(null)}>Ändern</button>}
          </div>
        ) : <Suche label="Kunde suchen" platzhalter="Name, Nummer, Ort …" suche={kundenSuche} onWahl={setKunde} />}
        {!bv && kunde?.barzahler && <div className="alert alert-info" style={{ marginTop: 6 }}>Barzahler: Dieser Kunde zahlt bar, ein Lieferschein geht zur Rechnung an Lexware.</div>}
      </div>

      <div style={{ minWidth: 0 }}>
        <div className="form-label">Artikel</div>
        {zeilen.length > 0 && (
          <div style={{ overflowX: 'auto', marginBottom: 8 }}>
            <table className="ui-table">
              <thead><tr><th>Artikel</th>{bestellung && <th className="r">Bestellt</th>}<th className="r">Menge</th><th className="r">Leergut</th>{bv && <th className="r">Einzel netto</th>}<th /></tr></thead>
              <tbody>
                {zeilen.map((z) => (
                  <tr key={z.artikelNr}>
                    <td>{z.bezeichnung}<div className="ui-table-sub">{z.artikelNr}</div></td>
                    {bestellung && <td className="r">{z.soll ?? '–'}</td>}
                    <td className="r"><input className="form-input" inputMode="decimal" aria-label={`Menge ${z.bezeichnung}`} style={{ width: 76, textAlign: 'right' }} value={z.geliefert} onChange={setWert(z.artikelNr, 'geliefert')} /></td>
                    <td className="r">{z.mitLeergut && <input className="form-input" inputMode="decimal" aria-label={`Leergut ${z.bezeichnung}`} style={{ width: 76, textAlign: 'right' }} value={z.leergut} onChange={setWert(z.artikelNr, 'leergut')} />}</td>
                    {bv && <td className="r">{z.preisNettoCent == null ? 'ohne Preis' : euro(z.preisNettoCent)}</td>}
                    <td>{z.soll == null && <button type="button" className="btn btn-ghost btn-sm" aria-label={`${z.bezeichnung} entfernen`} onClick={() => setZeilen((x) => x.filter((y) => y.artikelNr !== z.artikelNr))}>✕</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Suche label="Artikel suchen" platzhalter="Artikel dazu: Name oder Nummer …" suche={artikelSuche} onWahl={artikelDazu} />
        {bv && zeilen.length > 0 && <div style={{ textAlign: 'right', marginTop: 8 }}>Netto {euro(netto)} · <b>bar zu zahlen {euro(brutto)}</b></div>}
      </div>
      </>}

      <Feld label="Erhalten von (wahlweise, ohne Unterschrift)">
        <input className="form-input" value={empfaenger} maxLength={120} placeholder="Name der Person, die abgeholt hat" onChange={(e) => setEmpfaenger(e.target.value)} />
      </Feld>

      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {fehlt && <span className="ui-table-sub">{fehlt}</span>}
        <button type="button" className="btn btn-secondary" onClick={onZu}>Abbrechen</button>
        <button type="button" className="btn btn-primary" disabled={Boolean(fehlt) || laeuft} onClick={speichern}>{laeuft ? 'Speichert …' : `${bv ? 'Barverkauf' : 'Lieferschein'} speichern`}</button>
      </div>
    </Modal>
  );
}
