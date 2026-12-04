import { Component, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OrderPage } from '../../../../core/models/order.model';
import { OrderService } from '../../../../core/services/order.service';
import { OrderCard } from '../../components/order-card/order-card';

/** Mis compras: pedidos del usuario con sus entradas. `?pedido=ID` resalta el que se acaba de comprar. */
@Component({
  selector: 'app-my-orders',
  imports: [RouterLink, OrderCard],
  template: `
    <section class="p-6 sm:p-10">
      <header class="mb-8">
        <p class="text-xs font-bold uppercase tracking-widest text-acento-texto">Tu cuenta</p>
        <h1 class="mt-2 text-3xl font-bold">Mis compras</h1>
        <p class="mt-2 text-sm text-slate-500">Tus pedidos y las entradas de cada experiencia.</p>
      </header>

      @if (pedido()) {
        <p class="mb-6 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
          ¡Compra confirmada! Tus entradas ya están en el pedido #{{ pedido() }}.
        </p>
      }

      @if (error(); as message) {
        <p class="rounded-xl bg-red-50 p-4 text-sm text-red-700" role="alert">{{ message }}
          <button type="button" class="font-semibold underline" (click)="load(page())">Reintentar</button></p>
      } @else if (!result()) {
        <p class="text-sm text-slate-500">Cargando tus compras…</p>
      } @else if (!result()!.items.length) {
        <div class="rounded-2xl border border-dashed border-slate-300 p-8 text-center">
          <p class="m-0 font-semibold">Todavía no has comprado ninguna experiencia.</p>
          <a routerLink="/tienda" class="boton boton-primario mt-4 inline-block">Ir a la tienda</a>
        </div>
      } @else {
        <ul class="m-0 flex max-w-3xl list-none flex-col gap-4 p-0">
          @for (order of result()!.items; track order.id) {
            <li><app-order-card [order]="order" [payable]="true" [highlighted]="order.id === +(pedido() ?? 0)" /></li>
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
})
export class MyOrders {
  /** Query param ?pedido=ID tras el checkout. */
  readonly pedido = input<string>();
  private readonly service = inject(OrderService);
  readonly result = signal<OrderPage | null>(null);
  readonly page = signal(1);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.load(1);
  }

  async load(page: number): Promise<void> {
    this.error.set(null);
    try {
      this.result.set(await this.service.mine(page));
      this.page.set(page);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No se pudieron cargar tus compras.');
    }
  }
}
