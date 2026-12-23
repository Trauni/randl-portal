const router = require('express').Router();
// Rechtepruefung sitzt am Mount-Punkt in server.js: requireArea('gashandel')
const { shopFetch } = require('./shopClient');
const { naechsteUebertragung, istAutoPushKandidat } = require('../../../utils/serAutoPush');

// Steckt die Bestellung schon in einer Tour, zieht der Stopp mit (services/fahrerBestellAbgleich.js). Das Ergebnis geht
// als Feld „dispo“ an die Oberfläche. Fehler hier dürfen das Speichern im Shop nie verhindern, darum nur Hinweis und Log.
const abgleich = () => require('../../../services/fahrerBestellAbgleich').standard();
const wer = (req) => String(req.session?.user?.fullName || req.session?.user?.username || '').trim().slice(0, 120) || null;
const UNGEPRUEFT = { status: 'fehler', achtung: true, text: 'Ob die Bestellung in einer Tour steckt, ließ sich gerade nicht prüfen. Bitte in der Disposition nachsehen.' };
async function dispo(fn) {
  try { return await fn(); } catch (err) {
    console.error('[Finance/Orders] Abgleich mit der Tour:', err.message);
    return UNGEPRUEFT;
  }
}

router.get('/', async (req, res) => {
  try {
    const params = new URLSearchParams();
    if (req.query.derived_status) params.set('derived_status', req.query.derived_status);
    if (req.query.period)         params.set('period', req.query.period);
    if (req.query.q)              params.set('q', req.query.q);
    // limit/offset fuer "Erneut bestellen" (Kundenfilter braucht mehr als die 50er-Standardseite)
    const limit = parseInt(req.query.limit, 10);
    if (limit > 0) params.set('limit', String(Math.min(limit, 500)));
    const offset = parseInt(req.query.offset, 10);
    if (offset > 0) params.set('offset', String(offset));
    const upstream = await shopFetch('/admin/webshop-orders?' + params.toString());
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) {
    console.error('[Finance/Orders] GET error:', err);
    res.status(500).json({ error: 'Shop-API nicht erreichbar' });
  }
});

// Naechster automatischer SER-Upload (Zeitplan im gas-admin-backend) + wie viele Bestellungen er mitnimmt
router.get('/ser-auto-push', async (req, res) => {
  try {
    const upstream = await shopFetch('/admin/webshop-orders?derived_status=bestellt&limit=1000');
    const data = await upstream.json();
    if (!upstream.ok) return res.status(upstream.status).json(data);
    const offen = (data.orders || []).filter(istAutoPushKandidat).length;
    res.json({ ...naechsteUebertragung(), offen });
  } catch (err) {
    console.error('[Finance/Orders] ser-auto-push error:', err);
    res.status(500).json({ error: 'Shop-API nicht erreichbar' });
  }
});

router.get('/customer/:customerId/delivery-addresses', async (req, res) => {
  try {
    const upstream = await shopFetch('/admin/customers/' + req.params.customerId + '/delivery-addresses');
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) {
    res.status(500).json({ error: 'Shop-API nicht erreichbar' });
  }
});

router.post('/', async (req, res) => {
  try {
    const upstream = await shopFetch('/admin/webshop-orders', { method: 'POST', body: JSON.stringify(req.body) });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) { res.status(500).json({ error: 'Shop-API nicht erreichbar' }); }
});

router.put('/:id', async (req, res) => {
  try {
    const alt = await dispo(() => abgleich().vorher(req.params.id));
    const upstream = await shopFetch('/admin/webshop-orders/' + req.params.id, { method: 'PUT', body: JSON.stringify(req.body) });
    const data = await upstream.json();
    if (upstream.ok && alt) {
      const d = alt === UNGEPRUEFT ? alt : await dispo(() => abgleich().nachAenderung(req.params.id, alt, { von: wer(req) }));
      if (d) data.dispo = d;
    }
    res.status(upstream.status).json(data);
  } catch (err) { res.status(500).json({ error: 'Shop-API nicht erreichbar' }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const upstream = await shopFetch('/admin/webshop-orders/' + req.params.id, { method: 'DELETE' });
    const data = await upstream.json();
    if (upstream.ok) {
      const d = await dispo(() => abgleich().nachStorno(req.params.id, { von: wer(req) }));
      if (d) data.dispo = d;
    }
    res.status(upstream.status).json(data);
  } catch (err) { res.status(500).json({ error: 'Shop-API nicht erreichbar' }); }
});

router.post('/:id/generate-xml', async (req, res) => {
  try {
    const force = req.query.force === 'true' ? '?force=true' : '';
    const upstream = await shopFetch('/admin/ser/upload/' + req.params.id + force, { method: 'POST' });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) { res.status(500).json({ error: 'Shop-API nicht erreichbar' }); }
});

router.post('/:id/push-lexware', async (req, res) => {
  try {
    const force = req.query.force === 'true' ? '?force=true' : '';
    const upstream = await shopFetch('/admin/webshop-orders/' + req.params.id + '/push-lexware' + force, { method: 'POST' });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) { res.status(500).json({ error: 'Shop-API nicht erreichbar' }); }
});

// Bestell-PDF des Kunden (#663): Binaerdatei aus dem Gas-Shop durchreichen
router.get('/:id/bestell-pdf', async (req, res) => {
  if (!/^[0-9a-f-]{8,40}$/i.test(req.params.id)) return res.status(404).json({ error: 'Nicht gefunden' });
  try {
    const upstream = await shopFetch('/admin/webshop-orders/' + req.params.id + '/bestell-pdf');
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      return res.status(upstream.status).json({ error: data.error || 'Kein Bestell-PDF vorhanden' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', upstream.headers.get('content-disposition') || 'inline; filename="Bestellung.pdf"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    console.error('[Finance/Orders] bestell-pdf error:', err);
    res.status(500).json({ error: 'Shop-API nicht erreichbar' });
  }
});

router.patch('/:id/done', async (req, res) => {
  try {
    const upstream = await shopFetch('/admin/webshop-orders/' + req.params.id + '/done', { method: 'PATCH' });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) { res.status(500).json({ error: 'Shop-API nicht erreichbar' }); }
});

module.exports = router;

router.post('/mass-ser', async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0)
    return res.status(400).json({ error: 'ids[] erforderlich' });
  try {
    const upstream = await shopFetch('/admin/ser/bulk-upload', {
      method: 'POST',
      body: JSON.stringify({ orderIds: ids })
    });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch(err) {
    console.error('[Finance/Orders] mass-ser error:', err);
    res.status(500).json({ error: 'Shop-API nicht erreichbar' });
  }
});
