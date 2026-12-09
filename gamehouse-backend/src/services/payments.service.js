const pool = require('../config/database');
const repo = require('../repos/payments.repo');
const ordersRepo = require('../repos/orders.repo');
const AppError = require('./utils/app-error');
const { getStripe, getPublishableKey, stripeFailure } = require('./utils/stripe-client');

// Cuánto espera una petición a que termine otra sobre el mismo pedido (doble clic, reintento).
const LOCK_TIMEOUT = '25s';
// Pedidos caducados que resuelve cada pasada del barrido.
const SWEEP_BATCH = 25;
const SWEEP_INTERVAL_MS = 60_000;

const EXPIRED = 'La reserva de este pedido ha caducado y sus plazas se han liberado. Vuelve a añadirlas al carrito.';
const PROCESSING = 'Stripe todavía está procesando el pago de este pedido. Vuelve a comprobarlo en unos minutos.';
const UNAVAILABLE = 'La fecha de este pedido se ha cancelado o ya no se celebra. No se ha hecho ningún cargo y el pedido se ha anulado.';
const REFUNDED = 'La fecha de este pedido se ha cancelado mientras pagabas. Te hemos devuelto el importe completo; puede tardar unos días en aparecer en tu cuenta.';
const INTENT_CANCELED = 'Este intento de pago se canceló y el pedido se ha anulado. Vuelve a hacer la compra desde el carrito.';

/** Mensaje (409) para un pedido que ya no se puede pagar, según cómo terminó. */
const settledError = ({ settled, reason }) => new AppError({
  cancelled: reason ?? EXPIRED, refunded: REFUNDED, pending: PROCESSING,
}[settled] ?? EXPIRED, 409);
/** Un pedido ya cerrado: reembolsado (la fecha se canceló tras cobrar) o cancelado (caducó o se anuló). */
const closedOutcome = (order) => (order.payment_status === 'refunded' ? 'refunded' : 'cancelled');

/**
 * Pagos con Stripe (PaymentIntents) de los pedidos que crea el checkout. Stripe solo cobra; el estado del
 * pedido lo decide siempre este servicio, después de consultar el PaymentIntent a Stripe con la clave
 * secreta. El navegador nunca envía un estado: solo pide "crea el intento" y "comprueba el pago".
 *
 * Reglas que garantizan que no haya doble cobro, doble reserva ni estados a medias:
 * - Todo cambio de un pedido ocurre en una transacción con el pedido bloqueado (FOR UPDATE): un doble clic,
 *   un reintento o el barrido esperan su turno y ven el resultado del anterior.
 * - Un único PaymentIntent por pedido, creado con una clave de idempotencia guardada en el pago: repetir la
 *   creación (reintento, caída a mitad) devuelve el mismo PaymentIntent.
 * - pending → paid solo si Stripe dice 'succeeded' y el importe cobrado es el del pedido. Reservas, pago y
 *   pedido cambian juntos (COMMIT) o no cambia ninguno (ROLLBACK).
 * - pending → cancelled solo cuando la reserva caduca (o su fecha se cancela) y Stripe ha cancelado el
 *   PaymentIntent, es decir, cuando ya es imposible cobrarlo. Si se pagó justo antes, se confirma en lugar de
 *   cancelar; y si se cobró pero la fecha ya no se celebra, se reembolsa (pago 'refunded').
 * - Las plazas siguen retenidas mientras el pedido esté 'pending': quien paga siempre tiene su plaza.
 */

const toCents = (amount) => {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new AppError('El importe de este pedido no se puede cobrar.', 409);
  return cents;
};

/** Abre una transacción, bloquea el pedido y su pago y ejecuta work(client, order). */
const withLockedOrder = async (orderId, work, { skipLocked = false } = {}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    const result = await work(client, await repo.lockOrder(client, orderId, { skipLocked }));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '55P03') {
      throw new AppError('Este pago ya se está procesando. Espera unos segundos y vuelve a intentarlo.', 409);
    }
    throw stripeFailure(error);
  } finally { client.release(); }
};

/** Solo el dueño paga su pedido. A otro usuario se le responde 404 (no se revela que existe). */
const assertOwner = (order, user) => {
  if (!order || order.user_id !== user.id) throw new AppError('Pedido no encontrado.', 404);
};

const assertAmounts = (order) => {
  if (toCents(order.amount) !== toCents(order.payment_amount)) {
    console.error('Payment amount mismatch:', { orderId: order.id });
    throw new AppError('El importe del pago no coincide con el del pedido.', 409);
  }
};

/** El PaymentIntent debe ser exactamente el de este pedido: mismo importe, moneda y pedido. */
const assertIntentMatches = (intent, order) => {
  if (intent.amount !== toCents(order.amount)
    || intent.currency !== order.currency.trim().toLowerCase()
    || intent.metadata?.order_id !== String(order.id)) {
    console.error('Stripe PaymentIntent mismatch:', { orderId: order.id, paymentIntentId: intent.id });
    throw new AppError('El pago de Stripe no coincide con este pedido.', 409);
  }
};

const retrieveIntent = async (order) => {
  const intent = await getStripe().paymentIntents.retrieve(order.stripe_payment_intent_id);
  if (intent.id !== order.stripe_payment_intent_id) throw new AppError('El pago de Stripe no coincide con este pedido.', 409);
  assertIntentMatches(intent, order);
  return intent;
};

/** pending → paid: confirma las reservas, completa el pago y marca el pedido como pagado, todo a la vez. */
const markPaid = async (client, order, intent) => {
  if (intent.status !== 'succeeded' || intent.amount_received !== toCents(order.amount)) {
    throw new AppError('Stripe no ha confirmado el cobro completo de este pedido.', 409);
  }
  const bookings = await repo.resolveBookings(client, order.id, 'confirmed');
  if (bookings.total === 0 || bookings.changed !== bookings.total) {
    console.error('Paid order with non-pending bookings:', { orderId: order.id, paymentIntentId: intent.id });
    throw new AppError('El pago se ha recibido, pero el pedido no se puede confirmar. Contacta con soporte.', 409);
  }
  if (!await repo.resolvePayment(client, order.payment_id, 'completed')) {
    throw new AppError('El pago de este pedido ya estaba resuelto.', 409);
  }
  await ordersRepo.setOrderStatus(client, order.id, 'paid');
};

/** pending → cancelled: libera las plazas y marca el pago como fallido. Solo cuando ya no se puede cobrar. */
const markCancelled = async (client, order) => {
  await repo.resolveBookings(client, order.id, 'cancelled');
  await repo.resolvePayment(client, order.payment_id, 'failed');
  await ordersRepo.setOrderStatus(client, order.id, 'cancelled');
};

/** Ya cobrado, pero la fecha no se celebra: se devuelve el dinero, se liberan las plazas y se anula el pedido. */
const markRefunded = async (client, order) => {
  await repo.resolveBookings(client, order.id, 'cancelled');
  await repo.resolvePayment(client, order.payment_id, 'refunded');
  await ordersRepo.setOrderStatus(client, order.id, 'cancelled');
};

/**
 * Stripe ya cobró el pedido. Si sus fechas siguen en pie, se confirma. Si alguna se canceló mientras se
 * pagaba, se reembolsa el cobro completo: nadie paga una plaza que ya no existe. El reembolso usa una clave
 * de idempotencia: si algo falla después y se repite, Stripe devuelve el mismo reembolso (nunca dos).
 * Devuelve 'paid' o 'refunded'.
 */
const settleCharged = async (client, order, intent) => {
  if (await repo.departuresStillOn(client, order.id)) {
    await markPaid(client, order, intent);
    return 'paid';
  }
  await getStripe().refunds.create(
    { payment_intent: intent.id, reason: 'requested_by_customer', metadata: { order_id: String(order.id) } },
    { idempotencyKey: `gamehouse-refund-${order.idempotency_key}` },
  );
  console.warn('Charged order refunded: its departure is no longer on.', { orderId: order.id, paymentIntentId: intent.id });
  await markRefunded(client, order);
  return 'refunded';
};

/**
 * Anula un pedido pendiente que ya no se puede pagar (reserva caducada o fecha cancelada). Si tiene
 * PaymentIntent, primero se cancela en Stripe: solo cuando Stripe lo da por cancelado (ya no se puede cobrar)
 * se cancela el pedido. Si resulta que se cobró (incluso en el último segundo), se resuelve con
 * settleCharged. Devuelve 'paid', 'refunded', 'cancelled' o 'pending' (Stripe aún lo está procesando).
 */
const releaseOrder = async (client, order, known = null) => {
  if (order.stripe_payment_intent_id) {
    let intent = known ?? await retrieveIntent(order);
    if (intent.status === 'succeeded') return settleCharged(client, order, intent);
    if (intent.status === 'processing' || intent.status === 'requires_capture') return 'pending';
    if (intent.status !== 'canceled') {
      try {
        intent = await getStripe().paymentIntents.cancel(intent.id, { cancellation_reason: 'abandoned' });
      } catch (error) {
        // Stripe no deja cancelar un pago que acaba de completarse: se vuelve a consultar.
        intent = await retrieveIntent(order);
        if (intent.status === 'succeeded') return settleCharged(client, order, intent);
        if (intent.status !== 'canceled') throw error;
      }
      if (intent.status !== 'canceled') return 'pending';
    }
  }
  await markCancelled(client, order);
  return 'cancelled';
};

/**
 * POST /api/payments/:orderId/intent: crea (o reutiliza) el PaymentIntent del pedido y devuelve su
 * client_secret para Stripe.js. El importe es el total ya calculado por el checkout, nunca uno del cliente.
 */
const createIntent = async (user, orderId) => {
  const publishableKey = getPublishableKey();
  const result = await withLockedOrder(orderId, async (client, order) => {
    assertOwner(order, user);
    if (order.status === 'paid') return { settled: 'paid' };
    if (order.status !== 'pending') return { settled: closedOutcome(order) };
    if (order.provider !== 'stripe') throw new AppError('Este pedido no se paga con Stripe.', 409);
    assertAmounts(order);
    if (order.expired) return { settled: await releaseOrder(client, order) };
    // La fecha se canceló (o terminó) mientras el usuario estaba en la página de pago: no se le deja pagar.
    if (!await repo.departuresStillOn(client, order.id)) {
      const settled = await releaseOrder(client, order);
      return { settled, reason: UNAVAILABLE };
    }

    let intent;
    if (order.stripe_payment_intent_id) {
      intent = await retrieveIntent(order);
      if (intent.status === 'succeeded') {
        // Ya se cobró (p. ej. se cerró la pestaña antes de confirmar): se confirma ahora.
        return { settled: await settleCharged(client, order, intent) };
      }
      if (intent.status === 'canceled') {
        // Cancelado fuera de GameHouse (p. ej. desde el dashboard de Stripe): ya no se puede cobrar, así que
        // se anula el pedido y se liberan sus plazas en ese momento, sin esperar a que caduque.
        await markCancelled(client, order);
        return { settled: 'cancelled', reason: INTENT_CANCELED };
      }
    } else {
      intent = await getStripe().paymentIntents.create({
        amount: toCents(order.amount),
        currency: order.currency.trim().toLowerCase(),
        // Los métodos activados en el dashboard de Stripe, salvo los que sacan al usuario de la página.
        // (La API actual ya no admite payment_method_types.) Un pago que tarda en confirmarse queda
        // 'processing' y el pedido sigue pendiente hasta que Stripe lo resuelva.
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
        description: `GameHouse · pedido #${order.id}`,
        metadata: { order_id: String(order.id), user_id: order.user_id, payment_id: String(order.payment_id) },
      }, { idempotencyKey: `gamehouse-payment-${order.idempotency_key}` });
      assertIntentMatches(intent, order);
      if (!await repo.setPaymentIntent(client, order.payment_id, intent.id)) {
        throw new AppError('Este pedido ya tiene un pago en curso.', 409);
      }
    }
    if (typeof intent.client_secret !== 'string' || !intent.client_secret) {
      throw new AppError('No se pudo iniciar el pago. Inténtalo de nuevo.', 502);
    }
    return { intent, order };
  });

  if (result.settled === 'paid') return { status: 'paid', order: await ordersRepo.findById(orderId) };
  if (result.settled) throw settledError(result);
  return {
    status: 'requires_payment',
    clientSecret: result.intent.client_secret,
    publishableKey,
    amount: Number(result.order.amount),
    currency: result.order.currency.trim(),
    expiresAt: result.order.expires_at,
    // La cuenta atrás del navegador parte de aquí y no de su reloj, que puede ir adelantado o atrasado.
    expiresIn: result.order.seconds_left,
  };
};

/**
 * POST /api/payments/:orderId/confirm: consulta el PaymentIntent a Stripe y, solo si se cobró, confirma el
 * pedido. Idempotente: repetirlo con el pedido ya pagado devuelve el mismo pedido sin tocar nada.
 */
const confirm = async (user, orderId) => {
  const result = await withLockedOrder(orderId, async (client, order) => {
    assertOwner(order, user);
    if (order.status === 'paid') return { settled: 'paid', replayed: true };
    if (order.status !== 'pending') return { settled: closedOutcome(order) };
    const stillOn = await repo.departuresStillOn(client, order.id);
    const reason = stillOn ? undefined : UNAVAILABLE;
    if (!order.stripe_payment_intent_id) {
      if (order.expired || !stillOn) return { settled: await releaseOrder(client, order), reason };
      throw new AppError('Todavía no has iniciado el pago de este pedido.', 409);
    }
    assertAmounts(order);
    const intent = await retrieveIntent(order);
    // Cobrado: se confirma o, si la fecha se canceló mientras se pagaba, se reembolsa.
    if (intent.status === 'succeeded') return { settled: await settleCharged(client, order, intent), replayed: false };
    if (intent.status === 'canceled') {
      await markCancelled(client, order);
      return { settled: 'cancelled', reason: INTENT_CANCELED };
    }
    if (order.expired || !stillOn) return { settled: await releaseOrder(client, order, intent), reason };
    return { settled: null, intentStatus: intent.status };
  });

  if (result.settled === 'paid') return { order: await ordersRepo.findById(orderId), replayed: result.replayed ?? false };
  if (result.settled) throw settledError(result);
  if (result.intentStatus === 'processing') throw new AppError(PROCESSING, 409);
  throw new AppError('El pago no se ha completado. Revisa los datos de la tarjeta e inténtalo de nuevo.', 409);
};

/**
 * Barrido de pedidos caducados: cada uno se resuelve en su propia transacción. Un pedido que otra petición
 * tiene bloqueado (un pago en curso) se salta y se reintenta en la siguiente pasada.
 */
const sweepExpired = async () => {
  const summary = { paid: 0, refunded: 0, cancelled: 0, pending: 0, skipped: 0, failed: 0 };
  for (const id of await repo.findExpiredOrderIds(SWEEP_BATCH)) {
    try {
      const outcome = await withLockedOrder(id, (client, order) => {
        if (!order || order.status !== 'pending' || !order.expired) return 'skipped';
        return releaseOrder(client, order);
      }, { skipLocked: true });
      summary[outcome] += 1;
    } catch (error) {
      summary.failed += 1;
      console.error('Expired order could not be settled:', { orderId: id, message: error.message });
    }
  }
  return summary;
};

/** Lanza el barrido al arrancar y cada minuto (nunca dos pasadas a la vez). Devuelve la función que lo para. */
const startExpirySweeper = (intervalMs = SWEEP_INTERVAL_MS) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const summary = await sweepExpired();
      if (summary.paid || summary.refunded || summary.cancelled || summary.failed) console.log('Pedidos caducados resueltos:', summary);
    } catch (error) {
      console.error('Expired order sweep failed:', { code: error.code, message: error.message });
    } finally { running = false; }
  };
  void run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
};

module.exports = { createIntent, confirm, sweepExpired, startExpirySweeper };
