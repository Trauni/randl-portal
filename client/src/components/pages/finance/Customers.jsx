import { useAuth } from '../../../context/AuthContext';
import { BelegeZu } from './BelegPopup';
import Flaschenkonto from './Flaschenkonto';
import React, { useState, useEffect, useCallback, useRef } from "react";
import ProductSearch from "./ProductSearch";
import { Panel, Tag, SelectionBar } from '../../ui';
import { Seitenkopf, Meldung, Laedt, Feld } from '../content/bausteine';
import { bereinigePositionen } from "../../../utils/bestellPositionen";
import { letzteBestellungAus, letzteBestellungUrl } from '../../../utils/letzteBestellung.js';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe und API-Aufrufe unverändert.

const datumDe = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '—');
const euro = (n) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
/** Meldungstexte beginnen mit ✓ oder ✗ (Abläufe unten) → Baustein Meldung */
const alsMeldung = (t) => (t ? { ok: t.startsWith('✓'), text: t } : null);
const ZWEI = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px 16px' };
const ANGABEN = { ...ZWEI, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }; // am Handy zwei Spalten
const KASTEN = { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' };
const H3 = { fontFamily: 'var(--font-head)', fontSize: 18, fontWeight: 700, color: 'var(--text1)', margin: '0 0 8px' };

const CB = { width: 18, height: 18, accentColor: 'var(--r)', cursor: 'pointer', display: 'block' };

const LexTag = ({ an }) => (an ? <Tag tone="ok">Lexware</Tag> : <span className="ui-table-sub">—</span>);
const SerTag = ({ an }) => (an ? <Tag>SER</Tag> : <span className="ui-table-sub">—</span>);

/** Dialog. Schließt absichtlich nur über ✕ (nicht über Esc oder Klick daneben), damit keine Eingaben verloren gehen. */
function Modal({ title, children, onClose, breite = 620, ebene = 200 }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title}
      style={{ position: 'fixed', inset: 0, zIndex: ebene, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 12px', overflowY: 'auto', cursor: 'default' }}>
      <div className="ui-panel" style={{ width: '100%', maxWidth: breite, boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>
        <div className="ui-panel-head" style={{ flexWrap: 'nowrap' }}>
          <h2 className="ui-panel-title" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{title}</h2>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Schließen">✕</button>
        </div>
        <div className="ui-panel-body ui-form">{children}</div>
      </div>
    </div>
  );
}

function Angabe({ label, children }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="form-label" style={{ margin: 0 }}>{label}</div>
      <div style={{ fontSize: 15, color: 'var(--text1)', overflowWrap: 'anywhere' }}>{children || '—'}</div>
    </div>
  );
}

/** Auswahl im Duplikat-Dialog: Knopf mit Erklärung darunter */
function Wahl({ text, hinweis, onClick, art = 'btn-secondary' }) {
  return (
    <button type="button" className={`btn ${art}`} style={{ flex: '1 1 170px', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'normal', textAlign: 'center' }} onClick={onClick}>
      <span>{text}</span><small style={{ fontWeight: 400, fontSize: 13, opacity: .85 }}>{hinweis}</small>
    </button>
  );
}

function DupModal({ portalCustomer, matches = [], onLink, onOverwrite, onForce, onCancel }) {
  const [idx, setIdx] = useState(0);
  const raw = matches[idx] || {};
  const lex = raw.lexwareContact || raw;
  const lexName  = lex.company?.name || [lex.person?.lastName, lex.person?.firstName].filter(Boolean).join(', ') || lex.name || '—';
  const lexBill  = lex.addresses?.billing?.[0] || lex.address || lex.billingAddress || {};
  const lexEmail = lex.emailAddresses?.business?.[0] || lex.email || '—';
  const lexPhone = lex.phoneNumbers?.business?.[0] || lex.phone || '—';
  const lexId    = lex.id;
  const portalName = portalCustomer?.company_name || portalCustomer?.name || [portalCustomer?.last_name, portalCustomer?.first_name].filter(Boolean).join(', ') || '—';
  const differs = (a, b) => !!a && a !== '—' && !!b && b !== '—' && a.toLowerCase().trim() !== b.toLowerCase().trim();
  const rows = [
    { label:'Name / Firma', p: portalName,                    l: lexName },
    { label:'Straße',       p: portalCustomer?.billing_street, l: lexBill.street },
    { label:'PLZ',          p: portalCustomer?.billing_zip,    l: lexBill.zip },
    { label:'Ort',          p: portalCustomer?.billing_city,   l: lexBill.city },
    { label:'E-Mail',       p: portalCustomer?.email,          l: lexEmail },
    { label:'E-Mail Rechn.', p: portalCustomer?.invoice_email, l: lex.emailAddresses?.office?.[0] },
    { label:'Leitweg-ID', p: portalCustomer?.erechnung_leitweg_id, l: lex.xRechnung?.buyerReference },
    { label:'Lieferantennr.', p: portalCustomer?.erechnung_lieferantennr, l: lex.xRechnung?.vendorNumberAtCustomer },
    { label:'Telefon',      p: portalCustomer?.phone,          l: lexPhone },
  ].map(r => ({ ...r, p: r.p || '—', l: r.l || '—' }));
  return (
    <Modal title="Mögliches Duplikat" onClose={onCancel} breite={820} ebene={300}>
      <p className="ui-hint">{matches.length} Treffer in Lexware. Abweichende Angaben sind gelb markiert.</p>
      {matches.length > 1 && (
        <div className="ui-chips" role="group" aria-label="Treffer">
          {matches.map((m, i) => (
            <button key={i} type="button" className="ui-chip" aria-pressed={i === idx} onClick={() => setIdx(i)}>
              Treffer {i + 1}{m.score ? <span>{m.score} P</span> : null}
            </button>
          ))}
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table className="ui-table" style={{ minWidth: 520 }}>
          <thead><tr>
            <th />
            <th>Portal / Shop{(portalCustomer?.lexware_customer_number || portalCustomer?.customer_number) && <span className="ui-table-sub"> #{portalCustomer.lexware_customer_number || portalCustomer.customer_number}</span>}</th>
            <th>Lexware</th>
          </tr></thead>
          <tbody>
            {rows.map(({ label, p, l }) => {
              const d = differs(p, l);
              return (
                <tr key={label}>
                  <td className="ui-table-sub">{label}</td>
                  <td style={{ overflowWrap: 'anywhere' }}>{p}</td>
                  <td style={{ overflowWrap: 'anywhere', ...(d ? { background: 'var(--warn-bg)', color: 'var(--warn-fg)', fontWeight: 600 } : {}) }}>{l}{d && <span title="weicht ab"> ≠</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {lexId && <p className="ui-hint" style={{ overflowWrap: 'anywhere' }}>Lexware-ID: {lexId}</p>}
      <div className="ui-aktionen">
        <Wahl text="Verknüpfen" hinweis="Nur ID-Mapping, keine Datenänderung" art="btn-primary" onClick={() => onLink(lexId)} />
        <Wahl text="Überschreiben" hinweis="Portal-Daten → Lexware" onClick={() => onOverwrite(lexId)} />
        <Wahl text="Neu anlegen" hinweis="Duplikat ignorieren" onClick={onForce} />
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Abbrechen</button>
      </div>
    </Modal>
  );
}

// Info-Mail (Welle 1) aus dem Kundenreiter – gleicher Versand wie unter „Info-Mail Rollout“
async function sendInfoMail(body) {
  const r = await fetch('/api/finance/info-mail/send', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ wave: 1, ...body }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Versand fehlgeschlagen');
  return d;
}
async function waitInfoMailJob(jobId, onUpdate = () => {}) {
  for (;;) {
    await new Promise(res => setTimeout(res, 1500));
    const r = await fetch('/api/finance/info-mail/jobs/' + jobId);
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(j?.error || 'Versandstatus nicht abrufbar');
    onUpdate(j);
    if (j.finished) return j;
  }
}

function CustomerDetail({ customer: init, onClose, onRefresh }) {
  const [customer, setCustomer] = useState(init);
  const [editing,  setEditing]  = useState(false);
  const [form,     setForm]     = useState({});
  const [busy,     setBusy]     = useState('');
  const [msg,      setMsg]      = useState('');
  const [orders,   setOrders]   = useState([]);
  const [newOrder, setNewOrder] = useState(false);
  const [dupData,  setDupData]  = useState(null);
  const [qrData,   setQrData]   = useState(null);
  const [qrBusy,   setQrBusy]   = useState(false);
  const [deliveryAddresses, setDeliveryAddresses] = useState([]);
  const [daLoading, setDaLoading] = useState(false);
  const [barBusy,  setBarBusy]  = useState(false);

  // #660: Barzahler (Quittung statt Lieferschein auf der Tour, BARZAHLER im A4-Ausdruck). Nur Portal-DB.
  const setzeBarzahler = async (an) => {
    setBarBusy(true);
    try {
      const r = await fetch(`/api/finance/customers/${customer.id}/barzahler`, { method:'PUT', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ barzahler: an }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Fehler ${r.status}`);
      setCustomer(p => ({ ...p, barzahler: d.barzahler }));
      setMsg(d.barzahler ? '✓ Als Barzahler markiert' : '✓ Kein Barzahler mehr (Rechnungskunde)');
      onRefresh && onRefresh();
    } catch(e) { setMsg('✗ ' + e.message); } finally { setBarBusy(false); }
  };

  useEffect(() => {
    fetch('/api/finance/orders?q=' + encodeURIComponent(customer.customer_number || customer.name || ''))
      .then(r => r.json()).then(d => setOrders(d.orders || [])).catch(() => {});
  }, [customer.customer_number]);

  useEffect(() => {
    if (!customer.id) return;
    setDaLoading(true);
    fetch('/api/finance/customers/' + customer.id + '/delivery-addresses')
      .then(r => r.json())
      .then(d => setDeliveryAddresses(d.deliveryAddresses || []))
      .catch(() => {})
      .finally(() => setDaLoading(false));
  }, [customer.id]);

  const startEdit = () => { setForm({ ...customer }); setEditing(true); setMsg(''); };
  const saveEdit = async () => {
    setBusy('save'); setMsg('');
    try {
      const r = await fetch('/api/finance/customers/' + customer.id, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(form) });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      // #657: E-Rechnungs-Angaben gehen erst mit „Lexware aktualisieren“ in den Lexware-Kontakt
      const erGeaendert = ['erechnung_leitweg_id', 'erechnung_lieferantennr'].some(k => (d[k] || '') !== (customer[k] || ''));
      setCustomer(d); setEditing(false); onRefresh();
      setMsg('✓ Gespeichert' + (erGeaendert && d.in_lexware ? ' – E-Rechnungs-Angaben jetzt mit „Lexware aktualisieren“ übertragen' : ''));
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  const pushSer = async () => {
    if (!customer.customer_number) {
      setMsg('✗ Keine SER-Kundennummer vorhanden. Bitte zuerst in Lexware pushen oder manuell eintragen.');
      return;
    }
    setBusy('ser'); setMsg('');
    try {
      const r = await fetch('/api/finance/customers/' + customer.id + '/push-ser', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({}) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Fehler');
      setCustomer(c => ({ ...c, in_ser_fvk: true }));
      setMsg('✓ SER: ' + (d.filename || 'OK'));
      onRefresh();
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  const pushLexware = async (force = false) => {
    setBusy('lex'); setMsg('');
    try {
      const url = '/api/finance/customers/' + customer.id + '/push-to-lexware' + (force ? '?force=true' : '');
      const r = await fetch(url, { method:'POST', headers:{'Content-Type':'application/json'} });
      const d = await r.json();
      if (r.status === 409 || d.requiresConfirmation) { setDupData({ matches: d.duplicates || [] }); return; }
      if (d.error) throw new Error(d.error);
      setMsg('✓ Lexware: ' + (d.action || 'OK'));
      setCustomer(c => ({ ...c, in_lexware: true, lexware_id: d.lexware_id }));
      onRefresh();
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  // Verknüpfung bei einem anderen Shop-Kunden gelöst: meist ein Duplikat im Shop, das nicht neu nach Lexware gepusht werden darf
  const geloestHinweis = (d) => (d.geloest && d.geloest.length)
    ? ' – Achtung: Verknüpfung gelöst bei ' + d.geloest.map(g => g.name).join(', ') + ' (Shop-Duplikat? nicht neu nach Lexware pushen)'
    : '';
  const handleDupLink = async (lexId) => {
    setDupData(null); setBusy('lex'); setMsg('');
    try {
      const r = await fetch(`/api/finance/customers/${customer.id}/link-to-lexware?linkOnly=true`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ lexwareId: lexId }) });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setMsg('✓ Verknüpft (ID-Mapping)' + geloestHinweis(d));
      setCustomer(c => ({ ...c, in_lexware: true, lexware_id: lexId, ...(d.lexware_customer_number ? { lexware_customer_number: d.lexware_customer_number } : {}) }));
      onRefresh();
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  const handleDupOverwrite = async (lexId) => {
    setDupData(null); setBusy('lex'); setMsg('');
    try {
      const r = await fetch(`/api/finance/customers/${customer.id}/link-to-lexware`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ lexwareId: lexId }) });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setMsg('✓ Überschrieben & verknüpft' + geloestHinweis(d));
      setCustomer(c => ({ ...c, in_lexware: true, lexware_id: lexId, ...(d.lexware_customer_number ? { lexware_customer_number: d.lexware_customer_number } : {}) }));
      onRefresh();
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  const loadQr = async () => {
    setQrBusy(true);
    try {
      const r = await fetch('/api/finance/customers/' + customer.id + '/qr-code');
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setQrData(d);
    } catch(e) { setMsg('QR-Fehler: ' + e.message); }
    finally { setQrBusy(false); }
  };
  const handleDupForce = () => { setDupData(null); pushLexware(true); };
  const custName = customer.company_name || customer.name || customer.customer_number;
  const sendInfo = async () => {
    if (!window.confirm(`Login- und Info-Mail (Welle 1) jetzt an ${custName} senden?`)) return;
    setBusy('info'); setMsg('');
    try {
      let d = await sendInfoMail({ customer_id: customer.id });
      if (d.total === 0) {
        if (!window.confirm(`${custName} wurde bereits angeschrieben.\n\nLogin- und Info-Mail erneut senden?`)) return;
        d = await sendInfoMail({ customer_id: customer.id, force: true });
      }
      const j = await waitInfoMailJob(d.jobId);
      if (j.errors.length) throw new Error(j.errors[0].error);
      setMsg('✓ Info-Mail gesendet');
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  const sendReset = async () => {
    if (!window.confirm(`Link für ein neues Passwort an ${custName} schicken?\n\nDas bisherige Passwort bleibt gültig, bis ein neues gesetzt ist.`)) return;
    setBusy('reset'); setMsg('');
    try {
      const r = await fetch('/api/finance/customers/' + customer.id + '/reset-mail', { method:'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Reset-Mail fehlgeschlagen');
      setMsg(`✓ Link für ein neues Passwort an ${d.gesendet_an} geschickt (${d.gueltig_stunden} Stunden gültig).`);
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };
  const saveDeliveryAddress = async (da) => {
    setBusy('da-' + da.id);
    try {
      const method = da._new ? 'POST' : 'PUT';
      const url = da._new
        ? `/api/finance/customers/${customer.id}/delivery-addresses`
        : `/api/finance/customers/${customer.id}/delivery-addresses/${da.id}`;
      const r = await fetch(url, { method, headers:{'Content-Type':'application/json'}, body: JSON.stringify(da) });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setDeliveryAddresses(prev => prev.map(a => (a._new || a.id === da.id) ? d.deliveryAddress : a));
      setMsg('✓ Lieferadresse gespeichert');
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(''); }
  };

  const deleteDeliveryAddress = async (daId) => {
    if (!window.confirm('Lieferadresse wirklich löschen?')) return;
    try {
      const r = await fetch(`/api/finance/customers/${customer.id}/delivery-addresses/${daId}`, { method:'DELETE' });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setDeliveryAddresses(prev => prev.filter(a => a.id !== daId));
      setMsg('✓ Lieferadresse gelöscht');
    } catch(e) { setMsg('✗ ' + e.message); }
  };

  const addDeliveryAddress = () => {
    setDeliveryAddresses(prev => [...prev, { id:'new-'+Date.now(), _new:true, name1:'', name2:'', strasse:'', plz:'', ort:'', land:'DE', tel:'' }]);
  };

  const inp = (k) => ({ className: 'form-input', value: form[k] || '', onChange: e => setForm(p => ({ ...p, [k]: e.target.value })) });

  return (
    <Modal title={customer.company_name || customer.name || customer.lexware_customer_number || customer.customer_number} onClose={onClose} breite={880}>
      {qrData && (
        <Modal title={`QR-Code: ${qrData.customer}`} onClose={() => setQrData(null)} breite={360} ebene={210}>
          <img src={qrData.qr} alt="QR-Code" style={{ width: 240, height: 240, borderRadius: 8, background: '#fff', padding: 8, justifySelf: 'center' }}/>
          <p className="ui-hint" style={{ wordBreak: 'break-all' }}>{qrData.url}</p>
          <div className="ui-aktionen">
            <a className="btn btn-primary" href={qrData.qr} download={'QR-' + (qrData.customer || 'kunde') + '.png'}>PNG herunterladen</a>
            <button type="button" className="btn btn-secondary" onClick={() => navigator.clipboard.writeText(qrData.url)}>URL kopieren</button>
          </div>
        </Modal>
      )}
      {dupData && <DupModal portalCustomer={customer} matches={dupData.matches} onLink={handleDupLink} onOverwrite={handleDupOverwrite} onForce={handleDupForce} onCancel={() => setDupData(null)}/>}
      {!editing ? (<>
        <div className="ui-aktionen">
          <button type="button" className="btn btn-primary" onClick={() => setNewOrder(true)}>+ Bestellung</button>
          <button type="button" className="btn btn-secondary" onClick={startEdit}>Bearbeiten</button>
          {!customer.in_lexware && <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => pushLexware(false)}>{busy === 'lex' ? '…' : '→ Lexware'}</button>}
          {customer.in_lexware && <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => pushLexware(true)}>{busy === 'lex' ? '…' : 'Lexware aktualisieren'}</button>}
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={pushSer}>{busy === 'ser' ? '…' : customer.in_ser_fvk ? 'SER aktualisieren' : '→ SER'}</button>
          <button type="button" className="btn btn-secondary" disabled={qrBusy} onClick={loadQr}>{qrBusy ? '…' : 'QR-Code'}</button>
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={sendInfo}>{busy === 'info' ? '… sendet' : 'Info-Mail'}</button>
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={sendReset} title="Link für ein neues Passwort per Mail (altes bleibt bis dahin gültig)">{busy === 'reset' ? '…' : 'Passwort-Reset'}</button>
        </div>
        <Meldung msg={alsMeldung(msg)} />
        <div style={ANGABEN}>
          <Angabe label="KD-Nr">{customer.lexware_customer_number || customer.customer_number}</Angabe>
          <Angabe label="SER-Nr">{customer.customer_number}</Angabe>
          <div>
            <div className="form-label" style={{ margin: 0 }}>Zahlung</div>
            <label className="ui-check" style={{ cursor: barBusy ? 'wait' : 'pointer' }}
              title="Barzahler bekommen auf der Tour eine Quittung statt eines Lieferscheins; im A4-Ausdruck steht BARZAHLER">
              <input type="checkbox" aria-label="Barzahler" checked={!!customer.barzahler} disabled={barBusy || customer.barzahler == null} onChange={e => setzeBarzahler(e.target.checked)}/>
              {customer.barzahler == null ? 'unbekannt' : customer.barzahler ? <Tag tone="warn">Barzahler</Tag> : 'Rechnungskunde'}
            </label>
          </div>
          <div>
            <div className="form-label" style={{ margin: 0 }}>Verknüpft mit</div>
            <span className="ui-aktionen" style={{ gap: 6 }}>
              {customer.in_lexware && <LexTag an/>}{customer.in_ser_fvk && <SerTag an/>}
              {!customer.in_lexware && !customer.in_ser_fvk && '—'}
            </span>
            {customer.in_lexware && <div className="ui-table-sub" style={{ overflowWrap: 'anywhere' }}>ID: {customer.lexware_id}</div>}
          </div>
          <Angabe label="Name">{customer.name}</Angabe>
          <Angabe label="Firma">{customer.company_name}</Angabe>
          <Angabe label="Name2">{customer.name2}</Angabe>
          <Angabe label="Empfänger">{customer.name_empfaenger}</Angabe>
          <Angabe label="Straße">{customer.billing_street}</Angabe>
          <Angabe label="PLZ / Ort">{customer.billing_zip} {customer.billing_city}</Angabe>
          <Angabe label="Telefon">{customer.phone}</Angabe>
          <Angabe label="E-Mail">{customer.email}</Angabe>
          <Angabe label="E-Mail Rechnungen">{customer.invoice_email}</Angabe>
          <Angabe label="Leitweg-ID (E-Rechnung)">{customer.erechnung_leitweg_id}</Angabe>
          <Angabe label="Lieferantennr. beim Kunden">{customer.erechnung_lieferantennr}</Angabe>
          <Angabe label="Quelle">{customer.source}</Angabe>
          <Angabe label="Letzte Bestellung">{datumDe(customer.datum_letzte_lieferung)}</Angabe>
        </div>
        {customer.info_sped && <div style={KASTEN}><b>Info für Fahrer:</b> {customer.info_sped}</div>}
        {(daLoading || deliveryAddresses.length > 0) && (
          <div>
            <h3 style={H3}>Abweichende Lieferadressen{daLoading ? '' : ` · ${deliveryAddresses.length}`}</h3>
            {daLoading ? <span className="ui-table-sub">Lade…</span> : (
              <div style={ZWEI}>
                {deliveryAddresses.map(da => (
                  <div key={da.id} style={{ ...KASTEN, fontSize: 15, color: 'var(--text1)' }}>
                    <b>{da.name1}</b>{da.name2 && ` ${da.name2}`}{da.lieferadrnr && <span className="ui-table-sub"> #{da.lieferadrnr}</span>}
                    {da.strasse && <div>{da.strasse}</div>}
                    {(da.plz || da.ort) && <div>{da.plz} {da.ort}</div>}
                    {da.tel && <div className="ui-table-sub">Tel. {da.tel}</div>}
                    {da.info && <div className="ui-table-sub">Info: {da.info}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div>
          <h3 style={H3}>Bestellungen · {orders.length}</h3>
          {orders.length === 0 ? <span className="ui-table-sub">Keine Bestellungen.</span> : (
            <table className="ui-table">
              <thead><tr><th>Nr</th><th>Datum</th><th className="r">Netto</th></tr></thead>
              <tbody>
                {orders.slice(0, 10).map(o => {
                  const net = (o.items||[]).reduce((s,i) => s+(i.quantity*i.unitPriceNet),0);
                  return <tr key={o.id}><td>#{o.id.slice(-8).toUpperCase()}</td><td>{datumDe(o.created_at)}</td><td className="r">{euro(net)}</td></tr>;
                })}
              </tbody>
            </table>
          )}
          {orders.length > 10 && <p className="ui-hint" style={{ marginTop: 6 }}>Gezeigt werden die ersten 10.</p>}
        </div>
        <BelegeZu kundenNr={[customer.lexware_customer_number, customer.customer_number]} titel="Lieferscheine und Barverkäufe" />
        <Flaschenkonto kundenNr={[customer.lexware_customer_number, customer.customer_number]} />
      </>) : (<>
        <div style={ZWEI}>
          {[['name','Name'],['name2','Name2'],['name3','Name3'],['company_name','Firma'],['name_empfaenger','Empfänger'],['first_name','Vorname'],['last_name','Nachname'],['billing_street','Straße'],['billing_zip','PLZ'],['billing_city','Ort'],['email','E-Mail'],['invoice_email','E-Mail Rechnungen'],['phone','Telefon'],['mobile','Mobil'],['erechnung_leitweg_id','Leitweg-ID / Käuferreferenz (E-Rechnung)'],['erechnung_lieferantennr','Unsere Lieferantennr. beim Kunden'],['info_sped','Speditionsinfo']].map(([k,l]) => (
            <div key={k} style={{ gridColumn: k==='info_sped' ? '1/-1' : undefined, alignSelf: 'end' }}>
              <Feld label={l} breite="100%"><input {...inp(k)}/></Feld>
            </div>
          ))}
        </div>
        <Meldung msg={alsMeldung(msg)} />
        <div className="ui-aktionen">
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={saveEdit}>{busy === 'save' ? '…' : 'Kunde speichern'}</button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>Abbrechen</button>
        </div>
        <div className="ui-form" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <div>
            <h3 style={{ ...H3, marginBottom: 2 }}>Abweichende Lieferadressen</h3>
            <p className="ui-hint">Jede Lieferadresse wird einzeln gespeichert.</p>
          </div>
          {deliveryAddresses.map((da, idx) => (
            <div key={da.id} className="ui-form" style={KASTEN}>
              <div style={ZWEI}>
                {[['name1','Name*'],['name2','Name2'],['strasse','Straße'],['plz','PLZ'],['ort','Ort'],['tel','Telefon']].map(([k,l]) => (
                  <Feld key={k} label={l} breite="100%">
                    <input className="form-input" value={da[k] || ''} onChange={e => setDeliveryAddresses(prev => prev.map((a,i) => i===idx ? {...a,[k]:e.target.value} : a))}/>
                  </Feld>
                ))}
              </div>
              <div className="ui-aktionen" style={{ justifyContent: 'flex-end' }}>
                {!da._new && <button type="button" className="btn btn-ghost btn-sm" onClick={() => deleteDeliveryAddress(da.id)}>Löschen</button>}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => saveDeliveryAddress(da)} disabled={!!busy}>{busy === 'da-' + da.id ? '…' : 'Adresse speichern'}</button>
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-secondary" style={{ justifySelf: 'start' }} onClick={addDeliveryAddress}>+ Lieferadresse</button>
        </div>
      </>)}
      {newOrder && <NewOrderModal customer={customer} deliveryAddresses={deliveryAddresses} onClose={() => setNewOrder(false)} onSaved={() => { setNewOrder(false); onRefresh(); }}/>}
    </Modal>
  );
}

function NewOrderModal({ customer, deliveryAddresses = [], initialItems, initialDeliveryAddressId = '', notice = '', onClose, onSaved }) {
  const { user } = useAuth();
  const [items,  setItems]  = useState(() => (initialItems && initialItems.length > 0) ? initialItems : [{ productName:'', articleNumber:'', quantity:'', unitPriceNet:0, emptyReturn:'' }]);
  const [note,   setNote]   = useState('');
  const [deliveryAddressId, setDeliveryAddressId] = useState(initialDeliveryAddressId);
  const [busy,   setBusy]   = useState(false);
  const [msg,    setMsg]    = useState('');
  const [lastOrder, setLastOrder] = useState(null);
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderNotice, setReorderNotice] = useState('');
  const isEmpty = items.length === 0 || (items.length === 1 && !items[0].articleNumber);
  useEffect(() => {
    if (initialItems && initialItems.length > 0) return; // schon vorbefuellt (F47-Reorder), keine Doppel-Anzeige
    fetch(letzteBestellungUrl(customer))
      .then(r => r.json())
      .then(d => setLastOrder(letzteBestellungAus(d.orders, customer)))
      .catch(() => setLastOrder(null));
  }, [customer?.id]);
  const doReorder = async (order) => {
    setReorderBusy(true); setReorderNotice('');
    try {
      const orderItems = typeof order.items === 'string' ? JSON.parse(order.items) : (order.items || []);
      const lookups = await Promise.all(orderItems.map(it =>
        fetch('/api/finance/products?q=' + encodeURIComponent(it.articleNumber)).then(r => r.json())
      ));
      const validItems = orderItems.map((it, idx) => {
        const current = (lookups[idx].products || []).find(p => p.articleNumber === it.articleNumber);
        if (!current) return null;
        return { productName: current.name, articleNumber: current.articleNumber, product_id: current.articleNumber, quantity: it.quantity, unitPriceNet: current.price, emptyReturn: it.emptyReturn ?? it.quantity };
      }).filter(Boolean);
      const dropped = orderItems.length - validItems.length;
      setItems(validItems);
      setReorderNotice(dropped > 0 ? `${dropped} Artikel nicht mehr verf\u00fcgbar und entfernt.` : '');
    } catch (e) { setReorderNotice('\u2717 Erneut bestellen fehlgeschlagen.'); }
    finally { setReorderBusy(false); }
  };
  const setItem  = (i,k,v) => setItems(prev => prev.map((it,idx) => idx===i ? {...it,[k]:v} : it));
  const totalNet = items.reduce((s,i) => s+(parseFloat(i.unitPriceNet)||0)*(parseInt(i.quantity)||0),0);
  const submit = async () => {
    const { items: cleanItems, fehler } = bereinigePositionen(items);
    if (fehler) return setMsg('\u2717 ' + fehler);
    setBusy(true); setMsg('');
    try {
      const createdBy = user?.username || user?.fullName || 'Mitarbeiter';
      const r = await fetch('/api/finance/orders', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ customer_id:customer.id, customer_number:customer.customer_number, customer_name:customer.company_name||customer.name, customer_email:customer.email||'', items:cleanItems, total_net:totalNet, total_gross:Math.round(totalNet*1.19*100)/100, delivery_note:note, delivery_address_id: deliveryAddressId || null, status:'new', channel:'portal', created_by: createdBy })
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setMsg('✓ Bestellung angelegt'); setTimeout(onSaved, 800);
    } catch(e) { setMsg('✗ ' + e.message); }
    finally { setBusy(false); }
  };
  const letzteAnzahl = lastOrder ? (typeof lastOrder.items === 'string' ? JSON.parse(lastOrder.items) : (lastOrder.items || [])).length : 0;
  return (
    <Modal title={'Neue Bestellung: ' + (customer.company_name||customer.name)} onClose={onClose} breite={880} ebene={205}>
      {notice && <div className="ui-meldung" style={{ background: 'var(--warn-bg)', color: 'var(--warn-fg)' }}>{notice}</div>}
      {isEmpty && lastOrder && (
        <div className="ui-aktionen" style={{ ...KASTEN, justifyContent: 'space-between', fontSize: 15 }}>
          <span>Letzte Bestellung: {datumDe(lastOrder.created_at)} · {letzteAnzahl} {letzteAnzahl === 1 ? 'Position' : 'Positionen'}</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={reorderBusy} onClick={() => doReorder(lastOrder)}>{reorderBusy ? '…' : 'Erneut bestellen'}</button>
        </div>
      )}
      {reorderNotice && <div className="ui-meldung" style={{ background: 'var(--warn-bg)', color: 'var(--warn-fg)' }}>{reorderNotice}</div>}
      {items.map((item,i) => (
        <div key={i} style={{ ...KASTEN, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
          <Feld label="Artikel" flex="3 1 240px">
            <ProductSearch value={item.productName} onChange={v => setItem(i,'productName',v)}
              onSelect={p => setItems(prev => prev.map((it,idx) => idx===i ? {...it, product_id:p.articleNumber, productName:p.name, articleNumber:p.articleNumber, unitPriceNet:p.price} : it))}/>
          </Feld>
          <Feld label="Vollgut" flex="1 1 80px"><input className="form-input" type="number" min="0" value={item.quantity} placeholder="0" onChange={e => setItem(i,'quantity',e.target.value)}/></Feld>
          <Feld label="Leergut" flex="1 1 80px"><input className="form-input" type="number" min="0" value={item.emptyReturn} placeholder="0" onChange={e => setItem(i,'emptyReturn',e.target.value)}/></Feld>
          <Feld label="Preis netto" flex="1 1 100px"><input className="form-input" type="number" step="0.01" value={item.unitPriceNet} onChange={e => setItem(i,'unitPriceNet',parseFloat(e.target.value)||0)}/></Feld>
          {items.length > 1 && <button type="button" className="btn btn-ghost" aria-label={`Position ${i + 1} entfernen`} onClick={() => setItems(prev => prev.filter((_,idx) => idx!==i))}>✕</button>}
        </div>
      ))}
      <button type="button" className="btn btn-secondary" style={{ justifySelf: 'start' }} onClick={() => setItems(p => [...p, { productName:'', articleNumber:'', quantity:'', unitPriceNet:0, emptyReturn:'' }])}>+ Artikel</button>
      {deliveryAddresses.length > 0 && (
        <Feld label="Lieferadresse" breite="100%">
          <select className="form-select" value={deliveryAddressId} onChange={e => setDeliveryAddressId(e.target.value)}>
            <option value="">Hauptadresse ({customer.billing_street}, {customer.billing_zip} {customer.billing_city})</option>
            {deliveryAddresses.map(da => (
              <option key={da.id} value={da.id}>{da.name1} – {da.strasse}, {da.plz} {da.ort}</option>
            ))}
          </select>
        </Feld>
      )}
      <Feld label="Lieferhinweis" breite="100%"><input className="form-input" value={note} onChange={e => setNote(e.target.value)}/></Feld>
      <Meldung msg={alsMeldung(msg)} />
      <div className="ui-aktionen" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
        <span style={{ fontSize: 17, color: 'var(--text1)' }}>Gesamt netto: <b style={{ fontVariantNumeric: 'tabular-nums' }}>{euro(totalNet)}</b></span>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? '…' : 'Bestellung anlegen'}</button>
      </div>
    </Modal>
  );
}

export { NewOrderModal };

/** Ergebnis eines Laufs (Push nach Lexware oder Import): Kennzahlen, Duplikate zum Entscheiden, Fehler. */
function LaufErgebnis({ titel, job, zahlen, dups, onVergleichen, onNeu, onAlleNeu, onClose, children }) {
  return (
    <Panel title={titel} actions={<>
      {job.processed < job.total && <span className="ui-table-sub" style={{ alignSelf: 'center' }}>{job.processed}/{job.total} verarbeitet</span>}
      {dups.length > 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={onAlleNeu}>Alle {dups.length} neu anlegen</button>}
      <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Ergebnis schließen">✕</button>
    </>}>
      <div className="ui-kz-leiste">
        {zahlen.map(([label, wert]) => <div key={label} className="ui-kz"><b>{wert ?? 0}</b><span>{label}</span></div>)}
      </div>
      {dups.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border)' }}>
          <div className="ui-panel-body" style={{ paddingBottom: 4 }}><Tag tone="warn">Duplikate: Entscheidung ausstehend</Tag></div>
          <table className="ui-table">
            <tbody>
              {dups.map(d => (
                <tr key={d.key}>
                  <td><b>{d.name}</b><div className="ui-table-sub">{[d.zip, d.city].filter(Boolean).join(' ')}{(d.zip || d.city) && ' · '}{d.treffer} Treffer</div></td>
                  <td><span className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end' }}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => onVergleichen(d.roh)}>Vergleichen</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNeu(d.key)}>Neu anlegen</button>
                  </span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {children}
    </Panel>
  );
}

function BulkResult({ job, pendingDups, onResolveDup, onResolveForce, onForceAll, onClose }) {
  const [showErrors, setShowErrors] = useState(true);
  return (
    <LaufErgebnis titel="Push nach Lexware" job={job} onVergleichen={onResolveDup} onNeu={onResolveForce} onAlleNeu={onForceAll} onClose={onClose}
      zahlen={[['Erfolgreich', job.success], ['Schon in Lexware', job.skippedAlreadyLinked], ['Duplikate', pendingDups?.length], ['Fehler', job.errors]]}
      dups={(pendingDups || []).map(d => ({ key: d.customerId, name: d.customerName, zip: d.customerZip, city: d.customerCity, treffer: d.duplicates?.length ?? 0, roh: d }))}>
      {job.errorList?.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border)' }}>
          <button type="button" className="ui-klapp" aria-expanded={showErrors} onClick={() => setShowErrors(s => !s)}>{showErrors ? '▾' : '▸'} {job.errorList.length} Fehler</button>
          {showErrors && <table className="ui-table"><tbody>
            {job.errorList.map((e, i) => <tr key={i}><td>{e.name || e.id}</td><td style={{ color: 'var(--err-fg)' }}>{e.reason || e.message}</td></tr>)}
          </tbody></table>}
        </div>
      )}
    </LaufErgebnis>
  );
}

// ─── F11: Neuer Kunde Modal ──────────────────────────────────────
function NewCustomerModal({ onClose, onCreated }) {
  const [form, setForm] = React.useState({
    company_name: '', first_name: '', last_name: '', name2: '', name3: '', billing_street: '', billing_zip: '', billing_city: '',
    billing_country: 'DE', phone: '', email: '', invoice_email: '', customer_number: '',
    ser_kategorie: 'F', info_sped: '',
    pfjn: true, mwstkz: true, belegart: 'L',
  });
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');

  const inp = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function handleSubmit() {
    setErr('');
    if ((!form.company_name && !form.first_name && !form.last_name) || !form.billing_street || !form.billing_zip || !form.billing_city) {
      setErr('Firma oder Vorname/Nachname sowie Straße, PLZ und Ort sind Pflichtfelder.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/finance/customers/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await r.json();
      if (!r.ok) { setErr(data.error || 'Fehler beim Anlegen'); return; }
      onCreated(data);
    } catch(e) {
      setErr('Netzwerkfehler: ' + e.message);
    } finally {
      setBusy(false);
    }
  }

  const feld = (k, label, platz, rest = {}) => <Feld label={label} breite="100%"><input className="form-input" value={form[k]} onChange={inp(k)} placeholder={platz} {...rest}/></Feld>;

  return (
    <Modal title="Neuen Kunden anlegen" onClose={onClose} breite={760}>
      <div style={ZWEI}>
        {feld('company_name', 'Firma', 'Mustermann GmbH')}
        {feld('name2', 'Name 2 (Zusatz)', 'z. B. c/o …')}
        {feld('first_name', 'Vorname', 'nur falls keine Firma')}
        {feld('last_name', 'Nachname', 'nur falls keine Firma')}
      </div>
      {feld('name3', 'Name 3 (Ansprechpartner, optional)', 'z. Hd. Herr/Frau …')}
      {feld('billing_street', 'Straße + Nr *', 'Hauptstr. 1')}
      <div style={ZWEI}>
        {feld('billing_zip', 'PLZ *', '83022')}
        {feld('billing_city', 'Ort *', 'Rosenheim')}
        {feld('phone', 'Telefon', '08031 123456')}
        {feld('email', 'E-Mail', 'info@firma.de')}
      </div>
      {feld('invoice_email', 'E-Mail für Rechnungen (optional, nur Lexware)', 'rechnung@firma.de')}
      <div style={ZWEI}>
        <Feld label="Belegart" breite="100%">
          <select className="form-select" value={form.belegart} onChange={inp('belegart')}>
            <option value="L">L – Lieferschein</option>
            <option value="R">R – Rechnung</option>
            <option value="Q">Q – Quittung</option>
          </select>
        </Feld>
        <Feld label="Kategorie" breite="100%">
          <select className="form-select" value={form.ser_kategorie} onChange={inp('ser_kategorie')}>
            <option value="F">F – Festkunde</option>
            <option value="T">T – Tauschkunde</option>
            <option value="FT">FT – Fest/Tausch</option>
          </select>
        </Feld>
      </div>
      {feld('info_sped', 'Info für Fahrer (max. 80 Zeichen)', 'Zufahrt über Hintereingang', { maxLength: 80 })}
      <div className="ui-aktionen" style={{ gap: 20 }}>
        <label className="ui-check"><input type="checkbox" checked={form.pfjn} onChange={inp('pfjn')} /> Pfand (pfjn)</label>
        <label className="ui-check"><input type="checkbox" checked={form.mwstkz} onChange={inp('mwstkz')} /> MwSt (mwstkz)</label>
      </div>
      <p className="ui-hint">Die SER-Kundennummer wird automatisch vergeben.</p>
      <Meldung msg={err ? { ok: false, text: err } : null} />
      <div className="ui-aktionen" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Abbrechen</button>
        <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={busy}>{busy ? 'Speichern…' : 'Kunde anlegen'}</button>
      </div>
    </Modal>
  );
}

function LexwareDupModal({ lexwareCandidate, onLink, onOverwrite, onForce, onCancel }) {
  return (
    <Modal title="Mögliches Duplikat" onClose={onCancel} breite={760} ebene={260}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text1)' }}>In Lexware: <b>{lexwareCandidate.lexwareName}</b></p>
      {lexwareCandidate.duplicates.map(d => (
        <div key={d.portalCustomerId} className="ui-form" style={KASTEN}>
          <div style={{ fontSize: 15, color: 'var(--text1)' }}><b>{d.portalCustomerName}</b> <span className="ui-table-sub">#{d.portalCustomerNumber} · Score {d.score}</span></div>
          <table className="ui-table">
            <thead><tr><th /><th>Portal</th><th>Lexware</th></tr></thead>
            <tbody>
              {d.matches.map(m => (
                <tr key={m.field}><td className="ui-table-sub">{m.field}</td><td style={{ overflowWrap: 'anywhere' }}>{m.local || '—'}</td><td style={{ overflowWrap: 'anywhere' }}>{m.lex || '—'}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="ui-aktionen">
            <Wahl text="Verknüpfen" hinweis="Nur ID-Mapping" art="btn-primary" onClick={() => onLink(d.portalCustomerId)} />
            <Wahl text="Überschreiben" hinweis="Lexware-Daten → Portal" onClick={() => onOverwrite(d.portalCustomerId)} />
          </div>
        </div>
      ))}
      <div className="ui-aktionen">
        <button type="button" className="btn btn-secondary" onClick={onForce}>Trotzdem neu anlegen</button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Abbrechen</button>
      </div>
    </Modal>
  );
}

function ImportBulkResult({ job, pendingLexDups, onResolveDup, onResolveForce, onForceAll, onClose }) {
  return (
    <LaufErgebnis titel="Import aus Lexware" job={job} onVergleichen={onResolveDup} onNeu={onResolveForce} onAlleNeu={onForceAll} onClose={onClose}
      zahlen={[['Neu angelegt', job.success], ['Schon verknüpft', job.alreadyLinked], ['Duplikate', pendingLexDups?.length], ['Fehler', job.errors]]}
      dups={(pendingLexDups || []).map(d => ({ key: d.lexwareId, name: d.lexwareName, zip: d.lexwareZip, city: d.lexwareCity, treffer: d.duplicates?.length ?? 0, roh: d }))}>
      {job.errorList?.length > 0 && <div className="ui-panel-body" style={{ color: 'var(--err-fg)', borderTop: '1px solid var(--border)' }}>{job.errorList.length} Fehler beim Import (Details im Backend-Log).</div>}
    </LaufErgebnis>
  );
}

function Fortschritt({ text, job }) {
  const prozent = job?.total ? Math.round((job.processed / job.total) * 100) : 0;
  return (
    <div className="ui-aktionen" role="status" style={{ ...KASTEN, fontSize: 15, color: 'var(--text1)' }}>
      <span>{text}{job ? ` ${job.processed}/${job.total}` : ''}</span>
      {job && <div style={{ flex: '1 1 160px', height: 6, background: 'var(--bg3)', borderRadius: 3, overflow: 'hidden' }}>
        <div style={{ height: '100%', background: 'var(--r)', width: `${prozent}%`, transition: 'width .5s' }}/>
      </div>}
    </div>
  );
}

export default
function Customers() {
  const [customers,    setCustomers]    = useState([]);
  const [total,        setTotal]        = useState(0);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState('');
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [detail,       setDetail]       = useState(null);
  const [page,         setPage]         = useState(0);
  const [filters,      setFilters]      = useState({ q:'', in_lexware:'', in_ser_fvk:'' });
  const [showInactive, setShowInactive] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy,   setDeleteBusy]   = useState(false);
  const LIMIT = 50;

  const [selected,    setSelected]    = useState(new Set());
  const [bulkBusy,    setBulkBusy]    = useState(false);
  const [bulkJob,     setBulkJob]     = useState(null);
  const [pendingDups, setPendingDups] = useState([]);
  const [dupModal,    setDupModal]    = useState(null);
  const pollRef = useRef(null);
  const [importBusy,     setImportBusy]     = useState(false);
  const [importJob,      setImportJob]      = useState(null);
  const [pendingLexDups, setPendingLexDups] = useState([]);
  const [lexDupModal,    setLexDupModal]    = useState(null);
  const importPollRef = useRef(null);
  const [infoJob,        setInfoJob]        = useState(null);

  const load = useCallback(async (f, p, inactive = false) => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ limit: LIMIT, page: p });
      if (f.q) params.set('q', f.q);
      if (f.in_lexware !== '') params.set('in_lexware', f.in_lexware);
      if (f.in_ser_fvk) params.set('in_ser_fvk', f.in_ser_fvk);
      if (inactive) params.set('showInactive', 'true');
      const r = await fetch('/api/finance/customers?' + params);
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setCustomers(d.customers || []); setTotal(d.total || 0);
    } catch(e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(filters, page, showInactive); }, []);
  useEffect(() => { setSelected(new Set()); }, [page, filters]);

  const applyFilter = (key, val) => {
    const f = { ...filters, [key]: val };
    setFilters(f); setPage(0); load(f, 0, showInactive);
  };

  const toggleInactive = () => {
    const ni = !showInactive;
    setShowInactive(ni);
    load(filters, page, ni);
  };

  // ── Soft-Delete ──
  const softDelete = async (customer) => {
    setDeleteBusy(true);
    try {
      const r = await fetch('/api/finance/customers/' + customer.id, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_name: customer.company_name, name: customer.name }),
      });
      const d = await r.json();
      if (!d.success) throw new Error('Fehler');
      setDeleteTarget(null);
      load(filters, page, showInactive);
    } catch(e) { setError('Fehler: ' + e.message); setDeleteTarget(null); }
    finally { setDeleteBusy(false); }
  };

  const restoreCustomer = async (customer) => {
    try {
      await fetch('/api/finance/customers/' + customer.id + '/restore', { method: 'PATCH' });
      load(filters, page, showInactive);
    } catch(e) { setError('Fehler: ' + e.message); }
  };

  // ── Selektion ──
  const visibleIds = customers.filter(c => !c.deleted_at).map(c => c.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every(id => selected.has(id));
  const toggleAll = () => {
    if (allSelected) setSelected(prev => { const n=new Set(prev); visibleIds.forEach(id=>n.delete(id)); return n; });
    else             setSelected(prev => { const n=new Set(prev); visibleIds.forEach(id=>n.add(id));    return n; });
  };
  const toggleOne = (id) => setSelected(prev => { const n=new Set(prev); n.has(id)?n.delete(id):n.add(id); return n; });
  const startInfoMail = async () => {
    const ids = [...selected];
    if (!window.confirm(`Login- und Info-Mail (Welle 1) an ${ids.length} ausgewählte Kunden senden?\n\nBereits angeschriebene Kunden und Kunden ohne Mailadresse werden übersprungen.`)) return;
    setError('');
    try {
      const d = await sendInfoMail({ customer_ids: ids });
      setSelected(new Set());
      const skipped = ids.length - d.total;
      setInfoJob({ total: d.total, done: 0, sent: 0, errors: [], finished: d.total === 0, skipped });
      if (d.total) await waitInfoMailJob(d.jobId, j => setInfoJob({ ...j, skipped }));
    } catch(e) { setError(e.message); setInfoJob(null); }
  };
  const selectNonLex = () => setSelected(prev => { const n=new Set(prev); customers.filter(c=>!c.in_lexware&&!c.deleted_at).forEach(c=>n.add(c.id)); return n; });

  // ── Bulk Push ──
  const startBulkPush = async (skipDuplicateCheck = false, overrideIds = null, isRetry = false) => {
    const ids = overrideIds ?? [...selected];
    if (!ids.length) return;
    setBulkBusy(true); setBulkJob(null);
    if (!isRetry) setPendingDups([]);
    try {
      const r = await fetch('/api/finance/customers/bulk-push', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ customerIds: ids, skipDuplicateCheck }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      pollJob(d.jobId, ids);
    } catch(e) {
      setError('Bulk Push Fehler: ' + e.message);
      setBulkBusy(false);
    }
    setSelected(new Set());
  };

  const pollJob = (jobId, submittedIds) => {
    let attempts = 0;
    pollRef.current = setInterval(async () => {
      if (++attempts > 180) { clearInterval(pollRef.current); setError('Timeout'); setBulkBusy(false); return; }
      try {
        const r = await fetch(`/api/finance/customers/bulk-push/${jobId}/status`);
        const d = await r.json();
        if (d.status === 'done') { clearInterval(pollRef.current); handleJobDone(d, submittedIds); }
        else if (d.status === 'error') { clearInterval(pollRef.current); setError(d.fatalError || 'Job fehlgeschlagen'); setBulkBusy(false); }
        else { setBulkJob(d); }
      } catch(e) { clearInterval(pollRef.current); setError(e.message); setBulkBusy(false); }
    }, 1200);
  };

  const handleJobDone = (job, submittedIds) => {
    setBulkBusy(false); setBulkJob(job);
    const dups = (job.duplicatesToReview || []).map(dup => {
      const portalCustomer = customers.find(c => c.id === dup.customerId)
        || { id: dup.customerId, name: dup.customerName, billing_zip: dup.customerZip, billing_city: dup.customerCity };
      return { ...dup, portalCustomer };
    });
    setPendingDups(prev => {
      const newIds = new Set(dups.map(d => d.customerId));
      return [...prev.filter(d => !newIds.has(d.customerId)), ...dups];
    });
    load(filters, page, showInactive);
  };

  const openDupModal = (dup) => setDupModal({ customer: dup.portalCustomer, matches: dup.duplicates || [], customerId: dup.customerId, customerName: dup.customerName });

  const handleBulkDupLink = async (lexId) => {
    const { customerId } = dupModal; setDupModal(null);
    try {
      await fetch(`/api/finance/customers/${customerId}/link-to-lexware?linkOnly=true`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ lexwareId: lexId }) });
      setPendingDups(prev => prev.filter(d => d.customerId !== customerId));
      setBulkJob(prev => prev ? { ...prev, success: (prev.success||0)+1 } : prev);
    } catch(e) { setError('Link-Fehler: ' + e.message); }
    load(filters, page, showInactive);
  };

  const handleBulkDupOverwrite = async (lexId) => {
    const { customerId } = dupModal; setDupModal(null);
    try {
      await fetch(`/api/finance/customers/${customerId}/link-to-lexware`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ lexwareId: lexId }) });
      setPendingDups(prev => prev.filter(d => d.customerId !== customerId));
      setBulkJob(prev => prev ? { ...prev, success: (prev.success||0)+1 } : prev);
    } catch(e) { setError('Overwrite-Fehler: ' + e.message); }
    load(filters, page, showInactive);
  };

  const handleBulkDupForce = async () => {
    const { customerId } = dupModal; setDupModal(null);
    setPendingDups(prev => prev.filter(d => d.customerId !== customerId));
    await startBulkPush(true, [customerId], true);
  };

  const handleResolveForce = (customerId) => {
    setPendingDups(prev => prev.filter(d => d.customerId !== customerId));
    startBulkPush(true, [customerId], true);
  };

  const handleForceAll = () => {
    const ids = pendingDups.map(d => d.customerId);
    setPendingDups([]);
    startBulkPush(true, ids);
  };

  // ── F12: Lexware-Import ──
  const startLexwareImport = async () => {
    if (!window.confirm('Alle Lexware-Kontakte einlesen und mit dem Portal abgleichen? Das kann je nach Anzahl mehrere Minuten dauern.')) return;
    setImportBusy(true); setImportJob(null); setPendingLexDups([]);
    try {
      const r = await fetch('/api/finance/customers/import-from-lexware', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ dryRun: false }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      pollImportJob(d.jobId);
    } catch(e) {
      setError('Lexware-Import Fehler: ' + e.message);
      setImportBusy(false);
    }
  };

  const pollImportJob = (jobId) => {
    let attempts = 0;
    importPollRef.current = setInterval(async () => {
      if (++attempts > 300) { clearInterval(importPollRef.current); setError('Timeout beim Lexware-Import'); setImportBusy(false); return; }
      try {
        const r = await fetch(`/api/finance/customers/import-from-lexware/${jobId}/status`);
        const d = await r.json();
        if (d.status === 'done') { clearInterval(importPollRef.current); handleImportJobDone(d); }
        else if (d.status === 'error') { clearInterval(importPollRef.current); setError(d.fatalError || 'Import-Job fehlgeschlagen'); setImportBusy(false); }
        else { setImportJob(d); }
      } catch(e) { clearInterval(importPollRef.current); setError(e.message); setImportBusy(false); }
    }, 1500);
  };

  const handleImportJobDone = (job) => {
    setImportBusy(false); setImportJob(job);
    setPendingLexDups(job.duplicatesToReview || []);
    load(filters, page, showInactive);
  };

  const openLexDupModal = (dup) => setLexDupModal(dup);

  const handleLexLink = async (portalCustomerId) => {
    const { lexwareId } = lexDupModal; setLexDupModal(null);
    try {
      const r = await fetch('/api/finance/customers/import-from-lexware/resolve', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ lexwareId, action:'link', portalCustomerId }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || 'Verknuepfen fehlgeschlagen (Status ' + r.status + ')');
      setPendingLexDups(prev => prev.filter(d2 => d2.lexwareId !== lexwareId));
      setImportJob(prev => prev ? { ...prev, alreadyLinked: (prev.alreadyLinked||0)+1 } : prev);
    } catch(e) { setError('Verknuepfen-Fehler: ' + e.message); }
    load(filters, page, showInactive);
  };

  const handleLexOverwrite = async (portalCustomerId) => {
    const { lexwareId } = lexDupModal; setLexDupModal(null);
    try {
      const r = await fetch('/api/finance/customers/import-from-lexware/resolve', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ lexwareId, action:'overwrite', portalCustomerId }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || 'Ueberschreiben fehlgeschlagen (Status ' + r.status + ')');
      setPendingLexDups(prev => prev.filter(d2 => d2.lexwareId !== lexwareId));
      setImportJob(prev => prev ? { ...prev, alreadyLinked: (prev.alreadyLinked||0)+1 } : prev);
    } catch(e) { setError('Ueberschreiben-Fehler: ' + e.message); }
    load(filters, page, showInactive);
  };

  const handleLexForceFromModal = async () => {
    const { lexwareId } = lexDupModal; setLexDupModal(null);
    await resolveLexForce(lexwareId);
  };

  const resolveLexForce = async (lexwareId) => {
    setPendingLexDups(prev => prev.filter(d => d.lexwareId !== lexwareId));
    try {
      await fetch('/api/finance/customers/import-from-lexware/resolve', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ lexwareId, action:'force' }),
      });
      setImportJob(prev => prev ? { ...prev, success: (prev.success||0)+1 } : prev);
    } catch(e) { setError('Neu-anlegen-Fehler: ' + e.message); }
    load(filters, page, showInactive);
  };

  const handleLexForceAll = () => {
    const ids = pendingLexDups.map(d => d.lexwareId);
    setPendingLexDups([]);
    ids.forEach(id => resolveLexForce(id));
  };

  useEffect(() => () => clearInterval(pollRef.current), []);
  useEffect(() => () => clearInterval(importPollRef.current), []);

  const totalPages = Math.ceil(total / LIMIT);
  const seite = (n) => { setPage(n); load(filters, n, showInactive); };

  return (
    <div className="ui-form" style={{ gap: 16, maxWidth: 1400 }}>
      {detail && <CustomerDetail customer={detail} onClose={() => setDetail(null)} onRefresh={() => load(filters, page, showInactive)}/>}
      {dupModal && <DupModal portalCustomer={dupModal.customer} matches={dupModal.matches} onLink={handleBulkDupLink} onOverwrite={handleBulkDupOverwrite} onForce={handleBulkDupForce} onCancel={() => setDupModal(null)}/>}
      {lexDupModal && <LexwareDupModal lexwareCandidate={lexDupModal} onLink={handleLexLink} onOverwrite={handleLexOverwrite} onForce={handleLexForceFromModal} onCancel={() => setLexDupModal(null)}/>}
      {showNewCustomer && <NewCustomerModal onClose={() => setShowNewCustomer(false)} onCreated={() => { setShowNewCustomer(false); load(filters, page, showInactive); }} />}
      {deleteTarget && (
        <Modal title="Kunde ausblenden?" onClose={() => setDeleteTarget(null)} breite={460} ebene={250}>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: 'var(--text1)' }}>
            <b>{deleteTarget.company_name || deleteTarget.name}</b> wird als inaktiv markiert und aus der normalen Liste ausgeblendet. Keine Daten werden gelöscht.
          </p>
          <div className="ui-aktionen">
            <button type="button" className="btn btn-primary" disabled={deleteBusy} onClick={() => softDelete(deleteTarget)}>{deleteBusy ? '…' : 'Ausblenden'}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>Abbrechen</button>
          </div>
        </Modal>
      )}

      <Seitenkopf titel="Kunden" text={`${total.toLocaleString('de-DE')} gesamt`}>
        <div className="ui-aktionen">
          <button type="button" className="btn btn-secondary" onClick={() => load(filters, page, showInactive)}>Aktualisieren</button>
          <button type="button" className="btn btn-secondary" onClick={startLexwareImport} disabled={importBusy}>{importBusy ? 'Import läuft…' : 'Aus Lexware importieren'}</button>
          <button type="button" className="btn btn-primary" onClick={() => setShowNewCustomer(true)}>+ Neuer Kunde</button>
        </div>
      </Seitenkopf>

      {bulkBusy && <Fortschritt text={bulkJob ? 'Push nach Lexware läuft…' : 'Push nach Lexware startet…'} job={bulkJob} />}
      {bulkJob && !bulkBusy && (
        <BulkResult job={bulkJob} pendingDups={pendingDups} onResolveDup={openDupModal} onResolveForce={handleResolveForce} onForceAll={handleForceAll} onClose={() => { setBulkJob(null); setPendingDups([]); }}/>
      )}
      {importBusy && <Fortschritt text={importJob ? 'Lexware-Import läuft…' : 'Lexware-Import startet…'} job={importJob} />}
      {importJob && !importBusy && (
        <ImportBulkResult job={importJob} pendingLexDups={pendingLexDups} onResolveDup={openLexDupModal} onResolveForce={resolveLexForce} onForceAll={handleLexForceAll} onClose={() => { setImportJob(null); setPendingLexDups([]); }}/>
      )}

      {/* Info-Mail-Versand aus der Auswahl */}
      {infoJob && (
        <div role="status" style={{ ...KASTEN, display: 'flex', alignItems: 'flex-start', gap: 12, fontSize: 15, color: 'var(--text1)' }}>
          <div style={{ flex: 1 }}>
            {infoJob.finished ? 'Info-Mail fertig: ' : 'Info-Mail wird versendet: '}{infoJob.done}/{infoJob.total} · {infoJob.sent} gesendet · {infoJob.errors.length} Fehler
            {infoJob.skipped > 0 && <> · {infoJob.skipped} übersprungen (bereits angeschrieben oder ohne Mailadresse)</>}
            {infoJob.errors.length > 0 && (
              <ul style={{ color: 'var(--err-fg)', margin: '6px 0 0', paddingLeft: 18 }}>
                {infoJob.errors.map((e, i) => <li key={i}>{e.customer_number} · {e.recipient}: {e.error}</li>)}
              </ul>
            )}
          </div>
          {infoJob.finished && <button type="button" className="btn btn-ghost btn-sm" aria-label="Meldung schließen" onClick={() => setInfoJob(null)}>✕</button>}
        </div>
      )}

      {error && <Meldung msg={{ ok: false, text: error }} />}

      <Panel>
        <div className="ui-panel-body ui-aktionen">
          <input className="form-input" type="search" style={{ flex: '1 1 240px', width: 'auto' }} aria-label="Kunden suchen" value={filters.q} onChange={e => applyFilter('q', e.target.value)} placeholder="Name, PLZ, Ort, E-Mail…"/>
          <select className="form-select" style={{ width: 'auto' }} aria-label="Lexware" value={filters.in_lexware} onChange={e => applyFilter('in_lexware', e.target.value)}>
            <option value="">Lexware: alle</option>
            <option value="true">In Lexware</option>
            <option value="false">Nicht in Lexware</option>
          </select>
          <select className="form-select" style={{ width: 'auto' }} aria-label="SER" value={filters.in_ser_fvk} onChange={e => applyFilter('in_ser_fvk', e.target.value)}>
            <option value="">SER: alle</option>
            <option value="true">Mit SER (Gaskunden)</option>
            <option value="false">Ohne SER</option>
          </select>
          <label className="ui-check"><input type="checkbox" checked={showInactive} onChange={toggleInactive}/> Inaktive anzeigen</label>
          <button type="button" className="ui-link" style={{ marginLeft: 'auto', fontSize: 14 }} disabled={bulkBusy} onClick={selectNonLex}>Alle ohne Lexware auswählen</button>
        </div>

        <SelectionBar count={selected.size} noun="Kunden" onClear={() => setSelected(new Set())}>
          <button type="button" className="btn" onClick={() => startBulkPush(false)} disabled={bulkBusy}>{bulkBusy ? 'Läuft…' : 'In Lexware pushen'}</button>
          <button type="button" className="btn" onClick={startInfoMail} disabled={infoJob && !infoJob.finished}>Info-Mail senden</button>
        </SelectionBar>

        {loading ? <Laedt text="Lade Kunden…" /> : (
          <div style={{ overflowX: 'auto', borderTop: '1px solid var(--border)' }}>
            <table className="ui-table" style={{ minWidth: 980 }}>
              <thead>
                <tr>
                  <th style={{ width: 40 }}><input type="checkbox" style={CB} checked={allSelected} onChange={toggleAll} title="Alle auf dieser Seite" aria-label="Alle auf dieser Seite auswählen"/></th>
                  <th>Name</th><th>PLZ / Ort</th><th>KD-Nr</th><th>SER</th><th>Lexware</th><th>Erster Login</th><th>Letzte Best.</th><th />
                </tr>
              </thead>
              <tbody>
                {customers.map(c => {
                  const isInactive = !!c.deleted_at;
                  const name = c.company_name||c.name||`${c.last_name||''} ${c.first_name||''}`.trim();
                  return (
                    <tr key={c.id} className={selected.has(c.id) ? 'is-selected' : undefined}
                      style={{ cursor: isInactive ? 'default' : 'pointer', opacity: isInactive ? .6 : 1 }}
                      onClick={() => !isInactive && setDetail(c)}>
                      <td onClick={e => { e.stopPropagation(); if (!isInactive && e.target === e.currentTarget) toggleOne(c.id); }}>
                        {!isInactive && <input type="checkbox" style={CB} aria-label={`${name} auswählen`} checked={selected.has(c.id)} onChange={() => toggleOne(c.id)}/>}
                      </td>
                      <td style={{ maxWidth: 320 }}>
                        <span className="ui-aktionen" style={{ gap: 6 }}><b style={{ overflowWrap: 'anywhere' }}>{name}</b>{isInactive && <Tag>inaktiv</Tag>}{c.barzahler && <Tag tone="warn">Barzahler</Tag>}</span>
                      </td>
                      <td>{c.billing_zip} {c.billing_city}</td>
                      <td title={c.customer_number ? 'SER-Nr ' + c.customer_number : ''}>{c.lexware_customer_number || c.customer_number}</td>
                      <td><SerTag an={c.in_ser_fvk}/></td>
                      <td><LexTag an={c.in_lexware}/></td>
                      <td style={{ whiteSpace: 'nowrap' }} title={c.first_login_at ? 'Erster Shop-Login am ' + new Date(c.first_login_at).toLocaleString('de-DE') : 'Noch nicht im Shop angemeldet'}>
                        {c.first_login_at ? datumDe(c.first_login_at) : <span className="ui-table-sub">noch nie</span>}
                      </td>
                      <td>{datumDe(c.datum_letzte_lieferung)}</td>
                      <td>
                        <span className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                          {!isInactive && <>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={e => { e.stopPropagation(); setDetail(c); }}>Öffnen</button>
                            <button type="button" className="btn btn-ghost btn-sm" onClick={e => { e.stopPropagation(); setDeleteTarget(c); }}>Ausblenden</button>
                          </>}
                          {isInactive && <button type="button" className="btn btn-secondary btn-sm" onClick={e => { e.stopPropagation(); restoreCustomer(c); }}>Wiederherstellen</button>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {customers.length === 0 && <tr><td colSpan={9} style={{ padding: 28, textAlign: 'center', color: 'var(--text2)' }}>Keine Kunden gefunden.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {!loading && totalPages > 1 && (
          <div className="ui-panel-body ui-aktionen" style={{ justifyContent: 'center', borderTop: '1px solid var(--border)' }}>
            <button type="button" className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => seite(page - 1)}>← Zurück</button>
            <span style={{ fontSize: 14, color: 'var(--text2)' }}>Seite {page + 1} von {totalPages}</span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={page >= totalPages - 1} onClick={() => seite(page + 1)}>Weiter →</button>
          </div>
        )}
      </Panel>
    </div>
  );
}
