import { Routes } from '@angular/router';
import { authGuard } from '../../auth/auth.guard';

// Rutas públicas: home, listado (filtros/búsqueda/página en la URL) y detalle por slug.
export const SHOP_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'GameHouse · Experiencias gaming',
    loadComponent: () => import('./pages/home/home.page').then((m) => m.HomePage),
  },
  {
    path: 'tienda',
    title: 'Tienda · GameHouse',
    loadComponent: () => import('./pages/shop/shop.page').then((m) => m.ShopPage),
  },
  {
    path: 'tienda/:slug',
    title: 'Experiencia · GameHouse',
    loadComponent: () =>
      import('./pages/experience-detail/shop-experience-detail.page').then((m) => m.ShopExperienceDetailPage),
  },
  {
    // Carrito persistente: solo con sesión (el backend también lo exige con el middleware auth).
    path: 'carrito',
    title: 'Tu carrito · GameHouse',
    canActivate: [authGuard],
    loadComponent: () => import('../cart/pages/cart-page/cart-page').then((m) => m.CartPage),
  },
  {
    // Pago con Stripe de un pedido pendiente (tras el checkout o desde Mis compras). Solo con sesión.
    path: 'pago/:orderId',
    title: 'Pago · GameHouse',
    canActivate: [authGuard],
    loadComponent: () => import('../payments/pages/payment-page/payment-page').then((m) => m.PaymentPage),
  },
];
