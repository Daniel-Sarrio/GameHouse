import { Component, computed, effect, input, output, signal } from '@angular/core';
import { priceText } from '../../../../core/utils/shop.utils';

export interface PriceSelection {
  minPrice: number | null;
  maxPrice: number | null;
}

/**
 * Barra de precio con dos tiradores (mínimo y máximo). Mientras se arrastra solo cambia el texto; el filtro se
 * aplica al soltar, para no lanzar una búsqueda por cada euro. Un tirador en su extremo significa "sin límite"
 * (null), así el filtro no deja fuera fechas nuevas más caras o más baratas que el rango actual.
 */
@Component({
  selector: 'app-price-range',
  template: `
    <fieldset class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend class="mb-3 p-0 text-sm font-bold text-slate-900">Precio</legend>
      @if (floor() === null || ceil() === null) {
        <p class="m-0 text-sm text-slate-500">No hay fechas a la venta.</p>
      } @else if (floor() === ceil()) {
        <p class="m-0 text-sm text-slate-500">Todas las fechas cuestan {{ price(floor()) }}.</p>
      } @else {
        <p class="m-0 flex justify-between text-sm font-semibold" aria-live="polite">
          <span>{{ price(low()) }}</span><span>{{ price(high()) }}</span>
        </p>
        <div class="barra">
          <div class="pista" aria-hidden="true"></div>
          <div class="relleno" aria-hidden="true" [style.left.%]="percent(low())" [style.right.%]="100 - percent(high())"></div>
          <input type="range" aria-label="Precio mínimo" [min]="floor()" [max]="ceil()" step="1" [value]="low()"
            [attr.aria-valuetext]="price(low())"
            (input)="moveLow($any($event.target))" (change)="apply()" />
          <input type="range" aria-label="Precio máximo" [min]="floor()" [max]="ceil()" step="1" [value]="high()"
            [attr.aria-valuetext]="price(high())"
            (input)="moveHigh($any($event.target))" (change)="apply()" />
        </div>
      }
    </fieldset>
  `,
  styles: [`
    .barra { position: relative; height: 1.5rem; }
    .pista, .relleno { position: absolute; top: 50%; height: 4px; border-radius: 9999px; transform: translateY(-50%); }
    .pista { left: 0; right: 0; background: var(--borde-fuerte); }
    .relleno { background: var(--acento-fuerte); }
    /* Los dos range se superponen: solo los tiradores reciben el ratón, no la pista. */
    input[type='range'] { position: absolute; inset: 0; width: 100%; margin: 0; background: none; pointer-events: none; appearance: none; -webkit-appearance: none; }
    input[type='range']::-webkit-slider-runnable-track { background: none; }
    input[type='range']::-moz-range-track { background: none; }
    input[type='range']::-webkit-slider-thumb { pointer-events: auto; -webkit-appearance: none; width: 1.1rem; height: 1.1rem; border-radius: 9999px; background: var(--superficie); border: 2px solid var(--acento-fuerte); cursor: grab; }
    input[type='range']::-moz-range-thumb { pointer-events: auto; width: 1.1rem; height: 1.1rem; border-radius: 9999px; background: var(--superficie); border: 2px solid var(--acento-fuerte); cursor: grab; }
    input[type='range']:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--acento-fuerte); outline-offset: 2px; }
    input[type='range']:focus-visible::-moz-range-thumb { outline: 2px solid var(--acento-fuerte); outline-offset: 2px; }
  `],
})
export class PriceRange {
  /** Precio más bajo y más alto de la tienda: los extremos de la barra. */
  readonly min = input.required<number | null>();
  readonly max = input.required<number | null>();
  /** Filtro aplicado (null = sin límite por ese lado). */
  readonly minPrice = input<number | null>(null);
  readonly maxPrice = input<number | null>(null);
  readonly priceChange = output<PriceSelection>();

  readonly price = (value: number | null) => priceText(value);
  // Euros enteros: la barra va de euro en euro y cubre siempre los precios con céntimos.
  readonly floor = computed(() => (this.min() === null ? null : Math.floor(this.min()!)));
  readonly ceil = computed(() => (this.max() === null ? null : Math.ceil(this.max()!)));
  readonly low = signal(0);
  readonly high = signal(0);

  constructor() {
    // Los tiradores siguen al filtro aplicado (URL, "Limpiar filtros", quitar la etiqueta…).
    effect(() => {
      const floor = this.floor() ?? 0;
      const ceil = this.ceil() ?? 0;
      const clamp = (value: number) => Math.min(ceil, Math.max(floor, value));
      this.low.set(clamp(this.minPrice() ?? floor));
      this.high.set(clamp(this.maxPrice() ?? ceil));
    });
  }

  percent(value: number): number {
    const floor = this.floor() ?? 0;
    const span = (this.ceil() ?? 0) - floor;
    return span > 0 ? ((value - floor) / span) * 100 : 0;
  }

  // Un tirador nunca pasa al otro: si se intenta, se queda junto a él.
  moveLow(range: HTMLInputElement): void {
    this.low.set(Math.min(range.valueAsNumber, this.high()));
    range.valueAsNumber = this.low();
  }

  moveHigh(range: HTMLInputElement): void {
    this.high.set(Math.max(range.valueAsNumber, this.low()));
    range.valueAsNumber = this.high();
  }

  apply(): void {
    const minPrice = this.low() <= (this.floor() ?? 0) ? null : this.low();
    const maxPrice = this.high() >= (this.ceil() ?? 0) ? null : this.high();
    if (minPrice === this.minPrice() && maxPrice === this.maxPrice()) return;
    this.priceChange.emit({ minPrice, maxPrice });
  }
}
