import { Component, input, output } from '@angular/core';
import { LucideLock } from '@lucide/angular';
import { Cart } from '../../../../core/models/cart.model';
import { priceText } from '../../../../core/utils/shop.utils';

/**
 * Resumen del carrito. El total viene recalculado del servidor con el precio vigente de cada fecha.
 * "Finalizar compra" lanza el checkout: reserva las plazas y lleva a la página de pago con Stripe.
 */
@Component({
  selector: 'app-cart-summary',
  imports: [LucideLock],
  template: `
    <aside class="resumen" aria-labelledby="resumen-titulo">
      <h2 id="resumen-titulo" class="m-0 text-lg font-bold">Resumen</h2>
      <dl class="m-0 flex flex-col gap-2 text-sm">
        <div class="flex justify-between"><dt class="text-slate-600">Plazas</dt><dd class="m-0">{{ cart().totalItems }}</dd></div>
        <div class="flex justify-between"><dt class="text-slate-600">Experiencias</dt><dd class="m-0">{{ cart().items.length }}</dd></div>
        <div class="flex items-baseline justify-between border-t border-slate-200 pt-3">
          <dt class="font-semibold">Total</dt>
          <dd class="m-0 text-2xl font-bold" aria-live="polite">{{ price(cart().total) }}</dd>
        </div>
      </dl>
      @if (cart().hasIssues) {
        <p class="aviso" role="status">Hay fechas que necesitan tu atención. No cuentan en el total.</p>
      }
      <button type="button" class="boton boton-primario w-full" [disabled]="busy() || cart().hasIssues || !cart().items.length"
        (click)="checkout.emit()">
        <svg lucideLock [size]="16" aria-hidden="true"></svg> {{ busy() ? 'Procesando…' : 'Finalizar compra' }}
      </button>
      <p class="m-0 text-center text-xs text-slate-500">Reservamos tus plazas 15 minutos mientras pagas con tarjeta (Stripe). Recibirás tus entradas en «Mis compras».</p>
    </aside>
  `,
  styles: [`
    .resumen { display: flex; flex-direction: column; gap: 1rem; padding: 1.5rem; border: 1px solid var(--borde); border-radius: 20px; background: var(--superficie); box-shadow: 0 6px 24px rgb(15 23 42 / .06); }
    .aviso { margin: 0; padding: .6rem .8rem; border-radius: 10px; background: var(--aviso-suave); color: var(--aviso-texto); font-size: .8rem; }
    .boton { display: inline-flex; align-items: center; justify-content: center; gap: .5rem; }
  `],
})
export class CartSummary {
  readonly cart = input.required<Cart>();
  readonly busy = input(false);
  readonly checkout = output<void>();
  readonly price = priceText;
}
