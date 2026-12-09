import { Order } from './order.model';

/** Respuesta de POST /payments/:orderId/intent. */
export type PaymentIntentResponse =
  | {
      status: 'requires_payment';
      /** Para Stripe.js: identifica el PaymentIntent del pedido (uno solo por pedido). */
      clientSecret: string;
      publishableKey: string;
      amount: number;
      currency: string;
      /** Hasta cuándo se retienen las plazas del pedido. */
      expiresAt: string;
      /** Segundos de reserva que quedan, medidos por el servidor (no depende del reloj del navegador). */
      expiresIn: number;
    }
  /** El pedido ya estaba cobrado (p. ej. se pagó y se cerró la pestaña): ya está confirmado. */
  | { status: 'paid'; order: Order };
