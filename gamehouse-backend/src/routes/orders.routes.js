// Checkout, Mis compras y gestión de pedidos. Todas las rutas exigen sesión (middleware authenticate).
const express = require('express');
const ctrl = require('../ctrls/orders.ctrl');
const { authenticate, cartLimiter } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorization');
const validate = require('../middleware/validation.middleware');
const { requireIdempotencyKey } = require('../middleware/cart-validation');
const { ordersQuerySchema, orderParamsSchema } = require('../middleware/order-validation');

const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };

/** /api/checkout: el carrito se convierte en pedido. Exige Idempotency-Key: repetirlo no crea otro pedido. */
const checkout = express.Router();
checkout.use(authenticate, noStore);
checkout.post('/', cartLimiter, requireIdempotencyKey, ctrl.checkout);

/** /api/orders: los pedidos del usuario de la sesión (Mis compras). */
const orders = express.Router();
orders.use(authenticate, noStore);
orders.get('/', validate({ query: ordersQuerySchema }), ctrl.mine);
orders.get('/:id', validate({ params: orderParamsSchema }), ctrl.one);

/** /api/sales: gestión de pedidos (solo ADMIN). */
const sales = express.Router();
sales.use(authenticate, authorizeRoles('ADMIN'), noStore);
sales.get('/', validate({ query: ordersQuerySchema }), ctrl.all);
sales.get('/:id', validate({ params: orderParamsSchema }), ctrl.one);

module.exports = { checkout, orders, sales };
