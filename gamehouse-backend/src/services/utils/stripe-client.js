const Stripe = require('stripe');
const AppError = require('./app-error');

// Cada llamada a Stripe ocurre con el pedido bloqueado (FOR UPDATE): se limita lo que puede tardar.
const TIMEOUT_MS = 10_000;
// Reintentos de red del SDK. Son seguros: los POST llevan clave de idempotencia.
const MAX_NETWORK_RETRIES = 2;

let client = null;
let warned = false;

const unavailable = () => new AppError('Los pagos no están disponibles en este momento. Inténtalo más tarde.', 503);

/**
 * Cliente de Stripe del servidor, con la clave secreta de STRIPE_SECRET_KEY (sk_... o rk_...). Una clave
 * publicable (pk_...) nunca sirve aquí: no puede consultar ni cancelar pagos.
 */
const getStripe = () => {
  if (client) return client;
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key || !/^(sk|rk)_(test|live)_/.test(key)) {
    if (!warned) {
      warned = true;
      console.error('Stripe sin configurar: STRIPE_SECRET_KEY debe ser una clave secreta (sk_test_... o sk_live_...).');
    }
    throw unavailable();
  }
  client = new Stripe(key, { timeout: TIMEOUT_MS, maxNetworkRetries: MAX_NETWORK_RETRIES, appInfo: { name: 'GameHouse' } });
  return client;
};

/** Clave publicable para Stripe.js en el navegador (STRIPE_PUBLISHABLE_KEY, pk_...). */
const getPublishableKey = () => {
  const key = process.env.STRIPE_PUBLISHABLE_KEY?.trim();
  if (!key || !/^pk_(test|live)_/.test(key)) {
    console.error('Stripe sin configurar: STRIPE_PUBLISHABLE_KEY debe ser una clave publicable (pk_test_... o pk_live_...).');
    throw unavailable();
  }
  return key;
};

/** Convierte un fallo de red o de la API de Stripe en un 502 controlado (nunca expone detalles internos). */
const stripeFailure = (error) => {
  if (error instanceof AppError) return error;
  if (typeof error?.type === 'string' && error.type.startsWith('Stripe')) {
    console.error('Stripe request failed:', { type: error.type, code: error.code, requestId: error.requestId });
    return new AppError('No se pudo contactar con la pasarela de pago. Inténtalo de nuevo.', 502);
  }
  return error;
};

/** Solo para las pruebas: sustituye el cliente por uno simulado (null vuelve al real). */
const setStripeClient = (fake) => { client = fake; };

module.exports = { getStripe, getPublishableKey, stripeFailure, setStripeClient };
