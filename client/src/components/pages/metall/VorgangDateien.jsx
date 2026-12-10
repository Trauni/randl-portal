import { useState, useEffect, useRef } from 'react';
import { Panel, Tag } from '../../ui';
import { Meldung } from '../content/bausteine';

// Fotos & Dateien im Vorgangsdetail (#372): Upload (auch direkt mit der Handykamera), Vorschau,
// „Für Kunde sichtbar“ (Standard nur intern), Beschreibung, Löschen. Ablage im Portal, ein Ordner pro Vorgang.

const ERLAUBT = '.jpg,.jpeg,.png,.webp,.heic,.heif,.pdf,.dxf,.dwg,.step,.stp';
const MAX_MB = 25;
const ART = { foto: 'Foto', pdf: 'PDF', zeichnung: 'Zeichnung', cad: 'CAD', sonstiges: 'Datei' };
const fmt = d => d ? new Date(d).toLocaleString('de-DE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const groesse = b => b >= 1024 * 1024 ? `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

async function json(r) {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Fehler');
  return data;
}
const send = (url, method, body) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(json);

// Upload mit Fortschritt (fetch kennt keinen Upload-Fortschritt)
function hochladen(url, files, onProgress) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    files.forEach(f => fd.append('dateien', f, f.name));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = e => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* leer */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || (xhr.status === 413 ? 'Upload zu groß' : `Hochladen fehlgeschlagen (${xhr.status})`)));
    };
    xhr.onerror = () => reject(new Error('Verbindung abgebrochen'));
    xhr.send(fd);
  });
}

export default function VorgangDateien({ vorgangId }) {
  const [dateien, setDateien] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hinweis, setHinweis] = useState('');
  const [fortschritt, setFortschritt] = useState(null);
  const [busy, setBusy] = useState(null);
  const [ziehen, setZiehen] = useState(false);
  const kamera = useRef(null);
  const auswahl = useRef(null);

  const basis = '/api/metallarbeiten/dateien';
  const load = async () => {
    try { setDateien(await json(await fetch(`${basis}/vorgang/${vorgangId}`))); setError(''); }
    catch (e) { setError(`Dateien laden fehlgeschlagen: ${e.message}`); }
    finally { setLoading(false); }
  };
  useEffect(() => { setLoading(true); load(); }, [vorgangId]);

  const lade = async fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setError(''); setHinweis('');
    const zuGross = files.filter(f => f.size > MAX_MB * 1024 * 1024);
    const ok = files.filter(f => f.size <= MAX_MB * 1024 * 1024);
    if (!ok.length) { setError(`Größer als ${MAX_MB} MB: ${zuGross.map(f => f.name).join(', ')}`); return; }
    setFortschritt(0);
    try {
      const r = await hochladen(`${basis}/vorgang/${vorgangId}`, ok, setFortschritt);
      const abgelehnt = [...zuGross.map(f => `${f.name} (größer als ${MAX_MB} MB)`), ...(r.abgelehnt || []).map(a => `${a.dateiname} (${a.grund})`)];
      setHinweis(`${r.gespeichert?.length || 0} Datei(en) gespeichert – nur intern, bis du sie freigibst.`);
      if (abgelehnt.length) setError(`Nicht gespeichert: ${abgelehnt.join(', ')}`);
      await load();
    } catch (e) { setError(e.message); }
    finally {
      setFortschritt(null);
      if (kamera.current) kamera.current.value = '';
      if (auswahl.current) auswahl.current.value = '';
    }
  };

  const tu = async (key, fn) => {
    setBusy(key); setError('');
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(null); }
  };
  const sichtbar = d => tu(`s-${d.id}`, () => send(`${basis}/${d.id}/sichtbar`, 'PUT', { sichtbar: !d.fuer_kunde_sichtbar }));
  const beschreibung = d => {
    const t = window.prompt('Beschreibung (sieht auch der Kunde, wenn freigegeben):', d.beschreibung || '');
    if (t === null) return;
    tu(`b-${d.id}`, () => send(`${basis}/${d.id}/beschreibung`, 'PUT', { beschreibung: t }));
  };
  const loeschen = d => {
    if (!window.confirm(`„${d.dateiname}“ löschen?${d.fuer_kunde_sichtbar ? '\n\nDer Kunde sieht die Datei dann nicht mehr.' : ''}`)) return;
    tu(`l-${d.id}`, () => send(`${basis}/${d.id}`, 'DELETE'));
  };

  const freigegeben = dateien.filter(d => d.fuer_kunde_sichtbar).length;
  const laeuft = fortschritt !== null;

  const leer = text => <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>{text}</p>;

  return (
    <Panel className={ziehen ? 'vdd--drop' : ''} title="Fotos und Dateien"
      onDragOver={e => { e.preventDefault(); setZiehen(true); }}
      onDragLeave={() => setZiehen(false)}
      onDrop={e => { e.preventDefault(); setZiehen(false); if (!laeuft) lade(e.dataTransfer.files); }}
      actions={<>
        <span className="ui-table-sub" style={{ alignSelf: 'center' }}>{dateien.length ? `${dateien.length} · ${freigegeben} für den Kunden sichtbar` : 'Standard: nur intern'}</span>
        <input ref={kamera} type="file" accept="image/*" capture="environment" hidden onChange={e => lade(e.target.files)} />
        <input ref={auswahl} type="file" accept={ERLAUBT} multiple hidden onChange={e => lade(e.target.files)} />
        <button type="button" className="btn btn-primary btn-sm vdd-kamera" disabled={laeuft} onClick={() => kamera.current?.click()}>Foto aufnehmen</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={laeuft} onClick={() => auswahl.current?.click()}>Dateien wählen</button>
      </>}>

      {laeuft && <div className="vdd-progress" role="status"><div style={{ width: `${fortschritt}%` }} /><span>Lade hoch … {fortschritt} %</span></div>}
      {error && <Meldung msg={{ ok: false, text: error }} style={{ margin: '12px 14px 0' }} />}
      {hinweis && !error && <Meldung msg={{ ok: true, text: hinweis }} style={{ margin: '12px 14px 0' }} />}

      {loading ? leer('Lade Dateien…')
        : dateien.length === 0 ? leer(`Noch keine Dateien. Fotos, PDF, DXF/DWG oder STEP bis ${MAX_MB} MB – am PC auch per Ziehen und Ablegen.`)
        : (
          <div className="vdd-grid">
            {dateien.map(d => (
              <div key={d.id} className="vdd-item">
                <a className="vdd-thumb" href={`${basis}/${d.id}`} target="_blank" rel="noreferrer" title="Öffnen">
                  {d.vorschau ? <img src={`${basis}/${d.id}/vorschau`} alt={d.dateiname} loading="lazy" /> : <span className="vdd-ext">{ART[d.art] || 'Datei'}</span>}
                </a>
                <div className="vdd-info">
                  <a className="vdd-name" href={`${basis}/${d.id}?download=1`} title="Herunterladen">{d.dateiname}</a>
                  {d.beschreibung && <div style={{ fontSize: 14, color: 'var(--text2)', overflowWrap: 'anywhere' }}>{d.beschreibung}</div>}
                  <div className="ui-table-sub">{groesse(d.groesse_bytes)} · {fmt(d.hochgeladen_am)}{d.quelle === 'kunde' ? ' · vom Kunden' : d.hochgeladen_von_name ? ` · ${d.hochgeladen_von_name}` : ''}</div>
                  <div><Tag tone={d.fuer_kunde_sichtbar ? 'ok' : 'mute'}>{d.fuer_kunde_sichtbar ? 'Kunde sieht es' : 'nur intern'}</Tag></div>
                </div>
                <div className="vdd-acts">
                  <label className="ui-check" style={{ fontSize: 14 }} title={d.fuer_kunde_sichtbar && d.sichtbar_geaendert_von_name ? `freigegeben von ${d.sichtbar_geaendert_von_name}` : undefined}>
                    <input type="checkbox" checked={d.fuer_kunde_sichtbar} disabled={!!busy} onChange={() => sichtbar(d)} />
                    <span>{busy === `s-${d.id}` ? '…' : 'Für Kunde sichtbar'}</span>
                  </label>
                  <span className="ui-aktionen" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => beschreibung(d)}>Beschreibung</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => loeschen(d)}>Löschen</button>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      <style>{css}</style>
    </Panel>
  );
}

const css = `
  .vdd--drop{border-color:var(--r);box-shadow:0 0 0 2px color-mix(in srgb, var(--r) 22%, transparent);}
  .vdd-progress{position:relative;margin:12px 14px 0;height:26px;border-radius:8px;background:var(--bg2);border:1px solid var(--border);overflow:hidden;}
  .vdd-progress div{position:absolute;inset:0 auto 0 0;background:color-mix(in srgb, var(--r) 30%, transparent);transition:width .2s;}
  .vdd-progress span{position:relative;display:block;text-align:center;font-size:13px;line-height:24px;color:var(--text1);}
  .vdd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;padding:14px;}
  .vdd-item{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:8px;background:var(--bg2);overflow:hidden;min-width:0;}
  .vdd-thumb{display:flex;align-items:center;justify-content:center;aspect-ratio:4/3;background:var(--bg3);overflow:hidden;text-decoration:none;}
  .vdd-thumb img{width:100%;height:100%;object-fit:cover;display:block;}
  .vdd-ext{font-family:var(--font-head);font-size:22px;font-weight:700;color:var(--text2);}
  .vdd-info{padding:10px 12px 4px;display:flex;flex-direction:column;gap:4px;min-width:0;}
  .vdd-name{font-size:15px;font-weight:600;color:var(--text1);text-decoration:none;overflow-wrap:anywhere;}
  .vdd-name:hover{text-decoration:underline;}
  .vdd-acts{display:flex;flex-direction:column;gap:8px;padding:8px 12px 12px;margin-top:auto;}
  @media (min-width:761px){ .btn.vdd-kamera{display:none;} }
`;
