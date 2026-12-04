import { Injectable, inject } from '@angular/core';
import { RespuestaApi } from '../models/api.model';
import { Order, OrderPage, OrderStatus } from '../models/order.model';
import { ApiService } from './api.service';

/** Checkout, Mis compras y gestión de pedidos. Todas las rutas exigen sesión; /sales, además, rol ADMIN. */
@Injectable({ providedIn: 'root' })
export class OrderService {
  private readonly api = inject(ApiService);

  /**
   * Convierte el carrito en un pedido pendiente de pago (sus plazas quedan retenidas unos minutos).
   * Repetirlo con la misma clave devuelve el mismo pedido. El cobro lo hace PaymentService.
   */
  async checkout(idempotencyKey: string): Promise<Order> {
    return (await this.api.post<RespuestaApi<Order>>('checkout', {}, { headers: { 'Idempotency-Key': idempotencyKey } })).data;
  }

  /** Un pedido del usuario (o cualquiera, si es ADMIN). */
  async one(id: number): Promise<Order> {
    return (await this.api.get<RespuestaApi<Order>>(`orders/${id}`)).data;
  }

  async mine(page = 1): Promise<OrderPage> {
    return (await this.api.get<RespuestaApi<OrderPage>>('orders', { params: { page, limit: 10 } })).data;
  }

  async sales(page = 1, status: OrderStatus | null = null): Promise<OrderPage> {
    return (await this.api.get<RespuestaApi<OrderPage>>('sales', { params: { page, limit: 20, status } })).data;
  }
}
