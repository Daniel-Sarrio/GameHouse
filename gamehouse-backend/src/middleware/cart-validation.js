const { z } = require('zod');
const AppError = require('../services/utils/app-error');
const { MAX_QUANTITY } = require('../models/cart.model');

const id = z.coerce.number().int().positive().max(2147483647);
const quantity = z.number().int().min(1).max(MAX_QUANTITY);

// El precio nunca se acepta del cliente: se calcula con el del evento.
const addItemSchema = z.strictObject({ departureId: z.number().int().positive().max(2147483647), quantity });
const updateItemSchema = z.strictObject({ quantity });
const itemParamsSchema = z.strictObject({ itemId: id });

/** Exige una cabecera Idempotency-Key con un UUID (lo genera el cliente una vez por intento de operación). */
const requireIdempotencyKey = (req, res, next) => {
  const key = req.get('Idempotency-Key');
  if (!key) return next(new AppError('Falta la cabecera Idempotency-Key.', 400));
  if (!z.uuid().safeParse(key).success) return next(new AppError('Idempotency-Key debe ser un UUID.', 400));
  req.idempotencyKey = key.toLowerCase();
  return next();
};

module.exports = { addItemSchema, updateItemSchema, itemParamsSchema, requireIdempotencyKey };
