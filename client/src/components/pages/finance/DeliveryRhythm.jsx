import { useState, useEffect } from 'react';
import { useAuth } from '../../../context/AuthContext';
import ProductSearch from './ProductSearch';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt, Feld } from '../content/bausteine';
import { euro, alsMeldung, KASTEN, KundenSuche } from './gemeinsam';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe und API-Aufrufe unverändert.

// 1. Woche = gerade KW, 2. Woche = ungerade KW (Festlegung 08.10.2026, gasshop #230)
const RHYTHMUS_LABELS = { woechentlich: 'Wöchentlich', woche_1: '1. Woche', woche_2: '2. Woche', alle_3: 'Alle 3 Wochen', alle_4: 'Alle 4 Wochen' };
const RHYTHMUS_HINTS = { woche_1: 'gerade KW', woche_2: 'ungerade KW', alle_3: 'ab Start-KW', alle_4: 'ab Start-KW' };
const RHYTHMUS_KEYS = ['woechentlich', 'woche_1', 'woche_2', 'alle_3', 'alle_4'];
const NEEDS_START = { alle_3: true, alle_4: true };

// Montag einer Woche als 'YYYY-MM-DD' <-> Wert für <input type="week"> ('YYYY-Www')
function isoWeekOf(dateStr) {
  const d = new Date(String(dateStr).slice(0, 10) + 'T00:00:00Z');
  const x = new Date(d); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7) + 3);
  const y = x.getUTCFullYear(), jan4 = new Date(Date.UTC(y, 0, 4));
  const w = 1 + Math.round(((x - jan4) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return { year: y, week: w };
}
function weekInputValue(dateStr) {
  if (!dateStr) return '';
  const { year, week } = isoWeekOf(dateStr);
  return year + '-W' + String(week).padStart(2, '0');
}
function mondayFromWeekInput(v) {
  const m = /^(\d{4})-W(\d{2})$/.exec(v || '');
  if (!m) return null;
  const jan4 = new Date(Date.UTC(+m[1], 0, 4));
  const mon1 = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86400000);
  return new Date(mon1.getTime() + (+m[2] - 1) * 7 * 86400000).toISOString().slice(0, 10);
}
function fmtNext(next) {
  if (!next) return '–';
  const d = new Date(next.monday + 'T00:00:00Z');
  return 'KW ' + next.week + ' (ab ' + d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }) + ')';
}
const EMPTY_ITEM = { productName:'', articleNumber:'', quantity:1, unitPriceNet:0, emptyReturn:0 };

const tagDe = (d) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '');

function AussetzenEditor({ entry, onSave, onCancel }) {
  const [von, setVon] = useState(entry.aussetzen_von ? entry.aussetzen_von.slice(0,10) : '');
  const [bis, setBis] = useState(entry.aussetzen_bis ? entry.aussetzen_bis.slice(0,10) : '');
  const [notiz, setNotiz] = useState(entry.notiz || '');
  return (
    <div className="ui-form" style={{ gap: 10 }}>
      <div className="ui-aktionen">
        <Feld label="Von" flex="1 1 130px"><input className="form-input" type="date" value={von} onChange={e => setVon(e.target.value)}/></Feld>
        <Feld label="Bis" flex="1 1 130px"><input className="form-input" type="date" value={bis} onChange={e => setBis(e.target.value)}/></Feld>
      </div>
      <Feld label="Notiz" breite="100%"><input className="form-input" value={notiz} onChange={e => setNotiz(e.target.value)} placeholder="z. B. Urlaub"/></Feld>
      <div className="ui-aktionen" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Abbrechen</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onSave({ aussetzen_von: von || null, aussetzen_bis: bis || null, notiz: notiz || null })}>Speichern</button>
      </div>
    </div>
  );
}

function ItemsEditor({ items, onChange }) {
  const setItem = (i, k, v) => onChange(items.map((it, idx) => idx === i ? { ...it, [k]: v } : it));
  return (
    <div className="ui-form" style={{ gap: 10 }}>
      {items.map((item, i) => (
        <div key={i} className="ui-form" style={{ ...KASTEN, background: 'var(--bg1)', gap: 8 }}>
          <Feld label="Artikel" breite="100%">
            <ProductSearch value={item.productName}
              onChange={v => setItem(i, 'productName', v)}
              onSelect={p => onChange(items.map((it,idx) => idx===i ? { ...it, product_id:p.articleNumber, productName:p.name, articleNumber:p.articleNumber, unitPriceNet:p.price } : it))}/>
          </Feld>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr)) auto', gap: 8, alignItems: 'end' }}>
            {[['quantity', 'Menge', 1, v => parseInt(v)||0], ['unitPriceNet', 'Preis netto', 0.01, v => parseFloat(v)||0], ['emptyReturn', 'Leergut', 1, v => parseInt(v)||0]].map(([k, label, step, conv]) => (
              <Feld key={k} label={label} breite="100%">
                <input className="form-input" type="number" min="0" step={step} value={item[k]} onChange={e => setItem(i, k, conv(e.target.value))}/>
              </Feld>
            ))}
            <button type="button" className="btn btn-ghost" title="Artikel entfernen" aria-label={`Position ${i + 1} entfernen`} onClick={() => onChange(items.filter((_,idx) => idx!==i))}>✕</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} onClick={() => onChange([...items, { ...EMPTY_ITEM }])}>+ Artikel</button>
    </div>
  );
}

function CustomerCard({ entry, onUpdate, onRemove, onSend }) {
  const [editingAus, setEditingAus] = useState(false);
  const [editingItems, setEditingItems] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState('');
  const items = Array.isArray(entry.items) ? entry.items : (typeof entry.items === 'string' ? JSON.parse(entry.items || '[]') : []);
  const isAussetzend = entry.aussetzen_von && entry.aussetzen_bis;
  const totalNet = items.reduce((s,i) => s + (parseFloat(i.unitPriceNet)||0)*(parseInt(i.quantity)||0), 0);

  const handleSend = async () => {
    setSending(true); setSendMsg('');
    try {
      await onSend(entry.customer_id);
      setSendMsg('✓ Bestellung angelegt');
    } catch(e) { setSendMsg('✗ ' + e.message); }
    finally { setSending(false); }
  };

  const name = entry.company_name || entry.name;
  return (
    <div className="ui-form" style={{ ...KASTEN, padding: 14, gap: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          <b style={{ fontSize: 16, color: 'var(--text1)' }}>{name}</b>
          <div className="ui-table-sub">{entry.lexware_customer_number || entry.customer_number} · {entry.billing_zip} {entry.billing_city}</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" title="Aus der Rhythmus-Planung entfernen" aria-label={`${name} aus der Planung entfernen`} onClick={() => onRemove(entry.customer_id)}>✕</button>
      </div>

      <div className="ui-aktionen">
        <select className="form-select" style={{ width: 'auto' }} aria-label={`Rhythmus für ${name}`} value={entry.rhythmus} onChange={e => onUpdate(entry.customer_id, { rhythmus: e.target.value })}>
          {RHYTHMUS_KEYS.map(k => <option key={k} value={k}>{RHYTHMUS_LABELS[k]}</option>)}
        </select>
        {NEEDS_START[entry.rhythmus] && (
          <label className="ui-check" style={{ cursor: 'default' }}>
            ab
            <input className="form-input" type="week" style={{ width: 'auto', height: 'auto' }} value={weekInputValue(entry.start_kw)} onChange={e => { const m = mondayFromWeekInput(e.target.value); if (m) onUpdate(entry.customer_id, { start_kw: m }); }}/>
          </label>
        )}
        <button type="button" className="btn btn-secondary btn-sm" aria-expanded={editingAus} onClick={() => setEditingAus(e => !e)}>{isAussetzend ? 'Aussetzen ändern' : 'Aussetzen'}</button>
      </div>
      <div style={{ fontSize: 15, color: 'var(--text2)' }}>Nächster Rhythmus: <b style={{ color: 'var(--text1)' }}>{fmtNext(entry.next)}</b></div>
      {entry.updated_source === 'shop' && (
        <div className="ui-aktionen" style={{ gap: 8 }}><Tag tone="warn">vom Kunden geändert</Tag>{entry.updated_at && <span className="ui-table-sub">am {new Date(entry.updated_at).toLocaleString('de-DE', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })}</span>}</div>
      )}
      {isAussetzend && !editingAus && (
        <div className="ui-aktionen" style={{ gap: 8 }}>
          <Tag tone="warn">setzt aus</Tag>
          <span style={{ fontSize: 14, color: 'var(--text1)' }}>{tagDe(entry.aussetzen_von)} – {tagDe(entry.aussetzen_bis)}{entry.notiz ? ' · ' + entry.notiz : ''}</span>
        </div>
      )}
      {editingAus && <AussetzenEditor entry={entry} onCancel={() => setEditingAus(false)}
        onSave={(data) => { onUpdate(entry.customer_id, data); setEditingAus(false); }}/>}

      <div className="ui-form" style={{ borderTop: '1px solid var(--border)', paddingTop: 10, gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <button type="button" className="ui-klapp" style={{ padding: 0, width: 'auto' }} aria-expanded={editingItems} onClick={() => setEditingItems(e => !e)}>
            {editingItems ? '▾' : '▸'} Übliche Bestellung {items.length > 0 && `(${items.length})`}
          </button>
          {items.length > 0 && !editingItems && <b style={{ fontSize: 15, color: 'var(--text1)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{euro(totalNet)}</b>}
        </div>
        {!editingItems && items.length > 0 && (
          <div style={{ fontSize: 14, color: 'var(--text2)' }}>
            {items.map((i,idx) => <div key={idx}>{i.quantity}× {i.productName}</div>)}
          </div>
        )}
        {editingItems && (
          <ItemsEditor items={items.length ? items : [{ ...EMPTY_ITEM }]}
            onChange={(newItems) => onUpdate(entry.customer_id, { items: newItems })}/>
        )}
        <div className="ui-aktionen">
          <button type="button" className="btn btn-secondary btn-sm" disabled={sending || items.length === 0} onClick={handleSend}
            title={items.length === 0 ? 'Zuerst die übliche Bestellung erfassen' : 'Legt die übliche Bestellung jetzt an'}>{sending ? '…' : 'Senden'}</button>
          <Meldung msg={alsMeldung(sendMsg)} style={{ padding: '4px 10px' }} />
        </div>
      </div>
    </div>
  );
}

export default function DeliveryRhythm() {
  const { user } = useAuth();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [addingTo, setAddingTo] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/finance/delivery-rhythm');
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setEntries(d.entries || []);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const patchEntry = async (customerId, changes) => {
    const current = entries.find(e => e.customer_id === customerId) || {};
    const body = { rhythmus: current.rhythmus, start_kw: current.start_kw, aussetzen_von: current.aussetzen_von, aussetzen_bis: current.aussetzen_bis, notiz: current.notiz, ...changes };
    setEntries(prev => prev.map(e => e.customer_id === customerId ? { ...e, ...body } : e));
    const r = await fetch('/api/finance/delivery-rhythm/' + customerId, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
    // Antwort enthält Start-KW und nächste Liefer-KW vom Server
    const d = await r.json().catch(() => ({}));
    if (d.entry) setEntries(prev => prev.map(e => e.customer_id === customerId ? { ...e, ...d.entry } : e));
  };

  const removeEntry = async (customerId) => {
    if (!confirm('Kunde aus der Rhythmus-Planung entfernen?')) return;
    setEntries(prev => prev.filter(e => e.customer_id !== customerId));
    await fetch('/api/finance/delivery-rhythm/' + customerId, { method:'DELETE' });
  };

  const addCustomer = async (customer, rhythmus) => {
    setAddingTo(null);
    const body = { rhythmus, aussetzen_von: null, aussetzen_bis: null, notiz: null, items: [] };
    const r = await fetch('/api/finance/delivery-rhythm/' + customer.id, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
    const d = await r.json();
    if (!d.error) load();
  };

  const sendOrder = async (customerId) => {
    const createdBy = user?.username || user?.fullName || 'Mitarbeiter';
    const r = await fetch('/api/finance/delivery-rhythm/' + customerId + '/send', {
      method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ created_by: createdBy })
    });
    const d = await r.json();
    if (d.error) throw new Error(d.error);
  };

  if (loading) return <Laedt />;

  return (
    <div className="ui-form" style={{ gap: 16, maxWidth: 1500 }}>
      {addingTo && <KundenSuche titel="Kunde hinzufügen" onClose={() => setAddingTo(null)} onSelect={(c) => addCustomer(c, addingTo)}/>}
      <Seitenkopf titel="Lieferrhythmus" text={`Stammkunden nach Lieferrhythmus, ${entries.length} zugeordnet. 1. Woche = gerade KW, 2. Woche = ungerade KW. Kunden können ihren Rhythmus im Shop selbst ändern.`} />
      {error && <Meldung msg={{ ok: false, text: '✗ ' + error }} />}
      {RHYTHMUS_KEYS.map(key => {
        const gruppe = entries.filter(e => e.rhythmus === key);
        return (
          <Panel key={key}
            title={<>{RHYTHMUS_LABELS[key]} <span className="ui-table-sub" style={{ fontFamily: 'var(--font-body)', fontWeight: 400, marginLeft: 6 }}>{[RHYTHMUS_HINTS[key], `${gruppe.length} ${gruppe.length === 1 ? 'Kunde' : 'Kunden'}`].filter(Boolean).join(' · ')}</span></>}
            actions={<button type="button" className="btn btn-secondary btn-sm" aria-label={`Kunde zu „${RHYTHMUS_LABELS[key]}“ hinzufügen`} onClick={() => setAddingTo(key)}>+ Kunde</button>}>
            <div className="ui-panel-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 12, alignItems: 'start' }}>
              {gruppe.map(e => (
                <CustomerCard key={e.customer_id} entry={e} onUpdate={patchEntry} onRemove={removeEntry} onSend={sendOrder}/>
              ))}
              {gruppe.length === 0 && <span className="ui-table-sub">Keine Kunden.</span>}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
