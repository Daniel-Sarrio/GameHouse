const { createHash, randomBytes } = require('crypto');
const pool = require('../config/database');
const cartRepo = require('../repos/cart.repo');
const repo = require('../repos/orders.repo');
const idempotency = require('../repos/idempotency.repo');
const AppError = require('./utils/app-error');

const round = (value) => Math.round(value * 100) / 100;
// Minutos que se retienen las plazas de un pedido mientras se paga (después, el barrido de pagos lo cancela).
const HOLD_MINUTES = 15;
// Código de la entrada: GH- y 8 caracteres sin ambigüedades (sin 0/O ni 1/I).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const bookingCode = () => `GH-${[...randomBytes(8)].map((byte) => ALPHABET[byte % ALPHABET.length]).join('')}`;

/**
 * POST /api/checkout: convierte el carrito del usuario en un pedido con sus 4 tablas (orders, order_items,
 * payments y bookings) en una sola transacción. Todo o nada: si una fecha ya no tiene plazas, ROLLBACK.
 *
 * 1. BEGIN y reclamar la Idempotency-Key: repetir el checkout (doble clic, reintento) devuelve el mismo pedido.
 * 2. SELECT ... FOR UPDATE del carrito y de sus líneas.
 * 3. SELECT ... FOR UPDATE de las departures (en orden de id) y comprobar precio, estado y plazas libres.
 * 4. Insertar el pedido, sus líneas (con el precio de ese momento), el pago y las reservas; vaciar el carrito.
 * 5. COMMIT.
 *
 * El pedido queda 'pending' y sus reservas 'pending': las plazas quedan retenidas HOLD_MINUTES mientras se
 * paga con Stripe (/api/payments, ver payments.service). El checkout no cobra ni confirma nada.
 * Devuelve `{ status, order, replayed }`.
 */
const checkout = async (user, idempotencyKey) => {
  if (!user) throw new AppError('Authentication required', 401);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const previous = await idempotency.claim(client, {
      userId: user.id, key: idempotencyKey, operation: 'checkout', requestHash: createHash('sha256').update('checkout').digest('hex'),
    });
    if (previous) {
      if (previous.operation !== 'checkout') throw new AppError('Esta Idempotency-Key ya se usó con otra petición.', 422);
      await client.query('COMMIT');
      return { status: previous.response_status, order: previous.response_body, replayed: true };
    }

    const cartId = await cartRepo.lockCart(client, user.id);
    const lines = await repo.lockCartItems(client, cartId);
    if (!lines.length) throw new AppError('Tu carrito está vacío.', 409);

    const departures = new Map((await repo.lockDepartures(client, lines.map((line) => line.event_id)))
      .map((departure) => [departure.id, departure]));
    const problems = lines.flatMap((line) => {
      const departure = departures.get(line.event_id);
      if (!departure?.bookable) return [{ field: `items.${line.id}`, message: 'Esta fecha ya no está disponible.' }];
      if (line.quantity > departure.available_spots) {
        return [{ field: `items.${line.id}`, message: `Solo quedan ${departure.available_spots} plazas para esta fecha.` }];
      }
      return [];
    });
    if (problems.length) throw new AppError('Revisa tu carrito: algunas fechas han cambiado.', 409, problems);

    const priced = lines.map((line) => {
      const unitPrice = Number(departures.get(line.event_id).price);
      return { ...line, unitPrice, subtotal: round(unitPrice * line.quantity) };
    });
    const amount = round(priced.reduce((total, line) => total + line.subtotal, 0));

    const orderId = await repo.insertOrder(client, { userId: user.id, amount, holdMinutes: HOLD_MINUTES });
    for (const line of priced) {
      const orderItemId = await repo.insertOrderItem(client, {
        orderId, eventId: line.event_id, unitPrice: line.unitPrice, quantity: line.quantity, subtotal: line.subtotal,
      });
      await repo.insertBooking(client, {
        orderId, orderItemId, userId: user.id, eventId: line.event_id, quantity: line.quantity, amount: line.subtotal, code: bookingCode(),
        status: 'pending',
      });
    }
    await repo.insertPayment(client, { orderId, amount, status: 'pending', provider: 'stripe' });
    await cartRepo.clear(client, cartId);
    await cartRepo.touchCart(client, cartId);

    const order = await repo.findById(orderId, client);
    await idempotency.saveResponse(client, { userId: user.id, key: idempotencyKey, status: 201, body: order });
    await client.query('COMMIT');
    return { status: 201, order, replayed: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
};

module.exports = { checkout };
