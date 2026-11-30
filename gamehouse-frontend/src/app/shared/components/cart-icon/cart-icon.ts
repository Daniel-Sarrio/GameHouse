import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { LucideShoppingCart } from '@lucide/angular';
import { CartStore } from '../../../core/stores/cart.store';

/** Icono del carrito en el header con el número total de plazas. Solo se muestra con sesión. */
@Component({
  selector: 'app-cart-icon',
  imports: [RouterLink, RouterLinkActive, LucideShoppingCart],
  template: `
    <a routerLink="/carrito" routerLinkActive="activo" class="carrito" [attr.aria-label]="label()" [title]="label()">
      <svg lucideShoppingCart [size]="20" aria-hidden="true"></svg>
      @if (count()) {
        <span class="contador" aria-hidden="true">{{ count() > 99 ? '99+' : count() }}</span>
      }
    </a>
  `,
  styles: [`
    :host { display: inline-flex; }
    .carrito {
      position: relative; display: grid; place-items: center; width: 2.5rem; height: 2.5rem; border-radius: 12px;
      color: var(--texto-secundario); transition: background .15s, color .15s;
    }
    .carrito:hover, .carrito.activo { background: var(--superficie-hover); color: var(--tinta); }
    .carrito:focus-visible { outline: 3px solid var(--enfoque); outline-offset: 2px; }
    .contador {
      position: absolute; top: -.15rem; right: -.25rem; min-width: 1.2rem; height: 1.2rem; padding: 0 .3rem;
      display: grid; place-items: center; border-radius: 999px; border: 2px solid var(--superficie);
      background: #e11d48; color: #fff; font-size: .68rem; font-weight: 800; line-height: 1;
      animation: aparece .25s ease;
    }
    @keyframes aparece { from { transform: scale(.4); } to { transform: scale(1); } }
  `],
})
export class CartIcon {
  private readonly store = inject(CartStore);
  readonly count = this.store.totalItems;
  readonly label = computed(() => {
    const count = this.count();
    return count ? `Carrito: ${count} ${count === 1 ? 'plaza' : 'plazas'}` : 'Carrito vacío';
  });
}
