// client/src/components/pages/zeltverleih/Zeltprojekte.jsx
// Zeltprojekte aus Rentman mit Zeitraumfilter und aufklappbarer Materialliste (#461).
// Nur lesend. Zeitraum-Filter wirkt auf den Planzeitraum inkl. Auf-/Abbau.

import React, { useEffect, useState, useCallback } from 'react';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt } from '../content/bausteine';

const heute = () => new Date().toISOString().slice(0, 10);
const plusTage = (iso, n) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};
const dat = (iso) => iso ? new Date(iso).toLocaleDateString('de-DE',
  { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—';

const ueberschrift = { fontFamily: 'var(--font-head)', fontSize: '15px', fontWeight: 600, color: 'var(--text2)' };
const knopf = (aktiv) => ({
  background: aktiv ? 'var(--r)' : 'var(--bg1)', color: aktiv ? '#fff' : 'var(--text2)',
  border: '1px solid ' + (aktiv ? 'var(--r)' : 'var(--border)'), borderRadius: '999px',
  padding: '5px 12px', fontSize: '14px', cursor: 'pointer', font: 'inherit',
});

const BELEGUNG = {
  fest:       { text: 'fest',       ton: 'ok' },
  vorlaeufig: { text: 'vorläufig',  ton: 'warn' },
  annulliert: { text: 'annulliert', ton: 'mute' },
};

const SCHNELLWAHL = [
  { label: 'Ab heute',   von: () => heute(), bis: () => '' },
  { label: '30 Tage',    von: () => heute(), bis: () => plusTage(heute(), 30) },
  { label: '90 Tage',    von: () => heute(), bis: () => plusTage(heute(), 90) },
  { label: 'Alle',       von: () => '',      bis: () => '' },
];

const tag10 = (iso) => (iso ? String(iso).slice(0, 10) : '');
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August',
  'September', 'Oktober', 'November', 'Dezember'];
const WOCHENTAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

// Sortierbare Spalten. Mietbeginn = 1. Tag des Mietzeitraums (ohne Aufbau).
const SORT_SPALTEN = [
  { key: 'miete', label: 'Mietbeginn', wert: (p) => tag10(p.von) || tag10(p.planVon) },
  { key: 'plan',  label: 'Aufbau ab',  wert: (p) => tag10(p.planVon) || tag10(p.von) },
  { key: 'name',  label: 'Name',       wert: (p) => (p.projektName || p.name || '').toLowerCase() },
  { key: 'typ',   label: 'Typ',        wert: (p) => (p.typ || '').toLowerCase() },
  { key: 'status', label: 'Status',    wert: (p) => (p.status || '').toLowerCase() },
  { key: 'pos',   label: 'Positionen', wert: (p) => p.materialAnzahl || 0 },
];

function sortiere(liste, { key, richtung }) {
  const spalte = SORT_SPALTEN.find((c) => c.key === key) || SORT_SPALTEN[0];
  const f = richtung === 'ab' ? -1 : 1;
  return [...liste].sort((a, b) => {
    const wa = spalte.wert(a), wb = spalte.wert(b);
    // Eintraege ohne Wert immer ans Ende, egal in welche Richtung
    if (wa === '' && wb !== '') return 1;
    if (wb === '' && wa !== '') return -1;
    if (wa < wb) return -1 * f;
    if (wa > wb) return 1 * f;
    return tag10(a.von).localeCompare(tag10(b.von)) || (a.id - b.id);
  });
}

// Monatskalender: zeigt pro Tag, wie viele der geladenen Projekte laufen
// (Aufbau bis Abbau). Klick auf einen Tag filtert die Liste auf diesen Tag.
function Kalender({ projekte, monat, setMonat, tag, setTag, von, bis }) {
  const [jahr, m] = monat;
  const erster = new Date(jahr, m, 1);
  const versatz = (erster.getDay() + 6) % 7;            // Montag = 0
  const tageImMonat = new Date(jahr, m + 1, 0).getDate();
  const iso = (d) => `${jahr}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const hSchritt = (n) => { const d = new Date(jahr, m + n, 1); setMonat([d.getFullYear(), d.getMonth()]); };
  const jetzt = heute();

  const proTag = (tagIso) => projekte.filter((p) => {
    const a = tag10(p.planVon) || tag10(p.von);
    const e = tag10(p.planBis) || tag10(p.bis) || a;
    return a && a <= tagIso && tagIso <= e;
  });

  const zellen = [];
  for (let i = 0; i < versatz; i++) zellen.push(null);
  for (let d = 1; d <= tageImMonat; d++) zellen.push(d);

  return (
    <div style={{ width: '280px', flexShrink: 0, maxWidth: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
        <button type="button" style={knopf(false)} onClick={() => hSchritt(-1)} aria-label="Vormonat">‹</button>
        <button type="button" onClick={() => setMonat([new Date().getFullYear(), new Date().getMonth()])}
          style={{ background: 'none', border: 'none', color: 'var(--text1)', font: 'inherit', fontSize: '15px', fontWeight: 600, cursor: 'pointer' }}
          title="Zum aktuellen Monat">{MONATE[m]} {jahr}</button>
        <button type="button" style={knopf(false)} onClick={() => hSchritt(1)} aria-label="Folgemonat">›</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px', textAlign: 'center' }}>
        {WOCHENTAGE.map((w) => (
          <div key={w} style={{ fontSize: '12px', color: 'var(--text2)', padding: '2px 0' }}>{w}</div>
        ))}
        {zellen.map((d, i) => {
          if (!d) return <div key={'l' + i} />;
          const t = iso(d);
          const liste = proTag(t);
          const gewaehlt = tag === t;
          const imZeitraum = (!von || t >= von) && (!bis || t <= bis);
          return (
            <button key={t} type="button" onClick={() => setTag(gewaehlt ? null : t)}
              title={liste.length ? liste.map((p) => p.projektName || p.name).join('\n') : undefined}
              style={{
                position: 'relative', height: '36px', fontSize: '14px', cursor: 'pointer', font: 'inherit',
                borderRadius: '5px', padding: 0, fontVariantNumeric: 'tabular-nums',
                background: gewaehlt ? 'var(--r)' : liste.length ? 'var(--bg3, var(--bg2))' : 'transparent',
                color: gewaehlt ? '#fff' : imZeitraum ? 'var(--text1)' : 'var(--text2)',
                opacity: imZeitraum ? 1 : 0.55,
                border: '1px solid ' + (t === jetzt ? 'var(--r)' : 'transparent'),
              }}>
              {d}
              {liste.length > 0 && (
                <span style={{
                  position: 'absolute', right: '3px', bottom: '1px', fontSize: '10px', fontWeight: 700,
                  color: gewaehlt ? '#fff' : 'var(--warn-fg)',
                }}>{liste.length}</span>
              )}
            </button>
          );
        })}
      </div>
      <p className="ui-hint" style={{ marginTop: '8px' }}>
        Zahl = laufende Projekte inkl. Auf-/Abbau. Tag anklicken zum Filtern.
        {tag && <> <button type="button" className="ui-link" onClick={() => setTag(null)}>Tagesfilter aufheben</button></>}
      </p>
    </div>
  );
}

function Materialliste({ projektId }) {
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState(null);

  useEffect(() => {
    let ab = false;
    fetch(`/api/zeltverleih/projekte/${projektId}/material`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; })
      .then((j) => { if (!ab) setDaten(j.material); })
      .catch((e) => { if (!ab) setFehler(e.message); });
    return () => { ab = true; };
  }, [projektId]);

  if (fehler) return <Meldung msg={{ ok: false, text: fehler }} style={{ margin: '4px 14px 12px 40px' }} />;
  if (!daten) return <p className="ui-hint" style={{ padding: '4px 14px 12px 40px' }}>Material lädt…</p>;
  if (daten.length === 0) return <p className="ui-hint" style={{ padding: '4px 14px 12px 40px' }}>Kein Material eingeplant.</p>;

  // Nach Gruppe buendeln, Reihenfolge aus dem Backend beibehalten
  const gruppen = [];
  for (const z of daten) {
    let g = gruppen.find((x) => x.name === z.gruppe);
    if (!g) { g = { name: z.gruppe, zeilen: [] }; gruppen.push(g); }
    g.zeilen.push(z);
  }

  return (
    <div style={{ padding: '0 14px 10px 40px' }}>
      {gruppen.map((g) => (
        <div key={g.name} style={{ marginBottom: '8px' }}>
          <div style={{ ...ueberschrift, fontSize: '14px', margin: '6px 0 4px' }}>{g.name || 'Ohne Gruppe'}</div>
          {g.zeilen.map((z) => (
            <div key={z.id} style={{
              display: 'flex', gap: '10px', alignItems: 'baseline', fontSize: '14px',
              padding: '2px 0', paddingLeft: z.parentId ? '16px' : 0,
              color: z.parentId ? 'var(--text2)' : 'var(--text1)',
            }}>
              <span style={{ width: '42px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', flexShrink: 0, fontWeight: 600 }}>
                {z.anzahl}×
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                {z.name}
                {z.option && <span style={{ marginLeft: '6px' }}><Tag tone="warn">Option</Tag></span>}
              </span>
              {z.ordner && <span className="ui-table-sub" style={{ whiteSpace: 'nowrap' }}>{z.ordner}</span>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function Zeltprojekte() {
  const [von, setVon] = useState(heute());
  const [bis, setBis] = useState('');
  const [typen, setTypen] = useState([]);          // alle Projekttypen aus Rentman
  const [gewaehlt, setGewaehlt] = useState(null);  // gewaehlte Typ-IDs, null = Standard (Zelttypen)
  const [vorlaeufige, setVorlaeufige] = useState(true);
  const [annullierte, setAnnullierte] = useState(false);
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState(null);
  const [offen, setOffen] = useState(() => new Set());
  const [sort, setSort] = useState({ key: 'miete', richtung: 'auf' });
  const [tag, setTag] = useState(null);                  // Tagesfilter aus dem Kalender
  const [monat, setMonat] = useState(() => {
    const d = new Date(heute() + 'T12:00:00');
    return [d.getFullYear(), d.getMonth()];
  });

  useEffect(() => {
    fetch('/api/zeltverleih/projekte/typen')
      .then((r) => r.ok ? r.json() : { typen: [] })
      .then((j) => {
        setTypen(j.typen || []);
        setGewaehlt((g) => g ?? (j.typen || []).filter((t) => t.zelt).map((t) => t.id));
      })
      .catch(() => {});
  }, []);

  const laden = useCallback(() => {
    if (von && bis && von > bis) { setFehler('„Von“ liegt nach „Bis“.'); return; }
    const q = new URLSearchParams();
    if (von) q.set('von', von);
    if (bis) q.set('bis', bis);
    if (gewaehlt && gewaehlt.length) q.set('typen', gewaehlt.join(','));
    if (annullierte) q.set('annulliert', '1');
    setFehler(null);
    setDaten(null);
    fetch('/api/zeltverleih/projekte?' + q)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; })
      .then(setDaten)
      .catch((e) => setFehler(e.message));
  }, [von, bis, gewaehlt, annullierte]);

  useEffect(() => { laden(); }, [laden]);

  const umschalten = (id) => setOffen((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });
  const typUmschalten = (id) => setGewaehlt((g) => {
    const liste = g || [];
    const neu = liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id];
    return neu.length ? neu : liste;   // mindestens ein Typ bleibt gewaehlt
  });

  const sortWechsel = (key) => setSort((s0) => ({
    key, richtung: s0.key === key && s0.richtung === 'auf' ? 'ab' : 'auf',
  }));

  const sichtbar = (daten?.projekte || []).filter((p) => vorlaeufige || p.belegung !== 'vorlaeufig');
  const imTag = (p) => {
    const a = tag10(p.planVon) || tag10(p.von);
    const e = tag10(p.planBis) || tag10(p.bis) || a;
    return a && a <= tag && tag <= e;
  };
  const projekte = sortiere(tag ? sichtbar.filter(imTag) : sichtbar, sort);
  const anzahlFest = projekte.filter((p) => p.belegung === 'fest').length;

  return (
    <div style={{ display: 'grid', gap: '16px', maxWidth: '1100px' }}>
      <Seitenkopf titel="Zeltprojekte" text="Aus Rentman, nur lesend. Der Zeitraum gilt inklusive Auf- und Abbau. Daten bis zu 10 Minuten alt." />

      <Panel title="Zeitraum und Filter">
        <div className="ui-panel-body" style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div style={{ display: 'grid', gap: '14px', flex: '1 1 380px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
              <label style={{ display: 'grid', gap: '4px' }}>
                <span className="form-label" style={{ margin: 0 }}>Von</span>
                <input className="form-input" type="date" value={von} onChange={(e) => setVon(e.target.value)} />
              </label>
              <label style={{ display: 'grid', gap: '4px' }}>
                <span className="form-label" style={{ margin: 0 }}>Bis</span>
                <input className="form-input" type="date" value={bis} onChange={(e) => setBis(e.target.value)} />
              </label>
              <div className="ui-chips" role="group" aria-label="Schnellwahl">
                {SCHNELLWAHL.map((s) => (
                  <button key={s.label} type="button" className="ui-chip" aria-pressed={von === s.von() && bis === s.bis()}
                    onClick={() => { setVon(s.von()); setBis(s.bis()); }}>{s.label}</button>
                ))}
              </div>
            </div>

            {typen.length > 0 && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <span className="form-label" style={{ margin: 0 }}>Projekttyp</span>
                <div className="ui-chips" role="group" aria-label="Projekttyp">
                  {typen.map((t) => (
                    <button key={t.id} type="button" className="ui-chip" aria-pressed={(gewaehlt || []).includes(t.id)}
                      onClick={() => typUmschalten(t.id)}>{t.name}</button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px' }}>
              <label className="ui-check">
                <input type="checkbox" checked={vorlaeufige} onChange={(e) => setVorlaeufige(e.target.checked)} />
                Vorläufige zeigen (Option, Anfrage, Konzept)
              </label>
              <label className="ui-check">
                <input type="checkbox" checked={annullierte} onChange={(e) => setAnnullierte(e.target.checked)} />
                Annullierte zeigen
              </label>
            </div>
          </div>
          <Kalender projekte={sichtbar} monat={monat} setMonat={setMonat} tag={tag} setTag={setTag} von={von} bis={bis} />
        </div>
      </Panel>

      <Panel
        title={daten ? `${projekte.length} Projekte · ${anzahlFest} fest` : 'Projekte'}
        actions={tag ? <Tag tone="warn">Nur Tag {dat(tag)}</Tag> : null}
      >
        <div className="ui-panel-body" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
          <span className="form-label" style={{ margin: '0 4px 0 0' }}>Sortieren</span>
          <div className="ui-chips" role="group" aria-label="Sortieren">
            {SORT_SPALTEN.map((c) => {
              const aktiv = sort.key === c.key;
              return (
                <button key={c.key} type="button" className="ui-chip" aria-pressed={aktiv} onClick={() => sortWechsel(c.key)}
                  aria-sort={aktiv ? (sort.richtung === 'auf' ? 'ascending' : 'descending') : 'none'}>
                  {c.label}{aktiv ? (sort.richtung === 'auf' ? ' ▲' : ' ▼') : ''}
                </button>
              );
            })}
          </div>
        </div>
        {fehler && <Meldung msg={{ ok: false, text: fehler }} style={{ margin: '14px' }} />}
        {!daten && !fehler && <Laedt />}
        {daten && projekte.length === 0 && (
          <p className="ui-hint ui-panel-body">Keine Projekte im gewählten Zeitraum und mit den gewählten Filtern.</p>
        )}

        {projekte.map((p) => {
          const b = BELEGUNG[p.belegung] || BELEGUNG.vorlaeufig;
          const istOffen = offen.has(p.id);
          const aufbauAnders = p.planVon && p.von && (p.planVon !== p.von || p.planBis !== p.bis);
          return (
            <div key={p.id} style={{ borderBottom: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <button type="button" className="ui-klapp" aria-expanded={istOffen} onClick={() => umschalten(p.id)}
                  style={{ flexWrap: 'wrap', gap: '6px 12px', color: 'var(--text1)' }}>
                  <span aria-hidden="true" style={{ width: '12px', color: 'var(--text2)', fontSize: '12px' }}>{istOffen ? '▾' : '▸'}</span>
                  <span style={{ width: '9px', height: '9px', borderRadius: '50%', background: p.farbe || 'var(--r)', flexShrink: 0 }} />
                  <span style={{ flex: '1 1 260px', minWidth: 0 }}>
                    {p.projektName || p.name}
                    {p.nummer && <span className="ui-table-sub" style={{ marginLeft: '6px' }}>Nr. {p.nummer}</span>}
                    {p.name && p.projektName && p.name !== p.projektName && (
                      <span className="ui-table-sub" style={{ display: 'block' }}>{p.name}</span>
                    )}
                  </span>
                  <span style={{ fontSize: '14px', color: 'var(--text2)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    title={aufbauAnders ? `Miete ${dat(p.von)} – ${dat(p.bis)}` : undefined}>
                    {dat(p.planVon || p.von)} – {dat(p.planBis || p.bis)}
                    {aufbauAnders && <span className="ui-table-sub"> (Miete {dat(p.von)} – {dat(p.bis)})</span>}
                  </span>
                  {p.typ && <span className="ui-table-sub" style={{ whiteSpace: 'nowrap' }}>{p.typ}</span>}
                  <span title={p.status || ''}><Tag tone={b.ton}>{p.status || b.text}</Tag></span>
                  <span className="ui-table-sub" style={{ whiteSpace: 'nowrap' }}>{p.materialAnzahl} Pos.</span>
                </button>
                {p.link && (
                  <a href={p.link} target="_blank" rel="noreferrer" className="ui-link"
                    style={{ fontSize: '14px', whiteSpace: 'nowrap', padding: '0 14px 0 4px' }}>Rentman ↗</a>
                )}
              </div>
              {istOffen && <Materialliste projektId={p.id} />}
            </div>
          );
        })}
      </Panel>
    </div>
  );
}
