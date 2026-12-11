<div align="center">

# 🎮 GameHouse

**Book real-world gaming experiences: tournaments, virtual reality, racing simulators and escape rooms.**

A full-stack marketplace with seat reservation, Stripe payments and an AI assistant that answers questions and reads the reviews for you.

![Angular](https://img.shields.io/badge/Angular-22-DD0031?style=for-the-badge&logo=angular&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?style=for-the-badge&logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Stripe](https://img.shields.io/badge/Stripe-635BFF?style=for-the-badge&logo=stripe&logoColor=white)
![OpenRouter](https://img.shields.io/badge/OpenRouter-AI_agent-6467F2?style=for-the-badge)

[Overview](#-project-overview) ·
[Features](#-key-features) ·
[Architecture](#-system-architecture) ·
[AI](#-ai-integration) ·
[Screenshots](#-screenshots) ·
[Getting started](#-getting-started) ·
[API](#-api-reference)

</div>

---

## 🧭 Project overview

Gaming events are usually announced on social media and booked by direct message: no live seat count, no reliable payment, no easy way to compare dates or read what other players thought.

**GameHouse** puts that flow in one product:

- **Players** browse experiences by category, organizer, venue and price, pick a date, pay online and receive a ticket code.
- **Administrators** manage the catalog, schedule dates, follow sales and moderate reviews.
- **An AI agent** answers questions about an experience and turns its reviews into a summary anyone can scan.

An *experience* is the reusable catalog entry (for example, a VR session). An *event*, or departure, is one concrete date of it, with its own venue, price and capacity.

> The application interface is in Spanish.

## 🖥️ Application preview

![GameHouse home page with the hero banner and the category carousel](docs/screenshots/home.jpg)

## ✨ Key features

| Area | What it does |
| --- | --- |
| 🛍️ **Public shop** | Home carousels by category, organizer and venue; filters, price range slider, name search, sorting and pagination, all kept in the URL |
| 🎟️ **Booking** | Date picker with live availability, persistent cart (up to 20 seats per date) and a 15-minute seat hold at checkout |
| 💳 **Payments** | Stripe Payment Element, order confirmation verified server-side, automatic expiry and refunds for cancelled dates |
| 🧾 **Orders** | Purchase history with one ticket code per order line; sales view with status filter and revenue for administrators |
| ⭐ **Reviews and likes** | 1–5 star ratings, comments, rating distribution and one like per user and experience |
| 🤖 **AI** | Per-experience chat assistant, review summaries, aspect ratings and a sentiment balance for moderators |
| 🔐 **Accounts** | Registration API, cookie sessions with refresh rotation, `USER` / `ADMIN` roles and ownership rules |
| 🛠️ **Back office** | CRUD for experiences, events, venues, categories, organizers, roles and users, with soft delete |
| 🌓 **Interface** | Light and dark themes that follow the system preference, skeleton loaders and empty and error states |

## 🧱 Tech stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | Angular 22 (standalone components, Signals, lazy routes, Reactive Forms), TypeScript, Tailwind CSS 4, Lucide icons, Stripe.js, SweetAlert2, ngx-skeleton-loader, ngx-spinner |
| **Backend** | Node.js, Express 4 (CommonJS), Zod, Stripe SDK, JSON Web Tokens, Argon2id, Helmet, express-rate-limit, Morgan |
| **Database** | PostgreSQL via `pg`, SQL migrations, triggers, partial and trigram (`pg_trgm`) indexes |
| **Gateway** | Express + `http-proxy-middleware`, TypeScript |
| **AI agent** | Express + TypeScript, OpenRouter chat completions through native `fetch` |

## 🧩 System architecture

Four independent applications. The browser only talks to the gateway (and to Stripe, for card data).

```mermaid
flowchart LR
    user(["Browser"])

    subgraph gamehouse["GameHouse"]
        web["Angular SPA<br/>:4200"]
        gw["API Gateway<br/>:4000"]
        api["REST API<br/>:3000"]
        agent["AI Agent<br/>:3001"]
        db[("PostgreSQL")]
    end

    stripe["Stripe"]
    llm["OpenRouter"]

    user --> web
    web -- "/api/*" --> gw
    web -- "card data (Stripe.js)" --> stripe
    gw -- "/api/*" --> api
    gw -- "/api/agent/* (cookies removed)" --> agent
    api --> db
    api -- "PaymentIntents, refunds" --> stripe
    api -- "review analysis<br/>X-Internal-Token" --> gw
    agent --> llm
```

| Service | Port | Responsibility |
| --- | --- | --- |
| `gamehouse-frontend` | 4200 | Public shop, customer area and admin panel |
| `gamehouse-gateway` | 4000 | Single entry point, routing by prefix, `/health`, `502` / `504` handling |
| `gamehouse-backend` | 3000 | Business rules, authentication, data, payments |
| `gamehouse-agent` | 3001 | Stateless bridge to the language model; no database access |

The backend follows a layered structure: `route → controller → service → repository → PostgreSQL`, with validation middleware at the edge.

### Checkout and payment

```mermaid
sequenceDiagram
    actor U as Player
    participant W as Angular
    participant A as REST API
    participant S as Stripe

    U->>W: Checkout
    W->>A: POST /api/checkout (Idempotency-Key)
    A-->>W: Pending order, seats held 15 min
    W->>A: POST /api/payments/:orderId/intent
    A->>S: Create or reuse the PaymentIntent
    A-->>W: client_secret
    W->>S: confirmPayment (3D Secure if required)
    W->>A: POST /api/payments/:orderId/confirm
    A->>S: Retrieve the PaymentIntent
    A-->>W: Paid order with ticket codes
```

The browser never sends amounts or statuses: the API asks Stripe and decides. A background sweeper runs every minute to resolve expired holds, so no webhook is needed for consistency.

## 🤖 AI integration

The agent is a separate service that calls any [OpenRouter](https://openrouter.ai) model, set with `OPENROUTER_MODEL`.

### Experience assistant

`POST /api/agent/chat` answers questions about **one** experience (dates, prices, seats, venue, organizer). The frontend sends the event context and recent messages; nothing is stored.

### Review insights

With at least three reviews, the shop shows the share of players who recommend the experience, ratings per aspect and a short summary. Administrators also get recurring positives and negatives and a sentiment balance.

```mermaid
sequenceDiagram
    participant W as Angular
    participant A as REST API
    participant D as PostgreSQL
    participant G as Agent (via gateway)
    participant M as OpenRouter

    W->>A: GET .../comments/insights
    A->>D: Cached analysis and review signature
    A-->>W: ready, or pending (never waits for the model)
    A->>G: Ratings and texts only, X-Internal-Token
    G->>M: Request JSON output
    M-->>G: Model reply
    G-->>A: Validated result
    A->>D: Validate again and cache
    W->>A: Poll until ready
```

### Guardrails

- System prompts are built on the server; event data and comments are passed as delimited data, not instructions.
- Chat input is trimmed to 500 characters per message, 10 messages and a 10 kB body.
- Reviews are sent **without** names, ids or emails.
- Model output is treated as untrusted: aspect keys come from a closed list, ratings are clamped and inconsistent counts are recomputed from star ratings.
- Results are cached until the set of reviews changes, so the model is not called on every visit.

## 📸 Screenshots

All captures come from the running application with demo data and Stripe in test mode.

### Shop

![Shop listing with price slider, filters and experience cards](docs/screenshots/shop-catalog.jpg)

### Experience page with AI assistant

![Experience detail with booking panel and the assistant answering a question](docs/screenshots/experience-detail-ai-assistant.jpg)

### AI review insights

![Rating breakdown, aspect ratings and AI generated summary](docs/screenshots/ai-review-insights.jpg)

### Secure checkout

![Stripe payment form with order summary and seat hold countdown](docs/screenshots/stripe-checkout.jpg)

### Tickets

![Paid order with one ticket code per experience](docs/screenshots/my-orders.jpg)

### Admin: sentiment analysis

![Admin review panel with sentiment balance, positives and negatives](docs/screenshots/admin-review-sentiment.jpg)

### 📱 Mobile

<p align="center">
  <img src="docs/screenshots/mobile-home.jpg" alt="Home page on a phone" width="300">
  &nbsp;&nbsp;&nbsp;
  <img src="docs/screenshots/mobile-shop.jpg" alt="Shop listing on a phone" width="300">
</p>

## 🗄️ Database architecture

```mermaid
erDiagram
    users ||--o| profiles : has
    users ||--o{ refresh_tokens : "signs in with"
    users |o--o| hosts : manages
    hosts ||--o{ experiences : organizes
    experiences ||--o{ experience_categories : tagged
    categories ||--o{ experience_categories : groups
    experiences ||--o{ events : "scheduled as"
    locations ||--o{ events : hosts
    categories ||--o{ events : classifies

    experiences ||--o{ comments : receives
    users ||--o{ comments : writes
    experiences ||--o{ experience_likes : receives
    users ||--o{ experience_likes : gives
    experiences ||--o| comment_insights : "summarized in"

    users ||--o| carts : owns
    carts ||--o{ cart_items : contains
    events ||--o{ cart_items : "added as"

    users ||--o{ orders : places
    orders ||--|{ order_items : contains
    orders ||--o| payments : "paid by"
    order_items ||--o| bookings : reserves
    events ||--o{ order_items : sold
    users ||--o{ idempotency_keys : sends
```

| Group | Tables | Notes |
| --- | --- | --- |
| Identity | `users`, `profiles`, `roles`, `refresh_tokens` | UUID keys; only the SHA-256 hash of a refresh token is stored |
| Catalog | `experiences`, `events`, `categories`, `experience_categories`, `hosts`, `locations`, `images` | `images` is polymorphic (`entity_type`, `entity_id`) |
| Community | `comments`, `experience_likes`, `comment_insights` | Composite key prevents duplicate likes |
| Commerce | `carts`, `cart_items`, `orders`, `order_items`, `payments`, `bookings`, `idempotency_keys` | Prices are copied into the order at purchase time |

Triggers cascade deactivation (organizer → experience → event) and protect users and roles that are still in use. Available seats are `capacity` minus the seats of `pending` and `confirmed` bookings.

## 📁 Project structure

```text
GameHouse/
├── gamehouse-frontend/          # Angular application
│   ├── src/app/
│   │   ├── auth/                # Session store, guards, interceptor
│   │   ├── core/                # API services, signal stores, models
│   │   ├── features/            # shop, cart, payments, orders, reviews, admin CRUD
│   │   ├── layouts/             # Shop and admin shells
│   │   └── shared/              # Reusable UI components
│   └── test/
├── gamehouse-backend/           # REST API
│   ├── src/
│   │   ├── routes/  ctrls/  services/  repos/  models/
│   │   └── middleware/          # Auth, authorization, validation, errors
│   ├── migrations/              # SQL migrations
│   ├── test/                    # HTTP + PostgreSQL integration tests
│   ├── database.sql             # Schema for a new database
│   └── seed.js                  # Sample catalog
├── gamehouse-gateway/src/       # Routing table and proxies
├── gamehouse-agent/src/         # Chat and insights endpoints
└── docs/screenshots/
```

## 🚀 Getting started

### Prerequisites

- **Node.js** `^22.22.3`, `^24.15.0` or `>=26` (required by the Angular CLI)
- **PostgreSQL** 13 or later, with the `pg_trgm` extension available (verified on 18)
- **Stripe** test keys, for payments
- **OpenRouter** API key, for the AI features

Without Stripe or OpenRouter keys the services still start; only those features are unavailable.

### 1. Install

```bash
git clone https://github.com/Daniel-Sarrio/GameHouse.git
cd GameHouse

npm --prefix gamehouse-backend install
npm --prefix gamehouse-gateway install
npm --prefix gamehouse-agent install
npm --prefix gamehouse-frontend install
```

### 2. Configure

Create `gamehouse-backend/.env` using the [variables below](#-environment-variables), then copy the other two examples:

```bash
cp gamehouse-gateway/.env.example gamehouse-gateway/.env
cp gamehouse-agent/.env.example gamehouse-agent/.env
```

### 3. Create the database

For a **new, empty** database:

```bash
createdb -U postgres GameHome
psql -U postgres -d GameHome -f gamehouse-backend/database.sql
npm run seed
```

`npm run seed` applies the migrations and loads a sample catalog.

> **Note:** the sample events have fixed dates in late 2026. If they are in the past, schedule new ones from the admin panel (**Eventos**) to make experiences bookable.

### 4. Run

Each command in its own terminal, from the repository root:

```bash
npm start                              # API      → http://localhost:3000
npm run start:agent                    # Agent    → http://localhost:3001
npm run start:gateway                  # Gateway  → http://localhost:4000
npm --prefix gamehouse-frontend start  # Web      → http://localhost:4200
```

Check that everything is connected at `http://localhost:4000/health`.

### 5. Create the first administrator

Register an account through the API (password of 12 to 128 characters). This example uses Bash syntax:

```bash
curl -X POST http://localhost:4000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"choose-a-long-password"}'
```

Then promote it in PostgreSQL and sign in at `http://localhost:4200/login`:

```sql
UPDATE users SET role = 'ADMIN' WHERE lower(email) = 'admin@example.com';
```

### Test cards

With Stripe test keys, use any future date and CVC:

| Card | Result |
| --- | --- |
| `4242 4242 4242 4242` | Successful payment |
| `4000 0025 0000 3155` | Requires 3D Secure |
| `4000 0000 0000 9995` | Declined |

## 🔑 Environment variables

Never commit real values. `.env` files are ignored by Git.

**`gamehouse-backend/.env`**

```env
PORT=3000

DB_HOST=localhost
DB_PORT=5432
DB_NAME=GameHome
DB_USER=postgres
DB_PASSWORD=your_database_password

# node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
JWT_SECRET=replace_with_a_random_secret_of_at_least_32_bytes
JWT_EXPIRES_IN=1h
REFRESH_TOKEN_EXPIRES_IN=7d

CORS_ORIGINS=http://localhost:4200
TRUST_PROXY=loopback

AGENT_API_URL=http://localhost:4000/api/agent
AGENT_INTERNAL_TOKEN=replace_with_a_shared_token_of_at_least_32_characters

STRIPE_SECRET_KEY=sk_test_your_secret_key
STRIPE_PUBLISHABLE_KEY=pk_test_your_publishable_key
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
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=openai/gpt-4o-mini
FRONTEND_URL=http://localhost:4200
# Same value as in the backend
AGENT_INTERNAL_TOKEN=replace_with_a_shared_token_of_at_least_32_characters
```

The frontend API URLs live in `gamehouse-frontend/src/environments/`.

## 📡 API reference

Base URL: `http://localhost:4000/api`. The backend answers `{ "success": true, "data": … }` or `{ "success": false, "message": "…", "errors": [] }`.

Authentication uses `HttpOnly` cookies. Authenticated write requests must send `X-Requested-With: XMLHttpRequest`.

### Authentication and profile

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Public | Create a `USER` account |
| `POST` | `/auth/login` | Public | Start a session |
| `POST` | `/auth/refresh` | Refresh cookie | Rotate the session tokens |
| `POST` | `/auth/logout` | Public | Revoke the session |
| `GET` | `/auth/me` | Session | Current user |
| `GET` `PATCH` | `/profiles/me` | Session | Read or update own profile |

### Shop, reviews and likes

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/shop/categories`, `/shop/hosts`, `/shop/locations` | Public | Filter options |
| `GET` | `/shop/price-range` | Public | Price slider limits |
| `GET` | `/shop/experiences` | Public | Search, filter, sort and paginate |
| `GET` | `/shop/experiences/:slug` | Public | Experience detail |
| `GET` | `/shop/experiences/:slug/departures` | Public | Dates, prices and free seats |
| `GET` | `/shop/experiences/:slug/comments` | Public | Reviews and rating summary |
| `GET` | `/shop/experiences/:slug/comments/insights` | Public | AI review analysis |
| `POST` | `/shop/experiences/:slug/comments` | Session | Publish a review |
| `DELETE` | `/shop/experiences/:slug/comments/:id` | Author or admin | Remove a review |
| `GET` | `/likes` | Session | Liked experiences |
| `POST` `DELETE` | `/likes/:slug` | Session | Like or unlike |

### Cart, orders and payments

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| `GET` `DELETE` | `/cart` | Session | Read or empty the cart |
| `POST` | `/cart/items` | Session | Add seats (`Idempotency-Key`) |
| `PATCH` `DELETE` | `/cart/items/:itemId` | Session | Change quantity or remove |
| `POST` | `/checkout` | Session | Create a pending order (`Idempotency-Key`) |
| `GET` | `/orders`, `/orders/:id` | Session | Own orders |
| `POST` | `/payments/:orderId/intent` | Order owner | Create or reuse the PaymentIntent |
| `POST` | `/payments/:orderId/confirm` | Order owner | Verify with Stripe and confirm |

### Administration

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` `POST` `PATCH` | `/experiences`, `/events`, `/categories`, `/hosts`, `/locations`, `/assignments` | Catalog management (reads are public, writes need a session with permission) |
| `PATCH` | `/<resource>/:id/delete` | Soft delete |
| `GET` `POST` `PATCH` | `/roles` | Role catalog |
| `GET` `POST` `PATCH` | `/users` | User management and activation |
| `GET` | `/sales`, `/sales/:id` | All orders and revenue |
| `GET` | `/reviews/experiences` | Experiences with reviews |
| `GET` `POST` | `/reviews/experiences/:id/analysis` | Read or run the AI analysis |
| `DELETE` | `/reviews/comments/:id` | Moderate a review |

Writes require `ADMIN`; an organizer's linked user can also edit, activate or delete their own experiences.

### Agent and health

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/agent/chat` | Question about an experience |
| `POST` | `/agent/insights` | Review analysis, internal token only |
| `GET` | `http://localhost:4000/health` | Gateway and service status (outside `/api`) |

More request examples in [`gamehouse-backend/POSTMAN.md`](gamehouse-backend/POSTMAN.md).

## 🧠 Technical highlights

**Consistency under concurrency**
- Cart, checkout and payment writes run in transactions with row locks (`SELECT … FOR UPDATE`); departures are locked in id order to avoid deadlocks.
- Pending bookings already take capacity, so a player who is paying cannot lose the seat.
- Idempotency keys make retries and double clicks safe; each order has a single PaymentIntent.

**Security**
- Access tokens (JWT, HS256) and opaque refresh tokens live in `HttpOnly`, `SameSite=Strict` cookies, never in `localStorage`.
- Refresh tokens rotate, and reuse of a rotated token revokes the whole session.
- Passwords are hashed with Argon2id. Roles are read from the database on every request.
- Zod validation, parameterized SQL, Helmet, a CORS allow-list and rate limits on sensitive routes.

**Frontend**
- Signal-based stores, lazy-loaded routes and route guards.
- The URL is the source of truth for shop filters, so searches can be shared and survive reloads.
- Stale searches are cancelled with `AbortController`; likes and quantities update optimistically.

## 🧪 Testing

```bash
npm --prefix gamehouse-backend test    # HTTP + PostgreSQL integration tests
npm --prefix gamehouse-frontend test   # Authentication tests (client side)
```

- **Backend** tests cover authentication, cart, checkout, payments (against a simulated Stripe), comments, likes and review insights. They need the configured database and permission to create schemas; they work in temporary schemas and leave application tables untouched.
- **Frontend** tests exercise the real Angular HTTP client and auth interceptor against a mock server. Several still target an earlier version of the auth store and currently fail.

Type checking: `npm run typecheck` in the gateway and the agent. Production build: `npm run build` in the frontend.

## 👤 Author

**Daniel Sarrió** — [github.com/Daniel-Sarrio](https://github.com/Daniel-Sarrio)
