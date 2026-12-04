import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../auth/auth.store';
import { Cart, CartItem, EMPTY_CART } from '../models/cart.model';
import { AlertService } from '../services/alert.service';
import { CartService } from '../services/cart.service';
import { Order } from '../models/order.model';
import { OrderService } from '../services/order.service';

/** Intento de añadir pendiente: si falla y se reintenta lo mismo, se reutiliza su Idempotency-Key. */
// Espera tras el último clic en +/− antes de guardar la cantidad.
const QUANTITY_DEBOUNCE_MS = 350;

interface PendingQuantity {
  quantity: number;
  timer: ReturnType<typeof setTimeout>;
  inFlight: boolean;
}

interface PendingAdd {
  departureId: number;
  quantity: number;
  key: string;
}

/**
 * Carrito del usuario autenticado, compartido por el icono del header, el detalle y la página del carrito.
 * Se carga al iniciar sesión y se vacía al cerrarla. El servidor recalcula siempre los totales y la
 * disponibilidad; el store solo refleja su respuesta.
 */
@Injectable({ providedIn: 'root' })
export class CartStore {
  private readonly service = inject(CartService);
  private readonly auth = inject(AuthStore);
  private readonly alerts = inject(AlertService);
  private readonly orders = inject(OrderService);
  /** Clave del intento de checkout en curso: si falla y se reintenta, no se crea un segundo pedido. */
  private checkoutKey: string | null = null;
  private readonly userId = computed(() => this.auth.user()?.id ?? null);
  private revision = 0;
  private pendingAdd: PendingAdd | null = null;
  private readonly pendingQuantities = new Map<number, PendingQuantity>();

  readonly cart = signal<Cart>(EMPTY_CART);
  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly adding = signal(false);
  readonly error = signal<string | null>(null);
  /** Líneas que se están eliminando. */
  readonly busyItems = signal<ReadonlySet<number>>(new Set());
  readonly clearing = signal(false);
  readonly checkingOut = signal(false);

  readonly totalItems = computed(() => this.cart().totalItems);
  readonly isEmpty = computed(() => this.cart().items.length === 0);

  constructor() {
    // Solo depende del id: revalidar la sesión al recuperar el foco no recarga el carrito.
    effect(() => {
      const userId = this.userId();
      untracked(() => void this.reset(userId));
    });
  }

  /** Plazas de una departure que ya hay en el carrito. */
  quantityOf(departureId: number): number {
    return this.cart().items.find((item) => item.departure.id === departureId)?.quantity ?? 0;
  }

  isBusy(itemId: number): boolean {
    return this.busyItems().has(itemId);
  }

  async load(): Promise<void> {
    if (!this.userId()) return;
    const revision = this.revision;
    this.loading.set(true);
    this.error.set(null);
    try {
      const cart = await this.service.get();
      if (revision === this.revision) this.cart.set(cart);
    } catch (error) {
      if (revision === this.revision) this.error.set(error instanceof Error ? error.message : 'No se pudo cargar el carrito.');
    } finally {
      if (revision === this.revision) {
        this.loading.set(false);
        this.loaded.set(true);
      }
    }
  }

  /** Añade plazas de una departure. Devuelve true si se añadieron. */
  async add(departureId: number, quantity: number): Promise<boolean> {
    if (!this.userId() || this.adding()) return false;
    const pending = this.pendingAdd;
    const key = pending && pending.departureId === departureId && pending.quantity === quantity ? pending.key : crypto.randomUUID();
    this.pendingAdd = { departureId, quantity, key };
    this.adding.set(true);
    try {
      this.apply(await this.service.add(departureId, quantity, key));
      this.pendingAdd = null;
      this.alerts.success(quantity === 1 ? 'Plaza añadida al carrito' : `${quantity} plazas añadidas al carrito`);
      return true;
    } catch {
      // El interceptor de errores ya muestra el motivo. Se conserva la clave: si la petición llegó a aplicarse
      // y solo se perdió la respuesta, reintentar no sumará dos veces.
      return false;
    } finally {
      this.adding.set(false);
    }
  }

  /**
   * Cambia la cantidad de una línea. La pantalla y el total se actualizan al momento; al servidor solo se envía
   * el valor final cuando el usuario deja de pulsar (+/− seguidos), con un único PATCH. Como el PATCH fija la
   * cantidad (no suma), agrupar los clics es seguro. Si el servidor lo rechaza, se recarga el carrito real.
   */
  step(itemId: number, delta: 1 | -1): void {
    const item = this.cart().items.find((line) => line.id === itemId);
    if (!item || this.isBusy(itemId)) return;
    const quantity = Math.min(Math.max(item.quantity + delta, 1), Math.max(item.departure.maxQuantity, 1));
    if (quantity !== item.quantity) this.update(item, quantity);
  }

  update(item: CartItem, quantity: number): void {
    if (this.isBusy(item.id)) return;
    this.cart.update((cart) => recalculate(cart, item.id, quantity));
    const pending = this.pendingQuantities.get(item.id);
    clearTimeout(pending?.timer);
    this.pendingQuantities.set(item.id, {
      quantity,
      inFlight: pending?.inFlight ?? false,
      timer: setTimeout(() => void this.syncQuantity(item.id), QUANTITY_DEBOUNCE_MS),
    });
  }

  private async syncQuantity(itemId: number): Promise<void> {
    const pending = this.pendingQuantities.get(itemId);
    // Si ya hay un PATCH en camino, se enviará el último valor cuando termine.
    if (!pending || pending.inFlight) return;
    const { quantity } = pending;
    const revision = this.revision;
    pending.inFlight = true;
    try {
      const cart = await this.service.update(itemId, quantity);
      if (revision !== this.revision) return;
      const latest = this.pendingQuantities.get(itemId);
      if (latest && latest.quantity !== quantity) {
        // Hubo más clics mientras se guardaba: se envía el valor más reciente.
        latest.inFlight = false;
        void this.syncQuantity(itemId);
        return;
      }
      this.pendingQuantities.delete(itemId);
      this.apply(cart);
    } catch {
      // Sin plazas suficientes o línea que ya no existe: se vuelve al estado real del servidor.
      this.pendingQuantities.delete(itemId);
      if (revision === this.revision) void this.load();
    }
  }

  async remove(item: CartItem): Promise<void> {
    if (this.isBusy(item.id)) return;
    // Un cambio de cantidad pendiente de esta línea ya no tiene sentido.
    clearTimeout(this.pendingQuantities.get(item.id)?.timer);
    this.pendingQuantities.delete(item.id);
    const previous = this.cart();
    this.cart.set(recalculate(previous, item.id, 0));
    if (await this.mutate(item.id, () => this.service.remove(item.id), previous)) {
      this.alerts.success('Eliminado del carrito');
    }
  }

  /**
   * Finaliza la compra: el servidor crea el pedido pendiente, sus líneas, el pago (pendiente, con Stripe) y las
   * reservas que retienen las plazas, y vacía el carrito. El cobro se hace después en la página de pago. La Idempotency-Key se conserva hasta que termina bien: un reintento nunca crea dos pedidos.
   * Devuelve el pedido o null si falló (el interceptor ya muestra el motivo).
   */
  async checkout(): Promise<Order | null> {
    if (this.checkingOut() || this.isEmpty() || this.cart().hasIssues) return null;
    this.checkoutKey ??= crypto.randomUUID();
    this.checkingOut.set(true);
    try {
      const order = await this.orders.checkout(this.checkoutKey);
      this.checkoutKey = null;
      this.apply(EMPTY_CART);
      return order;
    } catch {
      // Puede que las plazas hayan cambiado: se recarga el carrito para mostrar qué revisar.
      void this.load();
      return null;
    } finally {
      this.checkingOut.set(false);
    }
  }

  async clear(): Promise<void> {
    if (this.clearing()) return;
    this.clearing.set(true);
    try {
      this.apply(await this.service.clear());
      this.alerts.success('Carrito vaciado');
    } catch { /* El interceptor ya muestra el error. */ }
    finally {
      this.clearing.set(false);
    }
  }

  private async mutate(itemId: number, request: () => Promise<Cart>, previous: Cart): Promise<boolean> {
    const revision = this.revision;
    this.setBusy(itemId, true);
    try {
      const cart = await request();
      if (revision === this.revision) this.apply(cart);
      return true;
    } catch {
      if (revision === this.revision) this.cart.set(previous);
      return false;
    } finally {
      this.setBusy(itemId, false);
    }
  }

  private apply(cart: Cart): void {
    this.cart.set(cart);
    this.loaded.set(true);
    this.error.set(null);
  }

  private async reset(userId: string | null): Promise<void> {
    this.revision++;
    this.pendingAdd = null;
    this.checkoutKey = null;
    for (const pending of this.pendingQuantities.values()) clearTimeout(pending.timer);
    this.pendingQuantities.clear();
    this.cart.set(EMPTY_CART);
    this.loaded.set(false);
    this.busyItems.set(new Set());
    if (userId) await this.load();
  }

  private setBusy(itemId: number, busy: boolean): void {
    this.busyItems.update((ids) => {
      const next = new Set(ids);
      if (busy) next.add(itemId); else next.delete(itemId);
      return next;
    });
  }
}

/** Recalcula el carrito en local mientras llega la respuesta del servidor (cantidad 0 = eliminar). */
function recalculate(cart: Cart, itemId: number, quantity: number): Cart {
  const items = cart.items
    .map((item) => (item.id === itemId ? { ...item, quantity, subtotal: Math.round(item.unitPrice * quantity * 100) / 100 } : item))
    .filter((item) => item.quantity > 0);
  const valid = items.filter((item) => !item.issue);
  return {
    ...cart,
    items,
    totalItems: items.reduce((total, item) => total + item.quantity, 0),
    total: Math.round(valid.reduce((total, item) => total + item.subtotal, 0) * 100) / 100,
    hasIssues: valid.length !== items.length,
  };
}
