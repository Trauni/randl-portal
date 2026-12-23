import { useState, useEffect } from 'react';

// Warenwirtschaft (#682): Aufrufe an /api/wawi und der Schalterstatus für Menü und Seiten.

export async function wawi(pfad, methode = 'GET', body) {
  const r = await fetch(`/api/wawi${pfad}`, {
    method: methode,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Fehler ${r.status}`);
  return d;
}

export const STATUS_EVENT = 'wawi-status-geaendert';

// Lieferanten aus Lexware (#682) für Auswahlfelder; leer, solange die Warenwirtschaft aus ist
export function useLieferanten(an = true) {
  const [liste, setListe] = useState([]);
  useEffect(() => {
    if (!an) return undefined;
    let weg = false;
    wawi('/lieferanten').then((d) => { if (!weg) setListe(d.lieferanten || []); }).catch(() => {});
    return () => { weg = true; };
  }, [an]);
  return liste;
}

/** { aktiv, aus, rechte } oder null, solange er lädt. Ohne Recht artikel.lesen oder bei Fehler: aus. */
export function useWawiStatus(erlaubt = true) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!erlaubt) { setStatus({ aktiv: false, aus: false, rechte: {} }); return undefined; }
    let weg = false;
    const lade = () => wawi('/status').then((s) => { if (!weg) setStatus(s); }).catch(() => { if (!weg) setStatus({ aktiv: false, aus: false, rechte: {} }); });
    lade();
    window.addEventListener(STATUS_EVENT, lade);
    return () => { weg = true; window.removeEventListener(STATUS_EVENT, lade); };
  }, [erlaubt]);
  return status;
}

export const ZUSTAND = { voll: 'voll', leer: 'Leergut', stueck: 'Stück', defekt: 'defekt' };
export const ORT_ART = { lager: 'Lager', aussenlager: 'Außenlager', fahrzeug: 'Fahrzeug', lieferant: 'Lieferant', zaehler: 'Zähler' };
export const ART = { eingang: 'Wareneingang', abgang: 'Abgang', umlagerung: 'Umlagerung', eigenverbrauch: 'Eigenverbrauch', inventur: 'Inventur', schwund: 'Schwund', ruecknahme: 'Rücknahme', korrektur: 'Korrektur', tausch: 'Tausch defekt' };
export const QUELLE = { hand: 'von Hand', inventur: 'Inventur', beleg: 'Beleg', tour: 'Tour' };
export const ORT_MIT_BESTAND = ['lager', 'aussenlager', 'fahrzeug'];
export const BEREICHE = { zeltverleih: 'Zeltverleih', maschinenbau: 'Maschinenbau', gashandel: 'Gashandel', verwaltung: 'Verwaltung' };
export const euro = (cent) => (cent == null ? '–' : (cent / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }));

const fmt = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
export const zahl = (n) => fmt.format(Number(n) || 0);
export const mitVorzeichen = (n) => (Number(n) > 0 ? `+${zahl(n)}` : zahl(n));
export const datumZeit = (d) => (d ? new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
export const datum = (d) => (d ? new Date(d).toLocaleDateString('de-DE') : '–');
