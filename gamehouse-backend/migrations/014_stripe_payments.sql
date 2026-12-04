-- Pagos con Stripe (PaymentIntents). El checkout deja el pedido en 'pending' y sus reservas en 'pending'
-- (las plazas quedan retenidas); /api/payments cobra con Stripe y confirma el pedido. Repetible.

-- Hasta cuándo se retienen las plazas de un pedido pendiente. Al caducar, el barrido cancela el
-- PaymentIntent en Stripe y, solo entonces, cancela el pedido y libera las plazas.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS orders_pending_expiry_idx ON orders (expires_at) WHERE status = 'pending';

-- Un único pago por pedido y un único PaymentIntent por pago. La clave de idempotencia se fija al crear
-- el pago: si se repite la creación del PaymentIntent (reintento, caída), Stripe devuelve el mismo.
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS idempotency_key UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX IF NOT EXISTS payments_order_unique ON payments (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_intent_unique ON payments (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payments_idempotency_unique ON payments (idempotency_key);

-- Reserva 'pending': plazas retenidas mientras el pedido espera el pago. Ocupan aforo igual que las
-- confirmadas, así nadie puede quedarse sin plaza después de haber pagado.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status;
ALTER TABLE bookings ADD CONSTRAINT bookings_status CHECK (status IN ('pending', 'confirmed', 'cancelled'));
DROP INDEX IF EXISTS bookings_event_idx;
CREATE INDEX IF NOT EXISTS bookings_event_idx ON bookings (event_id) WHERE status IN ('pending', 'confirmed');
