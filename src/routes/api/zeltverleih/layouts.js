// src/routes/api/zeltverleih/layouts.js
// Gespeicherte Zeltplaner-Layouts (Referenzen + eigene). Mount siehe server.js.snippet.txt.
//
// Fix 14.08.2026: req.user existiert in eurem Auth-Setup nicht (verursachte 500 auf
// jeder Anfrage, siehe pm2-Log "Cannot read properties of undefined (reading 'id')").
// Der eingeloggte Nutzer steckt in req.session.user.authentikUid — getEmployeeId()
// löst daraus die employees.id auf, 1:1 aus src/routes/api/vacation.js übernommen
// (dort nur lokal definiert, kein gemeinsames Modul).

const express = require('express');
const router = express.Router();
const { getPool } = require('../../../db');
const { darfLoeschen, zelteKurz } = require('../../../services/zeltLayouts');

// Seit Dezember 2026: gespeicherte Layouts sieht jeder mit Bereich „zeltplanung“,
// löschen dürfen Ersteller und Geschäftsführung (Regeln in services/zeltLayouts.js).
const tagsVon = req => req.session.user?.accessTags || [];

async function getEmployeeId(uid) {
  const pool = getPool();
  const [rows] = await pool.execute('SELECT id FROM employees WHERE authentik_uid = ?', [uid]);
  return rows[0]?.id ?? null;
}

// GET /api/zeltverleih/layouts — Referenzlayouts und alle gespeicherten Layouts
router.get('/', async (req, res) => {
  try {
    const pool = getPool();
    const empId = await getEmployeeId(req.session.user.authentikUid);
    const [rows] = await pool.execute(
      `SELECT l.id, l.name, l.tent_type, l.tent_len, l.data, l.is_reference, l.created_by, l.created_at, l.updated_at,
              COALESCE(e.display_name, e.full_name, e.username) AS created_by_name
       FROM zelt_layouts l
       LEFT JOIN employees e ON e.id = l.created_by
       ORDER BY l.is_reference DESC, l.updated_at DESC`
    );
    res.json(rows.map(({ data, ...r }) => ({
      ...r,
      zelte: zelteKurz(data, r.tent_type, r.tent_len),
      eigenes: empId != null && r.created_by === empId,
      darf_loeschen: darfLoeschen(r, empId, tagsVon(req)),
    })));
  } catch (err) {
    console.error('[zeltverleih/layouts] GET Liste fehlgeschlagen:', err);
    res.status(500).json({ error: 'Layouts konnten nicht geladen werden.' });
  }
});

// GET /api/zeltverleih/layouts/:id — einzelnes Layout inkl. voller Geometrie (data)
router.get('/:id', async (req, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT id, name, tent_type, tent_len, data, is_reference, created_by, created_at, updated_at
       FROM zelt_layouts WHERE id = ?`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Layout nicht gefunden.' });

    const layout = rows[0];
    layout.data = JSON.parse(layout.data);
    res.json(layout);
  } catch (err) {
    console.error('[zeltverleih/layouts] GET Einzeln fehlgeschlagen:', err);
    res.status(500).json({ error: 'Layout konnte nicht geladen werden.' });
  }
});

// POST /api/zeltverleih/layouts — neues Layout speichern
router.post('/', async (req, res) => {
  const { name, tent_type, tent_len, data } = req.body;
  if (!name || !tent_type || tent_len == null || !data) {
    return res.status(400).json({ error: 'name, tent_type, tent_len und data sind Pflichtfelder.' });
  }
  try {
    const pool = getPool();
    const empId = await getEmployeeId(req.session.user.authentikUid);
    const [result] = await pool.execute(
      `INSERT INTO zelt_layouts (name, tent_type, tent_len, data, is_reference, created_by)
       VALUES (?, ?, ?, ?, 0, ?)`,
      [name, tent_type, tent_len, JSON.stringify(data), empId]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error('[zeltverleih/layouts] POST fehlgeschlagen:', err);
    res.status(500).json({ error: 'Layout konnte nicht gespeichert werden.' });
  }
});

// PUT /api/zeltverleih/layouts/:id — überschreiben (nur eigenes, keine Referenzlayouts)
router.put('/:id', async (req, res) => {
  const { name, tent_type, tent_len, data } = req.body;
  try {
    const pool = getPool();
    const empId = await getEmployeeId(req.session.user.authentikUid);
    const [existingRows] = await pool.execute(
      `SELECT created_by, is_reference FROM zelt_layouts WHERE id = ?`,
      [req.params.id]
    );
    if (existingRows.length === 0) return res.status(404).json({ error: 'Layout nicht gefunden.' });
    const existing = existingRows[0];
    if (existing.is_reference || existing.created_by !== empId) {
      return res.status(403).json({ error: 'Kein Schreibzugriff auf dieses Layout.' });
    }

    await pool.execute(
      `UPDATE zelt_layouts SET name = ?, tent_type = ?, tent_len = ?, data = ? WHERE id = ?`,
      [name, tent_type, tent_len, JSON.stringify(data), req.params.id]
    );
    res.status(204).end();
  } catch (err) {
    console.error('[zeltverleih/layouts] PUT fehlgeschlagen:', err);
    res.status(500).json({ error: 'Layout konnte nicht aktualisiert werden.' });
  }
});

// DELETE /api/zeltverleih/layouts/:id — löschen (Ersteller oder Geschäftsführung, keine Referenzlayouts)
router.delete('/:id', async (req, res) => {
  try {
    const pool = getPool();
    const empId = await getEmployeeId(req.session.user.authentikUid);
    const [existingRows] = await pool.execute(
      `SELECT created_by, is_reference FROM zelt_layouts WHERE id = ?`,
      [req.params.id]
    );
    if (existingRows.length === 0) return res.status(404).json({ error: 'Layout nicht gefunden.' });
    if (!darfLoeschen(existingRows[0], empId, tagsVon(req))) {
      return res.status(403).json({ error: existingRows[0].is_reference
        ? 'Werkseitige Referenzen können nicht gelöscht werden.'
        : 'Löschen darf nur, wer das Layout gespeichert hat, oder die Geschäftsführung.' });
    }

    await pool.execute(`DELETE FROM zelt_layouts WHERE id = ?`, [req.params.id]);
    res.status(204).end();
  } catch (err) {
    console.error('[zeltverleih/layouts] DELETE fehlgeschlagen:', err);
    res.status(500).json({ error: 'Layout konnte nicht gelöscht werden.' });
  }
});

module.exports = router;
