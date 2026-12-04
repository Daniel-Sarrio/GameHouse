// Pedidos creados por el checkout: orders, order_items, payments y bookings.

export type OrderStatus = 'pending' | 'paid' | 'cancelled';
export type PaymentStatus = 'pending' | 'completed' | 'failed' | 'refunded';
/** 'pending': plazas retenidas mientras se paga; 'confirmed': entrada pagada. */
export type BookingStatus = 'pending' | 'confirmed' | 'cancelled';

export interface OrderItem {
  id: number;
  quantity: number;
  /** Precio por plaza en el momento de la compra. */
  unitPrice: number;
  subtotal: number;
  experience: { name: string; slug: string; imageUrl: string | null };
  departure: { id: number; startDatetime: string; endDatetime: string; location: { name: string; city: string } };
}

export interface Payment {
  id: number;
  amount: number;
  /** 'stripe' (pedidos actuales) o 'simulated' (pedidos anteriores a la pasarela real). */
  provider: string;
  status: PaymentStatus;
  createdAt: string;
}

export interface Booking {
  id: number;
  orderItemId: number;
  /** Código de la entrada, p. ej. GH-7KQ2M9XA. */
  code: string;
  quantity: number;
  amount: number;
  status: BookingStatus;
}

export interface Order {
  id: number;
  amount: number;
  currency: string;
  status: OrderStatus;
  /** Solo si está pendiente de pago: hasta cuándo se retienen sus plazas. */
  expiresAt: string | null;
  createdAt: string;
  user: { email: string; name: string | null };
  items: OrderItem[];
  payment: Payment | null;
  bookings: Booking[];
}

export interface OrderPage {
  items: Order[];
  total: number;
  /** Suma de los pedidos pagados (en la gestión de pedidos). */
  revenue: number;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = { pending: 'Pendiente de pago', paid: 'Pagado', cancelled: 'Cancelado' };
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pendiente', completed: 'Completado', failed: 'Fallido', refunded: 'Reembolsado',
};
