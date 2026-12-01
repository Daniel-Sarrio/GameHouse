import { Component, inject, signal } from '@angular/core';
import { ORDER_STATUS_LABELS, OrderPage, OrderStatus } from '../../../../core/models/order.model';
import { OrderService } from '../../../../core/services/order.service';
import { priceText } from '../../../../core/utils/shop.utils';
import { OrderCard } from '../../components/order-card/order-card';

/** Gestión de pedidos (ADMIN): todos los pedidos con su cliente, pago y reservas, filtro por estado y facturación. */
@Component({
  selector: 'app-sales-admin',
  imports: [OrderCard],
  template: `
    <section class="p-6 sm:p-10">
      <header class="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p class="text-xs font-bold uppercase tracking-widest text-acento-texto">Administración</p>
          <h1 class="mt-2 text-3xl font-bold">Gestión de pedidos</h1>
          <p class="mt-2 text-sm text-slate-500">Pedidos, pagos y reservas de todos los usuarios.</p>
        </div>
        <label class="flex items-center gap-2 text-sm text-slate-600">Estado
          <select class="rounded-lg border border-slate-300 bg-superficie px-3 py-2" [value]="status() ?? ''"
            (change)="filter($any($event.target).value)">
            <option value="">Todos</option>
            @for (option of statuses; track option) { <option [value]="option">{{ labels[option] }}</option> }
          </select>
        </label>
      </header>

      @if (result(); as data) {
        <dl class="mb-6 grid max-w-xl grid-cols-2 gap-3">
          <div class="cifra"><dt>Pedidos</dt><dd>{{ data.total }}</dd></div>
          <div class="cifra"><dt>Facturado (pagados)</dt><dd>{{ price(data.revenue) }}</dd></div>
        </dl>
      }

      @if (error(); as message) {
        <p class="rounded-xl bg-red-50 p-4 text-sm text-red-700" role="alert">{{ message }}</p>
      } @else if (!result()) {
        <p class="text-sm text-slate-500">Cargando pedidos…</p>
      } @else if (!result()!.items.length) {
        <p class="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No hay pedidos.</p>
      } @else {
        <ul class="m-0 flex max-w-4xl list-none flex-col gap-4 p-0">
          @for (order of result()!.items; track order.id) {
            <li><app-order-card [order]="order" [showCustomer]="true" /></li>
          }
        </ul>
        @if (result()!.pagination.totalPages > 1) {
          <div class="mt-6 flex items-center gap-3 text-sm">
            <button type="button" class="boton boton-secundario" [disabled]="page() <= 1" (click)="load(page() - 1)">Anterior</button>
            <span>Página {{ page() }} de {{ result()!.pagination.totalPages }}</span>
            <button type="button" class="boton boton-secundario" [disabled]="page() >= result()!.pagination.totalPages" (click)="load(page() + 1)">Siguiente</button>
          </div>
        }
      }
    </section>
  `,
  styles: [`
    .cifra { padding: 1rem; border: 1px solid var(--borde); border-radius: 14px; background: var(--superficie); }
    .cifra dt { font-size: .75rem; color: var(--suave); }
    .cifra dd { margin: .2rem 0 0; font-size: 1.5rem; font-weight: 800; }
  `],
})
export class SalesAdmin {
  private readonly service = inject(OrderService);
  readonly statuses: OrderStatus[] = ['paid', 'pending', 'cancelled'];
  readonly labels = ORDER_STATUS_LABELS;
  readonly price = priceText;
  readonly result = signal<OrderPage | null>(null);
  readonly page = signal(1);
  readonly status = signal<OrderStatus | null>(null);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.load(1);
  }

  filter(value: string): void {
    this.status.set((value || null) as OrderStatus | null);
    void this.load(1);
  }

  async load(page: number): Promise<void> {
    this.error.set(null);
    try {
      this.result.set(await this.service.sales(page, this.status()));
      this.page.set(page);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No se pudieron cargar los pedidos.');
    }
  }
}
