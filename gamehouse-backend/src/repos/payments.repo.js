const pool = require('../config/database');

// Pagos con Stripe. Las escrituras reciben el cliente de la transacción abierta por payments.service, que
// antes bloquea el pedido con lockOrder: todos los cambios de estado de un pedido van en fila, de uno en uno.

/**
 * Bloquea (FOR UPDATE) el pedido y su pago. Mientras dure la transacción, ninguna otra petición (doble clic,
 * reintento, barrido de caducados) puede leerlos para cambiarlos: espera a que esta termine.
 * Con skipLocked, un pedido ya bloqueado se salta (lo usa el barrido para no esperar a un pago en curso).
 */
const lockOrder = async (client, orderId, { skipLocked = false } = {}) => (await client.query(
  `SELECT o.id, o.user_id, o.amount, o.currency, o.status, o.expires_at,
      (o.expires_at IS NOT NULL AND o.expires_at <= CURRENT_TIMESTAMP) AS expired,
      -- Segundos de reserva que quedan según el reloj del servidor (el del navegador puede ir desfasado).
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM (o.expires_at - clock_timestamp()))))::int AS seconds_left,
      p.id AS payment_id, p.amount AS payment_amount, p.status AS payment_status, p.provider,
      p.stripe_payment_intent_id, p.idempotency_key
    FROM orders o JOIN payments p ON p.order_id = o.id
    WHERE o.id = $1
    FOR UPDATE${skipLocked ? ' SKIP LOCKED' : ''}`,
  [orderId],
)).rows[0] ?? null;

/** Enlaza el PaymentIntent al pago. Solo si aún no tenía ninguno: un único PaymentIntent por pedido. */
const setPaymentIntent = async (client, paymentId, paymentIntentId) => (await client.query(
  `UPDATE payments SET stripe_payment_intent_id = $2, updated_at = CURRENT_TIMESTAMP
    WHERE id = $1 AND stripe_payment_intent_id IS NULL`,
  [paymentId, paymentIntentId],
)).rowCount === 1;

/** Cambia el estado del pago, solo desde 'pending' (nunca se pisa un pago ya resuelto). */
const resolvePayment = async (client, paymentId, status) => (await client.query(
  `UPDATE payments SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'pending'`,
  [paymentId, status],
)).rowCount === 1;

/** Pasa las reservas pendientes del pedido a confirmed o cancelled. Devuelve cuántas cambió y cuántas hay. */
const resolveBookings = async (client, orderId, status) => {
  const { rows } = await client.query(
    `WITH changed AS (
        UPDATE bookings SET status = $2 WHERE order_id = $1 AND status = 'pending' RETURNING id
      )
      SELECT (SELECT count(*)::int FROM changed) AS changed,
        (SELECT count(*)::int FROM bookings WHERE order_id = $1) AS total`,
    [orderId, status],
  );
  return rows[0];
};

/**
 * ¿Siguen en pie todas las fechas del pedido? No, si alguna se borró, dejó de estar programada (cancelada,
 * completada…) o ya terminó mientras se pagaba. Ocultar una fecha (is_active) no la anula: quien ya tenía
 * plazas retenidas puede pagarlas.
 */
const departuresStillOn = async (client, orderId) => (await client.query(
  `SELECT NOT EXISTS (
      SELECT 1 FROM bookings b JOIN events ev ON ev.id = b.event_id
        WHERE b.order_id = $1 AND (ev.deleted_at IS NOT NULL OR ev.status <> 'scheduled'
          OR ev.end_datetime IS NULL OR ev.end_datetime <= LOCALTIMESTAMP)
    ) AS still_on`,
  [orderId],
)).rows[0].still_on;

/** Pedidos de Stripe pendientes cuya retención de plazas ya caducó, los más antiguos primero. */
const findExpiredOrderIds = async (limit) => (await pool.query(
  `SELECT o.id FROM orders o
    WHERE o.status = 'pending' AND o.expires_at <= CURRENT_TIMESTAMP
    ORDER BY o.expires_at, o.id LIMIT $1`,
  [limit],
)).rows.map((row) => row.id);

module.exports = { lockOrder, setPaymentIntent, resolvePayment, resolveBookings, departuresStillOn, findExpiredOrderIds };
