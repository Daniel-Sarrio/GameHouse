const checkoutService = require('../services/checkout.service');
const service = require('../services/orders.service');

const respond = (action) => async (req, res, next) => {
  try { res.json({ success: true, data: await action(req) }); }
  catch (error) { next(error); }
};

module.exports = {
  checkout: async (req, res, next) => {
    try {
      const { status, order, replayed } = await checkoutService.checkout(req.user, req.idempotencyKey);
      // Un reintento con la misma clave recibe el mismo pedido, sin crear otro.
      if (replayed) res.set('Idempotent-Replayed', 'true');
      res.status(status).json({ success: true, data: order });
    } catch (error) { next(error); }
  },
  mine: respond((req) => service.listMine(req.user, req.query)),
  one: respond((req) => service.getOne(req.user, req.params.id)),
  all: respond((req) => service.listAll(req.query)),
};
