// Carrito del usuario autenticado (/api/cart). Los totales los calcula siempre el servidor.

export const CART_MAX_QUANTITY = 20;

/** unavailable: la fecha ya no se puede reservar; insufficient_spots: quedan menos plazas que las del carrito. */
export type CartItemIssue = 'unavailable' | 'insufficient_spots' | null;

export interface CartItem {
  id: number;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  experience: { id: number; name: string; slug: string; imageUrl: string | null };
  departure: {
    id: number;
    startDatetime: string;
    endDatetime: string;
    location: { name: string; city: string };
    availableSpots: number;
    /** Máximo de plazas que admite esta línea (plazas libres, con un tope de 20). */
    maxQuantity: number;
  };
  issue: CartItemIssue;
  addedAt: string;
}

export interface Cart {
  items: CartItem[];
  totalItems: number;
  /** Suma de las líneas válidas con el precio vigente. */
  total: number;
  currency: 'EUR';
  /** Alguna línea no se puede reservar tal cual: el checkout no podrá empezar hasta corregirla. */
  hasIssues: boolean;
}

export const EMPTY_CART: Cart = { items: [], totalItems: 0, total: 0, currency: 'EUR', hasIssues: false };
