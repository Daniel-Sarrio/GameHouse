import { Component, input, output } from '@angular/core';
import { Departure } from '../../../../core/models/shop.model';
import { dateText, priceText, timeRangeText } from '../../../../core/utils/shop.utils';

/**
 * Resumen de la reserva: fecha, plazas y total. `book` añade la selección al carrito; el pago y la reserva
 * definitiva llegarán con el checkout.
 */
@Component({
  selector: 'app-booking-panel',
  template: `
    <aside class="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-superficie p-5 shadow-sm" aria-label="Resumen de reserva">
      <div>
        <span class="text-xs text-slate-500">{{ departure() ? 'Precio por plaza' : 'Desde' }}</span>
        <p class="m-0 text-2xl font-bold text-slate-900">{{ price(departure()?.price ?? minPrice()) }}</p>
      </div>

      @if (departure(); as selected) {
        <div class="rounded-xl bg-slate-50 p-3 text-sm">
          <strong class="block first-letter:uppercase">{{ date(selected.startDatetime) }}</strong>
          <span class="text-slate-500">{{ time(selected.startDatetime, selected.endDatetime) }} · {{ selected.location.name }}</span>
        </div>
        <label class="flex items-center justify-between gap-3 text-sm font-semibold">
          Plazas
          <input type="number" min="1" [max]="selected.availableSpots" [value]="spots()" inputmode="numeric"
            class="w-20 rounded-lg border border-slate-200 px-3 py-2 text-right"
            (change)="spotsChange.emit(+$any($event.target).value)" />
        </label>
        <div class="flex items-center justify-between border-t border-slate-100 pt-3">
          <span class="text-sm text-slate-500">Total</span>
          <strong class="text-xl">{{ price(total()) }}</strong>
        </div>
      } @else {
        <p class="m-0 text-sm text-slate-500">Selecciona una fecha para ver el resumen.</p>
      }

      <button type="button" class="boton boton-primario w-full" [disabled]="!departure() || adding()" (click)="book.emit()">
        {{ adding() ? 'Añadiendo…' : (loggedIn() ? 'Añadir al carrito' : 'Inicia sesión para reservar') }}
      </button>
      @if (inCart()) {
        <p class="m-0 text-center text-xs text-emerald-700" role="status">
          Ya tienes {{ inCart() }} {{ inCart() === 1 ? 'plaza' : 'plazas' }} de esta fecha en el carrito.
        </p>
      } @else if (!departure()) {
        <p class="m-0 text-center text-xs text-slate-400">Elige una fecha para añadirla al carrito.</p>
      }
    </aside>
  `,
})
export class BookingPanel {
  readonly departure = input<Departure | null>(null);
  readonly minPrice = input<number | null>(null);
  readonly spots = input(1);
  readonly total = input(0);
  readonly loggedIn = input(false);
  readonly adding = input(false);
  /** Plazas de la fecha elegida que ya están en el carrito. */
  readonly inCart = input(0);
  readonly spotsChange = output<number>();
  readonly book = output<void>();

  readonly date = dateText;
  readonly time = timeRangeText;
  readonly price = priceText;
}
