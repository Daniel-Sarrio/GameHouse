import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideTicket } from '@lucide/angular';
import { ORDER_STATUS_LABELS, Order, PAYMENT_STATUS_LABELS } from '../../../../core/models/order.model';
import { dateText, priceText, timeRangeText } from '../../../../core/utils/shop.utils';

/** Un pedido con sus líneas, su pago y sus reservas (entradas). Se usa en Mis compras y en la gestión de pedidos. */
@Component({
  selector: 'app-order-card',
  imports: [DatePipe, RouterLink, LucideTicket],
  template: `
    <article class="pedido" [class.destacado]="highlighted()">
      <header class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 class="m-0 text-base font-bold">Pedido #{{ order().id }}</h3>
          <p class="m-0 text-xs text-slate-500">{{ order().createdAt | date: 'd MMM y, HH:mm' }}
            @if (showCustomer()) { · {{ order().user.name || 'Sin nombre' }} ({{ order().user.email }}) }</p>
        </div>
        <div class="flex items-center gap-2">
          <span class="estado" [class]="'estado ' + order().status">{{ statusLabel() }}</span>
          <strong class="text-lg">{{ price(order().amount) }}</strong>
        </div>
      </header>

      <ul class="m-0 flex list-none flex-col gap-3 p-0 py-3">
        @for (item of order().items; track item.id) {
          <li class="flex flex-wrap items-start justify-between gap-2 text-sm">
            <div class="min-w-0">
              <a [routerLink]="['/tienda', item.experience.slug]" class="font-semibold text-slate-900">{{ item.experience.name }}</a>
              <p class="m-0 text-xs text-slate-500 first-letter:uppercase">{{ date(item.departure.startDatetime) }}
                · {{ time(item.departure.startDatetime, item.departure.endDatetime) }} · {{ item.departure.location.name }}</p>
              @if (bookingFor(item.id); as booking) {
                <p class="m-0 mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                  <svg lucideTicket [size]="13" aria-hidden="true"></svg> Entrada {{ booking.code }}
                  @if (booking.status === 'cancelled') { (cancelada) }
                  @if (booking.status === 'pending') { (pendiente de pago) }
                </p>
              }
            </div>
            <span class="text-slate-600">{{ item.quantity }} × {{ price(item.unitPrice) }} = <strong>{{ price(item.subtotal) }}</strong></span>
          </li>
        }
      </ul>

      @if (order().payment; as payment) {
        <p class="m-0 border-t border-slate-100 pt-3 text-xs text-slate-500">
          Pago {{ paymentLabel() }} · {{ price(payment.amount) }}
          @if (payment.provider === 'simulated') { · simulado (sin cargo real) }
          @if (payment.provider === 'stripe') { · tarjeta (Stripe) }
        </p>
      }
      @if (payable() && order().status === 'pending') {
        <div class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <span>Tus plazas están reservadas hasta las {{ order().expiresAt | date: 'HH:mm' }}.</span>
          <a [routerLink]="['/pago', order().id]" class="boton boton-primario text-sm">Completar pago</a>
        </div>
      }
    </article>
  `,
  styles: [`
    .pedido { padding: 1.1rem 1.25rem; border: 1px solid var(--borde); border-radius: 16px; background: var(--superficie); }
    .pedido.destacado { border-color: var(--azul); box-shadow: 0 0 0 3px rgb(52 72 220 / .12); }
    .estado { padding: .15rem .55rem; border-radius: 999px; font-size: .72rem; font-weight: 700; }
    .estado.paid { background: var(--exito-suave); color: var(--exito-texto); }
    .estado.pending { background: var(--aviso-suave); color: var(--aviso-texto); }
    .estado.cancelled { background: var(--peligro-suave); color: var(--peligro-texto); }
  `],
})
export class OrderCard {
  readonly order = input.required<Order>();
  /** En la gestión de pedidos se muestra el cliente. */
  readonly showCustomer = input(false);
  readonly highlighted = input(false);
  /** En Mis compras, un pedido pendiente ofrece completar el pago. */
  readonly payable = input(false);

  readonly statusLabel = computed(() => ORDER_STATUS_LABELS[this.order().status]);
  readonly paymentLabel = computed(() => {
    const payment = this.order().payment;
    return payment ? PAYMENT_STATUS_LABELS[payment.status].toLowerCase() : '';
  });
  readonly date = dateText;
  readonly time = timeRangeText;
  readonly price = priceText;

  bookingFor(orderItemId: number) {
    return this.order().bookings.find((booking) => booking.orderItemId === orderItemId) ?? null;
  }
}
