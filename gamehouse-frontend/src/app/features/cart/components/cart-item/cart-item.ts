import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideMapPin, LucideMinus, LucidePlus, LucideTrash2, LucideTriangleAlert } from '@lucide/angular';
import { CartItem as CartLine } from '../../../../core/models/cart.model';
import { dateText, priceText, timeRangeText } from '../../../../core/utils/shop.utils';
import { CoverImage } from '../../../../shared/components/cover-image/cover-image';

/** Una línea del carrito: experiencia, fecha, plazas (con +/−), precio y eliminar. */
@Component({
  selector: 'app-cart-item',
  imports: [RouterLink, CoverImage, LucideMapPin, LucideMinus, LucidePlus, LucideTrash2, LucideTriangleAlert],
  template: `
    <article class="linea" [class.con-problema]="item().issue" [attr.aria-busy]="busy()">
      <a [routerLink]="['/tienda', item().experience.slug]" [queryParams]="{ fecha: item().departure.id }" class="imagen" tabindex="-1">
        <app-cover-image class="aspect-square h-full w-full" [url]="item().experience.imageUrl" [alt]="'Imagen de ' + item().experience.name" />
      </a>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="flex items-start justify-between gap-3">
          <a [routerLink]="['/tienda', item().experience.slug]" [queryParams]="{ fecha: item().departure.id }"
            class="font-bold text-slate-900 no-underline hover:underline">{{ item().experience.name }}</a>
          <strong class="shrink-0 text-slate-900" [class.tachado]="item().issue === 'unavailable'">{{ price(item().subtotal) }}</strong>
        </div>
        <p class="m-0 text-sm text-slate-600 first-letter:uppercase">{{ date(item().departure.startDatetime) }}
          · {{ time(item().departure.startDatetime, item().departure.endDatetime) }}</p>
        <p class="m-0 flex items-center gap-1 text-xs text-slate-500">
          <svg lucideMapPin [size]="12" aria-hidden="true"></svg>{{ item().departure.location.name }}, {{ item().departure.location.city }}
          <span aria-hidden="true">·</span> {{ price(item().unitPrice) }} / plaza
        </p>

        @if (item().issue; as issue) {
          <p class="aviso" role="alert">
            <svg lucideTriangleAlert [size]="14" aria-hidden="true"></svg>
            @if (issue === 'unavailable') {
              Esta fecha ya no está disponible. Elimínala para continuar.
            } @else {
              Solo quedan {{ item().departure.availableSpots }} plazas. Reduce la cantidad para continuar.
            }
          </p>
        }

        <div class="mt-2 flex items-center justify-between gap-3">
          @if (item().issue !== 'unavailable') {
            <div class="cantidad" role="group" [attr.aria-label]="'Plazas de ' + item().experience.name">
              <button type="button" (click)="step.emit(-1)" [disabled]="busy() || item().quantity <= 1"
                aria-label="Quitar una plaza"><svg lucideMinus [size]="14" aria-hidden="true"></svg></button>
              <output aria-live="polite">{{ item().quantity }}</output>
              <button type="button" (click)="step.emit(1)" [disabled]="busy() || item().quantity >= max()"
                aria-label="Añadir una plaza"><svg lucidePlus [size]="14" aria-hidden="true"></svg></button>
            </div>
          } @else {
            <span class="text-sm text-slate-500">{{ item().quantity }} {{ item().quantity === 1 ? 'plaza' : 'plazas' }}</span>
          }
          <button type="button" class="eliminar" (click)="remove.emit()" [disabled]="busy()">
            <svg lucideTrash2 [size]="14" aria-hidden="true"></svg> Eliminar
          </button>
        </div>
      </div>
    </article>
  `,
  styles: [`
    :host { display: block; }
    .linea { display: flex; gap: 1rem; padding: 1rem; border: 1px solid var(--borde); border-radius: 18px; background: var(--superficie); transition: opacity .15s; }
    .linea[aria-busy='true'] { opacity: .65; }
    .linea.con-problema { border-color: var(--peligro-borde); }
    .imagen { flex-shrink: 0; width: 6.5rem; height: 6.5rem; overflow: hidden; border-radius: 12px; }
    @media (max-width: 480px) { .imagen { width: 4.5rem; height: 4.5rem; } }
    .tachado { text-decoration: line-through; color: var(--suave); }
    .aviso {
      margin: .35rem 0 0; display: flex; align-items: center; gap: .4rem; padding: .45rem .65rem; border-radius: 10px;
      background: var(--peligro-suave); color: var(--peligro-texto); font-size: .8rem;
    }
    .cantidad { display: inline-flex; align-items: center; border: 1.5px solid var(--borde); border-radius: 999px; }
    .cantidad button {
      display: grid; place-items: center; width: 2.1rem; height: 2.1rem; border: 0; border-radius: 999px;
      background: none; color: var(--tinta);
    }
    .cantidad button:hover:not(:disabled) { background: var(--superficie-hover); }
    .cantidad button:disabled { color: var(--texto-tenue); cursor: not-allowed; }
    .cantidad button:focus-visible { outline: 3px solid var(--enfoque); }
    .cantidad output { min-width: 2rem; text-align: center; font-weight: 700; }
    .eliminar {
      display: inline-flex; align-items: center; gap: .3rem; padding: .3rem .5rem; border: 0; border-radius: 8px;
      background: none; color: var(--suave); font-size: .8rem; font-weight: 600; text-decoration: underline;
    }
    .eliminar:hover:not(:disabled) { color: var(--peligro); }
  `],
})
export class CartItem {
  readonly item = input.required<CartLine>();
  readonly busy = input(false);
  /** +1 / −1 plaza. El store calcula la cantidad con su estado actual: varios clics seguidos nunca se pierden. */
  readonly step = output<1 | -1>();
  readonly remove = output<void>();

  readonly max = computed(() => Math.max(1, this.item().departure.maxQuantity));
  readonly date = dateText;
  readonly time = timeRangeText;
  readonly price = priceText;
}
