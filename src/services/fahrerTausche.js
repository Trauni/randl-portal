/**
 * Getauschte Defekte einer Tour (#734): liest die gebuchten Ereignisse stopp.tausch und bereitet sie auf, für das Büro,
 * die Übernahme aufs Notfall-Handy und den Abgleich der Warenwirtschaft. Wie bei der Zuladung (#616) ist das Original
 * der App die einzige Quelle. Ein Tausch hat keinen Betrag, steht in keinem Beleg und geht nie an Lexware.
 *
 * Storno im Büro (#737): ein eigenes Ereignis tausch.storniert vom Büro-Gerät mit tausch_id, Begründung und wer. Der Tausch
 * selbst bleibt unverändert stehen und zählt nirgends mehr mit.
 */
const TB_NUMMER = /^TB-([A-Z0-9]{2,5})-(\d{4,})$/;

/** SQL: Ereignis st ist das Storno zum Tausch in der Zeile a. */
const stornoZu = (a) => `st.tour_id = ${a}.tour_id AND st.typ = 'tausch.storniert' AND st.status = 'ok' AND JSON_UNQUOTE(JSON_EXTRACT(st.payload, '$.tausch_id')) = ${a}.uuid`;
/** SQL-Bedingung: Zeile a aus fahrer_ereignis ist ein gebuchter, nicht stornierter Tausch. */
const gueltigerTausch = (a) => `${a}.typ = 'stopp.tausch' AND ${a}.status = 'ok' AND NOT EXISTS (SELECT 1 FROM fahrer_ereignis st WHERE ${stornoZu(a)})`;

const menge = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const zeitpunkt = (v) => {
  const d = v == null ? null : new Date(v);
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};

function nutzdaten(payload) {
  if (payload && typeof payload === 'object') return payload;
  try { return JSON.parse(payload) || {}; } catch { return {}; }
}

/**
 * @param {object[]} zeilen  Zeilen aus fahrer_ereignis: { uuid, stopp_id, geraet_zeit, geraet_kennung, markierung, payload, storno? }
 *   storno: Nutzdaten des Stornos (#737); ein stornierter Tausch steht in der Liste, aber nicht in den Summen
 * @returns {{ tausche: object[], summe: object[], vollGesamt: number, defektGesamt: number }}
 */
function tauscheAnsicht(zeilen) {
  const summe = new Map();
  const tausche = zeilen.map((z) => {
    const e = nutzdaten(z.payload);
    const positionen = (Array.isArray(e.positionen) ? e.positionen : []).map((p) => ({
      artikelNr: p?.artikelId == null ? null : String(p.artikelId), bezeichnung: text(p?.bezeichnung), voll: menge(p?.voll), defekt: menge(p?.defekt),
    }));
    const storno = z.storno ? nutzdaten(z.storno) : null;
    for (const p of storno ? [] : positionen) {
      const schluessel = p.artikelNr ?? `ohne:${p.bezeichnung}`;
      const s = summe.get(schluessel) || { artikelNr: p.artikelNr, bezeichnung: p.bezeichnung, voll: 0, defekt: 0 };
      s.voll += p.voll;
      s.defekt += p.defekt;
      summe.set(schluessel, s);
    }
    return {
      id: z.uuid,
      zeit: zeitpunkt(e.getauscht_am) || zeitpunkt(z.geraet_zeit),
      stoppId: z.stopp_id ?? null,
      geraet: z.geraet_kennung || null,
      markierung: z.markierung || null,
      tbNummer: text(e.tb_nummer),
      kundeNr: e.kunde_nr == null ? null : text(String(e.kunde_nr)),
      kundeName: text(e.kunde_name),
      unterzeichner: text(e.unterzeichner),
      unterschriftPng: text(e.unterschrift_png),
      positionen,
      storniert: storno ? { am: zeitpunkt(storno.zeit), von: text(storno.von), grund: text(storno.grund) } : null,
    };
  });
  const liste = [...summe.values()];
  return { tausche, summe: liste, vollGesamt: liste.reduce((n, s) => n + s.voll, 0), defektGesamt: liste.reduce((n, s) => n + s.defekt, 0) };
}

module.exports = { tauscheAnsicht, TB_NUMMER, stornoZu, gueltigerTausch };
