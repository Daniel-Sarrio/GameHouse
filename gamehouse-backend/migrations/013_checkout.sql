-- Checkout: POST /api/checkout convierte el carrito en estas 4 tablas dentro de una sola transacción.
-- La "variant" es la departure: una fila de events (precio, plazas = capacity, fechas y status).
-- El pago todavía es simulado (provider 'simulated'); la pasarela real llegará en una fase posterior.

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'EUR',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CONSTRAINT orders_status CHECK (status IN ('pending', 'paid', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id, created_at DESC);

-- Precio unitario copiado en el momento de la compra: si el evento cambia de precio, el pedido no cambia.
CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id),
  unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  subtotal DECIMAL(10,2) NOT NULL CHECK (subtotal >= 0)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  provider VARCHAR(30) NOT NULL DEFAULT 'simulated',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CONSTRAINT payments_status CHECK (status IN ('pending', 'completed', 'failed', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);

-- Una reserva (entrada) por línea del pedido, con un código para presentar el día del evento.
-- Las reservas confirmadas ocupan plazas: las plazas libres = capacity - plazas confirmadas.
CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  event_id INTEGER NOT NULL REFERENCES events(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  code VARCHAR(20) NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'confirmed'
    CONSTRAINT bookings_status CHECK (status IN ('confirmed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS bookings_event_idx ON bookings (event_id) WHERE status = 'confirmed';
CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings (user_id);
