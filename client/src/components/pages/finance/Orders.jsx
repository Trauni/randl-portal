import { useState, useEffect, useCallback } from 'react';
import { NewOrderModal } from './Customers';
import ProductSearch from './ProductSearch';
import { BelegeZu, BelegPopup } from './BelegPopup';
import BelegErfassen from './BelegErfassen';
import { Panel, Tag, SelectionBar } from '../../ui';
import { Seitenkopf, Meldung, Laedt, Feld } from '../content/bausteine';
import { datumDe, euro, alsMeldung, ANGABEN, KASTEN, H3, CB, WARNUNG, Modal, Angabe, KundenSuche, frageSchonAusgeliefert } from './gemeinsam';
import { bereinigePositionen, positionMengeText } from '../../../utils/bestellPositionen';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe und API-Aufrufe unverändert.

const nr = (o) => o.id?.slice(-8).toUpperCase();

function channelLabel(o) {
  const who = o.created_by ? ` ${o.created_by}` : '';
  if (o.order_channel === 'mobile') return `Mobile${who}`;
  if (o.order_channel === 'portal') return `Portal${who}`;
  return 'Shop';
}
// #663: Bestellung nur als PDF – noch ohne Artikel; geht erst nach dem Erfassen an SER und Lexware
function ohneArtikel(order) {
  let items = order?.items;
  if (typeof items === 'string') { try { items = JSON.parse(items); } catch { items = []; } }
  return !(Array.isArray(items) && items.length > 0);
}
function OrderStatusBadge({ order }) {
  const cfg = {
    bestellt:     { tone:'mute', label:'Bestellt' },
    uebermittelt: { tone:'warn', label:'SER übermittelt' },
    akzeptiert:   { tone:'ok',   label:'SER akzeptiert' },
    abgelehnt:    { tone:'err',  label:'SER abgelehnt' },
    storniert:    { tone:'mute', label:'Storniert' },
    erfassen:     { tone:'warn', label:'PDF – Artikel erfassen' },
  };
  let key = 'bestellt';
  if (order.status === 'cancelled') key = 'storniert';
  // #663: Bestellung nur als PDF eingegangen, Artikel noch nicht erfasst
  else if (ohneArtikel(order)) key = 'erfassen';
  else if (order.ser_status === 'ok') key = 'akzeptiert';
  else if (order.ser_status === 'err' || order.ser_status === 'upload_error') key = 'abgelehnt';
  else if (order.ser_status === 'pending') key = 'uebermittelt';
  const c = cfg[key];
  return <Tag tone={c.tone}>{c.label}</Tag>;
}

const ABGEHOLT_TITEL = 'Kunde hat am Lager abgeholt: Beleg anlegen, vom Lager abbuchen, danach an Lexware';
// Stand in der Disposition und Knopf zum Umschalten. Ändert nur die Dispo-Liste im Portal, nicht Shop oder SER.
function DispoStand({ stand, busy, onSetze, onAbgeholt }) {
  if (!stand) return <span className="ui-table-sub">—</span>;
  const datum = iso => new Date(iso).toLocaleDateString('de-DE', { day:'2-digit', month:'2-digit' });
  if (stand.status === 'tour') return <span title={`Tour vom ${datum(stand.tour.datum + 'T12:00:00')}`}>in Tour „{stand.tour.bezeichnung}“{stand.beleg && <Tag tone="warn">auch Beleg {stand.beleg}</Tag>}</span>;
  const offen = stand.status === 'offen';
  const text = offen ? 'offen' : stand.status === 'ausgeliefert' ? 'ausgeliefert' : stand.grund;
  // #724: Beleg am PC erfasst. Wieder offen wird die Bestellung nur über den Storno des Belegs.
  if (stand.beleg) return <span title={stand.am ? `erfasst am ${datum(stand.am)}${stand.von ? ` von ${stand.von}` : ''}` : undefined}><Tag tone="mute">Beleg {stand.beleg}</Tag></span>;
  return (
    <span className="ui-aktionen" style={{ gap: 8, flexWrap: 'nowrap' }}>
      <span title={stand.am ? `vermerkt am ${datum(stand.am)}${stand.von ? ` von ${stand.von}` : ''}` : undefined}><Tag tone={offen ? 'warn' : 'mute'}>{text}</Tag></span>
      {offen && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onAbgeholt} title={ABGEHOLT_TITEL}>Abgeholt</button>}
      <button type="button" className="btn btn-secondary btn-sm" style={{ whiteSpace: 'nowrap' }} disabled={busy} onClick={() => { if (!offen || frageSchonAusgeliefert()) onSetze(offen ? 'ausgeliefert' : 'offen'); }}
        title={offen ? 'Mit SER gefahren: nur aus der Dispo-Liste nehmen, bucht weder Lager noch Lexware' : 'In die Dispo-Liste holen'}>
        {busy ? '…' : offen ? 'Schon ausgeliefert' : 'Dispo noch offen'}</button>
    </span>
  );
}

// Was mit der Tour passiert ist, in der die Bestellung steckt (Feld „dispo“ aus PUT und DELETE)
function DispoHinweis({ dispo }) {
  if (!dispo?.achtung) return null;
  return (
    <div className="ui-meldung" role="alert" style={{ ...WARNUNG, display: 'block' }}>
      <b>Tour beachten:</b> {dispo.text}
      {dispo.aenderungen?.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>{dispo.aenderungen.map(t => <li key={t}>{t}</li>)}</ul>}
    </div>
  );
}

function EditOrderModal({ order, onClose, onSaved }) {
  const [items, setItems] = useState(() => {
    const it = typeof order.items === 'string' ? JSON.parse(order.items) : order.items;
    // #663: Bestellung nur als PDF – mit einer leeren Zeile starten
    return (it && it.length) ? it : [{ product_id:'', productName:'', articleNumber:'', quantity:'', unitPriceNet:0, emptyReturn:'' }];
  });
  const [note, setNote] = useState(order.delivery_note || '');
  const [kundenNr, setKundenNr] = useState(order.kunden_bestellnr || ''); // #663
  const [addrId, setAddrId] = useState(order.delivery_address_id || '');
  const [addresses, setAddresses] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg,  setMsg]  = useState('');
  const [dispo, setDispo] = useState(null); // Hinweis zur Tour, den das Büro lesen muss: dann nicht von selbst schließen

  useEffect(() => {
    if (!order.customer_id) return;
    fetch('/api/finance/orders/customer/' + order.customer_id + '/delivery-addresses')
      .then(r => r.json())
      .then(d => {
        const list = Array.isArray(d) ? d : (Array.isArray(d?.deliveryAddresses) ? d.deliveryAddresses : []);
        setAddresses(list);
      })
      .catch(() => setAddresses([]));
  }, [order.customer_id]);

  const setItem = (i, k, v) => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, [k]: v } : it));

  const totalNet = items.reduce((s, i) => s + (parseFloat(i.unitPriceNet)||0) * (parseInt(i.quantity)||0), 0);

  const save = async () => {
    const { items: cleanItems, fehler } = bereinigePositionen(items);
    if (fehler) return setMsg('✗ ' + fehler);
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/finance/orders/' + order.id, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: cleanItems, delivery_note: note, delivery_address_id: addrId || null, kunden_bestellnr: kundenNr.trim() || null })
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setMsg('✓ Gespeichert.' + (d.dispo && !d.dispo.achtung ? ' ' + d.dispo.text : ''));
      if (d.dispo?.achtung) setDispo(d.dispo);
      else setTimeout(onSaved, d.dispo ? 1800 : 600);
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(false); }
  };

  if (dispo) return (
    <Modal title={'Bestellung #' + nr(order) + ' gespeichert'} onClose={onSaved}>
      <DispoHinweis dispo={dispo} />
      <div className="ui-aktionen"><button type="button" className="btn btn-primary" onClick={onSaved}>Verstanden</button></div>
    </Modal>
  );

  return (
    <Modal title={'Bestellung bearbeiten #' + nr(order)} onClose={onClose} breite={880}>
      {order.ser_status && !['none', 'upload_error'].includes(order.ser_status) && (
        <div className="ui-meldung" style={WARNUNG}>Die Bestellung wurde bereits an SER übermittelt. Eine Änderung hier löst automatisch eine erneute Übertragung aus.</div>
      )}
      {items.map((item, i) => (
        <div key={i} style={{ ...KASTEN, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
          <Feld label="Artikel" flex="3 1 240px">
            <ProductSearch
              value={item.productName}
              onChange={v => setItem(i, 'productName', v)}
              onSelect={p => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, product_id: p.articleNumber, productName: p.name, articleNumber: p.articleNumber, unitPriceNet: p.price } : it))}/>
          </Feld>
          <Feld label="Vollgut" flex="1 1 80px"><input className="form-input" type="number" min="0" value={item.quantity} placeholder="0" onChange={e => setItem(i,'quantity',e.target.value)}/></Feld>
          <Feld label="Leergut" flex="1 1 80px"><input className="form-input" type="number" min="0" value={item.emptyReturn} placeholder="0" onChange={e => setItem(i,'emptyReturn',e.target.value)}/></Feld>
          <Feld label="Preis netto" flex="1 1 100px"><input className="form-input" type="number" step="0.01" value={item.unitPriceNet} onChange={e => setItem(i,'unitPriceNet',parseFloat(e.target.value)||0)}/></Feld>
          {items.length > 1 && <button type="button" className="btn btn-ghost" aria-label={`Position ${i + 1} entfernen`} onClick={() => setItems(prev => prev.filter((_,idx) => idx !== i))}>✕</button>}
        </div>
      ))}
      <button type="button" className="btn btn-secondary" style={{ justifySelf: 'start' }} onClick={() => setItems(p => [...p, { product_id:'', productName:'', articleNumber:'', quantity:'', unitPriceNet:0, emptyReturn:'' }])}>+ Artikel</button>
      <Feld label="Lieferadresse" breite="100%">
        <select className="form-select" value={addrId} onChange={e => setAddrId(e.target.value)}>
          <option value="">Hauptadresse (Rechnungsadresse)</option>
          {addresses.map(a => (
            <option key={a.id} value={a.id}>
              {(a.name1 ? a.name1 + ' · ' : '') + (a.strasse || '') + ', ' + (a.plz || '') + ' ' + (a.ort || '')}
            </option>
          ))}
        </select>
      </Feld>
      <Feld label="Lieferhinweis" breite="100%"><input className="form-input" value={note} onChange={e => setNote(e.target.value)}/></Feld>
      <div>
        <Feld label="Bestellnummer des Kunden" breite="100%"><input className="form-input" value={kundenNr} maxLength={60} onChange={e => setKundenNr(e.target.value)}/></Feld>
        <p className="ui-hint" style={{ marginTop: 4 }}>Kommt als Textposition auf den Lexware-Beleg.</p>
      </div>
      <Meldung msg={alsMeldung(msg)} />
      <div className="ui-aktionen" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
        <span style={{ fontSize: 17, color: 'var(--text1)' }}>Gesamt netto: <b style={{ fontVariantNumeric: 'tabular-nums' }}>{euro(totalNet)}</b></span>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? '…' : 'Speichern'}</button>
      </div>
    </Modal>
  );
}

function MassSerModal({ orders, onClose, onDone }) {
  const [result,  setResult]  = useState(null);
  const [running, setRunning] = useState(true);
  const [error,   setError]   = useState('');

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/finance/orders/mass-ser', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: orders.map(o => o.id) })
        });
        const d = await r.json();
        if (d.error) setError(d.error + (d.details ? ' – ' + d.details.slice(0,200) : ''));
        else setResult(d);
      } catch(e) { setError(e.message); }
      finally { setRunning(false); }
    })();
  }, []);

  return (
    <Modal title={`An SER übertragen (${orders.length} ${orders.length === 1 ? 'Bestellung' : 'Bestellungen'})`} onClose={onClose}>
      {running ? <Laedt text="Erzeuge die XML-Datei und übertrage an SER…" /> : error ? (
        <>
          <Meldung msg={{ ok: false, text: '✗ ' + error }} style={{ overflowWrap: 'anywhere' }} />
          <div className="ui-aktionen"><button type="button" className="btn btn-secondary" onClick={onClose}>Schließen</button></div>
        </>
      ) : result ? (
        <>
          <Meldung msg={{ ok: true, text: '✓ Erfolgreich übertragen' }} />
          <div style={ANGABEN}>
            <Angabe label="Datei">{result.filename}</Angabe>
            <Angabe label="Übertragen">{result.uploaded} Bestellung(en)</Angabe>
            {result.skipped > 0 && <Angabe label="Übersprungen">{result.skipped} (bereits OK oder kein SER)</Angabe>}
          </div>
          <p className="ui-hint">Rückmeldung von SER folgt innerhalb von etwa 15 Minuten.</p>
          <div className="ui-aktionen"><button type="button" className="btn btn-secondary" onClick={() => { onDone(); onClose(); }}>Schließen</button></div>
        </>
      ) : null}
    </Modal>
  );
}

function OrderDetail({ order: initOrder, onClose, onRefresh, onReorder, onAbgeholt }) {
  const [order,   setOrder]   = useState(initOrder);
  const [busy,    setBusy]    = useState('');
  const [message, setMessage] = useState('');
  const [dispo,   setDispo]   = useState(null);
  const [editing, setEditing] = useState(false);
  // Nach dem Neuladen der Liste (z. B. Beleg storniert oder an Lexware) den neuen Stand zeigen. „Als erledigt“ schaltet um, ein alter Stand würde es zurücknehmen.
  useEffect(() => { setOrder(initOrder); }, [initOrder]);

  const action = async (url, method = 'POST', label = '') => {
    setBusy(label); setMessage(''); setDispo(null);
    try {
      const r = await fetch(url, { method, headers:{ 'Content-Type':'application/json' } });
      const d = await r.json();
      if (d.requiresConfirmation) {
        setBusy('');
        if (window.confirm(d.error + '\n\nTrotzdem erneut senden?')) {
          const sep = url.includes('?') ? '&' : '?';
          return action(url + sep + 'force=true', method, label);
        }
        return;
      }
      setMessage(d.error ? `✗ ${d.error}` : '✓ Erfolgreich' + (d.dispo && !d.dispo.achtung ? `. ${d.dispo.text}` : ''));
      setDispo(d.dispo || null);
      if (!d.error) { onRefresh(); if (label === 'done') setOrder(p => ({ ...p, done: !p.done })); }
    } catch(e) { setMessage(`✗ ${e.message}`); }
    finally { setBusy(''); }
  };

  const totalNet = (order.items || []).reduce((s, i) => s + (i.quantity * i.unitPriceNet), 0);

  if (editing) return <EditOrderModal order={order} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onRefresh(); onClose(); }}/>;

  return (
    <Modal title={`Bestellung #${nr(order)}`} onClose={onClose} breite={760}>
      <div style={ANGABEN}>
        <Angabe label="Kunde">{order.customer_name}</Angabe>
        <Angabe label="Kundennummer">{order.lexware_customer_number || order.customer_number}</Angabe>
        <Angabe label="Status"><OrderStatusBadge order={order}/></Angabe>
        <Angabe label="Bestellt über">{channelLabel(order)}</Angabe>
        <Angabe label="Datum">{datumDe(order.created_at)}</Angabe>
        <Angabe label="Gesamt netto">{euro(totalNet)}</Angabe>
        <Angabe label="Lieferadresse">{order.delivery_address_id
          ? `${order.delivery_name1 ? order.delivery_name1 + ' · ' : ''}${order.delivery_strasse || ''}, ${order.delivery_plz || ''} ${order.delivery_ort || ''}`
          : 'Hauptadresse (Rechnungsadresse)'}</Angabe>
      </div>
      {(order.kunden_bestellnr || order.hat_bestell_pdf) && (
        <div className="ui-meldung ui-aktionen" style={{ ...WARNUNG, justifyContent: 'space-between' }}>
          <span style={{ flex: '1 1 260px' }}>
            {order.kunden_bestellnr
              ? <>Bestellnummer des Kunden: <b style={{ overflowWrap: 'anywhere' }}>{order.kunden_bestellnr}</b> – muss auf die Rechnung</>
              : 'Der Kunde hat seine Bestellung als PDF angehängt'}
            {ohneArtikel(order) && <><br/><b>Nur als PDF bestellt.</b> Bitte die Artikel aus dem PDF über „Bearbeiten“ erfassen. Vorher geht die Bestellung nicht an SER und nicht nach Lexware.</>}
          </span>
          {order.hat_bestell_pdf && (
            <a className="btn btn-secondary btn-sm" href={'/api/finance/orders/' + order.id + '/bestell-pdf'} target="_blank" rel="noreferrer">Bestell-PDF öffnen</a>
          )}
        </div>
      )}
      {order.delivery_note && <div style={{ ...KASTEN, fontSize: 15, color: 'var(--text1)', overflowWrap: 'anywhere' }}><b>Lieferhinweis:</b> {order.delivery_note}</div>}
      <div>
        <h3 style={H3}>Artikel</h3>
        {ohneArtikel(order) ? <span className="ui-table-sub">Noch keine Artikel erfasst.</span> : (
          <table className="ui-table">
            <tbody>
              {(order.items || []).map((item, i) => (
                <tr key={i}>
                  <td style={{ overflowWrap: 'anywhere' }}><b>{item.productName}</b><div className="ui-table-sub">{item.articleNumber} · {positionMengeText(item)} · {euro(item.unitPriceNet)}/Stk</div></td>
                  <td className="r" style={{ whiteSpace: 'nowrap' }}>{euro(item.quantity * item.unitPriceNet)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <BelegeZu bestellIds={[order.id]} titel="Belege zur Bestellung" onGeaendert={onRefresh} />
      <Meldung msg={alsMeldung(message)} />
      <DispoHinweis dispo={dispo} />
      {order.status !== 'cancelled' && (
        <div className="ui-aktionen" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <button type="button" className="btn btn-primary" onClick={() => setEditing(true)}>Bearbeiten</button>
          {onAbgeholt && <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={onAbgeholt} title={ABGEHOLT_TITEL}>Abgeholt</button>}
          {order.done && <button type="button" className="btn btn-secondary" onClick={() => { onReorder(order); onClose(); }}>Erneut bestellen</button>}
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => action(`/api/finance/orders/${order.id}/generate-xml`, 'POST', 'xml')}>{busy==='xml' ? '…' : '→ SER'}</button>
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => action(`/api/finance/orders/${order.id}/push-lexware`, 'POST', 'lex')}>{busy==='lex' ? '…' : '→ Lexware'}</button>
          <button type="button" className="btn btn-secondary" aria-pressed={!!order.done} disabled={!!busy} onClick={() => action(`/api/finance/orders/${order.id}/done`, 'PATCH', 'done')}>{order.done ? '✓ Erledigt' : 'Als erledigt'}</button>
          <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', color: 'var(--err-fg)' }} disabled={!!busy}
            onClick={() => { if (confirm('Bestellung wirklich stornieren?')) action(`/api/finance/orders/${order.id}`, 'DELETE', 'del'); }}>{busy==='del' ? '…' : 'Stornieren'}</button>
        </div>
      )}
    </Modal>
  );
}

export default function Orders() {
  const [orders,   setOrders]   = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState('');
  const [detail,   setDetail]   = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [massSer,  setMassSer]  = useState(false);
  const [filters,  setFilters]  = useState({ derived_status:'', period:'month', q:'' });
  const [autoPush, setAutoPush] = useState(null);
  const [abholung, setAbholung] = useState(null); // #725: Bestellung, die der Kunde am Lager abgeholt hat
  // Belege je Bestellung (über den Stopp der Tourplanung oder am PC erfasst). Ohne Recht fahrer.geraete leer.
  const [belegeJe, setBelegeJe] = useState({});
  const [belegOffen, setBelegOffen] = useState(null);
  // Stand in der Disposition je Bestellung; ohne Recht fahrer.geraete null, dann fehlt die Spalte
  const [dispo, setDispo] = useState(null);
  const [dispoBusy, setDispoBusy] = useState('');
  const ladeDispo = useCallback(async () => {
    try { const r = await fetch('/api/fahrer-touren/dispo-status'); setDispo(r.ok ? await r.json() : null); } catch { setDispo(null); }
  }, []);
  const setzeDispo = async (o, vermerk) => {
    setDispoBusy(o.id); setError('');
    try {
      const r = await fetch('/api/fahrer-touren/bestell-vermerk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bestellIds: [o.id], vermerk }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Fehler');
      setDispo(alt => ({ ...alt, ...d }));
    } catch (e) { setError(e.message); ladeDispo(); }
    finally { setDispoBusy(''); }
  };
  const belegZu = useCallback(() => setBelegOffen(null), []);

  const loadAutoPush = useCallback(async () => {
    try {
      const r = await fetch('/api/finance/orders/ser-auto-push');
      const d = await r.json();
      setAutoPush(d.error ? null : d);
    } catch { setAutoPush(null); }
  }, []);

  const ladeBelege = async (liste) => {
    const ids = liste.map(o => o.id).filter(Boolean).slice(0, 200);
    if (!ids.length) { setBelegeJe({}); return; }
    try {
      const r = await fetch('/api/fahrer-belege/zu?bestellung=' + encodeURIComponent(ids.join(',')));
      if (!r.ok) { setBelegeJe({}); return; }
      const d = await r.json();
      const je = {};
      for (const b of d.belege || []) if (b.bestellung?.id) (je[b.bestellung.id] ||= []).push(b);
      setBelegeJe(je);
    } catch { setBelegeJe({}); }
  };

  const load = useCallback(async (f) => {
    loadAutoPush(); ladeDispo();
    setLoading(true); setError(''); setSelected(new Set());
    try {
      const params = new URLSearchParams();
      if (f.derived_status) params.set('derived_status', f.derived_status);
      if (f.period)          params.set('period', f.period);
      if (f.q)               params.set('q', f.q);
      const r = await fetch('/api/finance/orders?' + params);
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setOrders(d.orders || []);
      setDetail(alt => (alt && (d.orders || []).find(o => o.id === alt.id)) || alt);
      ladeBelege(d.orders || []);
    } catch(e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(filters); }, []);

  const applyFilter = (key, val) => { const f = { ...filters, [key]: val }; setFilters(f); load(f); };

  const toggleSelect = (id) => setSelected(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });
  const toggleAll = () => setSelected(prev => prev.size === orders.filter(o => o.status !== 'cancelled').length ? new Set() : new Set(orders.filter(o => o.status !== 'cancelled').map(o => o.id)));

  const selectedOrders = orders.filter(o => selected.has(o.id));
  const activeOrders = orders.filter(o => o.status !== 'cancelled');

  const [pickCustomer, setPickCustomer] = useState(false);
  const [newOrderCustomer, setNewOrderCustomer] = useState(null);
  const [newOrderAddresses, setNewOrderAddresses] = useState([]);
  const selectCustomerForNewOrder = async (c) => {
    setPickCustomer(false);
    const r = await fetch('/api/finance/customers/' + c.id + '/delivery-addresses');
    const d = await r.json();
    setNewOrderAddresses(d.deliveryAddresses || []);
    setNewOrderCustomer(c);
  };

  const [newOrderInitialItems, setNewOrderInitialItems] = useState(undefined);
  const [newOrderInitialAddressId, setNewOrderInitialAddressId] = useState('');
  const [reorderNotice, setReorderNotice] = useState('');
  const resetNewOrderState = () => {
    setNewOrderCustomer(null); setNewOrderAddresses([]);
    setNewOrderInitialItems(undefined); setNewOrderInitialAddressId('');
    setReorderNotice('');
  };
  const startReorder = async (order) => {
    try {
      const [custRes, addrRes] = await Promise.all([
        fetch('/api/finance/customers/' + order.customer_id),
        fetch('/api/finance/customers/' + order.customer_id + '/delivery-addresses'),
      ]);
      const custData = await custRes.json();
      const addrData = await addrRes.json();
      const customer = custData.customer || custData;
      if (custData.error || !customer?.id) throw new Error(custData.error || 'Kunde nicht gefunden');
      const addresses = addrData.deliveryAddresses || [];
      const orderItems = typeof order.items === 'string' ? JSON.parse(order.items) : (order.items || []);
      // Gezielt pro Artikel nachschlagen statt den ganzen Katalog zu laden -- die Katalog-Liste
      // ohne q scheint nicht vollstaendig zu sein (Lexware-Cache, vermutlich gedeckelt/paginiert).
      const lookups = await Promise.all(orderItems.map(it =>
        fetch('/api/finance/products?q=' + encodeURIComponent(it.articleNumber)).then(r => r.json())
      ));
      const validItems = orderItems.map((it, idx) => {
        const current = (lookups[idx].products || []).find(p => p.articleNumber === it.articleNumber);
        if (!current) return null;
        return { productName: current.name, articleNumber: current.articleNumber, product_id: current.articleNumber, quantity: it.quantity, unitPriceNet: current.price, emptyReturn: it.emptyReturn ?? 0 };
      }).filter(Boolean);
      const dropped = orderItems.length - validItems.length;
      const addrStillExists = addresses.some(a => a.id === order.delivery_address_id);
      setReorderNotice(dropped > 0 ? `${dropped} Artikel nicht mehr verf\u00fcgbar und entfernt.` : '');
      setNewOrderAddresses(addresses);
      setNewOrderInitialItems(validItems.length ? validItems : [{ productName:'', articleNumber:'', quantity:'', unitPriceNet:0, emptyReturn:'' }]);
      setNewOrderInitialAddressId(addrStillExists ? order.delivery_address_id : '');
      setNewOrderCustomer(customer);
    } catch (e) { setError('Erneut bestellen fehlgeschlagen: ' + e.message); }
  };

  const totalNet = orders.filter(o => o.status !== 'cancelled')
    .reduce((s, o) => s + (o.items||[]).reduce((ss,i) => ss + (i.quantity*i.unitPriceNet), 0), 0);

  return (
    <div className="ui-form" style={{ gap: 16, maxWidth: 1500 }}>
      {detail && <OrderDetail order={detail} onClose={() => setDetail(null)} onRefresh={() => load(filters)} onReorder={startReorder}
        onAbgeholt={dispo?.[detail.id]?.status === 'offen' ? () => { setAbholung(detail.id); setDetail(null); } : null}/>}
      {abholung && <BelegErfassen abholung={abholung} onZu={() => { setAbholung(null); ladeDispo(); ladeBelege(orders); }} onFertig={nummer => { setAbholung(null); setBelegOffen(nummer); load(filters); }}/>}
      {belegOffen && <BelegPopup nummer={belegOffen} onZu={belegZu} onGeaendert={() => load(filters)}/>}
      {massSer && <MassSerModal orders={selectedOrders} onClose={() => setMassSer(false)} onDone={() => load(filters)}/>}
      {pickCustomer && <KundenSuche titel="Kunde auswählen" onSelect={selectCustomerForNewOrder} onClose={() => setPickCustomer(false)}/>}
      {newOrderCustomer && <NewOrderModal customer={newOrderCustomer} deliveryAddresses={newOrderAddresses}
        initialItems={newOrderInitialItems} initialDeliveryAddressId={newOrderInitialAddressId} notice={reorderNotice}
        onClose={resetNewOrderState} onSaved={() => { resetNewOrderState(); load(filters); }}/>}

      <Seitenkopf titel="Bestellungen" text={<>
        {orders.length} {orders.length === 1 ? 'Bestellung' : 'Bestellungen'} · Gesamt netto <b style={{ fontVariantNumeric: 'tabular-nums' }}>{euro(totalNet)}</b>
        {autoPush && <><br/>Nächste automatische Übertragung an SER: {autoPush.morgen ? 'morgen' : 'heute'} {autoPush.stunde}:00 Uhr
          {' · '}{autoPush.offen === 0 ? 'keine Bestellung offen' : `${autoPush.offen} ${autoPush.offen === 1 ? 'Bestellung' : 'Bestellungen'} offen`}</>}
      </>}>
        <div className="ui-aktionen">
          <button type="button" className="btn btn-secondary" onClick={() => load(filters)}>Aktualisieren</button>
          <button type="button" className="btn btn-primary" onClick={() => setPickCustomer(true)}>+ Neue Bestellung</button>
        </div>
      </Seitenkopf>

      {error && <Meldung msg={{ ok: false, text: '✗ ' + error }} />}

      <Panel>
        <div className="ui-panel-body ui-aktionen">
          <input className="form-input" type="search" style={{ flex: '1 1 240px', width: 'auto' }} aria-label="Bestellungen suchen" value={filters.q} onChange={e => applyFilter('q', e.target.value)}
            placeholder="Kunde oder Bestell-Nr. suchen…"
            title="Kunde, Kundennummer, E-Mail, Bestellnummer des Kunden oder Bestell-Nr. – die aus dem Shop (Kundenmail) und die aus Portal/SER werden beide gefunden"/>
          <select className="form-select" style={{ width: 'auto' }} aria-label="Zeitraum" value={filters.period} onChange={e => applyFilter('period', e.target.value)}>
            <option value="">Zeitraum: alle</option>
            <option value="today">Heute</option>
            <option value="week">Diese Woche</option>
            <option value="month">Dieser Monat</option>
            <option value="year">Dieses Jahr</option>
          </select>
          <select className="form-select" style={{ width: 'auto' }} aria-label="Status" value={filters.derived_status} onChange={e => applyFilter('derived_status', e.target.value)}>
            <option value="">Status: alle</option>
            <option value="bestellt">Bestellt</option>
            <option value="uebermittelt">SER übermittelt</option>
            <option value="akzeptiert">SER akzeptiert</option>
            <option value="abgelehnt">SER abgelehnt</option>
            <option value="storniert">Storniert</option>
          </select>
        </div>

        <SelectionBar count={selected.size} noun={selected.size === 1 ? 'Bestellung' : 'Bestellungen'} onClear={() => setSelected(new Set())}>
          <button type="button" className="btn" onClick={() => setMassSer(true)}>An SER übertragen</button>
        </SelectionBar>

        {loading ? <Laedt text="Lade Bestellungen…" /> : (
          <div style={{ overflowX: 'auto', borderTop: '1px solid var(--border)' }}>
            <table className="ui-table" style={{ minWidth: dispo ? 1150 : 900 }}>
              <thead>
                <tr>
                  <th style={{ width: 40 }}><input type="checkbox" style={CB} aria-label="Alle Bestellungen auswählen" checked={selected.size === activeOrders.length && activeOrders.length > 0} onChange={toggleAll}/></th>
                  <th>Datum / Nr</th><th>Kunde</th><th>Bestellt über</th><th>Artikel</th><th className="r">Netto</th><th>Status</th>{dispo && <th>Dispo</th>}<th />
                </tr>
              </thead>
              <tbody>
                {orders.map(o => {
                  const net = (o.items||[]).reduce((s,i) => s + (i.quantity*i.unitPriceNet), 0);
                  const isSelected = selected.has(o.id);
                  return (
                    <tr key={o.id} className={isSelected ? 'is-selected' : undefined} style={{ opacity: o.status === 'cancelled' ? .6 : 1 }}>
                      <td>{o.status !== 'cancelled' && <input type="checkbox" style={CB} aria-label={`Bestellung ${nr(o)} auswählen`} checked={isSelected} onChange={() => toggleSelect(o.id)}/>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{datumDe(o.created_at)}<div className="ui-table-sub">{nr(o)}</div></td>
                      <td style={{ minWidth: 180, maxWidth: 300, overflowWrap: 'break-word' }}><b>{o.customer_name || '—'}</b></td>
                      <td>{channelLabel(o)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{(o.items||[]).length} Pos.{(o.kunden_bestellnr || o.hat_bestell_pdf) && <span style={{ marginLeft: 6 }} title={[o.kunden_bestellnr && 'Bestellnummer des Kunden: ' + o.kunden_bestellnr, o.hat_bestell_pdf && 'Bestell-PDF vorhanden'].filter(Boolean).join(' · ')}><Tag tone="warn">{o.kunden_bestellnr ? 'Best.-Nr.' : 'PDF'}</Tag></span>}</td>
                      <td className="r" style={{ whiteSpace: 'nowrap' }}>{euro(net)}</td>
                      <td>
                        <span className="ui-aktionen" style={{ gap: 6 }}>
                          <OrderStatusBadge order={o}/>
                          {(belegeJe[o.id] || []).map(b => (
                            <button key={b.nummer} type="button" className="ui-link" style={{ fontSize: 14, whiteSpace: 'nowrap' }} onClick={() => setBelegOffen(b.nummer)}
                              title={b.storniertAm ? 'Stornierten Beleg öffnen' : 'Beleg öffnen'}>
                              {b.nummer}{b.storniertAm && ' (storniert)'}
                            </button>
                          ))}
                        </span>
                      </td>
                      {dispo && <td style={{ whiteSpace: 'nowrap' }}><DispoStand stand={dispo[o.id]} busy={dispoBusy === o.id} onSetze={v => setzeDispo(o, v)} onAbgeholt={() => setAbholung(o.id)}/></td>}
                      <td className="r"><button type="button" className="btn btn-secondary btn-sm" onClick={() => setDetail(o)}>Öffnen</button></td>
                    </tr>
                  );
                })}
                {orders.length === 0 && <tr><td colSpan={dispo ? 9 : 8} style={{ padding: 28, textAlign: 'center', color: 'var(--text2)' }}>Keine Bestellungen gefunden.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
