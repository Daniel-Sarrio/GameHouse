// Carrito del usuario autenticado, montado en /api/cart. Todas las rutas exigen sesión (JWT en cookie HttpOnly).
const router = require('express').Router();
const ctrl = require('../ctrls/cart.ctrl');
const { authenticate, cartLimiter } = require('../middleware/authentication');
const validate = require('../middleware/validation.middleware');
const { addItemSchema, updateItemSchema, itemParamsSchema, requireIdempotencyKey } = require('../middleware/cart-validation');

router.use(authenticate);
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/', ctrl.get);
// Añadir suma plazas: no es idempotente por sí mismo, así que exige Idempotency-Key.
router.post('/items', cartLimiter, requireIdempotencyKey, validate({ body: addItemSchema }), ctrl.add);
// Fijar la cantidad, quitar una línea y vaciar son idempotentes por naturaleza.
router.patch('/items/:itemId', cartLimiter, validate({ params: itemParamsSchema, body: updateItemSchema }), ctrl.update);
router.delete('/items/:itemId', cartLimiter, validate({ params: itemParamsSchema }), ctrl.remove);
router.delete('/', cartLimiter, ctrl.clear);

module.exports = router;
