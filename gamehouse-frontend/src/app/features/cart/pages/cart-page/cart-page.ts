import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AlertService } from '../../../../core/services/alert.service';
import { LucideArrowLeft, LucideShoppingCart } from '@lucide/angular';
import { NgxSkeletonLoaderComponent } from 'ngx-skeleton-loader';
import { CartStore } from '../../../../core/stores/cart.store';
import { CartItem } from '../../components/cart-item/cart-item';
import { CartSummary } from '../../components/cart-summary/cart-summary';

/** Página del carrito (/carrito, solo con sesión): líneas, cantidades, eliminar, vaciar y resumen. */
@Component({
  selector: 'app-cart-page',
  imports: [RouterLink, NgxSkeletonLoaderComponent, LucideArrowLeft, LucideShoppingCart, CartItem, CartSummary],
  template: `
    <section class="contenedor py-8 sm:py-10">
      <a routerLink="/tienda" class="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-acento-texto no-underline hover:underline">
        <svg lucideArrowLeft [size]="16" aria-hidden="true"></svg> Seguir explorando
      </a>
      <header class="mb-6 flex flex-wrap items-end justify-between gap-3">
        <h1 class="m-0 text-3xl font-bold">Tu carrito</h1>
        @if (!store.isEmpty()) {
          <button type="button" class="boton boton-secundario text-sm" (click)="clear()" [disabled]="store.clearing()">
            {{ store.clearing() ? 'Vaciando…' : 'Vaciar carrito' }}
          </button>
        }
      </header>

      @if (store.error(); as error) {
        <p class="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-700" role="alert">
          {{ error }} <button type="button" class="font-semibold underline" (click)="store.load()">Reintentar</button>
        </p>
      } @else if (!store.loaded()) {
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-label="Cargando carrito">
          <div class="flex flex-col gap-3">
            @for (row of [1, 2]; track row) {
              <ngx-skeleton-loader appearance="line" [theme]="{ height: '8.5rem', borderRadius: '18px', marginBottom: '0' }" />
            }
          </div>
          <ngx-skeleton-loader appearance="line" [theme]="{ height: '16rem', borderRadius: '20px' }" />
        </div>
      } @else if (store.isEmpty()) {
        <div class="vacio">
          <span class="icono"><svg lucideShoppingCart [size]="30" aria-hidden="true"></svg></span>
          <h2 class="m-0 text-xl font-bold">Tu carrito está vacío</h2>
          <p class="m-0 text-slate-500">Elige una experiencia, una fecha y las plazas que quieras.</p>
          <a routerLink="/tienda" class="boton boton-primario mt-2">Explorar experiencias</a>
        </div>
      } @else {
        <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <ul class="m-0 flex list-none flex-col gap-3 p-0" aria-label="Experiencias en el carrito">
            @for (item of store.cart().items; track item.id) {
              <li>
                <app-cart-item [item]="item" [busy]="store.isBusy(item.id)"
                  (step)="store.step(item.id, $event)" (remove)="store.remove(item)" />
              </li>
            }
          </ul>
          <app-cart-summary class="lg:sticky lg:top-24" [cart]="store.cart()" [busy]="store.checkingOut()" (checkout)="checkout()" />
        </div>
      }
    </section>
  `,
  styles: [`
    .vacio {
      display: flex; flex-direction: column; align-items: center; gap: .5rem; padding: 3.5rem 1.5rem; text-align: center;
      border: 1px dashed var(--borde-fuerte); border-radius: 24px;
    }
    .icono { display: grid; place-items: center; width: 4rem; height: 4rem; margin-bottom: .5rem; border-radius: 999px; background: var(--acento-suave); color: var(--acento-texto); }
  `],
})
export class CartPage {
  readonly store = inject(CartStore);
  private readonly router = inject(Router);
  private readonly alerts = inject(AlertService);

  constructor() {
    // Al entrar se recarga: la disponibilidad y los precios pueden haber cambiado desde la última visita.
    void this.store.load();
  }

  async checkout(): Promise<void> {
    const order = await this.store.checkout();
    if (!order) return;
    this.alerts.success('¡Compra confirmada!');
    await this.router.navigate(['/mis-compras'], { queryParams: { pedido: order.id } });
  }

  clear(): void {
    if (window.confirm('¿Vaciar el carrito? Se quitarán todas las experiencias.')) void this.store.clear();
  }
}
