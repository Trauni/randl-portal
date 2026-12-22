// Mitteilungen an alle Shop-Kunden (gasshop #283)
// Kunden sehen sie im Shop über die Glocke; neueste ungelesene zusätzlich als Hinweis.
import { useState, useEffect } from 'react';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt } from '../content/bausteine';

const CATEGORIES = [['info', 'Info'], ['preise', 'Preise'], ['lieferung', 'Lieferung'], ['wichtig', 'Wichtig']];
const CAT_LABEL = Object.fromEntries(CATEGORIES);

// Datum aus der DB -> Wert für <input type="datetime-local"> (lokale Zeit)
function toLocalInput(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d)) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmt(v) {
  if (!v) return '';
  return new Date(v).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function status(n) {
  const now = Date.now();
  if (new Date(n.visible_from).getTime() > now) return { text: 'geplant', tone: 'warn' };
  if (n.visible_until && new Date(n.visible_until).getTime() <= now) return { text: 'abgelaufen', tone: 'mute' };
  return { text: 'sichtbar', tone: 'ok' };
}

const EMPTY = { title: '', body: '', category: 'info', visible_from: '', visible_until: '', pinned: false, notify_mail: true };

function NewsForm({ initial, onSave, onCancel, saving, error }) {
  const [f, setF] = useState(() => initial ? {
    title: initial.title, body: initial.body, category: initial.category,
    visible_from: toLocalInput(initial.visible_from), visible_until: toLocalInput(initial.visible_until), pinned: !!initial.pinned, notify_mail: true,
  } : { ...EMPTY, visible_from: toLocalInput(new Date()) });
  // Mail geht automatisch raus, sobald die Mitteilung sichtbar wird – danach gibt es nichts mehr abzuwählen
  const mailOffen = !initial || !initial.mailed_at;
  const upd = k => e => setF(p => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  function submit(e) {
    e.preventDefault();
    onSave({
      title: f.title, body: f.body, category: f.category, pinned: f.pinned, notify_mail: !mailOffen || f.notify_mail,
      visible_from: f.visible_from ? new Date(f.visible_from).toISOString() : null,
      visible_until: f.visible_until ? new Date(f.visible_until).toISOString() : null,
    });
  }
  return (
    <Panel title={initial ? 'Mitteilung bearbeiten' : 'Neue Mitteilung'}>
      <form onSubmit={submit} className="ui-panel-body ui-form">
        <label>
          <span className="form-label">Titel</span>
          <input className="form-input" value={f.title} onChange={upd('title')} maxLength={140} required autoFocus placeholder="z. B. Neue Preise ab 1. November" />
        </label>
        <div>
          <label>
            <span className="form-label">Text</span>
            <textarea className="form-textarea" style={{ minHeight: 120 }} value={f.body} onChange={upd('body')} maxLength={4000} required />
          </label>
          <p className="ui-hint" style={{ marginTop: 4 }}>
            Link: <code>[Linktext](https://…)</code> · Shop-Seite: <code>[Profil öffnen](#profile)</code>, auch <code>#orders</code>, <code>#rhythm</code>, <code>#contact</code>
          </p>
        </div>
        <div className="ui-spalten">
          <label>
            <span className="form-label">Kategorie</span>
            <select className="form-select" value={f.category} onChange={upd('category')}>
              {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label>
            <span className="form-label">Sichtbar ab</span>
            <input type="datetime-local" className="form-input" value={f.visible_from} onChange={upd('visible_from')} />
          </label>
          <label>
            <span className="form-label">Sichtbar bis (optional)</span>
            <input type="datetime-local" className="form-input" value={f.visible_until} onChange={upd('visible_until')} />
          </label>
        </div>
        <label className="ui-check"><input type="checkbox" checked={f.pinned} onChange={upd('pinned')} /> Oben anheften</label>
        {mailOffen && (
          <div>
            <label className="ui-check"><input type="checkbox" checked={f.notify_mail} onChange={upd('notify_mail')} /> Kunden per E-Mail benachrichtigen</label>
            <p className="ui-hint" style={{ margin: '4px 0 0 26px' }}>Geht ohne Preise und ohne Text an alle Kunden mit Mailadresse, die es nicht abbestellt haben – sobald die Mitteilung sichtbar ist.</p>
          </div>
        )}
        {error && <Meldung msg={{ ok: false, text: '✗ ' + error }} />}
        <div className="ui-aktionen">
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Speichere…' : 'Speichern'}</button>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>Abbrechen</button>
        </div>
      </form>
    </Panel>
  );
}

export default function ShopNews({ reiter }) {
  const [news, setNews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | id
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  async function load() {
    setLoading(true); setLoadError('');
    try {
      const r = await fetch('/api/finance/news');
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Laden fehlgeschlagen');
      setNews(d.news || []);
    } catch (e) { setLoadError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function save(data) {
    setSaving(true); setFormError('');
    try {
      const isNew = editing === 'new';
      const r = await fetch('/api/finance/news' + (isNew ? '' : '/' + editing), {
        method: isNew ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Speichern fehlgeschlagen');
      setEditing(null);
      await load();
    } catch (e) { setFormError(e.message); }
    finally { setSaving(false); }
  }

  async function remove(n) {
    if (!window.confirm(`Mitteilung „${n.title}“ wirklich löschen? Kunden sehen sie dann nicht mehr.`)) return;
    const r = await fetch('/api/finance/news/' + n.id, { method: 'DELETE' });
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert(d.error || "Löschen fehlgeschlagen"); return; }
    load();
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1400 }}>
      <Seitenkopf titel="Kunden" text="Mitteilungen an alle Kunden im Shop (Glocke). Die neueste ungelesene erscheint zusätzlich auf der Startseite.">
        {editing === null && <button type="button" className="btn btn-primary" onClick={() => { setEditing('new'); setFormError(''); }}>+ Neue Mitteilung</button>}
      </Seitenkopf>
      {reiter}

      {editing === 'new' && <NewsForm onSave={save} onCancel={() => setEditing(null)} saving={saving} error={formError} />}
      {loading && <Laedt />}
      {loadError && <Meldung msg={{ ok: false, text: '✗ ' + loadError }} />}
      {!loading && !loadError && news.length === 0 && editing !== 'new' && (
        <Panel><div className="ui-panel-body" style={{ color: 'var(--text2)', fontSize: 15 }}>Noch keine Mitteilungen.</div></Panel>
      )}

      {news.map(n => editing === n.id ? (
        <NewsForm key={n.id} initial={n} onSave={save} onCancel={() => setEditing(null)} saving={saving} error={formError} />
      ) : (
        <Panel key={n.id} title={n.title} actions={editing === null && (
          <>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setEditing(n.id); setFormError(''); }}>Bearbeiten</button>
            <button type="button" className="btn btn-secondary btn-sm" style={{ color: 'var(--red2)' }} onClick={() => remove(n)}>Löschen</button>
          </>
        )}>
          <div className="ui-panel-body" style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Tag tone={status(n).tone}>{status(n).text}</Tag>
              <Tag tone={n.category === 'wichtig' ? 'err' : 'mute'}>{CAT_LABEL[n.category] || n.category}</Tag>
              {n.pinned && <Tag>angeheftet</Tag>}
              {n.mailed_at && <Tag>Mail erledigt</Tag>}
              <span className="ui-table-sub">
                ab {fmt(n.visible_from)}{n.visible_until ? ' bis ' + fmt(n.visible_until) : ''} · gelesen von {n.read_count || 0} Kunden
              </span>
            </div>
            <div style={{ color: 'var(--text1)', fontSize: 15, whiteSpace: 'pre-wrap', maxWidth: 900 }}>{n.body}</div>
            {n.updated_by && <span className="ui-table-sub">zuletzt geändert von {n.updated_by}</span>}
          </div>
        </Panel>
      ))}
    </div>
  );
}
