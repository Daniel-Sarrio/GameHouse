import { Component, inject } from '@angular/core';
import { AuthStore } from '../../../auth/auth.store';
import { Avatar } from '../avatar/avatar';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { LucideLayers, LucideTags, LucideUsers, LucideMapPin, LucideShield, LucideCalendarDays, LucideMessageSquare, LucideReceipt, LucideShoppingBag } from '@lucide/angular';

@Component({
  selector: 'app-navbar',
  imports: [RouterLink, RouterLinkActive, LucideLayers, LucideTags, LucideUsers, LucideMapPin, LucideShield, LucideCalendarDays, LucideMessageSquare, LucideReceipt, LucideShoppingBag, Avatar],
  templateUrl: './navbar.html',
  styleUrl: './navbar.css',
})
export class Navbar { readonly auth = inject(AuthStore); }
