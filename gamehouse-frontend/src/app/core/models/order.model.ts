// Pedidos creados por el checkout: orders, order_items, payments y bookings.

export type OrderStatus = 'pending' | 'paid' | 'cancelled';
export type PaymentStatus = 'pending' | 'completed' | 'failed' | 'refunded';
export type BookingStatus = 'confirmed' | 'cancelled';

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
  /** 'simulated' hasta que se integre la pasarela de pago real. */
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

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = { pending: 'Pendiente', paid: 'Pagado', cancelled: 'Cancelado' };
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pendiente', completed: 'Completado', failed: 'Fallido', refunded: 'Reembolsado',
};
