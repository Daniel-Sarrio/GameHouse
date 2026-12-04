-- Esquema para una base de datos PostgreSQL vacía.
-- Ejecuta después `npm seed` para cargar los datos de prueba.
-- experiences define el catálogo; events contiene cada celebración concreta.
BEGIN;

CREATE TABLE roles (
  id SERIAL PRIMARY KEY,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  name VARCHAR(50) NOT NULL UNIQUE,
  CONSTRAINT roles_allowed_name CHECK (name IN ('USER', 'ADMIN', 'HOST'))
);
INSERT INTO roles (name) VALUES ('USER'), ('ADMIN');
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'USER' CONSTRAINT users_allowed_role CHECK (role IN ('USER', 'ADMIN')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  status VARCHAR(30) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX users_email_ci_unique ON users (lower(email));
CREATE TABLE profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  first_name VARCHAR(100),
  last_name VARCHAR(100),
  phone VARCHAR(30),
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE hosts (
  id SERIAL PRIMARY KEY,
  user_id UUID UNIQUE REFERENCES users(id),
  name VARCHAR(100) NOT NULL UNIQUE,
  slug VARCHAR(180) NOT NULL UNIQUE,
  description TEXT,
  image_url TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'published',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP,
  email VARCHAR(255) UNIQUE,
  phone VARCHAR(30)
);
CREATE TABLE locations (
  id SERIAL PRIMARY KEY,
  deleted_at TIMESTAMPTZ,
  name VARCHAR(150) NOT NULL,
  address VARCHAR(255), -- nulo en lugares anteriores a esta migración
  city VARCHAR(100) NOT NULL,
  postal_code VARCHAR(20), -- nulo en lugares anteriores a esta migración
  country VARCHAR(100) NOT NULL,
  image_url TEXT,
  UNIQUE (name, city, country)
);
CREATE TABLE experiences (
  id SERIAL PRIMARY KEY,
  host_id INTEGER NOT NULL REFERENCES hosts(id),
  name VARCHAR(180) NOT NULL,
  slug VARCHAR(180) NOT NULL UNIQUE,
  description TEXT,
  image_url TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'published',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP
);
CREATE TABLE categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  slug VARCHAR(180) NOT NULL UNIQUE,
  description TEXT,
  image_url TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'published',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP
);
CREATE TABLE experience_categories (
  deleted_at TIMESTAMPTZ,
  experience_id INTEGER NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  PRIMARY KEY (experience_id, category_id)
);
CREATE TABLE events (
  id SERIAL PRIMARY KEY,
  deleted_at TIMESTAMPTZ,
  sku VARCHAR(180) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  experience_id INTEGER NOT NULL REFERENCES experiences(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  start_datetime TIMESTAMP,
  end_datetime TIMESTAMP,
  price DECIMAL(10,2) NOT NULL CHECK (price >= 0),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  status VARCHAR(30) NOT NULL DEFAULT 'draft',
  image_url TEXT,
  duration_minutes INTEGER CHECK (duration_minutes > 0),
  legacy_experience_id INTEGER UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT events_dates_together CHECK ((start_datetime IS NULL) = (end_datetime IS NULL)),
  CONSTRAINT events_end_after_start CHECK (end_datetime IS NULL OR end_datetime > start_datetime)
);
-- Los borradores importados conservan precio, capacidad y duración sin inventar fechas.
CREATE UNIQUE INDEX events_unique_schedule ON events (experience_id, location_id, start_datetime)
  WHERE start_datetime IS NOT NULL;
CREATE TABLE images (
  id SERIAL PRIMARY KEY,
  entity_type VARCHAR(100) NOT NULL CHECK (entity_type ~ '^[a-z][a-z0-9_]*$'),
  entity_id INTEGER NOT NULL CHECK (entity_id > 0),
  url TEXT NOT NULL CHECK (length(trim(url)) > 0),
  is_main BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (entity_type, entity_id, position)
);
CREATE UNIQUE INDEX images_one_main_per_entity ON images (entity_type, entity_id) WHERE is_main;
CREATE INDEX images_entity_lookup ON images (entity_type, entity_id, position);

CREATE FUNCTION sync_catalog_image() RETURNS trigger AS $$
BEGIN
  DELETE FROM images WHERE entity_type = TG_TABLE_NAME AND entity_id = NEW.id AND is_main = TRUE;
  IF NEW.image_url IS NOT NULL AND trim(NEW.image_url) <> '' THEN
    INSERT INTO images (entity_type, entity_id, url, is_main, position)
      VALUES (TG_TABLE_NAME, NEW.id, NEW.image_url, TRUE, 0)
      ON CONFLICT (entity_type, entity_id, position)
      DO UPDATE SET url = EXCLUDED.url, is_main = TRUE;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER hosts_sync_image AFTER INSERT OR UPDATE OF image_url ON hosts
  FOR EACH ROW EXECUTE FUNCTION sync_catalog_image();
CREATE TRIGGER locations_sync_image AFTER INSERT OR UPDATE OF image_url ON locations
  FOR EACH ROW EXECUTE FUNCTION sync_catalog_image();
CREATE TRIGGER experiences_sync_catalog_image AFTER INSERT OR UPDATE OF image_url ON experiences
  FOR EACH ROW EXECUTE FUNCTION sync_catalog_image();
CREATE TRIGGER categories_sync_image AFTER INSERT OR UPDATE OF image_url ON categories
  FOR EACH ROW EXECUTE FUNCTION sync_catalog_image();
CREATE TRIGGER events_sync_image AFTER INSERT OR UPDATE OF image_url ON events
  FOR EACH ROW EXECUTE FUNCTION sync_catalog_image();
-- BEGIN ACTIVITY INTEGRITY
-- Esta sección también la aplica migrate.js a las bases de datos existentes.
-- La desactivación conserva los registros y se ejecuta dentro de la misma transacción.

CREATE OR REPLACE FUNCTION enforce_catalog_activity() RETURNS trigger AS $$
DECLARE
  organizer hosts%ROWTYPE;
BEGIN
  -- Archivado, suspendido o eliminado siempre significa desactivado.
  IF NEW.deleted_at IS NOT NULL OR NEW.status IN ('archived', 'suspended') THEN
    NEW.is_active := FALSE;
  END IF;
  IF TG_TABLE_NAME = 'experiences' AND NEW.is_active THEN
    SELECT * INTO organizer FROM hosts WHERE id = NEW.host_id FOR SHARE;
    IF NOT FOUND OR NOT organizer.is_active OR organizer.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'No se puede activar una experiencia con un organizador desactivado o eliminado.'
        USING ERRCODE = '23514', CONSTRAINT = 'experience_active_host';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cascade_catalog_deactivation() RETURNS trigger AS $$
BEGIN
  IF NEW.is_active AND NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'hosts' THEN
    -- Organizador -> experiencias -> eventos (el siguiente trigger continúa la cascada).
    UPDATE experiences SET is_active = FALSE,
      status = CASE WHEN deleted_at IS NULL THEN 'suspended' ELSE status END,
      updated_at = CURRENT_TIMESTAMP
      WHERE host_id = NEW.id AND is_active;
  ELSIF TG_TABLE_NAME = 'experiences' THEN
    UPDATE events SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
      WHERE experience_id = NEW.id AND is_active;
  ELSIF TG_TABLE_NAME = 'categories' THEN
    -- Solo afecta a los eventos que usan esta categoría concreta.
    UPDATE events SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
      WHERE category_id = NEW.id AND is_active;
  END IF;
  -- Activar un padre nunca reactiva automáticamente a sus dependientes.
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION enforce_event_activity() RETURNS trigger AS $$
DECLARE
  activity RECORD;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN NEW.is_active := FALSE; END IF;
  IF NOT NEW.is_active THEN RETURN NEW; END IF;
  -- FOR SHARE impide activar/crear un evento mientras se desactiva alguno de sus padres.
  SELECT e.is_active AS experience_active, e.deleted_at AS experience_deleted,
    h.is_active AS host_active, h.deleted_at AS host_deleted,
    c.is_active AS category_active, c.deleted_at AS category_deleted, l.deleted_at AS location_deleted
    INTO activity
    FROM experiences e JOIN hosts h ON h.id = e.host_id
    CROSS JOIN categories c CROSS JOIN locations l
    WHERE e.id = NEW.experience_id AND c.id = NEW.category_id AND l.id = NEW.location_id
    FOR SHARE OF e, h, c, l;
  IF NOT FOUND OR NOT activity.experience_active OR activity.experience_deleted IS NOT NULL
    OR NOT activity.host_active OR activity.host_deleted IS NOT NULL
    OR NOT activity.category_active OR activity.category_deleted IS NOT NULL OR activity.location_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'No se puede activar un evento: su experiencia, organizador o categoría está desactivado o eliminado.'
      USING ERRCODE = '23514', CONSTRAINT = 'event_active_dependencies';
  END IF;
  PERFORM 1 FROM experience_categories
    WHERE experience_id = NEW.experience_id AND category_id = NEW.category_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se puede activar un evento con una categoría que ya no pertenece a su experiencia.'
      USING ERRCODE = '23514', CONSTRAINT = 'event_active_category_assignment';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION deactivate_unassigned_events() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.experience_id = OLD.experience_id AND NEW.category_id = OLD.category_id AND NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  -- Quitar/cambiar una asignación no puede dejar activo un evento sin esa relación.
  UPDATE events SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
    WHERE experience_id = OLD.experience_id AND category_id = OLD.category_id AND is_active;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hosts_enforce_activity ON hosts;
CREATE OR REPLACE FUNCTION deactivate_location_events() RETURNS trigger AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    UPDATE events SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
      WHERE location_id = NEW.id AND is_active;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS locations_cascade_deactivation ON locations;
CREATE TRIGGER locations_cascade_deactivation AFTER UPDATE OF deleted_at ON locations
  FOR EACH ROW EXECUTE FUNCTION deactivate_location_events();
CREATE TRIGGER hosts_enforce_activity BEFORE INSERT OR UPDATE ON hosts
  FOR EACH ROW EXECUTE FUNCTION enforce_catalog_activity();
DROP TRIGGER IF EXISTS categories_enforce_activity ON categories;
CREATE TRIGGER categories_enforce_activity BEFORE INSERT OR UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION enforce_catalog_activity();
DROP TRIGGER IF EXISTS experiences_enforce_activity ON experiences;
CREATE TRIGGER experiences_enforce_activity BEFORE INSERT OR UPDATE ON experiences
  FOR EACH ROW EXECUTE FUNCTION enforce_catalog_activity();
DROP TRIGGER IF EXISTS hosts_cascade_deactivation ON hosts;
CREATE TRIGGER hosts_cascade_deactivation AFTER UPDATE OF is_active, status, deleted_at ON hosts
  FOR EACH ROW EXECUTE FUNCTION cascade_catalog_deactivation();
DROP TRIGGER IF EXISTS categories_cascade_deactivation ON categories;
CREATE TRIGGER categories_cascade_deactivation AFTER UPDATE OF is_active, status, deleted_at ON categories
  FOR EACH ROW EXECUTE FUNCTION cascade_catalog_deactivation();
DROP TRIGGER IF EXISTS experiences_cascade_deactivation ON experiences;
CREATE TRIGGER experiences_cascade_deactivation AFTER UPDATE OF is_active, status, deleted_at ON experiences
  FOR EACH ROW EXECUTE FUNCTION cascade_catalog_deactivation();
DROP TRIGGER IF EXISTS events_enforce_activity ON events;
CREATE TRIGGER events_enforce_activity BEFORE INSERT OR UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION enforce_event_activity();
DROP TRIGGER IF EXISTS assignments_cascade_deactivation ON experience_categories;
CREATE TRIGGER assignments_cascade_deactivation AFTER DELETE OR UPDATE ON experience_categories
  FOR EACH ROW EXECUTE FUNCTION deactivate_unassigned_events();
-- END ACTIVITY INTEGRITY
-- BEGIN USER INTEGRITY
CREATE OR REPLACE FUNCTION enforce_user_lifecycle() RETURNS trigger AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL THEN
    NEW.deleted_at := OLD.deleted_at;
    NEW.is_active := FALSE;
  END IF;
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.is_active := FALSE;
    IF EXISTS (SELECT 1 FROM hosts WHERE user_id = NEW.id AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'No se puede eliminar: el usuario gestiona organizadores.'
        USING ERRCODE = '23514', CONSTRAINT = 'user_has_hosts';
    END IF;
  ELSIF NOT NEW.is_active AND EXISTS (
    SELECT 1 FROM hosts WHERE user_id = NEW.id AND is_active AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'No se puede desactivar: el usuario gestiona organizadores activos.'
      USING ERRCODE = '23514', CONSTRAINT = 'user_has_active_hosts';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION enforce_host_user() RETURNS trigger AS $$
DECLARE owner RECORD;
BEGIN
  IF NEW.user_id IS NULL OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  SELECT is_active, deleted_at INTO owner FROM users WHERE id = NEW.user_id FOR SHARE;
  IF NOT FOUND OR owner.deleted_at IS NOT NULL OR (NEW.is_active AND NOT owner.is_active) THEN
    RAISE EXCEPTION 'El organizador necesita un usuario existente; si está activo, su usuario también debe estarlo.'
      USING ERRCODE = '23514', CONSTRAINT = 'host_valid_user';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION protect_used_roles() RETURNS trigger AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN NEW.is_active := FALSE; END IF;
  IF (NEW.name <> OLD.name OR NEW.deleted_at IS NOT NULL) AND EXISTS (
    SELECT 1 FROM users WHERE role = OLD.name AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'No se puede renombrar o eliminar un rol con usuarios no eliminados.'
      USING ERRCODE = '23514', CONSTRAINT = 'role_has_users';
  END IF;
  IF NOT NEW.is_active AND EXISTS (
    SELECT 1 FROM users WHERE role = OLD.name AND is_active AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'No se puede desactivar un rol con usuarios activos.'
      USING ERRCODE = '23514', CONSTRAINT = 'role_has_active_users';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_enforce_lifecycle ON users;
CREATE TRIGGER users_enforce_lifecycle BEFORE UPDATE OF is_active, deleted_at ON users
  FOR EACH ROW EXECUTE FUNCTION enforce_user_lifecycle();
DROP TRIGGER IF EXISTS hosts_enforce_user ON hosts;
CREATE TRIGGER hosts_enforce_user BEFORE INSERT OR UPDATE OF user_id, is_active, deleted_at ON hosts
  FOR EACH ROW EXECUTE FUNCTION enforce_host_user();
DROP TRIGGER IF EXISTS roles_protect_users ON roles;
CREATE TRIGGER roles_protect_users BEFORE UPDATE OF name, is_active, deleted_at ON roles
  FOR EACH ROW EXECUTE FUNCTION protect_used_roles();
-- END USER INTEGRITY
-- Sesiones con refresh token rotatorio. Se guarda solo la huella SHA-256 del token, nunca el token.
-- Todas las rotaciones de un mismo login comparten session_id y la caducidad absoluta (7 días).
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  -- Token que lo sustituyó al rotar; NULL si se revocó por logout o por reutilización.
  replaced_by UUID REFERENCES refresh_tokens(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS refresh_tokens_session_idx ON refresh_tokens (session_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_expires_at_idx ON refresh_tokens (expires_at);
-- pg_trgm permite que la búsqueda ILIKE '%texto%' por nombre utilice un índice GIN.
-- Se cualifica con public para que funcione con cualquier search_path (por ejemplo, en las pruebas).
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- Experiencias visibles: orden por defecto (más recientes) y filtro por organizador.
CREATE INDEX IF NOT EXISTS experiences_shop_recent_idx ON experiences (created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND is_active AND status = 'published';
CREATE INDEX IF NOT EXISTS experiences_shop_host_idx ON experiences (host_id)
  WHERE deleted_at IS NULL AND is_active AND status = 'published';
CREATE INDEX IF NOT EXISTS experiences_shop_name_trgm_idx ON experiences USING GIN (name public.gin_trgm_ops)
  WHERE deleted_at IS NULL AND is_active AND status = 'published';

-- La clave primaria empieza por experience_id; el filtro por categoría necesita el orden inverso.
CREATE INDEX IF NOT EXISTS experience_categories_category_idx ON experience_categories (category_id, experience_id)
  WHERE deleted_at IS NULL;

-- Salidas (departures) reservables: por experiencia y fecha, y por lugar.
CREATE INDEX IF NOT EXISTS events_departures_experience_idx ON events (experience_id, start_datetime)
  WHERE deleted_at IS NULL AND is_active AND status = 'scheduled';
CREATE INDEX IF NOT EXISTS events_departures_location_idx ON events (location_id, experience_id)
  WHERE deleted_at IS NULL AND is_active AND status = 'scheduled';
COMMIT;

-- Comentarios con valoración de 1 a 5 estrellas en el detalle de una experiencia.
-- Un usuario puede dejar varios comentarios en la misma experiencia. No se editan; el borrado es lógico.
CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY,
  experience_id INTEGER NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CONSTRAINT comments_rating_range CHECK (rating BETWEEN 1 AND 5),
  body TEXT NOT NULL CONSTRAINT comments_body_length CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ
);
-- Listado público: comentarios visibles de una experiencia, los más recientes primero.
CREATE INDEX IF NOT EXISTS comments_experience_idx ON comments (experience_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS comments_user_idx ON comments (user_id);

-- Likes de usuarios a experiencias. La clave primaria impide que un usuario dé like dos veces
-- a la misma experiencia, también con peticiones simultáneas. Quitar el like borra la fila.
CREATE TABLE IF NOT EXISTS experience_likes (
  experience_id INTEGER NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (experience_id, user_id)
);
-- La clave primaria cubre el contador por experiencia; este índice cubre "mis likes".
CREATE INDEX IF NOT EXISTS experience_likes_user_idx ON experience_likes (user_id, created_at DESC);

-- Análisis de opiniones generado por el agente IA, en caché por experiencia.
-- "signature" identifica el conjunto de comentarios analizado: si cambia (comentario nuevo o borrado),
-- el análisis está desactualizado y se vuelve a pedir al agente. Así el modelo no se llama en cada visita.
CREATE TABLE IF NOT EXISTS comment_insights (
  experience_id INTEGER PRIMARY KEY REFERENCES experiences(id) ON DELETE CASCADE,
  signature CHAR(32) NOT NULL,
  analyzed_count INTEGER NOT NULL CHECK (analyzed_count > 0),
  recommend_count INTEGER NOT NULL CHECK (recommend_count BETWEEN 0 AND analyzed_count),
  aspects JSONB NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  generated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Análisis para el panel de administración: puntos positivos y negativos que repiten los usuarios y la balanza
-- de sentimiento (comentarios positivos, neutros y negativos). Se generan en la misma llamada al agente IA.
ALTER TABLE comment_insights
  ADD COLUMN IF NOT EXISTS positives JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS negatives JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS sentiment_positive INTEGER NOT NULL DEFAULT 0 CHECK (sentiment_positive >= 0),
  ADD COLUMN IF NOT EXISTS sentiment_neutral INTEGER NOT NULL DEFAULT 0 CHECK (sentiment_neutral >= 0),
  ADD COLUMN IF NOT EXISTS sentiment_negative INTEGER NOT NULL DEFAULT 0 CHECK (sentiment_negative >= 0);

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

-- Checkout: POST /api/checkout convierte el carrito en estas 4 tablas dentro de una sola transacción.
-- La "variant" es la departure: una fila de events (precio, plazas = capacity, fechas y status).
-- El pedido nace 'pending' con sus plazas retenidas; /api/payments lo cobra con Stripe (PaymentIntents)
-- y lo confirma. Los pedidos anteriores a Stripe conservan su pago 'simulated'.

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'EUR',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CONSTRAINT orders_status CHECK (status IN ('pending', 'paid', 'cancelled')),
  -- Hasta cuándo se retienen las plazas de un pedido pendiente de pago.
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_pending_expiry_idx ON orders (expires_at) WHERE status = 'pending';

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
  -- Un único PaymentIntent por pago; la clave de idempotencia hace que repetir su creación devuelva el mismo.
  stripe_payment_intent_id VARCHAR(255),
  idempotency_key UUID NOT NULL DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_order_unique ON payments (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_intent_unique ON payments (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payments_idempotency_unique ON payments (idempotency_key);

-- Una reserva (entrada) por línea del pedido, con un código para presentar el día del evento.
-- 'pending' retiene las plazas mientras se paga; 'confirmed' es la entrada pagada. Las dos ocupan aforo:
-- plazas libres = capacity - plazas pendientes y confirmadas.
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
    CONSTRAINT bookings_status CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS bookings_event_idx ON bookings (event_id) WHERE status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings (user_id);
