const pool = require('../config/database');
const { VISIBLE_EXPERIENCE, BOOKABLE_DEPARTURE, AVAILABLE_SPOTS } = require('./shop.repo');

// Escrituras del checkout: reciben el cliente de la transacción abierta por el servicio.

/** Líneas del carrito bloqueadas (FOR UPDATE) mientras se convierten en pedido. */
const lockCartItems = async (client, cartId) => (await client.query(
  'SELECT id, event_id, quantity FROM cart_items WHERE cart_id = $1 ORDER BY event_id FOR UPDATE', [cartId],
)).rows;

/**
 * Bloquea las departures con FOR UPDATE, siempre en orden de id (dos checkouts nunca se bloquean en cruz).
 * Una vez bloqueadas, una consulta nueva lee su precio y sus plazas libres: así ve las reservas que
 * otro checkout haya confirmado mientras se esperaba el bloqueo.
 */
const lockDepartures = async (client, eventIds) => {
  await client.query('SELECT id FROM events WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [eventIds]);
  return (await client.query(
    `SELECT ev.id, ev.price, ${AVAILABLE_SPOTS} AS available_spots,
        (${BOOKABLE_DEPARTURE} AND ${VISIBLE_EXPERIENCE}) AS bookable
      FROM events ev
      JOIN experiences e ON e.id = ev.experience_id JOIN hosts h ON h.id = e.host_id
      JOIN locations l ON l.id = ev.location_id
      WHERE ev.id = ANY($1::int[])`,
    [eventIds],
  )).rows;
};

/** Pedido pendiente de pago: sus plazas quedan retenidas durante holdMinutes. */
const insertOrder = async (client, { userId, amount, holdMinutes }) => (await client.query(
  `INSERT INTO orders (user_id, amount, status, expires_at)
    VALUES ($1, $2, 'pending', CURRENT_TIMESTAMP + make_interval(mins => $3)) RETURNING id`,
  [userId, amount, holdMinutes],
)).rows[0].id;

const insertOrderItem = async (client, { orderId, eventId, unitPrice, quantity, subtotal }) => (await client.query(
  'INSERT INTO order_items (order_id, event_id, unit_price, quantity, subtotal) VALUES ($1, $2, $3, $4, $5) RETURNING id',
  [orderId, eventId, unitPrice, quantity, subtotal],
)).rows[0].id;

const insertPayment = (client, { orderId, amount, status, provider }) => client.query(
  'INSERT INTO payments (order_id, amount, status, provider) VALUES ($1, $2, $3, $4)', [orderId, amount, status, provider],
);

const insertBooking = (client, { orderId, orderItemId, userId, eventId, quantity, amount, code, status }) => client.query(
  `INSERT INTO bookings (order_id, order_item_id, user_id, event_id, quantity, amount, code, status)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
  [orderId, orderItemId, userId, eventId, quantity, amount, code, status],
);

const setOrderStatus = (client, orderId, status) => client.query(
  'UPDATE orders SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [orderId, status],
);

// Pedido completo con sus 4 tablas: líneas, pago y reservas (con los datos de cada experiencia y fecha).
const ORDER_SELECT = `
  SELECT o.id, o.amount, o.currency, o.status, o.expires_at, o.created_at, u.email AS user_email,
    NULLIF(concat_ws(' ', p.first_name, p.last_name), '') AS user_name,
    (SELECT json_agg(json_build_object(
        'id', oi.id, 'quantity', oi.quantity, 'unitPrice', oi.unit_price, 'subtotal', oi.subtotal,
        'experience', json_build_object('name', e.name, 'slug', e.slug, 'imageUrl', COALESCE(ev.image_url, e.image_url)),
        'departure', json_build_object('id', ev.id, 'startDatetime', ev.start_datetime, 'endDatetime', ev.end_datetime,
          'location', json_build_object('name', l.name, 'city', l.city))
      ) ORDER BY oi.id)
      FROM order_items oi JOIN events ev ON ev.id = oi.event_id
      JOIN experiences e ON e.id = ev.experience_id JOIN locations l ON l.id = ev.location_id
      WHERE oi.order_id = o.id) AS items,
    (SELECT json_build_object('id', pay.id, 'amount', pay.amount, 'provider', pay.provider, 'status', pay.status,
        'createdAt', pay.created_at)
      FROM payments pay WHERE pay.order_id = o.id ORDER BY pay.id DESC LIMIT 1) AS payment,
    (SELECT json_agg(json_build_object('id', b.id, 'orderItemId', b.order_item_id, 'code', b.code,
        'quantity', b.quantity, 'amount', b.amount, 'status', b.status) ORDER BY b.id)
      FROM bookings b WHERE b.order_id = o.id) AS bookings
  FROM orders o
  JOIN users u ON u.id = o.user_id
  LEFT JOIN profiles p ON p.user_id = o.user_id`;

const toOrder = (row) => ({
  id: row.id,
  amount: Number(row.amount),
  currency: row.currency,
  status: row.status,
  // Solo mientras espera el pago: hasta cuándo se retienen sus plazas.
  expiresAt: row.status === 'pending' ? row.expires_at : null,
  createdAt: row.created_at,
  user: { email: row.user_email, name: row.user_name },
  items: (row.items ?? []).map((item) => ({ ...item, unitPrice: Number(item.unitPrice), subtotal: Number(item.subtotal) })),
  payment: row.payment ? { ...row.payment, amount: Number(row.payment.amount) } : null,
  bookings: (row.bookings ?? []).map((booking) => ({ ...booking, amount: Number(booking.amount) })),
});

const findById = async (orderId, client = pool) => {
  const row = (await client.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId])).rows[0];
  return row ? toOrder(row) : null;
};

const findOwnerId = async (orderId) => (await pool.query('SELECT user_id FROM orders WHERE id = $1', [orderId])).rows[0]?.user_id ?? null;

/** Pedidos de un usuario (Mis compras) o de todos (gestión de pedidos), los más recientes primero. */
const findMany = async ({ userId = null, status = null, limit, offset }) => {
  const where = ['($1::uuid IS NULL OR o.user_id = $1)', '($2::text IS NULL OR o.status = $2)'];
  const [rows, total] = await Promise.all([
    pool.query(`${ORDER_SELECT} WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC LIMIT $3 OFFSET $4`,
      [userId, status, limit, offset]),
    pool.query(`SELECT count(*)::int AS total, COALESCE(sum(o.amount) FILTER (WHERE o.status = 'paid'), 0) AS revenue
      FROM orders o WHERE ${where.join(' AND ')}`, [userId, status]),
  ]);
  return { items: rows.rows.map(toOrder), total: total.rows[0].total, revenue: Number(total.rows[0].revenue) };
};

module.exports = {
  lockCartItems, lockDepartures, insertOrder, insertOrderItem, insertPayment, insertBooking, setOrderStatus, findById, findOwnerId, findMany,
};
