const repo = require('../repos/orders.repo');
const AppError = require('./utils/app-error');
const validateData = require('./utils/validate-data');
const { ordersQuerySchema } = require('../middleware/order-validation');

const page = (result, { page: current, limit }) => ({
  ...result,
  pagination: { page: current, limit, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / limit)) },
});

/** Mis compras: solo los pedidos del usuario de la sesión. */
const listMine = async (user, query) => {
  const filters = validateData(ordersQuerySchema, query);
  const { items, total } = await repo.findMany({ userId: user.id, status: filters.status ?? null, limit: filters.limit, offset: (filters.page - 1) * filters.limit });
  return page({ items, total }, filters);
};

/** Un pedido: su dueño o un ADMIN. A otro usuario se le responde 404 (no se revela que existe). */
const getOne = async (user, id) => {
  const ownerId = await repo.findOwnerId(id);
  if (!ownerId || (ownerId !== user.id && user.role !== 'ADMIN')) throw new AppError('Pedido no encontrado.', 404);
  return repo.findById(id);
};

/** Gestión de pedidos (ADMIN): todos los pedidos, con filtro por estado y la facturación de los pagados. */
const listAll = async (query) => {
  const filters = validateData(ordersQuerySchema, query);
  const result = await repo.findMany({ status: filters.status ?? null, limit: filters.limit, offset: (filters.page - 1) * filters.limit });
  return page(result, filters);
};

module.exports = { listMine, getOne, listAll };
