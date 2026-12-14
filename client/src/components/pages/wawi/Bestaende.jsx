import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Panel, Tag, GasCylinder } from '../../ui';
import { wawi, useWawiStatus, zahl, datum, datumZeit, ORT_ART, ORT_MIT_BESTAND } from './wawiApi';

// #682 Warenwirtschaft, Bestände je Lagerort. Der Bestand ist die Summe der Buchungen; vor der Anfangsinventur
// zeigt ein Ort „noch nicht gezählt“ statt einer Zahl. Reserviert, Mindest- und Meldebestand kommen mit PR 4 und 5.

const Menge = ({ n }) => (n ? <span style={{ fontWeight: 600, color: n < 0 ? 'var(--err-fg)' : undefined }}>{zahl(n)}</span> : <span className="ui-table-sub">–</span>);

export default function Bestaende() {
  const status = useWawiStatus();
  const [params, setParams] = useSearchParams();
  const [orte, setOrte] = useState(null);
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState('');
  const [suche, setSuche] = useState('');
  const [mitNull, setMitNull] = useState(false);
  const [inventuren, setInventuren] = useState(null);

  useEffect(() => {
    wawi('/orte').then((d) => setOrte(d.orte.filter((o) => o.aktiv && ORT_MIT_BESTAND.includes(o.art)))).catch((e) => setFehler(e.message));
  }, []);

  const ortId = Number(params.get('ort')) || orte?.[0]?.id || null;
  useEffect(() => {
    if (!ortId) return;
    setDaten(null);
    wawi(`/bestand?ort=${ortId}`).then(setDaten).catch((e) => setFehler(e.message));
    wawi(`/inventuren?ort=${ortId}&limit=3`).then((d) => setInventuren(d.inventuren)).catch(() => setInventuren([]));
  }, [ortId]);

  const zeilen = useMemo(() => {
    const q = suche.trim().toLowerCase();
    return (daten?.zeilen || [])
      .filter((z) => mitNull || z.voll || z.leer || z.stueck || z.reserviert)
      .filter((z) => !q || z.artikel_nr.toLowerCase().includes(q) || (z.bezeichnung || '').toLowerCase().includes(q));
  }, [daten, suche, mitNull]);

  const ort = daten?.ort;
  const kannZaehlen = !!status?.rechte?.inventur;
  const inventurLink = ort ? `/wawi/inventur?ort=${ort.id}` : '/wawi/inventur';

  return (
    <div style={{ maxWidth: 1300, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <div style={{ marginRight: 'auto' }}>
          <h1 className="page-title">Bestände</h1>
          <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Was an jedem Lagerort liegt, gerechnet aus allen Buchungen.</p>
        </div>
        {kannZaehlen && ort && <Link className="btn btn-secondary" to={inventurLink}>Inventur starten</Link>}
        {status?.rechte?.buchen && <Link className="btn btn-primary" to="/wawi/buchungen">Neue Buchung</Link>}
      </div>

      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}

      {orte && (
        <div className="ui-chips" role="group" aria-label="Lagerort">
          {orte.map((o) => (
            <button key={o.id} type="button" className="ui-chip" aria-pressed={o.id === ortId} onClick={() => setParams({ ort: String(o.id) })}>
              {o.name}{o.gezaehlt_am ? <span>{o.artikel}</span> : <span>nicht gezählt</span>}{o.warnungen > 0 && <span style={{ color: 'var(--err-fg)' }} title="Warnungen">⚠ {o.warnungen}</span>}
            </button>
          ))}
          {!orte.length && <span className="ui-table-sub">Noch kein Lagerort. Lagerorte legt die Geschäftsführung unter Warenwirtschaft → Einstellungen an.</span>}
        </div>
      )}

      {ort && !ort.gezaehlt_am && (
        <Panel>
          <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 20 }}>
            <b style={{ fontSize: 17 }}>{ort.name} ist noch nicht gezählt.</b>
            <p style={{ margin: 0, color: 'var(--text2)', maxWidth: 700 }}>
              Ein Bestand entsteht erst mit der Anfangsinventur: Zählen, was dort liegt, und als Inventur buchen. Bis dahin lässt sich an diesem Ort nichts anderes buchen.
            </p>
            {kannZaehlen ? <Link className="btn btn-primary" style={{ alignSelf: 'flex-start' }} to={inventurLink}>Anfangsinventur buchen</Link>
              : <span className="ui-table-sub">Zählen dürfen Backoffice und Gashandel.</span>}
          </div>
        </Panel>
      )}

      {ort && ort.gezaehlt_am && (
        <Panel title={`${ort.name} · ${ORT_ART[ort.art] || ort.art}`} actions={<span className="ui-table-sub">zuletzt gezählt {datum(ort.gezaehlt_am)}{ort.gezaehlt_von ? ` von ${ort.gezaehlt_von}` : ''}</span>}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '0 14px 10px' }}>
            <input className="form-input" style={{ maxWidth: 280 }} placeholder="Artikel suchen" aria-label="Artikel suchen" value={suche} onChange={(e) => setSuche(e.target.value)} />
            <label><input type="checkbox" checked={mitNull} onChange={(e) => setMitNull(e.target.checked)} style={{ accentColor: 'var(--r)' }} /> auch Artikel mit Bestand 0</label>
            <span className="ui-table-sub" style={{ marginLeft: 'auto' }}>{daten ? `${zeilen.length} Artikel` : ''}</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead><tr><th>Artikel</th><th style={{ textAlign: 'right' }}>Voll</th><th style={{ textAlign: 'right' }}>Leergut</th><th style={{ textAlign: 'right' }}>Stück</th><th style={{ textAlign: 'right' }}>Reserviert</th><th style={{ textAlign: 'right' }} title="Voll (Pfandartikel: Leergut, sonst Stück) minus reserviert">Verfügbar</th><th style={{ textAlign: 'right' }} title="Darunter nachbestellen">Mindest</th><th style={{ textAlign: 'right' }}>Vorwarnung</th><th>Stand</th><th>Letzte Buchung</th></tr></thead>
              <tbody>
                {!daten && <tr><td colSpan={10} style={{ color: 'var(--text3)', padding: 20 }}>Lade …</td></tr>}
                {zeilen.map((z) => {
                  const negativ = z.voll < 0 || z.leer < 0 || z.stueck < 0;
                  return (
                    <tr key={z.artikel_id}>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                          <GasCylinder gasart={z.gasart} typ={z.typ} />
                          <span><Link to={`/gashandel/artikel/${encodeURIComponent(z.artikel_nr)}`} style={{ fontWeight: 700 }}>{z.artikel_nr}</Link><div className="ui-table-sub">{z.bezeichnung}</div></span>
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}><Menge n={z.voll} /></td>
                      <td style={{ textAlign: 'right' }}><Menge n={z.leer} /></td>
                      <td style={{ textAlign: 'right' }}><Menge n={z.stueck} /></td>
                      <td style={{ textAlign: 'right' }}>{z.reserviert ? <Link to={`/wawi/reservierungen?ort=${ortId}`}>{zahl(z.reserviert)}</Link> : <span style={{ color: 'var(--text3)' }}>–</span>}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: z.verfuegbar < 0 ? 'var(--err-fg)' : undefined }}>{zahl(z.verfuegbar)}</td>
                      <td style={{ textAlign: 'right' }} className="ui-table-sub">{z.mindest ?? '–'}</td>
                      <td style={{ textAlign: 'right' }} className="ui-table-sub">{z.melde ?? '–'}</td>
                      <td>{negativ ? <Tag tone="err">unter null</Tag>
                        : z.stufe === 'mindest' ? <Tag tone="err">nachbestellen ({zahl(z.mindest - z.verfuegbar)} unter Mindest)</Tag>
                        : z.stufe === 'melde' ? <Tag tone="warn">Vorwarnung</Tag>
                        : z.verfuegbar < 0 ? <Tag tone="warn">nicht gedeckt</Tag> : <Tag tone="ok">in Ordnung</Tag>}</td>
                      <td className="ui-table-sub">{datumZeit(z.letzte)}</td>
                    </tr>
                  );
                })}
                {daten && !zeilen.length && <tr><td colSpan={10} style={{ textAlign: 'center', color: 'var(--text3)', padding: 24 }}>{daten.zeilen.length ? 'Kein Artikel passt zur Suche.' : 'Hier liegt nichts.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="ui-table-sub" style={{ margin: 0, padding: '12px 14px' }}>
            Leergut steht beim Pfandartikel der Füllung, wie in der Ladeliste. Ein Bestand unter null heißt: Es wurde mehr ausgebucht als gezählt und eingebucht. Die nächste Inventur gleicht das aus.
          </p>
        </Panel>
      )}
      {ort && inventuren && (
        <Panel title="Letzte Inventuren" actions={<Link className="btn btn-secondary btn-sm" to={inventurLink}>Verlauf</Link>}>
          <table className="ui-table">
            <tbody>
              {inventuren.map((i) => (
                <tr key={i.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{datumZeit(i.wirksam_am)}</td>
                  <td>{i.gezaehlt_von || i.von_name || '–'}</td>
                  <td className="ui-table-sub">{i.positionen} gezählt, {i.differenzen} mit Differenz{i.nachliefern ? `, nachliefern ${zahl(i.nachliefern)}` : ''}</td>
                </tr>
              ))}
              {!inventuren.length && <tr><td style={{ color: 'var(--text3)' }}>Noch keine Inventur mit Verlauf an diesem Ort.</td></tr>}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}
