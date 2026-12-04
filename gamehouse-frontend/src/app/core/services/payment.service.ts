import { Injectable, inject } from '@angular/core';
import { RespuestaApi } from '../models/api.model';
import { Order } from '../models/order.model';
import { PaymentIntentResponse } from '../models/payment.model';
import { ApiService } from './api.service';

/**
 * Pago con Stripe de un pedido pendiente. El servidor decide siempre el estado del pedido: aquí solo se
 * pide el intento de pago y se le pide que compruebe el cobro. Las dos llamadas son idempotentes.
 */
@Injectable({ providedIn: 'root' })
export class PaymentService {
  private readonly api = inject(ApiService);

  /** Crea o reutiliza el único PaymentIntent del pedido. */
  async createIntent(orderId: number): Promise<PaymentIntentResponse> {
    return (await this.api.post<RespuestaApi<PaymentIntentResponse>>(`payments/${orderId}/intent`, {})).data;
  }

  /** El servidor consulta el cobro en Stripe y, si se completó, confirma el pedido. */
  async confirm(orderId: number): Promise<Order> {
    return (await this.api.post<RespuestaApi<Order>>(`payments/${orderId}/confirm`, {})).data;
  }
}
