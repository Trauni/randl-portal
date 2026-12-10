// Zeltplaner-Layouts: Regeln für Sichtbarkeit und Löschen, Kurzbeschreibung der Zelte.
// Gespeicherte Layouts sieht jeder mit Bereich „zeltplanung“. Löschen dürfen der Ersteller
// und die Geschäftsführung; die werkseitigen Referenzen (is_reference = 1) bleiben fest.

/** Darf dieser Nutzer das Layout löschen? */
function darfLoeschen(layout, empId, accessTags) {
  if (!layout || layout.is_reference) return false;
  if ((accessTags || []).includes('geschaeftsfuehrung')) return true;
  return empId != null && layout.created_by === empId;
}

/**
 * Zelte eines Layouts als [{ type, len }]. Ältere Layouts haben nur tent_type/tent_len,
 * neuere zusätzlich data.tents (angebaute Zelte).
 */
function zelteKurz(data, tentType, tentLen) {
  let d = data;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { d = null; }
  }
  if (Array.isArray(d?.tents) && d.tents.length) {
    return d.tents.map(z => ({ type: z.type, len: Number(z.len) }));
  }
  return [{ type: tentType, len: Number(tentLen) }];
}

module.exports = { darfLoeschen, zelteKurz };
