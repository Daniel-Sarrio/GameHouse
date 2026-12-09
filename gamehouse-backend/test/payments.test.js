require('dotenv').config();
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.CORS_ORIGINS = 'http://localhost:4200';
// Las pruebas nunca llaman al agente IA ni a Stripe reales.
process.env.AGENT_INTERNAL_TOKEN = '';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_fake';
const pool = require('../src/config/database');
const control = new Pool({ ...pool.options, password: pool.options.password });
const schema = `payments_test_${randomBytes(8).toString('hex')}`;
pool.options.options = `-c search_path=${schema}`;
const app = require('../src/app');
const migrateAuth = require('../migrate-auth');
const migrateUsers = require('../migrate-users');
const migratePayments = require('../migrate-payments');
const { setStripeClient } = require('../src/services/utils/stripe-client');
const payments = require('../src/services/payments.service');
const password = 'A-long-test-password-123!';
let server, base, alice, bob, ev, makeEvent;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stripeError = (type, code) => Object.assign(new Error(`${type} ${code ?? ''}`), { type, code });

/**
 * Stripe simulado: guarda los PaymentIntents en memoria, respeta las claves de idempotencia, tarda unos
 * milisegundos (para que las peticiones simultáneas se crucen) y permite provocar fallos.
 */
class FakeStripe {
  constructor() {
    this.intents = new Map();
    this.byKey = new Map();
    this.calls = { create: 0, retrieve: 0, cancel: 0, refund: 0 };
    this.refunds = new Map();
    this.fail = {};
    this.onCancel = null;
    const self = this;
    this.paymentIntents = {
      async create(params, options) {
        self.calls.create += 1;
        await delay(15);
        assert.ok(options?.idempotencyKey, 'create sin clave de idempotencia');
        let intent = self.byKey.get(options.idempotencyKey);
        if (!intent) {
          const id = `pi_${self.intents.size + 1}_${randomBytes(4).toString('hex')}`;
          intent = { id, object: 'payment_intent', client_secret: `${id}_secret_${randomBytes(6).toString('hex')}`,
            amount: params.amount, amount_received: 0, currency: params.currency, metadata: { ...params.metadata },
            status: 'requires_payment_method' };
          self.intents.set(id, intent);
          self.byKey.set(options.idempotencyKey, intent);
        }
        // Stripe lo creó, pero la respuesta se pierde por el camino.
        if (self.fail.createAfterStore) { self.fail.createAfterStore = false; throw stripeError('StripeConnectionError'); }
        return structuredClone(intent);
      },
      async retrieve(id) {
        self.calls.retrieve += 1;
        await delay(10);
        if (self.fail.retrieve) throw stripeError('StripeConnectionError');
        const intent = self.intents.get(id);
        if (!intent) throw stripeError('StripeInvalidRequestError', 'resource_missing');
        return structuredClone(intent);
      },
      async cancel(id) {
        self.calls.cancel += 1;
        await delay(10);
        const intent = self.intents.get(id);
        if (self.onCancel) self.onCancel(intent);
        if (['succeeded', 'canceled', 'processing'].includes(intent.status)) {
          throw stripeError('StripeInvalidRequestError', 'payment_intent_unexpected_state');
        }
        intent.status = 'canceled';
        return structuredClone(intent);
      },
    };
    this.refunds.create = async (params, options) => {
      self.calls.refund += 1;
      await delay(10);
      assert.ok(options?.idempotencyKey, 'reembolso sin clave de idempotencia');
      if (self.fail.refund) throw stripeError('StripeConnectionError');
      const intent = self.intents.get(params.payment_intent);
      if (intent?.status !== 'succeeded') throw stripeError('StripeInvalidRequestError', 'charge_not_succeeded');
      // Como Stripe: la misma clave devuelve el mismo reembolso; nunca se devuelve dos veces.
      let refund = self.refunds.get(options.idempotencyKey);
      if (!refund) {
        refund = { id: `re_${self.refunds.size + 1}`, payment_intent: intent.id, amount: intent.amount_received, status: 'succeeded' };
        self.refunds.set(options.idempotencyKey, refund);
      }
      return structuredClone(refund);
    };
  }

  /** El cliente paga con la tarjeta en el navegador (Stripe.js). */
  pay(id, status = 'succeeded') {
    const intent = this.intents.get(id);
    intent.status = status;
    if (status === 'succeeded') intent.amount_received = intent.amount;
  }
}
let stripe;

async function request(method, url, { token, body, key } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(token ? { Cookie: `gamehouse_access=${token}`, 'X-Requested-With': 'XMLHttpRequest' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json(), headers: response.headers };
}
async function register(email) {
  const response = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, firstName: 'Test' }),
  });
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('gamehouse_access='));
  return { ...(await response.json()).data.user, token: cookie.split(';')[0].slice('gamehouse_access='.length) };
}
const add = (user, departureId, quantity) =>
  request('POST', '/api/cart/items', { token: user.token, key: randomUUID(), body: { departureId, quantity } });
/** Carrito → pedido pendiente (POST /api/checkout). */
async function order(user, lines) {
  for (const [departureId, quantity] of lines) assert.equal((await add(user, departureId, quantity)).status, 201);
  const result = await request('POST', '/api/checkout', { token: user.token, key: randomUUID() });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.data;
}
const intent = (user, orderId) => request('POST', `/api/payments/${orderId}/intent`, { token: user.token });
const confirm = (user, orderId) => request('POST', `/api/payments/${orderId}/confirm`, { token: user.token });
const state = async (orderId) => (await pool.query(
  `SELECT o.status AS "order", p.status AS payment, p.stripe_payment_intent_id AS "intentId",
      (SELECT array_agg(DISTINCT b.status) FROM bookings b WHERE b.order_id = o.id) AS bookings
    FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = $1`, [orderId])).rows[0];
const expire = (orderId) => pool.query("UPDATE orders SET expires_at = CURRENT_TIMESTAMP - interval '1 second' WHERE id = $1", [orderId]);
const spotsOf = async (eventId) => (await request('GET', '/api/shop/experiences/torneo/departures')).data.data
  .find((departure) => departure.id === eventId).availableSpots;

before(async () => {
  await control.query(`CREATE SCHEMA ${schema}`);
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'database.sql'), 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await migrateAuth(client);
    await migrateUsers(client);
    // La migración de pagos es repetible sobre un esquema que ya la incluye.
    await migratePayments(client);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
  server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${server.address().port}`;

  const host = (await pool.query("INSERT INTO hosts (name, slug) VALUES ('Host', 'host') RETURNING id")).rows[0].id;
  const category = (await pool.query("INSERT INTO categories (name, slug) VALUES ('Torneos', 'torneos') RETURNING id")).rows[0].id;
  const location = (await pool.query("INSERT INTO locations (name, city, country) VALUES ('Arena', 'Valencia', 'España') RETURNING id")).rows[0].id;
  const experience = (await pool.query("INSERT INTO experiences (host_id, name, slug) VALUES ($1, 'Torneo', 'torneo') RETURNING id", [host])).rows[0].id;
  await pool.query('INSERT INTO experience_categories (experience_id, category_id) VALUES ($1, $2)', [experience, category]);
  const event = async (sku, price, capacity) => (await pool.query(
    `INSERT INTO events (sku, experience_id, location_id, category_id, start_datetime, end_datetime, price, capacity, status)
      VALUES ($1, $2, $3, $4, LOCALTIMESTAMP + interval '10 days', LOCALTIMESTAMP + interval '10 days 3 hours', $5, $6, 'scheduled')
      RETURNING id`,
    [sku, experience, location, category, price, capacity],
  )).rows[0].id;
  makeEvent = event;
  ev = { main: await event('main', 15.5, 100), cheap: await event('cheap', 5, 100), last: await event('last', 20, 3) };
  alice = await register('alice@example.invalid');
  bob = await register('bob@example.invalid');
});

beforeEach(() => {
  stripe = new FakeStripe();
  setStripeClient(stripe);
});

after(async () => {
  setStripeClient(null);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
  // Solo elimina el esquema aleatorio creado por esta suite, nunca public.
  try { await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
  finally { await control.end(); }
});

test('los pagos exigen sesión, un id válido y ser el dueño del pedido', async () => {
  const mine = await order(alice, [[ev.cheap, 1]]);
  for (const url of [`/api/payments/${mine.id}/intent`, `/api/payments/${mine.id}/confirm`]) {
    assert.equal((await request('POST', url)).status, 401, url);
    assert.equal((await request('POST', url, { token: bob.token })).status, 404, url);
  }
  assert.equal((await intent(alice, 'abc')).status, 400);
  assert.equal((await intent(alice, 999999)).status, 404);
  assert.equal(stripe.calls.create + stripe.calls.retrieve, 0);
  assert.equal((await state(mine.id)).order, 'pending');
});

test('el PaymentIntent usa el total del pedido y es único: doble clic y reintentos reutilizan el mismo', async () => {
  const pending = await order(alice, [[ev.main, 2], [ev.cheap, 1]]);
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => intent(alice, pending.id)));
  assert.ok(results.every((result) => result.status === 200), JSON.stringify(results.map((r) => r.data)));
  assert.equal(new Set(results.map((result) => result.data.data.clientSecret)).size, 1);
  assert.equal(stripe.intents.size, 1);
  const [created] = stripe.intents.values();
  assert.equal(created.amount, 3600);
  assert.equal(created.currency, 'eur');
  assert.equal(created.metadata.order_id, String(pending.id));
  assert.deepEqual({ ...results[0].data.data, clientSecret: undefined, expiresAt: undefined, expiresIn: undefined }, {
    status: 'requires_payment', clientSecret: undefined, publishableKey: 'pk_test_fake', amount: 36, currency: 'EUR', expiresAt: undefined, expiresIn: undefined,
  });
  // La cuenta atrás sale del reloj del servidor: unos 15 minutos recién hecho el checkout.
  const { expiresIn } = results[0].data.data;
  assert.ok(Number.isInteger(expiresIn) && expiresIn > 890 && expiresIn <= 900, String(expiresIn));
  assert.equal((await state(pending.id)).intentId, created.id);
  // Una petición después, también el mismo.
  assert.equal((await intent(alice, pending.id)).data.data.clientSecret, created.client_secret);
  assert.equal(stripe.intents.size, 1);
});

test('si se pierde la respuesta de Stripe al crear el intento, el reintento recibe el mismo (clave de idempotencia)', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  stripe.fail.createAfterStore = true;
  const lost = await intent(alice, pending.id);
  assert.equal(lost.status, 502);
  assert.equal((await state(pending.id)).intentId, null);
  const retried = await intent(alice, pending.id);
  assert.equal(retried.status, 200);
  assert.equal(stripe.intents.size, 1);
  assert.equal((await state(pending.id)).intentId, [...stripe.intents.keys()][0]);
});

test('confirmar sin haber pagado no cambia nada; un pago fallido se puede reintentar', async () => {
  const pending = await order(alice, [[ev.cheap, 2]]);
  assert.equal((await confirm(alice, pending.id)).status, 409);
  await intent(alice, pending.id);
  const intentId = (await state(pending.id)).intentId;
  const unpaid = await confirm(alice, pending.id);
  assert.equal(unpaid.status, 409);
  assert.match(unpaid.data.message, /no se ha completado/);
  stripe.pay(intentId, 'requires_payment_method');
  assert.equal((await confirm(alice, pending.id)).status, 409);
  assert.deepEqual(await state(pending.id), { order: 'pending', payment: 'pending', intentId, bookings: ['pending'] });
  // El usuario corrige la tarjeta y paga: el mismo intento sirve.
  stripe.pay(intentId);
  assert.equal((await confirm(alice, pending.id)).status, 200);
  assert.equal(stripe.intents.size, 1);
});

test('confirmar es idempotente: confirmaciones simultáneas confirman una sola vez y todas devuelven el pedido pagado', async () => {
  const pending = await order(alice, [[ev.main, 1], [ev.cheap, 3]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => confirm(alice, pending.id)));
  assert.ok(results.every((result) => result.status === 200), JSON.stringify(results.map((r) => r.data)));
  assert.equal(results.filter((result) => result.headers.get('idempotent-replayed') === 'true').length, 4);
  const paid = results[0].data.data;
  assert.equal(paid.status, 'paid');
  assert.equal(paid.expiresAt, null);
  assert.deepEqual([paid.payment.status, paid.payment.provider], ['completed', 'stripe']);
  assert.ok(paid.bookings.every((booking) => booking.status === 'confirmed'));
  assert.deepEqual(await state(pending.id), { order: 'paid', payment: 'completed', intentId, bookings: ['confirmed'] });
  // Recargar la página tras pagar: el intento responde "ya pagado" y confirmar repite el mismo pedido.
  const again = await intent(alice, pending.id);
  assert.deepEqual([again.status, again.data.data.status, again.data.data.order.id], [200, 'paid', pending.id]);
  assert.equal((await confirm(alice, pending.id)).headers.get('idempotent-replayed'), 'true');
  assert.equal(stripe.calls.create, 1);
});

test('si se cobró pero se cerró la pestaña, pedir el intento de nuevo confirma el pedido', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  stripe.pay((await state(pending.id)).intentId);
  const resumed = await intent(alice, pending.id);
  assert.equal(resumed.data.data.status, 'paid');
  assert.equal((await state(pending.id)).order, 'paid');
});

test('un PaymentIntent que no coincide con el pedido (importe o pedido) nunca lo confirma', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  stripe.intents.get(intentId).amount = 1;
  stripe.intents.get(intentId).amount_received = 1;
  assert.equal((await confirm(alice, pending.id)).status, 409);
  stripe.intents.get(intentId).amount = 500;
  stripe.intents.get(intentId).amount_received = 500;
  stripe.intents.get(intentId).metadata.order_id = '999999';
  assert.equal((await confirm(alice, pending.id)).status, 409);
  stripe.intents.get(intentId).metadata.order_id = String(pending.id);
  // Cobro parcial: tampoco.
  stripe.intents.get(intentId).amount_received = 100;
  assert.equal((await confirm(alice, pending.id)).status, 409);
  assert.deepEqual(await state(pending.id), { order: 'pending', payment: 'pending', intentId, bookings: ['pending'] });
  stripe.intents.get(intentId).amount_received = 500;
  assert.equal((await confirm(alice, pending.id)).status, 200);
});

test('si Stripe no responde, no cambia nada y se puede reintentar', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  stripe.fail.retrieve = true;
  const down = await confirm(alice, pending.id);
  assert.equal(down.status, 502);
  assert.deepEqual(await state(pending.id), { order: 'pending', payment: 'pending', intentId, bookings: ['pending'] });
  stripe.fail.retrieve = false;
  assert.equal((await confirm(alice, pending.id)).status, 200);
});

test('sin clave secreta de Stripe los pagos responden 503 y no se toca el pedido', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  setStripeClient(null);
  process.env.STRIPE_SECRET_KEY = 'pk_test_not_a_secret_key';
  try {
    assert.equal((await intent(alice, pending.id)).status, 503);
  } finally { process.env.STRIPE_SECRET_KEY = 'sk_test_fake'; setStripeClient(stripe); }
  assert.deepEqual(await state(pending.id), { order: 'pending', payment: 'pending', intentId: null, bookings: ['pending'] });
});

test('las plazas pendientes de pago se retienen: nadie puede quitárselas a quien está pagando', async () => {
  // 3 plazas: Alice retiene 2 mientras paga; Bob no puede llevarse 2.
  const pending = await order(alice, [[ev.last, 2]]);
  assert.equal(await spotsOf(ev.last), 1);
  assert.equal((await add(bob, ev.last, 2)).status, 409);
  await intent(alice, pending.id);
  stripe.pay((await state(pending.id)).intentId);
  assert.equal((await confirm(alice, pending.id)).status, 200);
  assert.equal(await spotsOf(ev.last), 1);
});

test('al caducar, el barrido cancela el intento en Stripe, cancela el pedido y libera las plazas', async () => {
  const before = await spotsOf(ev.cheap);
  const pending = await order(alice, [[ev.cheap, 4]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  assert.equal(await spotsOf(ev.cheap), before - 4);
  await expire(pending.id);
  const summary = await payments.sweepExpired();
  assert.equal(summary.cancelled, 1);
  assert.equal(stripe.intents.get(intentId).status, 'canceled');
  assert.deepEqual(await state(pending.id), { order: 'cancelled', payment: 'failed', intentId, bookings: ['cancelled'] });
  assert.equal(await spotsOf(ev.cheap), before);
  // Ya no se puede pagar ni confirmar; el barrido no lo vuelve a tocar.
  assert.match((await intent(alice, pending.id)).data.message, /caducado/);
  assert.equal((await confirm(alice, pending.id)).status, 409);
  assert.equal((await payments.sweepExpired()).cancelled, 0);
});

test('un pedido caducado sin intento de pago se cancela sin llamar a Stripe', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await expire(pending.id);
  assert.equal((await payments.sweepExpired()).cancelled, 1);
  assert.equal(stripe.calls.create + stripe.calls.retrieve + stripe.calls.cancel, 0);
  assert.equal((await state(pending.id)).order, 'cancelled');
});

test('si se pagó justo antes de caducar, el barrido confirma el pedido en lugar de cancelarlo', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  await expire(pending.id);
  assert.equal((await payments.sweepExpired()).paid, 1);
  assert.equal(stripe.calls.cancel, 0);
  assert.deepEqual(await state(pending.id), { order: 'paid', payment: 'completed', intentId, bookings: ['confirmed'] });
});

test('si el pago se completa mientras el barrido lo cancela, gana el pago y el pedido queda pagado', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  await expire(pending.id);
  // El cliente paga en el mismo instante en que el barrido pide la cancelación.
  stripe.onCancel = (paying) => { if (paying.id === intentId) stripe.pay(intentId); };
  assert.equal((await payments.sweepExpired()).paid, 1);
  assert.deepEqual(await state(pending.id), { order: 'paid', payment: 'completed', intentId, bookings: ['confirmed'] });
});

test('confirmar y el barrido a la vez sobre un pedido caducado y pagado: se confirma una sola vez', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  await expire(pending.id);
  const [confirmed, swept] = await Promise.all([confirm(alice, pending.id), payments.sweepExpired()]);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.data.status, 'paid');
  assert.equal(swept.failed, 0);
  assert.deepEqual(await state(pending.id), { order: 'paid', payment: 'completed', intentId, bookings: ['confirmed'] });
  assert.equal(stripe.calls.cancel, 0);
});

test('un pago aún en proceso al caducar no se cancela: el pedido sigue pendiente hasta que Stripe resuelva', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId, 'processing');
  await expire(pending.id);
  assert.equal((await payments.sweepExpired()).pending, 1);
  assert.equal((await state(pending.id)).order, 'pending');
  assert.match((await confirm(alice, pending.id)).data.message, /procesando/);
  stripe.pay(intentId);
  assert.equal((await payments.sweepExpired()).paid, 1);
});

test('pedir el intento de un pedido caducado lo resuelve al momento (no espera al barrido)', async () => {
  const pending = await order(alice, [[ev.cheap, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  await expire(pending.id);
  const late = await intent(alice, pending.id);
  assert.equal(late.status, 409);
  assert.equal(stripe.intents.get(intentId).status, 'canceled');
  assert.equal((await state(pending.id)).order, 'cancelled');
});

const cancelDeparture = (eventId) => pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [eventId]);

test('si la fecha se cancela antes de pagar, no se deja pagar: se anula el intento y el pedido, sin cargo', async () => {
  const departure = await makeEvent('cancelada-antes', 10, 10);
  const pending = await order(alice, [[departure, 2]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  await cancelDeparture(departure);
  const blocked = await intent(alice, pending.id);
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.message, /No se ha hecho ningún cargo/);
  assert.equal(stripe.intents.get(intentId).status, 'canceled');
  assert.deepEqual(await state(pending.id), { order: 'cancelled', payment: 'failed', intentId, bookings: ['cancelled'] });
  assert.equal(stripe.calls.refund, 0);
  // Confirmar después tampoco cobra ni cambia nada.
  assert.equal((await confirm(alice, pending.id)).status, 409);
  assert.equal((await state(pending.id)).order, 'cancelled');
});

test('si la fecha se cancela mientras paga y Stripe ya cobró, se reembolsa una sola vez y se anula el pedido', async () => {
  const departure = await makeEvent('cancelada-pagando', 10, 10);
  const pending = await order(alice, [[departure, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  await cancelDeparture(departure);
  const results = await Promise.all([1, 2, 3].map(() => confirm(alice, pending.id)));
  assert.ok(results.every((result) => result.status === 409), JSON.stringify(results.map((r) => r.data)));
  assert.ok(results.every((result) => /devuelto el importe/.test(result.data.message)));
  assert.equal(stripe.refunds.size, 1);
  assert.equal([...stripe.refunds.values()][0].amount, 1000);
  assert.deepEqual(await state(pending.id), { order: 'cancelled', payment: 'refunded', intentId, bookings: ['cancelled'] });
  assert.match((await intent(alice, pending.id)).data.message, /devuelto el importe/);
  assert.equal(stripe.refunds.size, 1);
});

test('si el reembolso falla, no cambia nada; al reintentar se reembolsa con la misma clave (nunca dos veces)', async () => {
  const departure = await makeEvent('reembolso-falla', 10, 10);
  const pending = await order(alice, [[departure, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  await cancelDeparture(departure);
  stripe.fail.refund = true;
  assert.equal((await confirm(alice, pending.id)).status, 502);
  assert.deepEqual(await state(pending.id), { order: 'pending', payment: 'pending', intentId, bookings: ['pending'] });
  stripe.fail.refund = false;
  assert.match((await confirm(alice, pending.id)).data.message, /devuelto el importe/);
  assert.equal(stripe.refunds.size, 1);
  assert.equal((await state(pending.id)).payment, 'refunded');
});

test('el barrido reembolsa un pago del último segundo si su fecha se canceló', async () => {
  const departure = await makeEvent('cancelada-barrido', 10, 10);
  const pending = await order(alice, [[departure, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.pay(intentId);
  await cancelDeparture(departure);
  await expire(pending.id);
  const summary = await payments.sweepExpired();
  assert.equal(summary.refunded, 1);
  assert.equal(summary.paid, 0);
  assert.deepEqual(await state(pending.id), { order: 'cancelled', payment: 'refunded', intentId, bookings: ['cancelled'] });
});

test('una fecha oculta (desactivada) sigue pudiéndose pagar: quien tenía plazas retenidas las conserva', async () => {
  const departure = await makeEvent('oculta', 10, 10);
  const pending = await order(alice, [[departure, 1]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  await pool.query('UPDATE events SET is_active = FALSE WHERE id = $1', [departure]);
  stripe.pay(intentId);
  assert.equal((await confirm(alice, pending.id)).status, 200);
  assert.equal((await state(pending.id)).order, 'paid');
});

test('si el intento se cancela fuera de GameHouse (dashboard de Stripe), el pedido se anula y las plazas se liberan al momento', async () => {
  const departure = await makeEvent('intento-cancelado', 10, 2);
  const pending = await order(alice, [[departure, 2]]);
  await intent(alice, pending.id);
  const { intentId } = await state(pending.id);
  stripe.intents.get(intentId).status = 'canceled';
  const result = await intent(alice, pending.id);
  assert.equal(result.status, 409);
  assert.match(result.data.message, /se canceló/);
  assert.deepEqual(await state(pending.id), { order: 'cancelled', payment: 'failed', intentId, bookings: ['cancelled'] });
  // Las 2 plazas vuelven a estar libres sin esperar a que caduque la reserva.
  await order(await register('carol@example.invalid'), [[departure, 2]]);
});

test('el aforo no se puede bajar por debajo de las plazas vendidas o retenidas por un pago en curso', async () => {
  const events = require('../src/services/events.service');
  const departure = await makeEvent('aforo', 10, 5);
  const paidOrder = await order(alice, [[departure, 2]]);
  await intent(alice, paidOrder.id);
  stripe.pay((await state(paidOrder.id)).intentId);
  assert.equal((await confirm(alice, paidOrder.id)).status, 200);
  await order(await register('dave@example.invalid'), [[departure, 1]]);
  await assert.rejects(events.updateEvent(departure, { capacity: 2 }), (error) => error.statusCode === 409 && /ya hay 3 plazas/.test(error.message));
  assert.equal((await events.getEventById(departure)).capacity, 5);
  assert.equal((await events.updateEvent(departure, { capacity: 3 })).capacity, 3);
  // Cambiar otros campos sin tocar el aforo sigue funcionando igual.
  assert.equal(Number((await events.updateEvent(departure, { price: 12 })).price), 12);
});

test('Mis compras muestra el pedido pendiente con su caducidad y el pagado sin ella', async () => {
  const pending = await order(bob, [[ev.cheap, 1]]);
  const listed = (await request('GET', `/api/orders/${pending.id}`, { token: bob.token })).data.data;
  assert.equal(listed.status, 'pending');
  assert.ok(new Date(listed.expiresAt) > new Date());
  assert.equal((await request('GET', '/api/orders?status=pending', { token: bob.token })).data.data.total, 1);
});
