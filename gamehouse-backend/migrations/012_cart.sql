-- Carrito persistente por usuario. Fase actual: solo carrito; orders, bookings y pagos llegarán después.
CREATE TABLE IF NOT EXISTS carts (
  id SERIAL PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Una línea por departure (evento programado). El precio no se copia: se lee el vigente del evento,
-- y el checkout lo fijará en la order. Máximo 20 plazas por línea.
CREATE TABLE IF NOT EXISTS cart_items (
  id SERIAL PRIMARY KEY,
  cart_id INTEGER NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CONSTRAINT cart_items_quantity_range CHECK (quantity BETWEEN 1 AND 20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT cart_items_one_line_per_departure UNIQUE (cart_id, event_id)
);
CREATE INDEX IF NOT EXISTS cart_items_event_idx ON cart_items (event_id);

-- Claves de idempotencia (cabecera Idempotency-Key): la respuesta se guarda en la misma transacción que la
-- escritura, así un reintento con la misma clave devuelve lo mismo sin repetir la operación.
-- Reutilizable por futuras escrituras no idempotentes (checkout, pagos).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key UUID NOT NULL,
  operation VARCHAR(60) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status SMALLINT,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS idempotency_keys_created_idx ON idempotency_keys (created_at);
