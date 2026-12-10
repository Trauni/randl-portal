'use strict';
// GET /api/it/maintenance/status — Wartungsstand des Servers (src/services/itWartung.js).
const express     = require('express');
const router      = express.Router();
const requireAuth = require('../../../middleware/requireAuth');
const wartung     = require('../../../services/itWartung');

router.get('/status', requireAuth, async (req, res) => {
  try {
    res.json(await wartung.status());
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

module.exports = router;
