import { Injectable, Injector, inject } from '@angular/core';
import Swal from 'sweetalert2/dist/sweetalert2.esm.all.js';
import { ThemeStore } from '../stores/theme.store';

@Injectable({ providedIn: 'root' })
export class AlertService {
  // El tema se resuelve al mostrar la alerta: así los servicios de API no dependen del DOM.
  private readonly injector = inject(Injector);

  /** Aviso breve de éxito que no interrumpe (toast en la esquina). */
  success(message: string): void {
    void Swal.fire({
      toast: true,
      position: 'bottom-end',
      icon: 'success',
      title: message,
      showConfirmButton: false,
      timer: 2500,
      timerProgressBar: true,
      theme: this.injector.get(ThemeStore).theme(),
    });
  }

  error(message: string): void {
    void Swal.fire({
      icon: 'error',
      title: 'No se pudo completar la operación',
      text: message,
      confirmButtonText: 'Entendido',
      confirmButtonColor: '#3448dc',
      theme: this.injector.get(ThemeStore).theme(),
    });
  }
}
