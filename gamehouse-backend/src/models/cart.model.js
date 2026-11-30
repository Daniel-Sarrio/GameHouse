// Carrito tal como lo ve el cliente. Los totales se calculan aquí, siempre con el precio vigente del evento,
// y solo con las líneas que se pueden reservar: el cliente nunca envía precios.

/** Plazas libres de una departure. Sin reservas todavía; el sistema de reservas restará las ocupadas. */
const availableSpots = (capacity) => capacity;

/** Máximo de plazas de una línea: lo que quede libre, con un tope de 20 por pedido. */
const MAX_QUANTITY = 20;
const maxQuantity = (capacity) => Math.min(availableSpots(capacity), MAX_QUANTITY);

const round = (value) => Math.round(value * 100) / 100;

class CartItem {
  constructor(row) {
    const unitPrice = Number(row.price);
    const spots = availableSpots(row.capacity);
    this.id = row.id;
    this.quantity = row.quantity;
    this.unitPrice = unitPrice;
    this.subtotal = round(unitPrice * row.quantity);
    this.experience = {
      id: row.experience_id, name: row.experience_name, slug: row.experience_slug,
      imageUrl: row.event_image || row.experience_image || null,
    };
    this.departure = {
      id: row.event_id,
      startDatetime: row.start_datetime,
      endDatetime: row.end_datetime,
      location: { name: row.location_name, city: row.location_city },
      availableSpots: spots,
      maxQuantity: maxQuantity(row.capacity),
    };
    // unavailable: ya no se puede reservar; insufficient_spots: quedan menos plazas que las del carrito.
    this.issue = !row.bookable ? 'unavailable' : row.quantity > spots ? 'insufficient_spots' : null;
    this.addedAt = row.created_at;
  }
}

class Cart {
  constructor(rows) {
    this.items = rows.map((row) => new CartItem(row));
    const valid = this.items.filter((item) => !item.issue);
    this.totalItems = this.items.reduce((total, item) => total + item.quantity, 0);
    this.total = round(valid.reduce((total, item) => total + item.subtotal, 0));
    this.currency = 'EUR';
    // El checkout solo podrá empezar si todas las líneas son válidas.
    this.hasIssues = valid.length !== this.items.length;
  }
}

module.exports = { Cart, CartItem, maxQuantity, MAX_QUANTITY };
