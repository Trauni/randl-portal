import { useState, useEffect, useCallback, useRef } from 'react';
import { Tag } from '../../../ui';
import { wawi } from '../../wawi/wawiApi';

/** #682 PR 8: Bilder eines Artikels. Hochladen, Vorschaubild wählen, löschen (artikel.bearbeiten). */
export default function BilderTab({ artikel, canEdit, onGeaendert }) {
  const [bilder, setBilder] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const eingabe = useRef(null);
  const nr = encodeURIComponent(artikel.artikel_nr);

  const laden = useCallback(() => {
    wawi(`/artikel/${nr}/bilder`).then((d) => setBilder(d.bilder)).catch((e) => setMsg({ fehler: e.message }));
  }, [nr]);
  useEffect(() => { laden(); }, [laden]);

  const hochladen = async (dateien) => {
    if (!dateien?.length) return;
    setBusy(true); setMsg(null);
    try {
      const fd = new FormData();
      for (const f of dateien) fd.append('bilder', f);
      const r = await fetch(`/api/wawi/artikel/${nr}/bilder`, { method: 'POST', body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Fehler ' + r.status);
      const abgelehnt = d.abgelehnt?.length ? ` Nicht übernommen: ${d.abgelehnt.map((a) => `${a.dateiname} (${a.grund})`).join(', ')}.` : '';
      setMsg(d.gespeichert?.length ? { ok: `${d.gespeichert.length} Bild${d.gespeichert.length === 1 ? '' : 'er'} gespeichert.${abgelehnt}` } : { fehler: `Kein Bild gespeichert.${abgelehnt}` });
      laden(); onGeaendert?.();
    } catch (e) { setMsg({ fehler: e.message }); } finally {
      setBusy(false);
      if (eingabe.current) eingabe.current.value = '';
    }
  };
  const aktion = async (pfad, methode, text) => {
    setMsg(null);
    try { await wawi(pfad, methode); setMsg({ ok: text }); laden(); onGeaendert?.(); } catch (e) { setMsg({ fehler: e.message }); }
  };

  if (!artikel.im_stamm) return <p style={{ margin: '14px 0' }}>Nur für Artikel im Stamm.</p>;
  return (
    <div>
      <p className="ui-table-sub" style={{ margin: '12px 0' }}>
        Fotos für Lager und Fahrer: woran man den Artikel im Regal erkennt. Die Bilder im Shop sind davon getrennt.
        {canEdit ? ' JPEG, PNG, WebP oder HEIC, höchstens 15 MB, bis zu 10 auf einmal.' : ' Hochladen dürfen Personen mit dem Recht „Artikel bearbeiten“.'}
      </p>
      {canEdit && (
        <div style={{ marginBottom: 14 }}>
          <input ref={eingabe} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple disabled={busy}
            onChange={(e) => hochladen([...e.target.files])} aria-label="Bilder hochladen" />
          {busy && <span className="ui-table-sub" style={{ marginLeft: 10 }}>Lade hoch …</span>}
        </div>
      )}
      {msg?.fehler && <div className="alert alert-error" role="alert" style={{ marginBottom: 10 }}>✗ {msg.fehler}</div>}
      {msg?.ok && <div className="alert alert-success" style={{ marginBottom: 10 }}>{msg.ok}</div>}
      {!bilder && !msg?.fehler && <p style={{ color: 'var(--text3)' }}>Lade …</p>}
      {bilder && !bilder.length && <p style={{ color: 'var(--text3)', margin: '14px 0' }}>Noch kein Bild.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))', gap: 14 }}>
        {bilder?.map((b) => (
          <figure key={b.id} style={{ margin: 0, border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden', background: 'var(--bg2)' }}>
            <a href={`/api/wawi/bilder/${b.id}`} target="_blank" rel="noreferrer">
              {b.hat_vorschau || b.mime_typ !== 'image/heic'
                ? <img src={`/api/wawi/bilder/${b.id}/vorschau`} alt={b.dateiname} loading="lazy" style={{ width: '100%', aspectRatio: '1', objectFit: 'contain', display: 'block', background: '#fff' }} />
                : <div style={{ aspectRatio: '1', display: 'grid', placeItems: 'center', color: 'var(--text3)' }}>keine Vorschau</div>}
            </a>
            <figcaption style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <span style={{ overflowWrap: 'anywhere' }}>{b.dateiname} {b.vorschaubild && <Tag tone="ok">Vorschaubild</Tag>}</span>
              {canEdit && (
                <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {!b.vorschaubild && <button className="btn btn-secondary btn-sm" onClick={() => aktion(`/bilder/${b.id}/vorschaubild`, 'PUT', 'Vorschaubild gesetzt.')}>Als Vorschaubild</button>}
                  <button className="btn btn-secondary btn-sm" onClick={() => window.confirm(`${b.dateiname} löschen?`) && aktion(`/bilder/${b.id}`, 'DELETE', 'Bild gelöscht.')}>Löschen</button>
                </span>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
