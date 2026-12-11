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
const schema = `cart_test_${randomBytes(8).toString('hex')}`;
pool.options.options = `-c search_path=${schema}`;
const app = require('../src/app');
const migrateAuth = require('../migrate-auth');
const migrateUsers = require('../migrate-users');
const password = 'A-long-test-password-123!';
let server, base, alice, bob, ev;

async function request(method, url, { token, body, key, headers = {} } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: {
      ...(token ? { Cookie: `gamehouse_access=${token}`, 'X-Requested-With': 'XMLHttpRequest' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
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
const add = (user, departureId, quantity, key = randomUUID()) =>
  request('POST', '/api/cart/items', { token: user.token, key, body: { departureId, quantity } });
const cart = async (user) => (await request('GET', '/api/cart', { token: user.token })).data.data;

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
  const event = async (sku, { price = 15, capacity = 10, status = 'scheduled', days = 10 } = {}) => (await pool.query(
    `INSERT INTO events (sku, experience_id, location_id, category_id, start_datetime, end_datetime, price, capacity, status)
      VALUES ($1, $2, $3, $4, LOCALTIMESTAMP + make_interval(days => $5), LOCALTIMESTAMP + make_interval(days => $5, hours => 3), $6, $7, $8)
      RETURNING id`,
    [sku, experience, location, category, days, price, capacity, status],
  )).rows[0].id;
  ev = {
    main: await event('main', { price: 15.5, capacity: 30 }),
    small: await event('small', { price: 20, capacity: 3 }),
    draft: await event('draft', { status: 'draft' }),
    past: await event('past', { days: -5 }),
    other: await event('other', { price: 8, capacity: 50 }),
  };
  alice = await register('alice@example.invalid');
  bob = await register('bob@example.invalid');
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
  // Solo elimina el esquema aleatorio creado por esta suite, nunca public.
  try { await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
  finally { await control.end(); }
});

test('todas las rutas del carrito exigen sesión (JWT en cookie)', async () => {
  for (const [method, url] of [['GET', '/api/cart'], ['POST', '/api/cart/items'], ['PATCH', '/api/cart/items/1'],
    ['DELETE', '/api/cart/items/1'], ['DELETE', '/api/cart']]) {
    assert.equal((await request(method, url)).status, 401, `${method} ${url}`);
    assert.equal((await request(method, url, { headers: { Authorization: `Bearer ${alice.token}` } })).status, 401, `${method} ${url} Bearer`);
  }
});

test('un carrito nuevo está vacío', async () => {
  const result = await request('GET', '/api/cart', { token: alice.token });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(result.data.data, { items: [], totalItems: 0, total: 0, currency: 'EUR', hasIssues: false });
});

test('añadir exige Idempotency-Key UUID y no acepta precios del cliente', async () => {
  assert.equal((await request('POST', '/api/cart/items', { token: alice.token, body: { departureId: ev.main, quantity: 1 } })).status, 400);
  assert.equal((await request('POST', '/api/cart/items', { token: alice.token, key: 'no-uuid', body: { departureId: ev.main, quantity: 1 } })).status, 400);
  for (const body of [{ departureId: ev.main, quantity: 1, price: 0 }, { departureId: ev.main, quantity: 0 },
    { departureId: ev.main, quantity: 21 }, { departureId: ev.main, quantity: 1.5 }, { departureId: 'x', quantity: 1 }]) {
    const result = await request('POST', '/api/cart/items', { token: alice.token, key: randomUUID(), body });
    assert.equal(result.status, 400, JSON.stringify(body));
  }
  assert.equal((await cart(alice)).totalItems, 0);
});

test('añadir calcula el total con el precio del evento; sumar plazas a la misma fecha', async () => {
  const first = await add(alice, ev.main, 2);
  assert.equal(first.status, 201);
  const [item] = first.data.data.items;
  assert.equal(item.quantity, 2);
  assert.equal(item.unitPrice, 15.5);
  assert.equal(item.subtotal, 31);
  assert.equal(item.issue, null);
  assert.equal(item.experience.slug, 'torneo');
  assert.equal(item.departure.id, ev.main);
  assert.equal(first.data.data.total, 31);
  const second = await add(alice, ev.main, 1);
  assert.equal(second.data.data.items.length, 1);
  assert.equal(second.data.data.items[0].quantity, 3);
  const third = await add(alice, ev.other, 2);
  assert.equal(third.data.data.totalItems, 5);
  assert.equal(third.data.data.total, 46.5 + 16);
});

test('idempotencia: repetir con la misma clave devuelve la misma respuesta sin volver a sumar', async () => {
  const key = randomUUID();
  const original = await add(alice, ev.main, 1, key);
  assert.equal(original.status, 201);
  assert.equal(original.headers.get('idempotent-replayed'), null);
  const replay = await add(alice, ev.main, 1, key);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(replay.data, original.data);
  assert.equal((await cart(alice)).items.find((item) => item.departure.id === ev.main).quantity, 4);
  // La misma clave con otro cuerpo es un error del cliente.
  assert.equal((await add(alice, ev.main, 2, key)).status, 422);
  // Las claves son por usuario: otro usuario puede usar la misma sin ver la respuesta de Alice.
  const bobResult = await add(bob, ev.other, 1, key);
  assert.equal(bobResult.status, 201);
  assert.equal(bobResult.data.data.totalItems, 1);
});

test('concurrencia: la misma clave en paralelo solo suma una vez (SELECT ... FOR UPDATE + COMMIT)', async () => {
  const before = (await cart(alice)).items.find((item) => item.departure.id === ev.main).quantity;
  const key = randomUUID();
  const results = await Promise.all(Array.from({ length: 6 }, () => add(alice, ev.main, 1, key)));
  assert.ok(results.every((result) => result.status === 201));
  assert.equal(results.filter((result) => result.headers.get('idempotent-replayed') === 'true').length, 5);
  assert.equal((await cart(alice)).items.find((item) => item.departure.id === ev.main).quantity, before + 1);
});

test('concurrencia: claves distintas en paralelo no pierden ninguna suma', async () => {
  const before = (await cart(alice)).items.find((item) => item.departure.id === ev.main).quantity;
  const results = await Promise.all(Array.from({ length: 6 }, () => add(alice, ev.main, 1)));
  assert.ok(results.every((result) => result.status === 201));
  assert.equal((await cart(alice)).items.find((item) => item.departure.id === ev.main).quantity, before + 6);
});

test('disponibilidad: plazas, fechas no reservables y peticiones simultáneas que superarían el aforo', async () => {
  assert.equal((await add(alice, ev.small, 4)).status, 409);
  assert.equal((await add(alice, ev.draft, 1)).status, 404);
  assert.equal((await add(alice, ev.past, 1)).status, 404);
  assert.equal((await add(alice, 999999, 1)).status, 404);
  // 3 plazas libres y 5 peticiones simultáneas de 1: solo entran 3, sin pasarse nunca del aforo.
  const results = await Promise.all(Array.from({ length: 5 }, () => add(bob, ev.small, 1)));
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 201, 201, 409, 409]);
  assert.equal((await cart(bob)).items.find((item) => item.departure.id === ev.small).quantity, 3);
  const full = results.find((result) => result.status === 409);
  assert.match(full.data.message, /3 plazas/);
});

test('actualizar cantidades fija el valor y valida la disponibilidad', async () => {
  const item = (await cart(alice)).items.find((line) => line.departure.id === ev.other);
  const url = `/api/cart/items/${item.id}`;
  const updated = await request('PATCH', url, { token: alice.token, body: { quantity: 5 } });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.data.items.find((line) => line.id === item.id).quantity, 5);
  // Repetir el PATCH deja el mismo resultado (idempotente).
  assert.equal((await request('PATCH', url, { token: alice.token, body: { quantity: 5 } })).data.data.totalItems, updated.data.data.totalItems);
  assert.equal((await request('PATCH', url, { token: alice.token, body: { quantity: 0 } })).status, 400);
  assert.equal((await request('PATCH', url, { token: alice.token, body: { quantity: 21 } })).status, 400);
  const small = (await cart(bob)).items.find((line) => line.departure.id === ev.small);
  assert.equal((await request('PATCH', `/api/cart/items/${small.id}`, { token: bob.token, body: { quantity: 4 } })).status, 409);
  // Nadie modifica líneas de otro carrito.
  assert.equal((await request('PATCH', url, { token: bob.token, body: { quantity: 1 } })).status, 404);
});

test('una fecha que deja de estar disponible queda marcada y fuera del total', async () => {
  await pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [ev.other]);
  try {
    const current = await cart(alice);
    const other = current.items.find((item) => item.departure.id === ev.other);
    assert.equal(other.issue, 'unavailable');
    assert.equal(current.hasIssues, true);
    const main = current.items.find((item) => item.departure.id === ev.main);
    assert.equal(current.total, main.subtotal);
    assert.equal((await request('PATCH', `/api/cart/items/${other.id}`, { token: alice.token, body: { quantity: 1 } })).status, 404);
  } finally { await pool.query("UPDATE events SET status = 'scheduled' WHERE id = $1", [ev.other]); }
});

test('eliminar una línea y vaciar el carrito son idempotentes y solo afectan al propio carrito', async () => {
  const item = (await cart(alice)).items.find((line) => line.departure.id === ev.other);
  assert.equal((await request('DELETE', `/api/cart/items/${item.id}`, { token: bob.token })).status, 200);
  assert.ok((await cart(alice)).items.some((line) => line.id === item.id), 'Bob no borra líneas de Alice');
  const removed = await request('DELETE', `/api/cart/items/${item.id}`, { token: alice.token });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.data.items.some((line) => line.id === item.id), false);
  assert.equal((await request('DELETE', `/api/cart/items/${item.id}`, { token: alice.token })).status, 200);
  const cleared = await request('DELETE', '/api/cart', { token: alice.token });
  assert.equal(cleared.data.data.totalItems, 0);
  assert.equal((await request('DELETE', '/api/cart', { token: alice.token })).status, 200);
  assert.equal((await cart(bob)).totalItems > 0, true);
});

test('CORS permite Idempotency-Key y expone Idempotent-Replayed', async () => {
  const preflight = await fetch(`${base}/api/cart/items`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:4200', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,idempotency-key,x-requested-with' },
  });
  assert.equal(preflight.status, 204);
  assert.ok(preflight.headers.get('access-control-allow-headers').toLowerCase().includes('idempotency-key'));
  const get = await fetch(`${base}/api/cart`, { headers: { Origin: 'http://localhost:4200', Cookie: `gamehouse_access=${alice.token}` } });
  assert.equal(get.headers.get('access-control-expose-headers'), 'Idempotent-Replayed');
});

test('el carrito persiste entre sesiones y se elimina con el usuario', async () => {
  await add(alice, ev.main, 2);
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'alice@example.invalid', password }),
  });
  const token = login.headers.getSetCookie().find((value) => value.startsWith('gamehouse_access=')).split(';')[0].slice('gamehouse_access='.length);
  assert.equal((await cart({ token })).totalItems, 2);
  await pool.query('DELETE FROM users WHERE id = $1', [alice.id]);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM carts WHERE user_id = $1', [alice.id])).rows[0].count, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM idempotency_keys WHERE user_id = $1', [alice.id])).rows[0].count, 0);
});

test('filtro de precio de la tienda: extremos de la barra y rango sobre las fechas reservables', async () => {
  // Fechas a la venta: 8 €, 15,50 € y 20 €. La de 15 € en borrador y la pasada no cuentan.
  assert.deepEqual((await request('GET', '/api/shop/price-range')).data.data, { min: 8, max: 20 });
  const names = async (query) => {
    const result = await request('GET', `/api/shop/experiences?${query}`);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data.data.items.map((item) => item.slug);
  };
  assert.deepEqual(await names('minPrice=16'), ['torneo']);
  assert.deepEqual(await names('maxPrice=8'), ['torneo']);
  assert.deepEqual(await names('minPrice=8.01&maxPrice=15.49'), [], 'la fecha de 15 € está en borrador');
  assert.deepEqual(await names('minPrice=21'), []);
  assert.deepEqual(await names('maxPrice=7.99'), []);
  assert.deepEqual(await names('minPrice=&maxPrice='), ['torneo'], 'vacío = sin límite');
  // Lugar y precio se exigen a la misma fecha.
  const [{ id: arena }] = (await request('GET', '/api/shop/locations')).data.data;
  assert.deepEqual(await names(`location=${arena}&maxPrice=10`), ['torneo']);
  for (const query of ['minPrice=10&maxPrice=5', 'minPrice=-1', 'maxPrice=abc']) {
    assert.equal((await request('GET', `/api/shop/experiences?${query}`)).status, 400, query);
  }
});
