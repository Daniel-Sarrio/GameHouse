<div align="center">

# 🎮 GameHouse

**Reserva experiencias gaming presenciales: torneos, realidad virtual, simuladores de carreras y escape rooms.**

Un marketplace full stack con reserva de plazas, pagos con Stripe y un asistente de IA que resuelve dudas y analiza las opiniones por ti.

![Angular](https://img.shields.io/badge/Angular-22-DD0031?style=for-the-badge&logo=angular&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?style=for-the-badge&logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Stripe](https://img.shields.io/badge/Stripe-635BFF?style=for-the-badge&logo=stripe&logoColor=white)
![OpenRouter](https://img.shields.io/badge/OpenRouter-Agente_IA-6467F2?style=for-the-badge)

[Descripción](#-descripción-del-proyecto) ·
[Funcionalidades](#-funcionalidades-principales) ·
[Arquitectura](#-arquitectura-del-sistema) ·
[IA](#-integración-con-ia) ·
[Capturas](#-capturas-de-pantalla) ·
[Puesta en marcha](#-puesta-en-marcha) ·
[API](#-referencia-de-la-api)

</div>

---

## 🧭 Descripción del proyecto

Los eventos gaming suelen anunciarse en redes sociales y reservarse por mensaje directo: sin recuento de plazas en tiempo real, sin un pago fiable y sin una forma sencilla de comparar fechas o saber qué opinan otros jugadores.

**GameHouse** reúne todo ese recorrido en un solo producto:

- **Los jugadores** exploran experiencias por categoría, organizador, lugar y precio, eligen fecha, pagan online y reciben un código de entrada.
- **Los administradores** gestionan el catálogo, programan fechas, siguen las ventas y moderan las opiniones.
- **Un agente de IA** responde preguntas sobre una experiencia y convierte sus opiniones en un resumen que se lee de un vistazo.

Una *experiencia* es la ficha reutilizable del catálogo (por ejemplo, una sesión de realidad virtual). Un *evento* o *departure* es una fecha concreta de esa experiencia, con su propio lugar, precio y aforo.

## 🖥️ Vista previa de la aplicación

![Página de inicio de GameHouse con la portada y el carrusel de categorías](docs/screenshots/home.jpg)

## ✨ Funcionalidades principales

| Área | Qué ofrece |
| --- | --- |
| 🛍️ **Tienda pública** | Carruseles por categoría, organizador y lugar; filtros, barra de rango de precio, búsqueda por nombre, ordenación y paginación, todo reflejado en la URL |
| 🎟️ **Reservas** | Selector de fechas con disponibilidad en tiempo real, carrito persistente (hasta 20 plazas por fecha) y retención de plazas durante 15 minutos en el checkout |
| 💳 **Pagos** | Stripe Payment Element, confirmación del pedido verificada en el servidor, caducidad automática y reembolso si se cancela la fecha |
| 🧾 **Pedidos** | Historial de compras con un código de entrada por línea; vista de ventas con filtro por estado y facturación para administradores |
| ⭐ **Opiniones y likes** | Valoraciones de 1 a 5 estrellas, comentarios, reparto de puntuaciones y un like por usuario y experiencia |
| 🤖 **IA** | Asistente de chat por experiencia, resumen de opiniones, valoración por aspectos y balanza de sentimiento para moderadores |
| 🔐 **Cuentas** | Registro por API, sesiones en cookies con rotación del refresh token, roles `USER` / `ADMIN` y reglas de propiedad |
| 🛠️ **Panel de administración** | CRUD de experiencias, eventos, lugares, categorías, organizadores, roles y usuarios, con borrado lógico |
| 🌓 **Interfaz** | Temas claro y oscuro según la preferencia del sistema, esqueletos de carga y estados de vacío y error |

## 🧱 Stack tecnológico

| Capa | Tecnologías |
| --- | --- |
| **Frontend** | Angular 22 (componentes standalone, Signals, rutas lazy, Reactive Forms), TypeScript, Tailwind CSS 4, iconos Lucide, Stripe.js, SweetAlert2, ngx-skeleton-loader, ngx-spinner |
| **Backend** | Node.js, Express 4 (CommonJS), Zod, SDK de Stripe, JSON Web Tokens, Argon2id, Helmet, express-rate-limit, Morgan |
| **Base de datos** | PostgreSQL mediante `pg`, migraciones SQL, triggers, índices parciales y de trigramas (`pg_trgm`) |
| **Gateway** | Express + `http-proxy-middleware`, TypeScript |
| **Agente de IA** | Express + TypeScript, chat completions de OpenRouter con `fetch` nativo |

## 🧩 Arquitectura del sistema

Cuatro aplicaciones independientes. El navegador solo habla con el gateway (y con Stripe, para los datos de la tarjeta).

```mermaid
flowchart LR
    user(["Navegador"])

    subgraph gamehouse["GameHouse"]
        web["SPA Angular<br/>:4200"]
        gw["API Gateway<br/>:4000"]
        api["API REST<br/>:3000"]
        agent["Agente IA<br/>:3001"]
        db[("PostgreSQL")]
    end

    stripe["Stripe"]
    llm["OpenRouter"]

    user --> web
    web -- "/api/*" --> gw
    web -- "datos de tarjeta (Stripe.js)" --> stripe
    gw -- "/api/*" --> api
    gw -- "/api/agent/* (sin cookies)" --> agent
    api --> db
    api -- "PaymentIntents y reembolsos" --> stripe
    api -- "análisis de opiniones<br/>X-Internal-Token" --> gw
    agent --> llm
```

| Servicio | Puerto | Responsabilidad |
| --- | --- | --- |
| `gamehouse-frontend` | 4200 | Tienda pública, área de cliente y panel de administración |
| `gamehouse-gateway` | 4000 | Punto de entrada único, enrutado por prefijo, `/health` y errores `502` / `504` |
| `gamehouse-backend` | 3000 | Reglas de negocio, autenticación, datos y pagos |
| `gamehouse-agent` | 3001 | Puente sin estado con el modelo de lenguaje; sin acceso a la base de datos |

El backend sigue una estructura por capas: `ruta → controlador → servicio → repositorio → PostgreSQL`, con middleware de validación en la entrada.

### Checkout y pago

```mermaid
sequenceDiagram
    actor U as Jugador
    participant W as Angular
    participant A as API REST
    participant S as Stripe

    U->>W: Finalizar compra
    W->>A: POST /api/checkout (Idempotency-Key)
    A-->>W: Pedido pendiente, plazas retenidas 15 min
    W->>A: POST /api/payments/:orderId/intent
    A->>S: Crear o reutilizar el PaymentIntent
    A-->>W: client_secret
    W->>S: confirmPayment (3D Secure si se exige)
    W->>A: POST /api/payments/:orderId/confirm
    A->>S: Consultar el PaymentIntent
    A-->>W: Pedido pagado con códigos de entrada
```

El navegador nunca envía importes ni estados: la API consulta a Stripe y decide. Un proceso en segundo plano revisa cada minuto las reservas caducadas, así que la consistencia no depende de webhooks.

## 🤖 Integración con IA

El agente es un servicio aparte que puede usar cualquier modelo de [OpenRouter](https://openrouter.ai), configurado con `OPENROUTER_MODEL`.

### Asistente de la experiencia

`POST /api/agent/chat` responde preguntas sobre **una** experiencia (fechas, precios, plazas, lugar, organizador). El frontend envía el contexto del evento y los últimos mensajes; no se almacena nada.

### Análisis de opiniones

A partir de tres opiniones, la tienda muestra qué porcentaje recomienda la experiencia, la valoración por aspectos y un breve resumen. El administrador ve además los puntos positivos y negativos que más se repiten y una balanza de sentimiento.

```mermaid
sequenceDiagram
    participant W as Angular
    participant A as API REST
    participant D as PostgreSQL
    participant G as Agente (vía gateway)
    participant M as OpenRouter

    W->>A: GET .../comments/insights
    A->>D: Análisis en caché y firma de las opiniones
    A-->>W: ready o pending (nunca espera al modelo)
    A->>G: Solo puntuaciones y textos, X-Internal-Token
    G->>M: Pide respuesta en JSON
    M-->>G: Respuesta del modelo
    G-->>A: Resultado validado
    A->>D: Valida de nuevo y guarda en caché
    W->>A: Consulta hasta que esté listo
```

### Medidas de protección

- Los system prompts se construyen en el servidor; los datos del evento y los comentarios se pasan como datos delimitados, no como instrucciones.
- La entrada del chat se limita a 500 caracteres por mensaje, 10 mensajes y un cuerpo de 10 kB.
- Las opiniones se envían **sin** nombres, identificadores ni correos.
- La salida del modelo se trata como no fiable: los aspectos salen de una lista cerrada, las puntuaciones se acotan y los recuentos incoherentes se recalculan a partir de las estrellas.
- Los resultados se guardan en caché hasta que cambian las opiniones, así que no se llama al modelo en cada visita.

## 📸 Capturas de pantalla

Todas las capturas son de la aplicación en funcionamiento, con datos de demostración y Stripe en modo de prueba.

### Tienda

![Listado de la tienda con barra de precio, filtros y tarjetas de experiencias](docs/screenshots/shop-catalog.jpg)

### Detalle de la experiencia con asistente IA

![Detalle de una experiencia con el panel de reserva y el asistente respondiendo](docs/screenshots/experience-detail-ai-assistant.jpg)

### Análisis de opiniones con IA

![Reparto de estrellas, valoración por aspectos y resumen generado por IA](docs/screenshots/ai-review-insights.jpg)

### Pago seguro

![Formulario de pago de Stripe con el resumen del pedido y la cuenta atrás de la reserva](docs/screenshots/stripe-checkout.jpg)

### Entradas

![Pedido pagado con un código de entrada por experiencia](docs/screenshots/my-orders.jpg)

### Administración: análisis de sentimiento

![Panel de opiniones con la balanza de sentimiento, lo positivo y lo negativo](docs/screenshots/admin-review-sentiment.jpg)

### 📱 Versión móvil

<p align="center">
  <img src="docs/screenshots/mobile-home.jpg" alt="Página de inicio en un móvil" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-shop.jpg" alt="Listado de la tienda en un móvil" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-experience.jpg" alt="Detalle de una experiencia en un móvil" width="260">
</p>

## 🗄️ Arquitectura de la base de datos

```mermaid
erDiagram
    users ||--o| profiles : tiene
    users ||--o{ refresh_tokens : "inicia sesión con"
    users |o--o| hosts : gestiona
    hosts ||--o{ experiences : organiza
    experiences ||--o{ experience_categories : "se etiqueta"
    categories ||--o{ experience_categories : agrupa
    experiences ||--o{ events : "se programa como"
    locations ||--o{ events : acoge
    categories ||--o{ events : clasifica

    experiences ||--o{ comments : recibe
    users ||--o{ comments : escribe
    experiences ||--o{ experience_likes : recibe
    users ||--o{ experience_likes : da
    experiences ||--o| comment_insights : "se resume en"

    users ||--o| carts : posee
    carts ||--o{ cart_items : contiene
    events ||--o{ cart_items : "se añade como"

    users ||--o{ orders : realiza
    orders ||--|{ order_items : contiene
    orders ||--o| payments : "se paga con"
    order_items ||--o| bookings : reserva
    events ||--o{ order_items : "se vende en"
    users ||--o{ idempotency_keys : envía
```

| Grupo | Tablas | Notas |
| --- | --- | --- |
| Identidad | `users`, `profiles`, `roles`, `refresh_tokens` | Claves UUID; del refresh token solo se guarda su huella SHA-256 |
| Catálogo | `experiences`, `events`, `categories`, `experience_categories`, `hosts`, `locations`, `images` | `images` es polimórfica (`entity_type`, `entity_id`) |
| Comunidad | `comments`, `experience_likes`, `comment_insights` | La clave compuesta impide likes duplicados |
| Comercio | `carts`, `cart_items`, `orders`, `order_items`, `payments`, `bookings`, `idempotency_keys` | El precio se copia en el pedido en el momento de la compra |

Los triggers desactivan en cascada (organizador → experiencia → evento) y protegen los usuarios y roles que siguen en uso. Las plazas libres son `capacity` menos las plazas de las reservas `pending` y `confirmed`.

## 📁 Estructura del proyecto

```text
GameHouse/
├── gamehouse-frontend/          # Aplicación Angular
│   ├── src/app/
│   │   ├── auth/                # Store de sesión, guards e interceptor
│   │   ├── core/                # Servicios de API, stores con signals y modelos
│   │   ├── features/            # Tienda, carrito, pagos, pedidos, opiniones y CRUD
│   │   ├── layouts/             # Estructura de la tienda y del panel
│   │   └── shared/              # Componentes de interfaz reutilizables
│   └── test/
├── gamehouse-backend/           # API REST
│   ├── src/
│   │   ├── routes/  ctrls/  services/  repos/  models/
│   │   └── middleware/          # Autenticación, autorización, validación y errores
│   ├── migrations/              # Migraciones SQL
│   ├── test/                    # Pruebas de integración HTTP + PostgreSQL
│   ├── database.sql             # Esquema para una base de datos nueva
│   └── seed.js                  # Catálogo de ejemplo
├── gamehouse-gateway/src/       # Tabla de enrutado y proxies
├── gamehouse-agent/src/         # Endpoints de chat y análisis
└── docs/screenshots/
```

## 🚀 Puesta en marcha

### Requisitos previos

- **Node.js** `^22.22.3`, `^24.15.0` o `>=26` (lo exige Angular CLI)
- **PostgreSQL** 13 o superior, con la extensión `pg_trgm` disponible (verificado en la 18)
- Claves de prueba de **Stripe**, para los pagos
- Una API key de **OpenRouter**, para las funciones de IA

Sin las claves de Stripe u OpenRouter los servicios arrancan igualmente; solo dejan de estar disponibles esas funciones.

### 1. Instalación

```bash
git clone https://github.com/Daniel-Sarrio/GameHouse.git
cd GameHouse

npm --prefix gamehouse-backend install
npm --prefix gamehouse-gateway install
npm --prefix gamehouse-agent install
npm --prefix gamehouse-frontend install
```

### 2. Configuración

Crea `gamehouse-backend/.env` con las [variables indicadas más abajo](#-variables-de-entorno) y copia los otros dos ejemplos:

```bash
cp gamehouse-gateway/.env.example gamehouse-gateway/.env
cp gamehouse-agent/.env.example gamehouse-agent/.env
```

### 3. Base de datos

Para una base de datos **nueva y vacía**:

```bash
createdb -U postgres GameHome
psql -U postgres -d GameHome -f gamehouse-backend/database.sql
npm run seed
```

`npm run seed` aplica las migraciones y carga un catálogo de ejemplo.

> **Nota:** los eventos de ejemplo tienen fechas fijas de finales de 2026. Si ya han pasado, programa otros desde el panel de administración (**Eventos**) para poder reservar.

### 4. Ejecución

Cada comando en su propia terminal, desde la raíz del repositorio:

```bash
npm start                              # API      → http://localhost:3000
npm run start:agent                    # Agente   → http://localhost:3001
npm run start:gateway                  # Gateway  → http://localhost:4000
npm --prefix gamehouse-frontend start  # Web      → http://localhost:4200
```

Comprueba que todo está conectado en `http://localhost:4000/health`.

### 5. Primer administrador

Registra una cuenta a través de la API (contraseña de 12 a 128 caracteres). El ejemplo usa sintaxis de Bash:

```bash
curl -X POST http://localhost:4000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"elige-una-contrasena-larga"}'
```

Después asígnale el rol en PostgreSQL e inicia sesión en `http://localhost:4200/login`:

```sql
UPDATE users SET role = 'ADMIN' WHERE lower(email) = 'admin@example.com';
```

### Tarjetas de prueba

Con las claves de prueba de Stripe, usa cualquier fecha futura y cualquier CVC:

| Tarjeta | Resultado |
| --- | --- |
| `4242 4242 4242 4242` | Pago correcto |
| `4000 0025 0000 3155` | Requiere 3D Secure |
| `4000 0000 0000 9995` | Rechazada |

## 🔑 Variables de entorno

No subas nunca valores reales. Git ignora los archivos `.env`.

**`gamehouse-backend/.env`**

```env
PORT=3000

DB_HOST=localhost
DB_PORT=5432
DB_NAME=GameHome
DB_USER=postgres
DB_PASSWORD=tu_contrasena_de_base_de_datos

# node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
JWT_SECRET=sustituye_por_un_secreto_aleatorio_de_al_menos_32_bytes
JWT_EXPIRES_IN=1h
REFRESH_TOKEN_EXPIRES_IN=7d

CORS_ORIGINS=http://localhost:4200
TRUST_PROXY=loopback

AGENT_API_URL=http://localhost:4000/api/agent
AGENT_INTERNAL_TOKEN=sustituye_por_un_token_compartido_de_al_menos_32_caracteres

STRIPE_SECRET_KEY=sk_test_tu_clave_secreta
STRIPE_PUBLISHABLE_KEY=pk_test_tu_clave_publicable
```

**`gamehouse-gateway/.env`**

```env
PORT=4000
BACKEND_URL=http://localhost:3000
AGENT_URL=http://localhost:3001
```

**`gamehouse-agent/.env`**

```env
PORT=3001
OPENROUTER_API_KEY=tu_api_key_de_openrouter
OPENROUTER_MODEL=openai/gpt-4o-mini
FRONTEND_URL=http://localhost:4200
# El mismo valor que en el backend
AGENT_INTERNAL_TOKEN=sustituye_por_un_token_compartido_de_al_menos_32_caracteres
```

Las URLs de la API del frontend están en `gamehouse-frontend/src/environments/`.

## 📡 Referencia de la API

URL base: `http://localhost:4000/api`. El backend responde `{ "success": true, "data": … }` o `{ "success": false, "message": "…", "errors": [] }`.

La autenticación usa cookies `HttpOnly`. Las escrituras autenticadas deben enviar `X-Requested-With: XMLHttpRequest`.

### Autenticación y perfil

| Método | Endpoint | Acceso | Finalidad |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Público | Crear una cuenta `USER` |
| `POST` | `/auth/login` | Público | Iniciar sesión |
| `POST` | `/auth/refresh` | Cookie de refresh | Rotar los tokens de sesión |
| `POST` | `/auth/logout` | Público | Revocar la sesión |
| `GET` | `/auth/me` | Sesión | Usuario actual |
| `GET` `PATCH` | `/profiles/me` | Sesión | Consultar o editar el perfil propio |

### Tienda, opiniones y likes

| Método | Endpoint | Acceso | Finalidad |
| --- | --- | --- | --- |
| `GET` | `/shop/categories`, `/shop/hosts`, `/shop/locations` | Público | Opciones de los filtros |
| `GET` | `/shop/price-range` | Público | Límites de la barra de precio |
| `GET` | `/shop/experiences` | Público | Buscar, filtrar, ordenar y paginar |
| `GET` | `/shop/experiences/:slug` | Público | Detalle de la experiencia |
| `GET` | `/shop/experiences/:slug/departures` | Público | Fechas, precios y plazas libres |
| `GET` | `/shop/experiences/:slug/comments` | Público | Opiniones y resumen de puntuaciones |
| `GET` | `/shop/experiences/:slug/comments/insights` | Público | Análisis de opiniones con IA |
| `POST` | `/shop/experiences/:slug/comments` | Sesión | Publicar una opinión |
| `DELETE` | `/shop/experiences/:slug/comments/:id` | Autor o admin | Borrar una opinión |
| `GET` | `/likes` | Sesión | Experiencias con like |
| `POST` `DELETE` | `/likes/:slug` | Sesión | Dar o quitar like |

### Carrito, pedidos y pagos

| Método | Endpoint | Acceso | Finalidad |
| --- | --- | --- | --- |
| `GET` `DELETE` | `/cart` | Sesión | Consultar o vaciar el carrito |
| `POST` | `/cart/items` | Sesión | Añadir plazas (`Idempotency-Key`) |
| `PATCH` `DELETE` | `/cart/items/:itemId` | Sesión | Cambiar la cantidad o quitar |
| `POST` | `/checkout` | Sesión | Crear un pedido pendiente (`Idempotency-Key`) |
| `GET` | `/orders`, `/orders/:id` | Sesión | Pedidos propios |
| `POST` | `/payments/:orderId/intent` | Dueño del pedido | Crear o reutilizar el PaymentIntent |
| `POST` | `/payments/:orderId/confirm` | Dueño del pedido | Verificar con Stripe y confirmar |

### Administración

| Método | Endpoint | Finalidad |
| --- | --- | --- |
| `GET` `POST` `PATCH` | `/experiences`, `/events`, `/categories`, `/hosts`, `/locations`, `/assignments` | Gestión del catálogo (las lecturas son públicas; las escrituras exigen sesión con permiso) |
| `PATCH` | `/<recurso>/:id/delete` | Borrado lógico |
| `GET` `POST` `PATCH` | `/roles` | Catálogo de roles |
| `GET` `POST` `PATCH` | `/users` | Gestión y activación de usuarios |
| `GET` | `/sales`, `/sales/:id` | Todos los pedidos y la facturación |
| `GET` | `/reviews/experiences` | Experiencias con opiniones |
| `GET` `POST` | `/reviews/experiences/:id/analysis` | Consultar o lanzar el análisis IA |
| `DELETE` | `/reviews/comments/:id` | Moderar una opinión |

Las escrituras requieren `ADMIN`; el usuario vinculado a un organizador también puede editar, activar o eliminar sus propias experiencias.

### Agente y estado

| Método | Endpoint | Finalidad |
| --- | --- | --- |
| `POST` | `/agent/chat` | Pregunta sobre una experiencia |
| `POST` | `/agent/insights` | Análisis de opiniones, solo con token interno |
| `GET` | `http://localhost:4000/health` | Estado del gateway y los servicios (fuera de `/api`) |

Hay más ejemplos de peticiones en [`gamehouse-backend/POSTMAN.md`](gamehouse-backend/POSTMAN.md).

## 🧠 Aspectos técnicos destacados

**Consistencia ante la concurrencia**
- Las escrituras de carrito, checkout y pago se ejecutan en transacciones con bloqueo de filas (`SELECT … FOR UPDATE`); las fechas se bloquean en orden de id para evitar interbloqueos.
- Las reservas pendientes ya ocupan aforo, así que quien está pagando no puede perder su plaza.
- Las claves de idempotencia hacen seguros los reintentos y los dobles clics; cada pedido tiene un único PaymentIntent.

**Seguridad**
- El access token (JWT, HS256) y el refresh token opaco viven en cookies `HttpOnly` y `SameSite=Strict`, nunca en `localStorage`.
- Los refresh tokens rotan, y reutilizar uno ya rotado revoca la sesión completa.
- Las contraseñas se cifran con Argon2id. El rol se lee de la base de datos en cada petición.
- Validación con Zod, SQL parametrizado, Helmet, lista blanca de CORS y límites de intentos en las rutas sensibles.

**Frontend**
- Stores basados en Signals, rutas con carga diferida y guards.
- La URL es la fuente de verdad de los filtros de la tienda: las búsquedas se pueden compartir y sobreviven a una recarga.
- Las búsquedas obsoletas se cancelan con `AbortController`; los likes y las cantidades se actualizan de forma optimista.

## 🧪 Pruebas

```bash
npm --prefix gamehouse-backend test    # Integración HTTP + PostgreSQL
npm --prefix gamehouse-frontend test   # Autenticación (lado cliente)
```

- Las pruebas del **backend** cubren autenticación, carrito, checkout, pagos (con un Stripe simulado), comentarios, likes y análisis de opiniones. Necesitan la base de datos configurada y permiso para crear esquemas; trabajan en esquemas temporales y no tocan las tablas de la aplicación.
- Las pruebas del **frontend** ejercitan el cliente HTTP y el interceptor de autenticación reales de Angular contra un servidor simulado. Varias apuntan todavía a una versión anterior del store de autenticación y actualmente fallan.

Comprobación de tipos: `npm run typecheck` en el gateway y el agente. Build de producción: `npm run build` en el frontend.

## 👤 Autor

**Daniel Sarrió** — [github.com/Daniel-Sarrio](https://github.com/Daniel-Sarrio)
