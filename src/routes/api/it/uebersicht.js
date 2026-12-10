'use strict';
// GET /api/it/uebersicht — alles für die IT-Übersicht in einer Antwort (src/services/itUebersicht.js). ?frisch=1 prüft Shop und Dienste neu.
const express     = require('express');
const router      = express.Router();
const requireAuth = require('../../../middleware/requireAuth');
const uebersicht  = require('../../../services/itUebersicht');

router.get('/', requireAuth, async (req, res) => {
  try {
    res.json({ ok: true, ...(await uebersicht.laden({ frisch: req.query.frisch === '1' })) });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err.message || err) });
  }
});

module.exports = router;
