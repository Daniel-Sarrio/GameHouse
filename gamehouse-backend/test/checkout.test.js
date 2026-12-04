require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.CORS_ORIGINS = 'http://localhost:4200';
// Las pruebas nunca llaman al agente IA real.
process.env.AGENT_INTERNAL_TOKEN = '';
const pool = require('../src/config/database');
const control = new Pool({ ...pool.options, password: pool.options.password });
const schema = `checkout_test_${randomBytes(8).toString('hex')}`;
pool.options.options = `-c search_path=${schema}`;
const app = require('../src/app');
const migrateAuth = require('../migrate-auth');
const migrateUsers = require('../migrate-users');
const password = 'A-long-test-password-123!';
let server, base, alice, bob, carol, admin, ev;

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
const checkout = (user, key = randomUUID()) => request('POST', '/api/checkout', { token: user.token, key });
const count = async (table) => (await pool.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count;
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
  ev = { main: await event('main', 15.5, 30), cheap: await event('cheap', 5, 10), last: await event('last', 20, 3) };
  alice = await register('alice@example.invalid');
  bob = await register('bob@example.invalid');
  carol = await register('carol@example.invalid');
  admin = await register('admin@example.invalid');
  await pool.query("UPDATE users SET role = 'ADMIN' WHERE id = $1", [admin.id]);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
  // Solo elimina el esquema aleatorio creado por esta suite, nunca public.
  try { await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
  finally { await control.end(); }
});

test('checkout, Mis compras y gestión de pedidos exigen sesión; ventas solo ADMIN', async () => {
  for (const [method, url] of [['POST', '/api/checkout'], ['GET', '/api/orders'], ['GET', '/api/orders/1'], ['GET', '/api/sales']]) {
    assert.equal((await request(method, url)).status, 401, `${method} ${url}`);
  }
  assert.equal((await request('GET', '/api/sales', { token: alice.token })).status, 403);
});

test('el checkout exige Idempotency-Key y un carrito con algo', async () => {
  assert.equal((await request('POST', '/api/checkout', { token: alice.token })).status, 400);
  const empty = await checkout(alice);
  assert.equal(empty.status, 409);
  assert.equal(await count('orders'), 0);
});

test('el checkout crea las 4 tablas en una transacción, deja el pedido pendiente de pago y vacía el carrito', async () => {
  await add(alice, ev.main, 2);
  await add(alice, ev.cheap, 1);
  const result = await checkout(alice);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const order = result.data.data;
  // El checkout no cobra: el pedido espera el pago con Stripe y retiene sus plazas 15 minutos.
  assert.equal(order.status, 'pending');
  const holdMinutes = (new Date(order.expiresAt) - Date.now()) / 60000;
  assert.ok(holdMinutes > 14 && holdMinutes <= 15, `retención de ${holdMinutes} min`);
  assert.equal(order.amount, 36);
  assert.equal(order.items.length, 2);
  assert.deepEqual(order.items.map((item) => [item.departure.id, item.quantity, item.unitPrice, item.subtotal]),
    [[ev.main, 2, 15.5, 31], [ev.cheap, 1, 5, 5]]);
  assert.deepEqual({ ...order.payment, id: undefined, createdAt: undefined },
    { id: undefined, amount: 36, provider: 'stripe', status: 'pending', createdAt: undefined });
  assert.equal(order.bookings.length, 2);
  assert.ok(order.bookings.every((booking) => booking.status === 'pending' && /^GH-[A-Z2-9]{8}$/.test(booking.code)));
  assert.deepEqual([await count('orders'), await count('order_items'), await count('payments'), await count('bookings')], [1, 2, 1, 2]);
  assert.equal((await request('GET', '/api/cart', { token: alice.token })).data.data.totalItems, 0);
});

test('las reservas pendientes de pago ya ocupan plazas en la tienda y el carrito', async () => {
  assert.equal(await spotsOf(ev.main), 28);
  assert.equal(await spotsOf(ev.cheap), 9);
  // 10 de capacidad y 1 reservada: no caben 10 más.
  assert.equal((await add(bob, ev.cheap, 10)).status, 409);
  assert.equal((await add(bob, ev.cheap, 9)).status, 201);
  await request('DELETE', '/api/cart', { token: bob.token });
});

test('el precio del pedido se copia: si el evento cambia de precio, el pedido no cambia', async () => {
  await pool.query('UPDATE events SET price = 99 WHERE id = $1', [ev.main]);
  try {
    const [order] = (await request('GET', '/api/orders', { token: alice.token })).data.data.items;
    assert.equal(order.amount, 36);
    assert.equal(order.items[0].unitPrice, 15.5);
  } finally { await pool.query('UPDATE events SET price = 15.5 WHERE id = $1', [ev.main]); }
});

test('idempotencia: repetir el checkout con la misma clave devuelve el mismo pedido sin crear otro', async () => {
  await add(bob, ev.main, 1);
  const key = randomUUID();
  const results = await Promise.all([1, 2, 3].map(() => checkout(bob, key)));
  assert.ok(results.every((result) => result.status === 201));
  assert.equal(new Set(results.map((result) => result.data.data.id)).size, 1);
  assert.equal(results.filter((result) => result.headers.get('idempotent-replayed') === 'true').length, 2);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM orders WHERE user_id = $1', [bob.id])).rows[0].count, 1);
  // Una clave nueva con el carrito ya vacío no crea nada.
  assert.equal((await checkout(bob)).status, 409);
});

test('dos compras simultáneas por las últimas plazas: solo una se confirma y nunca se supera el aforo', async () => {
  // 3 plazas: Alice y Carol tienen 2 cada una en el carrito.
  assert.equal((await add(alice, ev.last, 2)).status, 201);
  assert.equal((await add(carol, ev.last, 2)).status, 201);
  const results = await Promise.all([checkout(alice), checkout(carol)]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  const booked = (await pool.query("SELECT sum(quantity)::int AS total FROM bookings WHERE event_id = $1 AND status IN ('pending', 'confirmed')", [ev.last])).rows[0].total;
  assert.equal(booked, 2);
  assert.equal(await spotsOf(ev.last), 1);
  const loser = results.find((result) => result.status === 409);
  assert.match(loser.data.errors[0].message, /Solo quedan 1 plazas/);
});

test('si una línea falla no se crea nada (ROLLBACK) y el carrito se conserva', async () => {
  const user = await register('dave@example.invalid');
  await add(user, ev.main, 1);
  await add(user, ev.cheap, 1);
  await pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [ev.cheap]);
  try {
    const before = [await count('orders'), await count('order_items'), await count('payments'), await count('bookings')];
    const result = await checkout(user);
    assert.equal(result.status, 409);
    assert.equal(result.data.errors.length, 1);
    assert.deepEqual([await count('orders'), await count('order_items'), await count('payments'), await count('bookings')], before);
    assert.equal((await request('GET', '/api/cart', { token: user.token })).data.data.items.length, 2);
  } finally { await pool.query("UPDATE events SET status = 'scheduled' WHERE id = $1", [ev.cheap]); }
});

test('Mis compras solo muestra los pedidos propios', async () => {
  const mine = (await request('GET', '/api/orders', { token: bob.token })).data.data;
  assert.equal(mine.items.length, 1);
  assert.ok(mine.items.every((order) => order.user.email === 'bob@example.invalid'));
  const aliceOrder = (await request('GET', '/api/orders', { token: alice.token })).data.data.items[0];
  assert.equal((await request('GET', `/api/orders/${aliceOrder.id}`, { token: alice.token })).status, 200);
  assert.equal((await request('GET', `/api/orders/${aliceOrder.id}`, { token: bob.token })).status, 404);
  assert.equal((await request('GET', '/api/orders/999999', { token: bob.token })).status, 404);
});

test('gestión de pedidos (ADMIN): todos los pedidos, filtro por estado y facturación', async () => {
  const all = (await request('GET', '/api/sales?limit=50', { token: admin.token })).data.data;
  assert.equal(all.total, await count('orders'));
  assert.equal(all.revenue, Number((await pool.query("SELECT sum(amount) AS total FROM orders WHERE status = 'paid'")).rows[0].total));
  assert.ok(all.items.every((order) => order.user.email && order.payment && order.bookings.length === order.items.length));
  assert.equal((await request('GET', '/api/sales?status=cancelled', { token: admin.token })).data.data.total, 0);
  assert.equal((await request('GET', '/api/sales?status=raro', { token: admin.token })).status, 400);
  assert.equal((await request('GET', `/api/sales/${all.items[0].id}`, { token: admin.token })).status, 200);
});
