# GameHouse Backend

API REST de GameHouse con Node.js, Express y PostgreSQL.

Se mantiene CommonJS (`require`/`module.exports`) y la arquitectura existente. La API devuelve propiedades en camelCase; PostgreSQL usa snake_case.

La seguridad se organiza en `src/services/utils/jwt.js` (firma y verificación de tokens), `src/middleware/authentication.js` (autenticación y límites de intentos) y `src/middleware/authorization.js` (roles, propiedad y permisos de escritura). Los esquemas de validación de autenticación están en `src/services/utils/auth-validation.js`; se reutiliza el middleware general de validación.

## Arquitectura

```text
route → ctrl → service → repo → PostgreSQL
                              ↓
                            model
```

## Preparación

```bash
cd gamehouse-backend
npm install
# Configura .env antes de continuar (ver variables al final).
npm run migrate
npm run seed
npm run dev
```

`npm seed` desde la raíz también aplica la migración y carga los datos de prueba. Migración y seed se pueden ejecutar varias veces sin duplicar eventos programados.

Puedes ejecutar `npm start` tanto desde `GameHouse` como desde `gamehouse-backend`. El servidor siempre carga el `.env` de `gamehouse-backend`. Inicia una sola instancia: si el puerto 3000 está ocupado por otra instancia de GameHouse, usa esa instancia o detenla con Ctrl+C en su terminal antes de volver a arrancar. Los clientes no llaman al puerto 3000 directamente: entran por el API Gateway (`gamehouse-gateway`, puerto 4000). Para comprobar la API, arranca también el gateway y abre `http://localhost:4000/api/events`; la raíz `/` no sirve el frontend.

## Modelo de datos

- `experiences` es el catálogo reutilizable: nombre, descripción, imagen, organizador, categorías y estado. El slug se genera a partir del nombre.
- `events` es cada celebración concreta: experiencia, lugar, categoría, inicio, fin, precio, capacidad, imagen y estado. Una experiencia puede tener varios eventos con precios, lugares y fechas diferentes.
- `experience_categories` relaciona las categorías permitidas para cada experiencia. Al crear un evento, su categoría debe pertenecer a esa experiencia.
- `locations` guarda nombre, dirección, ciudad, código postal, país e imagen. Dirección y código postal pueden ser nulos en los registros anteriores a la migración.
- `hosts`, `categories` y `roles` conservan sus endpoints. `hosts.user_id` es UUID y puede ser nulo. `roles` conserva USER/ADMIN/HOST; para asignar o reactivar un usuario, su rol debe existir, estar activo y no eliminado. Los permisos de autenticación siguen limitados a USER/ADMIN.
- `images` permite asociar imágenes a cualquier tabla mediante `entity_type` y `entity_id`.
- `users` contiene UUID, email único sin distinguir mayúsculas, `password_hash`, rol USER/ADMIN, `is_active`, `deleted_at`, `last_login_at`, `status` y fechas `TIMESTAMPTZ`. Conserva las referencias históricas en bases migradas.
- `profiles` contiene `id` UUID, `user_id` UUID obligatorio y único, `first_name`, `last_name`, `phone`, `avatar_url`, `created_at` y `updated_at`. El perfil se elimina al borrar su usuario (`ON DELETE CASCADE`). Las fechas usan `TIMESTAMPTZ`; el repositorio actualiza `updated_at` en cada modificación.

`npm run migrate:auth` aplica las migraciones de autenticación, perfiles y gestión de usuarios. También se ejecutan desde `npm run migrate`. Primero se copian los datos personales al perfil; después `002_auth.sql` convierte usuarios y sus referencias a UUID, manteniendo `legacy_id` y `legacy_role_id` para trazabilidad. Los antiguos ADMIN conservan su permiso; HOST pasa a USER para autenticación. Se conservan los hashes anteriores y se convierten las contraseñas antiguas en texto plano a Argon2id. Una colisión de emails o referencia desconocida cancela la transacción para revisión manual. Las fechas antiguas se interpretan en la zona horaria configurada en PostgreSQL.

`npm run migrate:profiles` sigue disponible y admite tanto el esquema antiguo como el nuevo. Los registros nuevos crean usuario y perfil en una única transacción. Las migraciones se pueden repetir.

La migración convierte los registros antiguos con lugar y precio en eventos borrador. Como no existían fechas en esos registros, `start_datetime` y `end_datetime` quedan nulos hasta que se programen. `duration_minutes` conserva su duración anterior. El seed crea eventos programados de ejemplo; incluye dos celebraciones del mismo torneo FC27 con diferentes precios y capacidades.

`database.sql` define el esquema para una base nueva. `migrate.js` adapta una base existente y conserva sus registros.

Para una base vacía, aplica primero `database.sql` con tu cliente PostgreSQL. No ejecutes ese archivo sobre una base que ya contiene las tablas.

## Endpoints

| Recurso | Rutas principales |
| --- | --- |
| Experiencias | `GET /api/experiences`, `GET /api/experiences/:id`, `GET /api/experiences/slug/:slug`, `GET /api/experiences/form-options`, `POST /api/experiences`, `PATCH /api/experiences/:id`, `PATCH /api/experiences/:id/delete` |
| Eventos | `GET /api/events`, `GET /api/events/:id`, `GET /api/events/form-options`, `POST /api/events`, `PATCH /api/events/:id`, `PATCH /api/events/:id/delete` |
| Lugares | `GET /api/locations`, `GET /api/locations/:id`, `POST /api/locations`, `PATCH /api/locations/:id`, `PATCH /api/locations/:id/delete` |
| Categorías | `/api/categories` |
| Organizadores | `/api/hosts` |
| Roles | `/api/roles` |
| Autenticación | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/refresh`, `POST /api/auth/logout` |
| Perfiles | `GET /api/profiles/me`, `PATCH /api/profiles/me`, `GET /api/profiles/:id`, `PATCH /api/profiles/:id` |
| Shop (público) | `GET /api/shop/categories`, `GET /api/shop/hosts`, `GET /api/shop/locations`, `GET /api/shop/experiences`, `GET /api/shop/experiences/:slug`, `GET /api/shop/experiences/:slug/departures` |
| Comentarios | `GET /api/shop/experiences/:slug/comments` (público), `POST /api/shop/experiences/:slug/comments` y `DELETE /api/shop/experiences/:slug/comments/:id` (requieren sesión), `GET /api/shop/experiences/:slug/comments/insights` (análisis IA, público) |
| Opiniones (ADMIN) | `GET /api/reviews/experiences`, `GET /api/reviews/experiences/:id/comments`, `GET` y `POST /api/reviews/experiences/:id/analysis`, `DELETE /api/reviews/comments/:id` |
| Carrito (requiere sesión) | `GET /api/cart`, `POST /api/cart/items` (con `Idempotency-Key`), `PATCH /api/cart/items/:itemId`, `DELETE /api/cart/items/:itemId`, `DELETE /api/cart` |
| Checkout y pedidos (requieren sesión) | `POST /api/checkout` (con `Idempotency-Key`), `GET /api/orders`, `GET /api/orders/:id`; ADMIN: `GET /api/sales`, `GET /api/sales/:id` |
| Pagos con Stripe (requieren sesión, solo el dueño del pedido) | `POST /api/payments/:orderId/intent`, `POST /api/payments/:orderId/confirm` |
| Likes (requieren sesión) | `GET /api/likes`, `POST /api/likes/:slug`, `DELETE /api/likes/:slug` |
| Usuarios (ADMIN) | `GET /api/users`, `GET /api/users/active`, `GET /api/users/deleted`, `GET /api/users/:id`, `POST /api/users`, `PATCH /api/users/:id`, `PATCH /api/users/:id/active`, `PATCH /api/users/:id/softdelete` |

Las respuestas correctas usan `{ "success": true, "data": ... }`. Los errores usan `{ "success": false, "message": "...", "errors": [] }`.

Configura `.env` a partir de `.env.example`:

```env
PORT=3000
DB_HOST=localhost
DB_PORT=5432
DB_NAME=GameHome
DB_USER=postgres
DB_PASSWORD=tu_contrasena
JWT_SECRET=<secreto-aleatorio-de-al-menos-32-bytes>
JWT_EXPIRES_IN=1h
REFRESH_TOKEN_EXPIRES_IN=7d
CORS_ORIGINS=http://localhost:4200
TRUST_PROXY=loopback
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
```

Genera `JWT_SECRET` con `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` y guárdalo solo en `.env`, excluido de Git. El servidor rechaza secretos ausentes o demasiado cortos. `JWT_EXPIRES_IN` (access token, por defecto `1h`) y `REFRESH_TOKEN_EXPIRES_IN` (sesión, por defecto `7d`) aceptan duraciones positivas con unidad (`30m`, `1h`, `7d`). `CORS_ORIGINS` es una lista de orígenes exactos separados por comas. Las peticiones sin Origin, como Postman, siguen permitidas. `TRUST_PROXY` indica en qué proxies se confía para `X-Forwarded-For` (por defecto `loopback`, el gateway local), de modo que los límites de intentos usan la IP real del cliente. `STRIPE_SECRET_KEY` es la clave **secreta** de Stripe (`sk_test_...`, en Developers → API keys): solo vive en este `.env` y el servidor la rechaza si no empieza por `sk_` o `rk_` (los pagos responden 503). `STRIPE_PUBLISHABLE_KEY` (`pk_test_...`) es pública: el backend se la entrega al navegador junto con cada intento de pago.

## Autenticación y permisos

- Registro: email, password de 12 a 128 caracteres y, opcionalmente, firstName, lastName, phone y avatarUrl. Rechaza campos adicionales, incluido role. Siempre crea USER.
- Sesión con dos cookies HttpOnly que JavaScript no puede leer. Ningún token ni caducidad aparece en el JSON:

  | Cookie | Contenido | Duración | Path |
  | --- | --- | --- | --- |
  | `gamehouse_access` | JWT HS256 con solo `sub` (usuario), `sid` (sesión), `jti`, `iat`, `exp`, `iss` y `aud`. Sin rol, email ni datos personales. | 1 h | `/api` |
  | `gamehouse_refresh` | Token opaco aleatorio de 256 bits (no es un JWT). | 7 días | `/api/auth` |

  Ambas usan `SameSite=Strict` y `Secure` en producción (HTTPS obligatorio). El refresh token solo viaja a `/api/auth`, nunca al resto de la API. No se acepta `Authorization: Bearer`.
- Login y registro emiten las dos cookies y devuelven solo `data.user` con `id`, `email`, `name`, `role` y `avatarUrl`. `GET /api/auth/me` devuelve ese mismo usuario mínimo. Las contraseñas nuevas usan Argon2id; un login correcto con bcrypt antiguo actualiza el hash. No se devuelven hashes.
- `POST /api/auth/refresh` (cookie de refresh + `X-Requested-With`) rota el refresh token y emite un access token nuevo. La sesión tiene caducidad absoluta: rotar no amplía los 7 días desde el login. Reutilizar un refresh token ya rotado se trata como robo y revoca la sesión completa; si dos pestañas renuevan a la vez (margen de 30 s), la segunda recibe 200 sin cookies nuevas. Un refresh rechazado responde 401 y borra las cookies.
- `POST /api/auth/logout` revoca la sesión de las cookies presentes (aunque el access token haya caducado) y borra ambas cookies. Es idempotente: siempre responde 200. No desactiva la cuenta ni cierra otras sesiones.
- La migración `007_refresh_tokens.sql`, incluida en `npm run migrate:auth` y `npm run migrate`, crea `refresh_tokens` (huella SHA-256 del token, usuario, sesión, caducidad, revocación y token que lo sustituyó) y elimina `revoked_tokens`, que ya no es necesaria: revocar la sesión invalida también su access token.
- En cada petición se verifica la firma, la expiración, que la sesión siga activa y que el usuario y su rol estén activos en PostgreSQL. El rol se lee siempre de la base de datos, así que un cambio de rol se aplica al momento sin volver a iniciar sesión. Cambiar la contraseña, desactivar o eliminar un usuario cierra todas sus sesiones.
- El navegador envía las cookies con `withCredentials: true`. CORS permite credenciales solo a los orígenes configurados; las escrituras con cookie requieren `X-Requested-With: XMLHttpRequest`. Usa el mismo hostname para frontend y API en desarrollo, por ejemplo `localhost` en ambos.
- USER consulta y modifica su perfil. ADMIN accede a cualquier perfil y a `/api/users`. `:id` en perfiles identifica el perfil, no el usuario.
- Las lecturas de catálogos siguen disponibles. Las escrituras de eventos, categorías, organizadores, lugares y asignaciones, la creación de experiencias y todas las rutas de roles requieren ADMIN.
- Editar, activar, desactivar o eliminar una experiencia requiere ADMIN o que `experiences.host_id` apunte a un organizador cuyo `hosts.user_id` sea el usuario autenticado. Solo ADMIN puede cambiar el organizador.
- Los registros y logins tienen límites separados por IP: 10 y 20 intentos por 15 minutos, respectivamente. Responden 429 con Retry-After. El almacén es local al proceso: para varias instancias debe sustituirse por un almacén compartido. `trust proxy` permanece desactivado; configúralo con los proxies concretos de tu despliegue si los hay.

Para preparar el primer administrador, registra la cuenta y cambia su rol desde una sesión autorizada de PostgreSQL:

```sql
UPDATE users SET role = 'ADMIN', updated_at = CURRENT_TIMESTAMP
WHERE lower(email) = lower('tu-correo@example.com');
```

El rol se lee de la base de datos en cada petición: el cambio se aplica sin volver a iniciar sesión. No hay credenciales ni administrador de ejemplo. El navegador envía la cookie en las operaciones administrativas.

## Borrado lógico

El botón Eliminar envía `PATCH /api/<recurso>/:id/delete` con `{}` para experiencias, eventos, categorías, organizadores (`hosts`), lugares y roles. Para asignaciones usa `PATCH /api/assignments/:experienceId/:categoryId/delete`. Estas rutas conservan los permisos existentes; ya no hay endpoints DELETE.

Se asigna `deleted_at` sin eliminar filas, imágenes ni referencias. Los registros de catálogo dejan de aparecer en listas, detalles y selectores; consultarlos, editarlos, activarlos o eliminarlos otra vez devuelve 404. Los eventos eliminados dejan de contarse en su experiencia. Organizador, experiencia, categoría o lugar eliminados desactivan los eventos dependientes sin borrarlos. No se permite renombrar o eliminar roles utilizados por usuarios no eliminados, ni desactivar roles con usuarios activos.

Retirar una categoría de una experiencia también conserva la asignación con `deleted_at`. Volver a asignarla restaura esa fila, sin reactivar automáticamente sus eventos. Los nombres, slugs, SKU y demás claves únicas de registros eliminados siguen reservados; no hay pantalla de papelera/restauración general.

Aplica `npm run migrate:soft-delete` para actualizar una base existente. También se incluye en `npm run migrate`; `database.sql` ya incorpora las columnas y triggers para instalaciones nuevas. El seed respeta los registros eliminados.

## Shop público

Las rutas `/api/shop` son públicas y de solo lectura (`route → ctrl → service → repo`). Solo muestran experiencias publicadas, activas, no eliminadas y con organizador activo. Una *departure* es un evento `scheduled`, activo, no eliminado y con inicio futuro.

- `categories`, `hosts` y `locations` alimentan los carruseles del home y los filtros del shop. Solo devuelven elementos con al menos una experiencia visible e incluyen `experienceCount`. No exponen email ni teléfono de los organizadores.
- `GET /api/shop/experiences` admite varios query params combinables: `category`, `host` y `location` (IDs; varios valores con `1,2` o repitiendo el parámetro; OR dentro de un filtro y AND entre filtros), `search` (nombre, máx. 100 caracteres), `sort` (`recent`, `name`, `price_asc`, `price_desc`, `date`), `page` y `limit` (1–48, por defecto 12). Los parámetros desconocidos devuelven 400. Responde `{ items, pagination: { page, limit, total, totalPages } }`.
- `shop.repo.js` construye el `WHERE` dinámicamente con parámetros posicionales; el orden sale de una lista blanca y `%`/`_` se escapan en la búsqueda.
- `GET /experiences/:slug` devuelve la experiencia con organizador, categorías, lugares, precio mínimo e imágenes para el carrusel. `/departures` lista sus salidas con fechas, precio, capacidad, lugar y `availableSpots`, preparado para restar plazas cuando exista el sistema de reservas.

`migrations/006_shop_indexes.sql` (`npm run migrate:shop`, también incluido en `npm run migrate`) activa `pg_trgm` y crea índices parciales para la búsqueda por nombre, el orden por defecto, los filtros por organizador, categoría y lugar y las departures por fecha. `database.sql` ya los incluye.

### Comentarios

`migrations/008_comments.sql` (`npm run migrate:comments`, también incluido en `npm run migrate`) crea la tabla `comments`: experiencia, usuario (UUID), `rating` de 1 a 5, texto de 1 a 1000 caracteres, `created_at` y `deleted_at`. Borrar una experiencia o un usuario elimina sus comentarios en cascada; el borrado desde la API es lógico. Un usuario puede dejar varios comentarios en la misma experiencia y no se pueden editar.

- `GET /api/shop/experiences/:slug/comments?page=&limit=` es público (`limit` máximo 50). Devuelve `items`, `summary` (`count`, `average` con un decimal y `distribution` por estrellas) y `pagination`. Si hay sesión (`optionalAuthenticate`), cada comentario indica `canDelete`; una cookie inválida no da error, se lista como anónimo. Responde con `Cache-Control: private, no-store`.
- `POST` pasa por `authenticate`: sin access token válido responde 401 y el cliente renueva la sesión con `/api/auth/refresh`. Cuerpo estricto `{ "rating": 1-5, "body": "..." }`; el autor sale siempre de la sesión, nunca del cuerpo. Límite de 30 comentarios cada 15 minutos.
- `DELETE` pasa por `authenticate`: solo el autor o un ADMIN (moderación); otro usuario recibe 403. Un id de otra experiencia devuelve 404.
- Solo se comenta en experiencias publicadas y visibles en el shop. Los comentarios muestran el nombre (nombre e inicial del apellido) y el avatar del autor, nunca su email ni su id.

### Análisis de opiniones con el agente IA

El agente IA (`gamehouse-agent`) lee los comentarios de una experiencia y devuelve qué autores la recomiendan, la valoración de aspectos de una lista cerrada (organización, ambiente, instalaciones, equipamiento, personal, calidad-precio, diversión, ubicación) y un resumen breve. La media y el reparto por estrellas no los calcula el modelo: salen de las valoraciones.

- `GET /api/shop/experiences/:slug/comments/insights` es público y nunca espera al modelo. Responde `insufficient` con menos de 3 opiniones; `ready` con `recommendPercent`, `recommendCount`, `aspects` (`key`, `label`, `rating` de 1 a 5 en pasos de 0,5, `mentions`) y `summary`; `pending` mientras se genera el primer análisis, y `unavailable` si el agente falla sin análisis previo. Con `refreshing: true` hay un análisis más reciente en camino, y con `stale: true` el análisis no incluye las últimas opiniones.
- `migrations/010_comment_insights.sql` (`npm run migrate:insights`, incluida en `npm run migrate`) crea `comment_insights`, la caché por experiencia. Su `signature` es la huella de los comentarios visibles: al publicar o borrar uno cambia y el análisis se regenera en segundo plano. Así el modelo no se llama en cada visita. Hay una sola generación a la vez por experiencia y, si el agente falla, no se reintenta durante 5 minutos.
- El backend llama al agente a través de la gateway (`AGENT_API_URL`, por defecto `http://localhost:4000/api/agent`) con la cabecera `X-Internal-Token` (`AGENT_INTERNAL_TOKEN`, el mismo valor que en el `.env` del agente). Solo envía la valoración y el texto de los 100 comentarios más recientes: nunca autores, ids ni emails. La respuesta del agente se vuelve a validar antes de guardarla.
- `GET .../comments` acepta `sort=recent|rating_desc|rating_asc`.
- Como máximo hay un análisis en curso por experiencia: si llegan comentarios mientras se analiza, la siguiente consulta lo pone al día.
- `migrations/011_comment_insights_sentiment.sql` añade `positives`, `negatives` y la balanza de sentimiento (`sentiment_positive`, `sentiment_neutral`, `sentiment_negative`). El agente los genera en la misma llamada. Si la balanza no suma los comentarios analizados, se deduce de las valoraciones: 4-5 positivas, 3 neutras y 1-2 negativas.

### Opiniones en el panel de administración

`/api/reviews` pasa por `authenticate` y `authorizeRoles('ADMIN')` en todas sus rutas:

- `GET /experiences`: experiencias no eliminadas (publicadas o no) con opiniones, su media, la fecha de la última opinión y si el análisis está al día (`analysisFresh`).
- `GET /experiences/:id/comments?page=&limit=&sort=`: comentarios con el nombre y el email del autor, para moderar.
- `GET /experiences/:id/analysis`: `{ commentCount, generating, lastFailedAt, analysis }`. `analysis` incluye `positives`, `negatives` y `sentiment` (`positive`, `neutral`, `negative` y `score` de -1 a 1).
- `POST /experiences/:id/analysis`: lanza el análisis en segundo plano (202) aunque esté al día y sin esperar la pausa tras un fallo. Basta con una opinión; sin ninguna, responde 409. Límite de 20 cada 15 minutos.
- `DELETE /comments/:id`: borrado lógico de cualquier comentario.

### Carrito

Carrito persistente por usuario. Pagos reales, orders y bookings definitivos llegarán en una fase posterior. `migrations/012_cart.sql` (`npm run migrate:cart`, incluida en `npm run migrate`) crea:

- `carts`: un carrito por usuario.
- `cart_items`: una línea por departure (evento), con un máximo de 20 plazas y sin duplicados (`UNIQUE (cart_id, event_id)`). El precio no se copia: siempre se usa el vigente del evento.
- `idempotency_keys`: claves por usuario con la respuesta guardada, reutilizables por el futuro checkout. Se borran a las 24 horas.

Todas las rutas de `/api/cart` pasan por `authenticate`. Cada escritura es una transacción:

1. `BEGIN`.
2. `SELECT ... FOR UPDATE` del carrito del usuario: dos peticiones simultáneas del mismo usuario se ejecutan en fila y ninguna pierde la suma de la otra.
3. `SELECT ... FOR SHARE` de la departure: su estado y capacidad no cambian mientras se valida.
4. Validar la disponibilidad: departure programada, futura y de una experiencia publicada, y plazas ≤ libres, con un tope de 20.
5. Escribir y `COMMIT`. Ante cualquier error, `ROLLBACK`.

**Idempotencia.** `POST /api/cart/items` suma plazas, así que exige la cabecera `Idempotency-Key` (un UUID por intento). La clave y la respuesta se guardan en la misma transacción. Un reintento con la misma clave devuelve la respuesta original con `Idempotent-Replayed: true` y sin volver a sumar, aunque llegue en paralelo: la segunda petición espera al `COMMIT` de la primera. La misma clave con otro cuerpo devuelve 422. `PATCH` (fija la cantidad) y `DELETE` son idempotentes por naturaleza.

**Respuesta.** Todas las rutas devuelven el carrito: `items` (con `unitPrice`, `subtotal`, `departure.maxQuantity` e `issue`: `unavailable` o `insufficient_spots`), `totalItems`, `total` (solo líneas válidas), `currency` y `hasIssues`. Errores: 404 si la fecha ya no es reservable o la línea no existe, 409 si no hay plazas suficientes. Las plazas libres son hoy la capacidad; cuando haya reservas, solo hay que restar las ocupadas en `availableSpots` (`src/models/cart.model.js`).

### Checkout y pedidos

`migrations/013_checkout.sql` (`npm run migrate:checkout`, incluida en `npm run migrate`) crea 4 tablas. También se puede abrir y ejecutar en la Query Tool de pgAdmin. La "variant" de cada línea es la departure: una fila de `events`, con precio, plazas (`capacity`), fechas y `status`.

| Tabla | Campos principales |
| --- | --- |
| `orders` | `user_id`, `amount`, `currency`, `status` (`pending`, `paid`, `cancelled`) |
| `order_items` | `order_id`, `event_id`, `unit_price` (precio en el momento de la compra), `quantity`, `subtotal` |
| `payments` | `order_id` (único), `amount`, `provider` (`stripe`; `simulated` en pedidos anteriores), `status` (`pending`, `completed`, `failed`, `refunded`), `stripe_payment_intent_id` (único), `idempotency_key` |
| `bookings` | `order_id`, `order_item_id`, `user_id`, `event_id`, `quantity`, `amount`, `code` (entrada `GH-XXXXXXXX`), `status` (`pending`, `confirmed`, `cancelled`) |

`orders.expires_at` guarda hasta cuándo se retienen las plazas de un pedido pendiente. Las columnas de Stripe y el estado `pending` de las reservas los añade `migrations/014_stripe_payments.sql` (`npm run migrate:payments`, incluida en `npm run migrate`; repetible).

`POST /api/checkout` (sesión + `Idempotency-Key`) hace todo en una transacción:

1. `BEGIN` y reclamar la clave: repetir el checkout devuelve el mismo pedido.
2. `SELECT ... FOR UPDATE` del carrito y de sus líneas.
3. `SELECT ... FOR UPDATE` de las departures, en orden de id para evitar bloqueos cruzados. Después, una consulta nueva comprueba estado, precio y plazas libres.
4. Insertar `orders` (`pending`, con `expires_at` a 15 minutos), las `order_items`, el `payment` (`pending`, `stripe`) y una `booking` `pending` por línea. El checkout no cobra: el pedido queda pendiente de pago y sus plazas retenidas.
5. Vaciar el carrito y `COMMIT`.

Si una fecha ya no está disponible o no quedan plazas, se hace `ROLLBACK` (409 con el detalle por línea): no se crea nada y el carrito se conserva. Dos compras simultáneas por las últimas plazas nunca superan el aforo.

Las plazas libres son `capacity` menos las plazas de `bookings` `pending` y `confirmed` (`AVAILABLE_SPOTS` en `src/repos/shop.repo.js`), y lo usan la tienda, el carrito y el checkout. `GET /api/orders` devuelve los pedidos del usuario ("Mis compras") con líneas, pago y reservas. `GET /api/sales` (ADMIN) devuelve todos los pedidos, con filtro `status` y la facturación de los pagados (`revenue`). Los pedidos no se borran en cascada con el usuario: son historial de ventas.

### Pagos con Stripe

El pago va separado del checkout, en `/api/payments` (`payments.routes` → `payments.ctrl` → `payments.service` → `payments.repo`). Stripe solo cobra: el estado del pedido lo decide siempre el backend, después de consultar el PaymentIntent a Stripe con la clave secreta. El navegador nunca envía importes ni estados.

1. `POST /api/checkout`: pedido `pending` con las plazas retenidas 15 minutos.
2. `POST /api/payments/:orderId/intent`: crea el PaymentIntent del pedido (importe = `orders.amount` en céntimos, `eur`, con los métodos de pago activados en el dashboard de Stripe que no redirigen fuera de la página) o reutiliza el que ya tiene, y devuelve `{ status: 'requires_payment', clientSecret, publishableKey, amount, currency, expiresAt, expiresIn }` (`expiresIn`: segundos de reserva que quedan según el reloj del servidor; la cuenta atrás del navegador parte de ahí, así que un reloj desfasado no la adelanta ni la alarga). Si Stripe ya lo había cobrado, confirma el pedido y devuelve `{ status: 'paid', order }`.
3. El navegador paga con Stripe.js (`stripe.confirmPayment`, con 3D Secure si el banco lo pide).
4. `POST /api/payments/:orderId/confirm`: consulta el PaymentIntent y, solo si está `succeeded` con el importe completo, pasa en una transacción las reservas a `confirmed`, el pago a `completed` y el pedido a `paid`. Devuelve el pedido.

**Garantías.**

- *Un solo PaymentIntent por pedido.* Se crea con la `idempotency_key` del pago (fijada al hacer el checkout) y se guarda en `payments.stripe_payment_intent_id` (índice único). Si se pierde la respuesta de Stripe, el reintento recibe el mismo PaymentIntent.
- *Serialización por pedido.* Toda operación de pago abre una transacción y bloquea el pedido y su pago con `SELECT ... FOR UPDATE` antes de llamar a Stripe. Un doble clic, un reintento o el barrido esperan su turno (hasta 25 s; después, 409) y ven el resultado del anterior.
- *Idempotencia.* Confirmar un pedido ya pagado devuelve el mismo pedido con `Idempotent-Replayed: true`, sin tocar nada.
- *Sin estados a medias.* Reservas, pago y pedido cambian juntos con el mismo `COMMIT`, o ninguno (`ROLLBACK`). Si Stripe no responde (502), no cambia nada y se puede reintentar.
- *Sin doble reserva ni overbooking.* Las reservas `pending` ocupan aforo: quien está pagando nunca pierde su plaza.
- *Validación del PaymentIntent.* Importe, moneda y `metadata.order_id` deben coincidir con el pedido. Si no, 409 y el pedido no cambia.
- *Fecha cancelada mientras se paga.* Si alguna fecha del pedido se borra, deja de estar `scheduled` (cancelada, completada…) o termina mientras el usuario paga, `intent` y `confirm` cancelan el PaymentIntent y anulan el pedido sin cargo (409). Si Stripe ya lo había cobrado, se reembolsa el importe completo (`refunds.create` con clave de idempotencia: nunca dos reembolsos), el pago pasa a `refunded` y el pedido a `cancelled`. Ocultar una fecha (`is_active = false`) no la anula: quien tenía plazas retenidas puede pagarlas.
- *Intento cancelado fuera de GameHouse.* Si el PaymentIntent se cancela desde el dashboard de Stripe, el pedido se anula y sus plazas se liberan en ese momento, sin esperar a que caduque.
- *Aforo.* Al editar una fecha, el aforo no puede quedar por debajo de las plazas vendidas o retenidas por pagos en curso (409). La comprobación bloquea la fecha igual que el checkout, así que no se puede colar una reserva entre la comprobación y el cambio.

**Caducidad.** Al arrancar y cada minuto, el servidor resuelve los pedidos pendientes cuyo `expires_at` ya pasó (`startExpirySweeper` en `src/server.js`). Si tienen PaymentIntent, primero lo cancela en Stripe. Solo cuando Stripe lo da por cancelado (es decir, ya no se puede cobrar) pasa el pedido a `cancelled`, el pago a `failed` y las reservas a `cancelled`, liberando las plazas. Si el pago se completó, incluso en el último segundo, confirma el pedido en lugar de cancelarlo (o lo reembolsa si su fecha ya no se celebra). Un pago aún `processing` se deja pendiente hasta que Stripe lo resuelva. `intent` y `confirm` sobre un pedido caducado lo resuelven al momento, sin esperar al barrido.

**Webhooks.** No son necesarios para la consistencia (el barrido cubre el caso de quien paga y cierra la pestaña), pero se pueden añadir sin tocar esta lógica: un handler de `payment_intent.succeeded` solo tendría que llamar a la misma confirmación por `metadata.order_id`.

**Probar en local.** Con claves de prueba, usa la tarjeta `4242 4242 4242 4242` (fecha futura, cualquier CVC). `4000 0025 0000 3155` pide 3D Secure y `4000 0000 0000 9995` es rechazada.

### Likes

`migrations/009_experience_likes.sql` (`npm run migrate:likes`, también incluido en `npm run migrate`) crea `experience_likes` con clave primaria `(experience_id, user_id)`: la base de datos impide que un usuario dé like dos veces a la misma experiencia, también con peticiones simultáneas. Quitar el like borra la fila; borrar el usuario o la experiencia elimina sus likes en cascada.

- Todas las rutas de `/api/likes` pasan por `authenticate` (`router.use`): sin access token válido responden 401 y el cliente renueva la sesión con `/api/auth/refresh`. El usuario sale siempre de la sesión.
- `GET /api/likes` devuelve `{ experienceIds }`: las experiencias a las que el usuario de la sesión ha dado like.
- `POST /api/likes/:slug` da like (201) a una experiencia publicada; si ya lo tenía responde 409. `DELETE /api/likes/:slug` lo quita (200) o responde 404 si no existía. Ambas devuelven `{ experienceId, liked, likeCount }`. Límite de 120 operaciones cada 15 minutos.
- El listado y el detalle del shop incluyen `likeCount` (público), sin revelar quién ha dado like.

## Gestión de usuarios en PostgreSQL

Las rutas están en `src/routes/user.routes.js`, montadas en `/api/users`; sustituye a `admin.routes.js` y `/api/admin/users`. Todas requieren ADMIN. Se mantienen CommonJS, `pg.Pool`, consultas parametrizadas y UUID; no se usa Mongoose.

- `GET /api/users` lista activos, desactivados y eliminados, ordenados por nombre. Admite `limit` (1–100, por defecto 50) y `offset`. `GET /deleted` usa la misma paginación.
- `GET /active` devuelve únicamente `id`, `name` y `email` de usuarios activos no eliminados, para selectores de organizadores.
- `GET /:id` y `PATCH /:id` solo acceden a usuarios activos no eliminados; los demás devuelven 404.
- `POST /` requiere email y password; admite name, role o roleId, status y avatarImageUrl. La contraseña usa Argon2id. Usuario, perfil y avatar se guardan en una transacción. Solo el registro público está restringido siempre a USER; ADMIN puede crear USER o ADMIN.
- `PATCH /:id` admite esos mismos campos de forma parcial, con password opcional. Un cuerpo vacío o campos internos como passwordHash, isActive o deletedAt devuelven 400. Un email duplicado devuelve 409, incluso si pertenece a un usuario eliminado.
- `PATCH /:id/active` recibe `{ "isActive": true }` o false. Desactivar está bloqueado si gestiona organizadores activos. Reactivar requiere un rol activo. Un usuario eliminado devuelve 409; uno inexistente, 404.
- `PATCH /:id/softdelete` desactiva y establece deletedAt, conservando usuario, perfil y avatar. Se bloquea si tiene organizadores no eliminados, aunque estén desactivados. Repetir el borrado devuelve 404 y conserva su fecha original.

`name` y `avatarImageUrl` se adaptan a `profiles`: el nombre completo se guarda en `first_name` y `last_name` queda nulo al editarlo desde este endpoint; la respuesta compone `name` y devuelve `avatarUrl` y `profileId`. No se duplica el avatar en `images`, cuyo `entity_id` actual es entero. `avatarImageUrl: null` quita el avatar. `roleId` es el ID entero del catálogo y se resuelve a `users.role`; solo se admiten USER/ADMIN. No envíes role y roleId simultáneamente. `status` es una etiqueta descriptiva de hasta 30 caracteres (por defecto active); el acceso depende de isActive y deletedAt, no de esa etiqueta.

Login actualiza lastLoginAt. Usuarios desactivados o eliminados reciben 401 al iniciar sesión o utilizar un token anterior. Desactivar cierra sus sesiones, así que una reactivación no revive tokens anteriores. El borrado lógico no tiene ruta de restauración.

`npm run migrate:users` aplica únicamente `004_user_lifecycle.sql` y las reglas de integridad de usuarios. Añade campos sin borrar datos ni cambiar contraseñas; también forma parte de `migrate` y `migrate:auth`. El esquema nuevo incluye los roles USER y ADMIN sin crear cuentas de ejemplo. `PATCH /api/roles/:id` permite cambiar isActive; las reglas de uso se comprueban también en PostgreSQL.

## Pruebas de integración

`npm test` ejecuta pruebas HTTP y PostgreSQL con el runner de Node.js. Requiere acceso a la base configurada y permiso para crear esquemas. Usa esquemas aleatorios (`auth_test_*`, `checkout_test_*`, `payments_test_*`…) que elimina al terminar; no modifica las tablas de la aplicación. Comprueba registro, duplicados, rol, login, JWT, RBAC, ABAC, rollback, migración de datos antiguos, cascada, validación, CORS, límites de intentos y rutas existentes. `test/payments.test.js` usa un Stripe simulado (nunca llama a Stripe) y cubre doble clic, reintentos, respuestas perdidas, importes que no coinciden, caducidad, pago en el último segundo y confirmación simultánea con el barrido. Los ejemplos de peticiones están en `POSTMAN.md`.
