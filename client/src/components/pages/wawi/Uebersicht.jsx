import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import { wawi, useWawiStatus, zahl, mitVorzeichen, datumZeit, ART, QUELLE } from './wawiApi';

// Warenwirtschaft (#682, PR 5): Übersicht mit Kennzahlen, „Zu erledigen“, Fahrzeugen und letzten Buchungen.

function Kennzahl({ wert, text, unter, tone, to }) {
  const inhalt = (
    <div className="ui-panel" style={{ padding: '14px 16px', height: '100%' }}>
      <div style={{ fontSize: 26, fontWeight: 700, color: tone === 'err' ? 'var(--err-fg)' : undefined }}>{wert}</div>
      <div style={{ fontSize: 14 }}>{text}</div>
      {unter && <div className="ui-table-sub">{unter}</div>}
    </div>
  );
  return <div style={{ flex: '1 1 180px' }}>{to ? <Link to={to} style={{ color: 'inherit', textDecoration: 'none' }}>{inhalt}</Link> : inhalt}</div>;
}

export default function Uebersicht() {
  const status = useWawiStatus();
  const [d, setD] = useState(null);
  const [fehler, setFehler] = useState('');
  useEffect(() => {
    if (!status?.aktiv) return;
    wawi('/uebersicht').then(setD).catch((e) => setFehler(e.message));
  }, [status?.aktiv]);

  if (status && !status.aktiv) return <div className="alert alert-info">Die Warenwirtschaft ist ausgeschaltet.</div>;
  const k = d?.kennzahlen;
  const mitDefekt = (d?.unterwegs || []).some((f) => f.defekt); // #734
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Warenwirtschaft</h1>
        <div className="page-subtitle">Was heute zu tun ist, was unterwegs ist, was zuletzt gebucht wurde.</div>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}
      {!d && !fehler && <div style={{ color: 'var(--text3)' }}>Lade …</div>}

      {k && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <Kennzahl wert={k.unterMindest} text="unter Mindestbestand" unter={k.amMelde ? `${k.amMelde} mit Vorwarnung` : 'keine Vorwarnung'} tone={k.unterMindest ? 'err' : undefined} to="/wawi/bestand" />
          <Kennzahl wert={zahl(k.reserviert7.menge)} text="reserviert, fällig in 7 Tagen" unter={`${k.reserviert7.zeilen} Reservierungen`} to="/wawi/reservierungen" />
          <Kennzahl wert={k.heuteGebucht.zeilen} text="Buchungszeilen heute" unter={`davon ${k.heuteGebucht.automatisch} automatisch`} to="/wawi/buchungen" />
        </div>
      )}

      {d && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, alignItems: 'start' }}>
          <Panel title="Zu erledigen">
            {d.zuErledigen.length ? (
              <table className="ui-table">
                <tbody>
                  {d.zuErledigen.map((z) => (
                    <tr key={z.key}>
                      <td style={{ width: 60, textAlign: 'right' }}><Tag tone={z.ton}>{z.anzahl}</Tag></td>
                      <td>{z.link ? <Link to={z.link}>{z.text}</Link> : z.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="ui-panel-body" style={{ color: 'var(--text3)' }}>Nichts offen.</div>}
            {!d.schalter.warnen && <div className="ui-panel-body ui-table-sub">Mitteilungen bei Minderbestand sind aus (Schalter „warnen“).</div>}
          </Panel>

          <Panel title="Unterwegs">
            {d.unterwegs.length ? (
              <table className="ui-table">
                <thead><tr><th>Fahrzeug</th><th style={{ textAlign: 'right' }}>Voll</th><th style={{ textAlign: 'right' }}>Leergut</th>{mitDefekt && <th style={{ textAlign: 'right' }}>Defekt</th>}</tr></thead>
                <tbody>
                  {d.unterwegs.map((f) => (
                    <tr key={f.id}>
                      <td><Link to={`/wawi/bestand?ort=${f.id}`}>{f.name}</Link>{f.fahrzeug && <div className="ui-table-sub">{f.fahrzeug}</div>}</td>
                      {f.gezaehlt ? <><td style={{ textAlign: 'right' }}>{zahl(f.voll)}</td><td style={{ textAlign: 'right' }}>{zahl(f.leer)}</td>{mitDefekt && <td style={{ textAlign: 'right' }}>{zahl(f.defekt)}</td>}</>
                        : <td colSpan={mitDefekt ? 3 : 2} style={{ textAlign: 'right' }}><Tag tone="warn">nicht gezählt</Tag></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="ui-panel-body" style={{ color: 'var(--text3)' }}>Keine Fahrzeuge als Lagerort angelegt.</div>}
          </Panel>
        </div>
      )}

      {d && (
        <Panel title="Letzte Buchungen">
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead><tr><th>Wann</th><th>Art</th><th>Artikel</th><th style={{ textAlign: 'right' }}>Menge</th><th>Lagerort</th><th>Auslöser</th></tr></thead>
              <tbody>
                {d.letzte.map((z) => (
                  <tr key={z.id}>
                    <td className="ui-table-sub" style={{ whiteSpace: 'nowrap' }}>{datumZeit(z.wirksam_am)}</td>
                    <td>{ART[z.art] || z.art}</td>
                    <td><span style={{ fontWeight: 600 }}>{z.artikel_nr}</span><div className="ui-table-sub">{z.bezeichnung}</div></td>
                    <td style={{ textAlign: 'right', color: z.menge < 0 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>{mitVorzeichen(z.menge)}</td>
                    <td>{z.lager_ort_name}</td>
                    <td className="ui-table-sub">{QUELLE[z.quelle] || z.quelle}{z.quelle_ref ? ` ${z.quelle === 'tour' ? 'Tour ' : ''}${z.quelle_ref}` : ''}{z.grund ? ` · ${z.grund}` : ''}</td>
                  </tr>
                ))}
                {!d.letzte.length && <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--text3)', padding: 20 }}>Noch nichts gebucht.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="ui-panel-body"><Link to="/wawi/buchungen">Alle Buchungen →</Link></div>
        </Panel>
      )}
    </div>
  );
}
