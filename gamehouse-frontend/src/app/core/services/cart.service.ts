import { Injectable, inject } from '@angular/core';
import { RespuestaApi } from '../models/api.model';
import { Cart } from '../models/cart.model';
import { ApiService } from './api.service';

/**
 * Carrito persistente. Todas las rutas exigen sesión: el interceptor de auth envía las cookies y, si el access
 * token caducó, lo renueva antes de reintentar.
 */
@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly api = inject(ApiService);

  async get(): Promise<Cart> {
    return (await this.api.get<RespuestaApi<Cart>>('cart')).data;
  }

  /**
   * Añade plazas de una departure. `idempotencyKey` identifica este intento: si se reintenta con la misma
   * clave (red caída, doble clic), el servidor devuelve la misma respuesta sin volver a sumar.
   */
  async add(departureId: number, quantity: number, idempotencyKey: string): Promise<Cart> {
    return (await this.api.post<RespuestaApi<Cart>>('cart/items', { departureId, quantity }, {
      headers: { 'Idempotency-Key': idempotencyKey },
    })).data;
  }

  async update(itemId: number, quantity: number): Promise<Cart> {
    return (await this.api.patch<RespuestaApi<Cart>>(`cart/items/${itemId}`, { quantity })).data;
  }

  async remove(itemId: number): Promise<Cart> {
    return (await this.api.delete<RespuestaApi<Cart>>(`cart/items/${itemId}`)).data;
  }

  async clear(): Promise<Cart> {
    return (await this.api.delete<RespuestaApi<Cart>>('cart')).data;
  }
}
