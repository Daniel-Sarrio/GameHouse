import { Injectable, inject } from '@angular/core';
import { RespuestaApi } from '../models/api.model';
import { Order, OrderPage, OrderStatus } from '../models/order.model';
import { ApiService } from './api.service';

/** Checkout, Mis compras y gestión de pedidos. Todas las rutas exigen sesión; /sales, además, rol ADMIN. */
@Injectable({ providedIn: 'root' })
export class OrderService {
  private readonly api = inject(ApiService);

  /** Convierte el carrito en un pedido. Repetirlo con la misma clave devuelve el mismo pedido. */
  async checkout(idempotencyKey: string): Promise<Order> {
    return (await this.api.post<RespuestaApi<Order>>('checkout', {}, { headers: { 'Idempotency-Key': idempotencyKey } })).data;
  }

  async mine(page = 1): Promise<OrderPage> {
    return (await this.api.get<RespuestaApi<OrderPage>>('orders', { params: { page, limit: 10 } })).data;
  }

  async sales(page = 1, status: OrderStatus | null = null): Promise<OrderPage> {
    return (await this.api.get<RespuestaApi<OrderPage>>('sales', { params: { page, limit: 20, status } })).data;
  }
}
