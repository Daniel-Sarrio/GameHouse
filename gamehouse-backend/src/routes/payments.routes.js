// Pagos con Stripe de los pedidos que crea el checkout. Todas las rutas exigen sesión (middleware authenticate)
// y solo el dueño del pedido puede pagarlo. Ninguna acepta importes ni estados del cliente.
const express = require('express');
const { z } = require('zod');
const ctrl = require('../ctrls/payments.ctrl');
const { authenticate, cartLimiter } = require('../middleware/authentication');
const validate = require('../middleware/validation.middleware');

const paramsSchema = z.strictObject({ orderId: z.coerce.number().int().positive().max(2147483647) });
const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };

const router = express.Router();
router.use(authenticate, noStore, cartLimiter);
// Crea o reutiliza el único PaymentIntent del pedido y devuelve su client_secret.
router.post('/:orderId/intent', validate({ params: paramsSchema }), ctrl.intent);
// Comprueba el pago en Stripe y, si se cobró, confirma el pedido. Idempotente.
router.post('/:orderId/confirm', validate({ params: paramsSchema }), ctrl.confirm);

module.exports = router;
