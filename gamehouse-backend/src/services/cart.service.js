const { createHash } = require('crypto');
const pool = require('../config/database');
const repo = require('../repos/cart.repo');
const idempotency = require('../repos/idempotency.repo');
const { Cart, maxQuantity } = require('../models/cart.model');
const AppError = require('./utils/app-error');
const validateData = require('./utils/validate-data');
const { addItemSchema, updateItemSchema } = require('../middleware/cart-validation');

// Todas las escrituras siguen el mismo patrón: BEGIN, SELECT ... FOR UPDATE del carrito del usuario (y FOR SHARE
// de la departure), validar, escribir y COMMIT. Si algo falla, ROLLBACK y no queda nada a medias.

const transaction = async (action) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
};

const requireUser = (user) => {
  if (!user) throw new AppError('Authentication required', 401);
};

const loadCart = async (userId, client) => new Cart(await repo.findItems(userId, client));

/** Comprueba que la departure se puede reservar y que caben `quantity` plazas. La deja bloqueada (FOR SHARE). */
const checkAvailability = async (client, eventId, quantity) => {
  const departure = await repo.lockBookableDeparture(client, eventId);
  if (!departure) throw new AppError('Esta fecha ya no está disponible para reservar.', 404);
  const max = maxQuantity(departure.available_spots);
  if (!max) throw new AppError('Esta fecha está completa.', 409);
  if (quantity > max) {
    throw new AppError(`Solo puedes reservar ${max} ${max === 1 ? 'plaza' : 'plazas'} para esta fecha.`, 409,
      [{ field: 'quantity', message: `Máximo ${max}.` }]);
  }
};

const getCart = async (user) => {
  requireUser(user);
  return loadCart(user.id);
};

/**
 * Añade plazas de una departure; si ya estaba en el carrito, se suman. Como sumar no es idempotente, exige
 * Idempotency-Key: un reintento con la misma clave (doble clic, red que reintenta) devuelve la respuesta
 * guardada sin volver a sumar. La misma clave con otro cuerpo se rechaza con 422.
 * Devuelve `{ status, cart, replayed }`.
 */
const addItem = async (user, data, idempotencyKey) => {
  requireUser(user);
  const { departureId, quantity } = validateData(addItemSchema, data);
  const requestHash = createHash('sha256').update(JSON.stringify({ departureId, quantity })).digest('hex');
  return transaction(async (client) => {
    const previous = await idempotency.claim(client, {
      userId: user.id, key: idempotencyKey, operation: 'cart.add_item', requestHash,
    });
    if (previous) {
      if (previous.operation !== 'cart.add_item' || previous.request_hash !== requestHash) {
        throw new AppError('Esta Idempotency-Key ya se usó con otra petición.', 422);
      }
      return { status: previous.response_status, cart: previous.response_body, replayed: true };
    }

    const cartId = await repo.lockCart(client, user.id);
    const current = await repo.lockItemByEvent(client, cartId, departureId);
    await checkAvailability(client, departureId, (current?.quantity ?? 0) + quantity);
    if (current) await repo.updateQuantity(client, current.id, current.quantity + quantity);
    else await repo.insertItem(client, cartId, departureId, quantity);
    await repo.touchCart(client, cartId);

    const cart = await loadCart(user.id, client);
    await idempotency.saveResponse(client, { userId: user.id, key: idempotencyKey, status: 201, body: cart });
    return { status: 201, cart, replayed: false };
  });
};

/** Fija la cantidad de una línea (idempotente: repetirla deja el mismo resultado). */
const updateItem = async (user, itemId, data) => {
  requireUser(user);
  const { quantity } = validateData(updateItemSchema, data);
  return transaction(async (client) => {
    const cartId = await repo.lockCart(client, user.id);
    const item = await repo.lockItem(client, cartId, itemId);
    if (!item) throw new AppError('Este elemento ya no está en tu carrito.', 404);
    await checkAvailability(client, item.event_id, quantity);
    await repo.updateQuantity(client, item.id, quantity);
    await repo.touchCart(client, cartId);
    return loadCart(user.id, client);
  });
};

/** Quita una línea. Idempotente: si ya no estaba, devuelve el carrito igualmente. */
const removeItem = async (user, itemId) => {
  requireUser(user);
  return transaction(async (client) => {
    const cartId = await repo.lockCart(client, user.id);
    await repo.deleteItem(client, cartId, itemId);
    await repo.touchCart(client, cartId);
    return loadCart(user.id, client);
  });
};

/** Vacía el carrito. Idempotente. */
const clearCart = async (user) => {
  requireUser(user);
  return transaction(async (client) => {
    const cartId = await repo.lockCart(client, user.id);
    await repo.clear(client, cartId);
    await repo.touchCart(client, cartId);
    return loadCart(user.id, client);
  });
};

module.exports = { getCart, addItem, updateItem, removeItem, clearCart };
