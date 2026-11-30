// Claves de idempotencia. Todas las funciones reciben el cliente de la transacción en curso: la clave y la
// respuesta se guardan con el mismo COMMIT que la operación, o desaparecen con su ROLLBACK.

// Pasado este tiempo una clave puede reutilizarse (y se borra para no acumular filas).
const RETENTION = '24 hours';

/**
 * Reserva la clave para esta petición. Si otra transacción la está usando, PostgreSQL espera a que termine
 * (la fila de la clave primaria está bloqueada hasta su COMMIT o ROLLBACK). Devuelve null si la clave es
 * nueva, o la fila guardada si ya se usó.
 */
const claim = async (client, { userId, key, operation, requestHash }) => {
  await client.query(`DELETE FROM idempotency_keys WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '${RETENTION}'`);
  const inserted = await client.query(
    `INSERT INTO idempotency_keys (user_id, key, operation, request_hash) VALUES ($1, $2, $3, $4)
      ON CONFLICT (user_id, key) DO NOTHING RETURNING key`,
    [userId, key, operation, requestHash],
  );
  if (inserted.rowCount) return null;
  return (await client.query(
    `SELECT operation, request_hash, response_status, response_body FROM idempotency_keys
      WHERE user_id = $1 AND key = $2 FOR UPDATE`,
    [userId, key],
  )).rows[0];
};

/** Guarda la respuesta que se devolverá a los reintentos con la misma clave. */
const saveResponse = (client, { userId, key, status, body }) => client.query(
  'UPDATE idempotency_keys SET response_status = $3, response_body = $4 WHERE user_id = $1 AND key = $2',
  [userId, key, status, JSON.stringify(body)],
);

module.exports = { claim, saveResponse };
