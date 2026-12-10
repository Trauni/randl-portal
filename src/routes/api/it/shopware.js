'use strict';
// GET /api/it/shopware — Zustand des Shops: Werte aus den Containern und die Systemprüfung aus FroshTools (#677).
const express     = require('express');
const router      = express.Router();
const requireAuth = require('../../../middleware/requireAuth');
const shopware    = require('../../../services/shopwareStatus');

router.get('/', requireAuth, async (req, res) => {
  const [lokal, pruefung] = await Promise.all([shopware.lokal(), shopware.pruefung({ frisch: req.query.frisch === '1' })]);
  res.json({ ok: true, ...lokal, pruefung });
});

module.exports = router;
