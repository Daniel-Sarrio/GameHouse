const service = require('../services/payments.service');

module.exports = {
  intent: async (req, res, next) => {
    try { res.json({ success: true, data: await service.createIntent(req.user, req.params.orderId) }); }
    catch (error) { next(error); }
  },
  confirm: async (req, res, next) => {
    try {
      const { order, replayed } = await service.confirm(req.user, req.params.orderId);
      // Confirmar un pedido ya pagado (doble clic, reintento, recarga) devuelve el mismo pedido.
      if (replayed) res.set('Idempotent-Replayed', 'true');
      res.json({ success: true, data: order });
    } catch (error) { next(error); }
  },
};
