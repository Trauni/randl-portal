// IT → Übersicht (#677, #678): Kennzahlen, „Zu erledigen“, Dienste, Shopware, Microsoft 365 und Server.
// Die Regeln für „Zu erledigen“ stehen auf dem Server (src/services/itUebersicht.js).
import { useState, useEffect, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import { Meldung, Laedt } from '../content/bausteine';
import { fmtZeit, fmtTag, holen } from './itHilfen';

const BEREICH = { health: 'System', performance: 'Leistung', daten: 'Daten' };
const STUFE = { err: ['err', 'kritisch'], warn: ['warn', 'Warnung'], info: ['mute', 'Hinweis'] };

function Zeile({ name, text, ton, marke }) {
  return (
    <tr>
      <td><b>{name}</b></td>
      <td>{text}</td>
      <td className="r">{marke && <Tag tone={ton}>{marke}</Tag>}</td>
    </tr>
  );
}

function Shopware({ shop }) {
  const [alle, setAlle] = useState(false);
  const l = shop?.lokal, p = shop?.pruefung;
  const offen = (p?.punkte || []).filter(x => !x.bestaetigt && x.stufe !== 'info');
  const rest = (p?.punkte || []).filter(x => x.bestaetigt || x.stufe === 'info');
  const pruefText = !p ? 'nicht geladen'
    : !p.eingerichtet ? 'noch nicht angebunden'
    : !p.erreichbar ? p.fehler
    : `${p.kritisch} kritisch, ${p.warnungen} ${p.warnungen === 1 ? 'Warnung' : 'Warnungen'}, ${p.hinweise} ${p.hinweise === 1 ? 'Hinweis' : 'Hinweise'} (${p.geprueft} geprüft)`;
  const pruefTon = !p?.eingerichtet ? 'mute' : !p.erreichbar || p.kritisch ? 'err' : p.warnungen ? 'warn' : 'ok';
  const pruefMarke = !p?.eingerichtet ? 'offen' : !p.erreichbar ? 'Fehler' : p.kritisch ? 'kritisch' : p.warnungen ? 'prüfen' : 'gesund';

  return (
    <Panel id="shopware" title="Shopware"
      actions={p?.admin && <a className="btn btn-secondary btn-sm" href={p.admin} target="_blank" rel="noreferrer">Im Shop öffnen ↗</a>}>
      <table className="ui-table">
        <tbody>
          <Zeile name="Systemprüfung" text={pruefText} ton={pruefTon} marke={pruefMarke} />
          {l?.erreichbar ? (
            <>
              <Zeile name="Warteschlange"
                text={`${l.queue.async + l.queue.low_priority} wartend, ${l.queue.failed} fehlgeschlagen · Worker ${l.worker.running ? 'läuft' : 'steht'}`}
                ton={!l.worker.running ? 'err' : l.queue.failed ? 'warn' : 'ok'} marke={!l.worker.running ? 'steht' : l.queue.failed ? 'prüfen' : 'ok'} />
              <Zeile name="Geplante Aufgaben" text={l.scheduledOverdue ? `${l.scheduledOverdue} überfällig` : 'keine überfällig'}
                ton={l.scheduledOverdue ? 'warn' : 'ok'} marke={l.scheduledOverdue ? 'prüfen' : 'ok'} />
              <Zeile name="Cache (Redis)" text={`Trefferquote ${l.redis.hitRate} · ${l.redis.usedMemory}`} />
            </>
          ) : (
            <Zeile name="Container" text="Die Shop-Container sind von hier nicht erreichbar." ton="mute" marke="–" />
          )}
        </tbody>
      </table>

      {p && !p.eingerichtet && (
        <p className="ui-hint" style={{ padding: '12px 16px' }}>
          Damit die Systemprüfung aus FroshTools hier erscheint, braucht das Portal eine Integration im Shop
          (Einstellungen → System → Integrationen, Rolle mit dem Recht „frosh_tools:read“). Adresse, Zugangs-ID und Schlüssel
          kommen als SW_API_URL, SW_API_CLIENT_ID und SW_API_CLIENT_SECRET in die .env des Portals.
        </p>
      )}

      {offen.length > 0 && (
        <table className="ui-table">
          <thead><tr><th>Offener Punkt</th><th>Ist</th><th>Empfohlen</th><th className="r">Stufe</th></tr></thead>
          <tbody>
            {offen.map(x => (
              <tr key={x.bereich + x.id}>
                <td><b>{x.text}</b><br /><span className="ui-table-sub">{BEREICH[x.bereich] || x.bereich}</span></td>
                <td>{x.ist || '–'}</td>
                <td>{x.soll || '–'}</td>
                <td className="r"><Tag tone={STUFE[x.stufe][0]}>{STUFE[x.stufe][1]}</Tag></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rest.length > 0 && (
        <div style={{ padding: '10px 16px' }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAlle(a => !a)} aria-expanded={alle}>
            {alle ? 'Hinweise ausblenden' : `${rest.length} ${rest.length === 1 ? 'Hinweis oder bestätigter Punkt' : 'Hinweise und bestätigte Punkte'} anzeigen`}
          </button>
          {alle && (
            <table className="ui-table" style={{ marginTop: 8 }}>
              <tbody>
                {rest.map(x => (
                  <tr key={x.bereich + x.id}>
                    <td>{x.text}<br /><span className="ui-table-sub">{BEREICH[x.bereich] || x.bereich}{x.bestaetigt ? ' · im Shop bestätigt' : ''}</span></td>
                    <td>{x.ist || '–'}</td>
                    <td>{x.soll || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Panel>
  );
}

function Microsoft({ m }) {
  if (!m) return <Panel id="m365" title="Microsoft 365"><p className="ui-hint" style={{ padding: 16 }}>Nicht geladen.</p></Panel>;
  if (!m.eingerichtet) {
    return (
      <Panel id="m365" title="Microsoft 365">
        <p className="ui-hint" style={{ padding: '12px 16px' }}>
          Noch nicht angebunden. Dafür braucht das Portal eine App-Registrierung in Entra mit den Leserechten
          ServiceHealth.Read.All, ServiceMessage.Read.All, Organization.Read.All und Reports.Read.All.
          Verzeichnis-ID, Anwendungs-ID und Schlüssel kommen als M365_TENANT_ID, M365_CLIENT_ID und M365_CLIENT_SECRET in die .env des Portals.
        </p>
      </Panel>
    );
  }
  if (!m.erreichbar) return <Panel id="m365" title="Microsoft 365"><Meldung msg={{ ok: false, text: m.fehler }} style={{ margin: 16 }} /></Panel>;

  const { dienste, lizenzen, postfaecher, meldungen } = m;
  const st = dienste.daten?.stoerungen || [];
  const voll = postfaecher.daten?.voll || [];
  const handeln = meldungen.daten?.handeln || [];
  return (
    <Panel id="m365" title="Microsoft 365"
      actions={<a className="btn btn-secondary btn-sm" href="https://admin.microsoft.com/#/servicehealth" target="_blank" rel="noreferrer">Admin Center ↗</a>}>
      <table className="ui-table">
        <tbody>
          {dienste.fehler ? <Zeile name="Dienste" text={dienste.fehler} ton="mute" marke="–" />
            : <Zeile name="Dienste" text={st.length ? st.map(s => `${s.dienst}: ${s.zustand}`).join(' · ') : `${dienste.daten.geprueft} Dienste laufen normal`}
                ton={st.some(s => s.ton === 'err') ? 'err' : st.length ? 'warn' : 'ok'} marke={st.length ? `${st.length} ${st.length === 1 ? 'Störung' : 'Störungen'}` : 'keine Störung'} />}
          {postfaecher.fehler ? <Zeile name="Postfächer" text={postfaecher.fehler} ton="mute" marke="–" />
            : <Zeile name="Postfächer" text={voll.length ? `${voll.length} von ${postfaecher.daten.anzahl} über 90 % voll` : `${postfaecher.daten.anzahl} Postfächer, keines über 90 %`}
                ton={voll.some(p => p.pct >= 98) ? 'err' : voll.length ? 'warn' : 'ok'} marke={voll.length ? 'prüfen' : 'ok'} />}
          {meldungen.fehler ? <Zeile name="Ankündigungen" text={meldungen.fehler} ton="mute" marke="–" />
            : <Zeile name="Ankündigungen" text={`${meldungen.daten.neu} neu in 14 Tagen${handeln.length ? `, ${handeln.length} mit Frist` : ''}`}
                ton={handeln.length ? 'warn' : 'mute'} marke={handeln.length ? 'Frist' : 'lesen'} />}
        </tbody>
      </table>

      {st.filter(s => s.titel).length > 0 && (
        <table className="ui-table">
          <thead><tr><th>Störung</th><th className="r">Seit</th></tr></thead>
          <tbody>
            {st.filter(s => s.titel).map(s => (
              <tr key={s.dienst}><td><b>{s.dienst}</b><br /><span className="ui-table-sub">{s.titel}{s.kennung ? ` · ${s.kennung}` : ''}</span></td><td className="r">{fmtZeit(s.seit)}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      {lizenzen.fehler ? <p className="ui-hint" style={{ padding: '10px 16px' }}>Lizenzen: {lizenzen.fehler}</p> : lizenzen.daten.length > 0 && (
        <table className="ui-table">
          <thead><tr><th>Lizenz</th><th className="r">Vergeben</th><th className="r">Frei</th></tr></thead>
          <tbody>
            {lizenzen.daten.map(l => (
              <tr key={l.plan}>
                <td><b>{l.plan}</b></td>
                <td className="r">{l.vergeben} von {l.gesamt}</td>
                <td className="r"><Tag tone={l.laeuft_aus || l.frei < 0 ? 'warn' : l.frei === 0 ? 'mute' : 'ok'}>{l.laeuft_aus ? 'läuft aus' : l.frei < 0 ? 'überbelegt' : `${l.frei} frei`}</Tag></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {voll.length > 0 && (
        <table className="ui-table">
          <thead><tr><th>Volles Postfach</th><th className="r">Belegt</th></tr></thead>
          <tbody>
            {voll.map((p, i) => (
              <tr key={i}><td>{p.name || 'Name von Microsoft anonymisiert'}</td><td className="r"><Tag tone={p.pct >= 98 ? 'err' : 'warn'}>{p.pct} %</Tag></td></tr>
            ))}
          </tbody>
        </table>
      )}
      {postfaecher.daten?.anonym && voll.length > 0 && (
        <p className="ui-hint" style={{ padding: '10px 16px' }}>
          Microsoft zeigt in Berichten keine Namen. Abschalten: Microsoft 365 Admin Center → Einstellungen → Einstellungen der Organisation → Berichte.
        </p>
      )}

      {handeln.length > 0 && (
        <table className="ui-table">
          <thead><tr><th>Ankündigung mit Frist</th><th className="r">Bis</th></tr></thead>
          <tbody>
            {handeln.slice(0, 5).map(a => (
              <tr key={a.kennung}><td>{a.titel}<br /><span className="ui-table-sub">{a.kennung}{a.dienste.length ? ` · ${a.dienste.join(', ')}` : ''}</span></td><td className="r">{fmtTag(a.bis)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Server({ sys, fehler }) {
  if (fehler) return <Panel id="server" title="Server"><Meldung msg={{ ok: false, text: fehler }} style={{ margin: 16 }} /></Panel>;
  if (!sys) return <Panel id="server" title="Server"><Laedt /></Panel>;
  return (
    <Panel id="server" title={`Server ${sys.hostname || ''}`}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', alignItems: 'start' }}>
        <div style={{ minWidth: 0 }}><table className="ui-table">
        <tbody>
          <Zeile name="Auslastung" text={`${sys.load.pct} % · Last ${sys.load['1m']} / ${sys.load['5m']} / ${sys.load['15m']} bei ${sys.cpuCount} Kernen`} />
          <Zeile name="Arbeitsspeicher" text={`${sys.ram.pct} % · ${sys.ram.usedGb} von ${sys.ram.totalGb} GB`} />
          <Zeile name="Festplatte" text={`${sys.disk.pct} % · ${sys.disk.used} von ${sys.disk.total}`} />
          <Zeile name="Netz" text={`↓ ${sys.network.rx} · ↑ ${sys.network.tx}`} />
          <Zeile name="Läuft seit" text={sys.uptime} />
        </tbody>
        </table></div>
      {sys.pm2?.length > 0 && (
          <div style={{ minWidth: 0 }}><table className="ui-table">
          <thead><tr><th>Prozess (PM2)</th><th className="r">CPU</th><th className="r">RAM</th><th className="r">Status</th></tr></thead>
          <tbody>
            {sys.pm2.map(p => (
              <tr key={p.name}>
                <td><b>{p.name}</b></td>
                <td className="r">{p.cpu} %</td>
                <td className="r">{p.mem} MB</td>
                <td className="r"><Tag tone={p.status === 'online' ? 'ok' : 'err'}>{p.status === 'online' ? 'läuft' : p.status}</Tag></td>
              </tr>
            ))}
          </tbody>
          </table></div>
      )}
      {sys.topProcs?.length > 0 && (
          <div style={{ minWidth: 0 }}><table className="ui-table">
          <thead><tr><th>Größte Prozesse</th><th className="r">CPU</th><th className="r">RAM</th></tr></thead>
          <tbody>
            {sys.topProcs.slice(0, 5).map((p, i) => (
              <tr key={i}><td>{p.name}</td><td className="r">{p.cpu} %</td><td className="r">{p.mem} %</td></tr>
            ))}
          </tbody>
          </table></div>
      )}
      </div>
    </Panel>
  );
}

export default function ITUebersicht() {
  const [d, setD] = useState(null);
  const [sys, setSys] = useState(null);
  const [fehler, setFehler] = useState('');
  const [sysFehler, setSysFehler] = useState('');
  const [laedt, setLaedt] = useState(true);
  const { hash } = useLocation();

  const laden = useCallback(async (frisch) => {
    setLaedt(true); setFehler(''); setSysFehler('');
    holen('/api/it/system').then(setSys).catch(e => setSysFehler(e.message));
    try { setD(await holen('/api/it/uebersicht' + (frisch ? '?frisch=1' : ''))); }
    catch (e) { setFehler(e.message); }
    finally { setLaedt(false); }
  }, []);
  useEffect(() => { laden(false); }, [laden]);

  // Sprung aus „Zu erledigen“ zu einem Kasten auf dieser Seite (#shopware, #m365, #dienste, #server)
  useEffect(() => {
    if (!hash || !d) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash, d]);

  if (!d) return fehler ? <Meldung msg={{ ok: false, text: fehler }} /> : <Laedt text="Prüfe Server, Dienste und Shop…" />;

  const w = d.wartung;
  const container = d.container || [];
  const laufen = container.filter(c => c.state === 'running');
  const stehen = container.filter(c => c.state !== 'running' && c.state !== 'created');
  const sicherungen = w?.sicherungen || [];
  const sichOk = sicherungen.filter(s => s.file && !s.warn);
  const juengste = sicherungen.filter(s => s.age_hours !== null).sort((a, b) => a.age_hours - b.age_hours)[0];
  const zert = w?.certificates?.[0];
  const platte = w?.disk?.used_pct;
  const eng = platte >= 90 || d.server.ram_pct >= 95;
  const dringend = d.aufgaben.filter(a => a.ton === 'err').length;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span className="ui-hint" style={{ marginRight: 'auto' }} aria-live="polite">
          {laedt ? 'Prüfe…' : `Stand ${fmtZeit(d.timestamp)}`}
        </span>
        <button type="button" className="btn btn-secondary" disabled={laedt} onClick={() => laden(true)}>Neu prüfen</button>
      </div>
      {fehler && <Meldung msg={{ ok: false, text: fehler }} />}

      <Panel>
        <div className="ui-kz-leiste">
          <div className="ui-kz ui-kz--gross"><span>Server</span><b className={eng ? 'is-warn' : undefined}>{eng ? 'Eng' : 'OK'}</b>
            <span>Last {d.server.last_pct} % · RAM {d.server.ram_pct} %{platte != null ? ` · Platte ${platte} %` : ''}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Container</span><b className={stehen.length ? 'is-warn' : undefined}>{d.container ? `${laufen.length} / ${container.length}` : '–'}</b>
            <span>{!d.container ? 'Docker nicht erreichbar' : stehen.length ? `gestoppt: ${stehen.slice(0, 2).map(c => c.name).join(', ')}${stehen.length > 2 ? ' …' : ''}` : 'alle laufen'}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Sicherungen</span><b className={sichOk.length < sicherungen.length ? 'is-warn' : undefined}>{w ? `${sichOk.length} / ${sicherungen.length}` : '–'}</b>
            <span>{juengste ? `letzte vor ${juengste.age_hours < 48 ? `${Math.round(juengste.age_hours)} Stunden` : `${Math.round(juengste.age_hours / 24)} Tagen`}` : 'keine gefunden'}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Zertifikate</span><b className={zert?.warn ? 'is-warn' : undefined}>{zert ? `${zert.days_left} Tage` : '–'}</b>
            <span>{zert ? `${zert.label} läuft zuerst ab` : 'keine gefunden'}</span></div>
        </div>
      </Panel>

      {/* Zwei Spalten, die unabhängig voneinander nach unten laufen: so bleibt neben einem langen Kasten kein großes Loch. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '3 1 480px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Panel title={dringend ? `Zu erledigen · ${dringend} dringend` : 'Zu erledigen'}>
            {d.aufgaben.length === 0
              ? <p className="ui-hint" style={{ padding: 16, fontSize: 15 }}>Nichts offen. Server, Dienste, Sicherungen, Shop und Microsoft 365 sind in Ordnung.</p>
              : d.aufgaben.map((a, i) => (
                <div key={i} className="ui-todo">
                  <span className={`ui-dot${a.ton === 'mute' ? '' : ` ui-dot--${a.ton}`}`} aria-hidden="true" />
                  <span>{a.ton === 'err' && <span className="sr-only">Dringend: </span>}{a.text}</span>
                  <Link className="ui-link" to={a.ziel}>{a.tun}</Link>
                </div>
              ))}
          </Panel>
          <Shopware shop={d.shop} />
        </div>
        <div style={{ flex: '2 1 340px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Panel id="dienste" title="Dienste">
            {!d.dienste ? <p className="ui-hint" style={{ padding: 16 }}>Nicht geprüft.</p> : (
              <table className="ui-table">
                <tbody>
                  {d.dienste.map(s => (
                    <tr key={s.id}>
                      <td><b>{s.name}</b><br /><span className="ui-table-sub">{s.host}{s.version ? ` · ${s.version}` : ''}</span></td>
                      <td className="r"><Tag tone={s.ok ? 'ok' : 'err'}>{s.ok ? 'läuft' : (s.fehler || 'Fehler')}</Tag></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Microsoft m={d.m365} />
        </div>
      </div>

      {/* Der Server-Kasten ist reine Auskunft und steht deshalb unten über die ganze Breite, seine drei Tabellen nebeneinander. */}
      <Server sys={sys} fehler={sysFehler} />
    </div>
  );
}
