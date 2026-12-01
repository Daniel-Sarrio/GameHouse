const pool = require('../config/database');
const { VISIBLE_EXPERIENCE, BOOKABLE_DEPARTURE, AVAILABLE_SPOTS } = require('./shop.repo');

// Las escrituras reciben el cliente de una transacción abierta por el servicio (BEGIN ... COMMIT).

/**
 * Crea el carrito del usuario si no existe y lo bloquea con SELECT ... FOR UPDATE hasta el COMMIT.
 * Todas las escrituras del mismo usuario quedan en fila: dos peticiones simultáneas nunca se pisan.
 */
const lockCart = async (client, userId) => {
  await client.query('INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  return (await client.query('SELECT id FROM carts WHERE user_id = $1 FOR UPDATE', [userId])).rows[0].id;
};

const touchCart = (client, cartId) => client.query('UPDATE carts SET updated_at = CURRENT_TIMESTAMP WHERE id = $1', [cartId]);

/**
 * Departure reservable (evento programado, activo y futuro de una experiencia publicada), bloqueada con
 * FOR SHARE: nadie puede cambiar su capacidad o su estado mientras se valida la disponibilidad.
 */
const lockBookableDeparture = async (client, eventId) => (await client.query(
  `SELECT ev.id, ev.capacity, ${AVAILABLE_SPOTS} AS available_spots FROM events ev
    JOIN experiences e ON e.id = ev.experience_id JOIN hosts h ON h.id = e.host_id
    JOIN locations l ON l.id = ev.location_id
    WHERE ev.id = $1 AND ${BOOKABLE_DEPARTURE} AND ${VISIBLE_EXPERIENCE}
    FOR SHARE OF ev`,
  [eventId],
)).rows[0] || null;

const lockItemByEvent = async (client, cartId, eventId) => (await client.query(
  'SELECT id, quantity FROM cart_items WHERE cart_id = $1 AND event_id = $2 FOR UPDATE', [cartId, eventId],
)).rows[0] || null;

const lockItem = async (client, cartId, itemId) => (await client.query(
  'SELECT id, event_id, quantity FROM cart_items WHERE cart_id = $1 AND id = $2 FOR UPDATE', [cartId, itemId],
)).rows[0] || null;

const insertItem = (client, cartId, eventId, quantity) => client.query(
  'INSERT INTO cart_items (cart_id, event_id, quantity) VALUES ($1, $2, $3)', [cartId, eventId, quantity],
);

const updateQuantity = (client, itemId, quantity) => client.query(
  'UPDATE cart_items SET quantity = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [itemId, quantity],
);

const deleteItem = (client, cartId, itemId) => client.query('DELETE FROM cart_items WHERE cart_id = $1 AND id = $2', [cartId, itemId]);

const clear = (client, cartId) => client.query('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);

/**
 * Líneas del carrito con los datos vigentes de su departure y experiencia. `bookable` indica si la departure
 * sigue reservable hoy (puede haberse cancelado, llenado o celebrado desde que se añadió).
 */
const findItems = async (userId, client = pool) => (await client.query(
  `SELECT ci.id, ci.quantity, ci.created_at, ci.updated_at,
      ev.id AS event_id, ev.start_datetime, ev.end_datetime, ev.price, ev.capacity, ${AVAILABLE_SPOTS} AS available_spots, ev.image_url AS event_image,
      e.id AS experience_id, e.name AS experience_name, e.slug AS experience_slug, e.image_url AS experience_image,
      l.name AS location_name, l.city AS location_city,
      (${BOOKABLE_DEPARTURE} AND ${VISIBLE_EXPERIENCE}) AS bookable
    FROM carts c
    JOIN cart_items ci ON ci.cart_id = c.id
    JOIN events ev ON ev.id = ci.event_id
    JOIN experiences e ON e.id = ev.experience_id
    JOIN hosts h ON h.id = e.host_id
    JOIN locations l ON l.id = ev.location_id
    WHERE c.user_id = $1
    ORDER BY ci.created_at, ci.id`,
  [userId],
)).rows;

module.exports = {
  lockCart, touchCart, lockBookableDeparture, lockItemByEvent, lockItem, insertItem, updateQuantity, deleteItem, clear, findItems,
};
