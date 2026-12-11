import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideLock, LucideTimer } from '@lucide/angular';
import { Stripe, StripeElements, StripePaymentElement, loadStripe } from '@stripe/stripe-js';
import { Order } from '../../../../core/models/order.model';
import { AlertService } from '../../../../core/services/alert.service';
import { OrderService } from '../../../../core/services/order.service';
import { PaymentService } from '../../../../core/services/payment.service';
import { ThemeStore } from '../../../../core/stores/theme.store';
import { dateText, priceText } from '../../../../core/utils/shop.utils';

type Phase = 'loading' | 'form' | 'confirming' | 'unconfirmed' | 'expired' | 'error';
// Respuestas del servidor de un pedido que ya no se puede pagar: caducado, fecha cancelada, intento anulado o reembolsado.
const CLOSED = /caducad|cancel|anulad|devuelto/i;

// Stripe.js se carga una sola vez por clave publicable.
const stripeLoaders = new Map<string, Promise<Stripe | null>>();
const getStripe = (key: string) => {
  if (!stripeLoaders.has(key)) stripeLoaders.set(key, loadStripe(key));
  return stripeLoaders.get(key)!;
};

/**
 * Pago con Stripe de un pedido pendiente (/pago/:orderId). Flujo:
 * 1. POST /payments/:id/intent → client_secret del único PaymentIntent del pedido.
 * 2. El usuario paga en el Payment Element (stripe.confirmPayment; 3D Secure si el banco lo pide).
 * 3. POST /payments/:id/confirm → el servidor comprueba el cobro en Stripe y confirma el pedido.
 *
 * Recargar, volver de 3D Secure, repetir clics o reintentar es seguro: el paso 1 reutiliza el mismo
 * PaymentIntent y, si ya se cobró, se salta directamente al paso 3, que es idempotente.
 */
@Component({
  selector: 'app-payment-page',
  imports: [RouterLink, LucideArrowLeft, LucideLock, LucideTimer],
  template: `
    <section class="contenedor py-8 sm:py-10">
      <a routerLink="/mis-compras" class="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-acento-texto no-underline hover:underline">
        <svg lucideArrowLeft [size]="16" aria-hidden="true"></svg> Mis compras
      </a>
      <h1 class="m-0 mb-6 text-3xl font-bold">Pago seguro</h1>

      <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div class="tarjeta" aria-live="polite">
          @switch (phase()) {
            @case ('loading') {
              <p class="m-0 text-sm text-slate-500">Preparando el pago…</p>
            }
            @case ('confirming') {
              <p class="m-0 text-sm text-slate-600">Confirmando tu pago con el banco… No cierres esta página.</p>
            }
            @case ('expired') {
              <h2 class="m-0 text-lg font-bold">Este pedido ya no se puede pagar</h2>
              <p class="m-0 text-sm text-slate-600">{{ message() || 'Las plazas se han liberado y no se ha realizado ningún cargo.' }}</p>
              <a routerLink="/tienda" class="boton boton-primario self-start">Volver a la tienda</a>
            }
            @case ('unconfirmed') {
              <h2 class="m-0 text-lg font-bold">Pago pendiente de confirmar</h2>
              <p class="m-0 text-sm text-slate-600">{{ message() }}</p>
              <p class="m-0 text-sm text-slate-600">Si ya has pagado, tu dinero está a salvo: nunca se cobra dos veces el mismo pedido.</p>
              <button type="button" class="boton boton-primario self-start" [disabled]="busy()" (click)="checkPayment()">
                {{ busy() ? 'Comprobando…' : 'Comprobar el pago' }}
              </button>
            }
            @case ('error') {
              <h2 class="m-0 text-lg font-bold">No se pudo preparar el pago</h2>
              <p class="m-0 text-sm text-slate-600">{{ message() }}</p>
              <button type="button" class="boton boton-primario self-start" [disabled]="busy()" (click)="start()">Reintentar</button>
            }
          }

          <!-- El Payment Element se monta una vez y se oculta (no se destruye) mientras se confirma. -->
          <form [hidden]="phase() !== 'form'" class="flex flex-col gap-4" (submit)="$event.preventDefault(); pay()">
            <div #paymentElement></div>
            @if (message() && phase() === 'form') {
              <p class="m-0 rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{{ message() }}</p>
            }
            <button type="submit" class="boton boton-primario w-full" [disabled]="busy() || !ready() || remaining() === 0">
              <svg lucideLock [size]="16" aria-hidden="true"></svg>
              {{ busy() ? 'Procesando el pago…' : 'Pagar ' + price(order()?.amount ?? 0) }}
            </button>
            <p class="m-0 text-center text-xs text-slate-500">Pago procesado por Stripe. GameHouse nunca ve los datos de tu tarjeta.</p>
          </form>
        </div>

        @if (order(); as current) {
          <aside class="tarjeta" aria-labelledby="pedido-titulo">
            <h2 id="pedido-titulo" class="m-0 text-lg font-bold">Pedido #{{ current.id }}</h2>
            <ul class="m-0 flex list-none flex-col gap-2 p-0 text-sm">
              @for (item of current.items; track item.id) {
                <li class="flex justify-between gap-3">
                  <span class="min-w-0"><strong>{{ item.experience.name }}</strong><br>
                    <span class="text-xs text-slate-500 first-letter:uppercase">{{ date(item.departure.startDatetime) }} · {{ item.quantity }} plaza{{ item.quantity === 1 ? '' : 's' }}</span></span>
                  <span>{{ price(item.subtotal) }}</span>
                </li>
              }
            </ul>
            <p class="m-0 flex items-baseline justify-between border-t border-slate-200 pt-3">
              <span class="font-semibold">Total</span><strong class="text-2xl">{{ price(current.amount) }}</strong>
            </p>
            @if (current.status === 'pending' && remaining() !== null) {
              <p class="aviso" role="status">
                <svg lucideTimer [size]="15" aria-hidden="true"></svg>
                @if (remaining()! > 0) { Plazas reservadas durante {{ countdown() }} }
                @else { El tiempo de reserva ha terminado }
              </p>
            }
          </aside>
        }
      </div>
    </section>
  `,
  styles: [`
    .tarjeta { display: flex; flex-direction: column; gap: 1rem; padding: 1.5rem; border: 1px solid var(--borde); border-radius: 20px; background: var(--superficie); }
    .aviso { display: flex; align-items: center; gap: .4rem; margin: 0; padding: .6rem .8rem; border-radius: 10px; background: var(--aviso-suave); color: var(--aviso-texto); font-size: .8rem; }
    .boton { display: inline-flex; align-items: center; justify-content: center; gap: .5rem; }
  `],
})
export class PaymentPage {
  /** :orderId de la URL. */
  readonly orderId = input.required<string>();

  private readonly orders = inject(OrderService);
  private readonly payments = inject(PaymentService);
  private readonly alerts = inject(AlertService);
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeStore);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('paymentElement');

  readonly phase = signal<Phase>('loading');
  readonly order = signal<Order | null>(null);
  readonly message = signal<string | null>(null);
  /** Una operación en curso: bloquea el botón (doble clic). */
  readonly busy = signal(false);
  /** El Payment Element está listo para recibir la tarjeta. */
  readonly ready = signal(false);
  private readonly now = signal(Date.now());
  private readonly expiresAt = signal<number | null>(null);

  readonly remaining = computed(() => {
    const expiresAt = this.expiresAt();
    return expiresAt === null ? null : Math.max(0, Math.floor((expiresAt - this.now()) / 1000));
  });
  readonly countdown = computed(() => {
    const seconds = this.remaining() ?? 0;
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
  readonly price = priceText;
  readonly date = dateText;

  private stripe: Stripe | null = null;
  private elements: StripeElements | null = null;
  private paymentElement: StripePaymentElement | null = null;
  private clientSecret: string | null = null;
  /** Cambia en cada start(): una carga antigua nunca pisa a la actual. */
  private attempt = 0;

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.attempt++;
      this.paymentElement?.destroy();
    });
    effect(() => {
      this.orderId();
      untracked(() => void this.start());
    });
    // Al agotarse la reserva sin pagar, se pregunta al servidor: él decide si caducó o si se llegó a pagar.
    effect(() => {
      if (this.remaining() === 0 && this.phase() === 'form' && !this.busy()) untracked(() => void this.checkPayment());
    });
  }

  /** Carga el pedido y prepara el pago (o lo confirma si ya se había cobrado). */
  async start(): Promise<void> {
    const attempt = ++this.attempt;
    const id = Number(this.orderId());
    this.phase.set('loading');
    this.message.set(null);
    this.ready.set(false);
    this.paymentElement?.destroy();
    this.paymentElement = null;
    this.busy.set(true);
    let alreadyCharged = false;
    try {
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('El pedido no existe.');
      const order = await this.orders.one(id);
      if (attempt !== this.attempt) return;
      this.setOrder(order);
      if (order.status === 'paid') return void this.finish(order);
      if (order.status === 'cancelled') {
        // Reembolsado: se llegó a cobrar, pero su fecha se canceló mientras se pagaba.
        if (order.payment?.status === 'refunded') {
          this.message.set('La fecha de este pedido se canceló mientras pagabas y te hemos devuelto el importe completo.');
        }
        return this.phase.set('expired');
      }

      const intent = await this.payments.createIntent(id);
      if (attempt !== this.attempt) return;
      if (intent.status === 'paid') return void this.finish(intent.order);
      // Se cuenta desde el tiempo que da el servidor: un reloj del navegador desfasado no adelanta ni alarga la reserva.
      this.expiresAt.set(Date.now() + intent.expiresIn * 1000);

      const stripe = await getStripe(intent.publishableKey);
      if (attempt !== this.attempt) return;
      if (!stripe) throw new Error('No se pudo cargar la pasarela de pago. Comprueba tu conexión e inténtalo de nuevo.');
      this.stripe = stripe;
      this.clientSecret = intent.clientSecret;

      // Recarga tras pagar o vuelta de 3D Secure: si Stripe ya lo cobró, solo falta confirmarlo.
      const { paymentIntent } = await stripe.retrievePaymentIntent(intent.clientSecret);
      if (attempt !== this.attempt) return;
      if (paymentIntent?.status === 'succeeded' || paymentIntent?.status === 'processing') {
        alreadyCharged = true;
        return;
      }

      this.elements = stripe.elements({
        clientSecret: intent.clientSecret,
        appearance: { theme: this.theme.isDark() ? 'night' : 'stripe', variables: { colorPrimary: '#3448dc', borderRadius: '10px' } },
      });
      this.paymentElement = this.elements.create('payment', { layout: 'tabs' });
      this.paymentElement.on('ready', () => this.ready.set(true));
      this.paymentElement.mount(this.host().nativeElement);
      this.phase.set('form');
    } catch (error) {
      if (attempt !== this.attempt) return;
      const message = error instanceof Error ? error.message : 'No se pudo preparar el pago.';
      this.message.set(message);
      this.phase.set(CLOSED.test(message) ? 'expired' : 'error');
    } finally {
      if (attempt === this.attempt) this.busy.set(false);
    }
    // Fuera del try: checkPayment gestiona su propio estado de "ocupado".
    if (alreadyCharged && attempt === this.attempt) await this.checkPayment();
  }

  /** Paga con los datos del Payment Element. El botón queda bloqueado hasta que termina. */
  async pay(): Promise<void> {
    if (this.busy() || !this.stripe || !this.elements || !this.ready()) return;
    this.busy.set(true);
    this.message.set(null);
    let charged = false;
    try {
      const { error: invalid } = await this.elements.submit();
      if (invalid) {
        this.message.set(invalid.message ?? 'Revisa los datos de la tarjeta.');
        return;
      }
      // Algunos métodos (p. ej. Link) cobran sin que confirmPayment devuelva nunca su resultado a la página.
      // Por eso, mientras se espera, se consulta también el PaymentIntent: lo primero que diga "cobrado" gana.
      const watch = { stop: false };
      const { error, paymentIntent } = await Promise.race([
        this.stripe.confirmPayment({
          elements: this.elements,
          // Solo se sale de la página si el banco exige una redirección; se vuelve aquí y start() lo retoma.
          redirect: 'if_required',
          confirmParams: { return_url: `${window.location.origin}/pago/${this.orderId()}` },
        }),
        this.waitUntilCharged(watch),
      ]).finally(() => { watch.stop = true; });
      if (error) {
        // El intento ya no admite pagos (p. ej. la reserva caducó): el servidor dice en qué estado quedó.
        if (error.code === 'payment_intent_unexpected_state') {
          charged = true;
          return;
        }
        this.message.set(error.message ?? 'El pago no se ha podido completar.');
        return;
      }
      // Sin error: el servidor consulta Stripe y decide (si no se cobró, vuelve al formulario con el motivo).
      charged = paymentIntent?.status !== 'requires_payment_method';
      if (!charged) this.message.set('El pago no se ha completado. Inténtalo de nuevo.');
    } catch {
      this.message.set('No se pudo contactar con la pasarela de pago. Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      this.busy.set(false);
    }
    // Stripe ya lo cobró (o el intento ya no admite pagos): el servidor comprueba y decide el estado.
    if (charged) await this.checkPayment();
  }

  /**
   * Consulta el PaymentIntent cada pocos segundos mientras se paga y se resuelve en cuanto Stripe lo da por
   * cobrado (o en proceso). Nunca se resuelve si no se cobra: entonces manda el resultado de confirmPayment.
   */
  private async waitUntilCharged(watch: { stop: boolean }): Promise<{ error?: undefined; paymentIntent: { status: string } }> {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      if (watch.stop || !this.stripe || !this.clientSecret) return new Promise(() => {});
      try {
        const { paymentIntent } = await this.stripe.retrievePaymentIntent(this.clientSecret);
        if (watch.stop) return new Promise(() => {});
        if (paymentIntent?.status === 'succeeded' || paymentIntent?.status === 'processing') return { paymentIntent };
      } catch { /* Sin conexión con Stripe: se vuelve a intentar. */ }
    }
  }

  /** Pide al servidor que compruebe el cobro en Stripe. Repetirlo es seguro (idempotente). */
  async checkPayment(): Promise<void> {
    if (this.busy()) return;
    const id = Number(this.orderId());
    this.busy.set(true);
    const previous = this.phase();
    this.phase.set('confirming');
    try {
      await this.finish(await this.payments.confirm(id));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo confirmar el pago.';
      this.message.set(message);
      if (CLOSED.test(message)) this.phase.set('expired');
      // Sin cobro todavía (tarjeta rechazada, tiempo agotado antes de pagar…): se vuelve al formulario.
      else if (/no se ha completado/i.test(message) && previous === 'form' && this.remaining() !== 0) this.phase.set('form');
      else this.phase.set('unconfirmed');
    } finally {
      this.busy.set(false);
    }
  }

  private setOrder(order: Order): void {
    this.order.set(order);
    this.expiresAt.set(order.status === 'pending' && order.expiresAt ? new Date(order.expiresAt).getTime() : null);
  }

  private async finish(order: Order): Promise<void> {
    this.setOrder(order);
    this.attempt++;
    this.alerts.success('¡Pago completado! Tus entradas están confirmadas.');
    await this.router.navigate(['/mis-compras'], { queryParams: { pedido: order.id }, replaceUrl: true });
  }
}
