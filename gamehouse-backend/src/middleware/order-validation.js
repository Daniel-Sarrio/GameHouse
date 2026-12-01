const { z } = require('zod');

const ordersQuerySchema = z.strictObject({
  status: z.enum(['pending', 'paid', 'cancelled']).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const orderParamsSchema = z.strictObject({ id: z.coerce.number().int().positive().max(2147483647) });

module.exports = { ordersQuerySchema, orderParamsSchema };
