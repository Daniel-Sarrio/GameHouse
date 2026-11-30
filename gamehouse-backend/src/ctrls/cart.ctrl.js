const service = require('../services/cart.service');

const respond = (action) => async (req, res, next) => {
  try { res.json({ success: true, data: await action(req) }); }
  catch (error) { next(error); }
};

module.exports = {
  get: respond((req) => service.getCart(req.user)),
  add: async (req, res, next) => {
    try {
      const { status, cart, replayed } = await service.addItem(req.user, req.body, req.idempotencyKey);
      // Un reintento con la misma clave recibe la respuesta original, marcada como repetida.
      if (replayed) res.set('Idempotent-Replayed', 'true');
      res.status(status).json({ success: true, data: cart });
    } catch (error) { next(error); }
  },
  update: respond((req) => service.updateItem(req.user, req.params.itemId, req.body)),
  remove: respond((req) => service.removeItem(req.user, req.params.itemId)),
  clear: respond((req) => service.clearCart(req.user)),
};
