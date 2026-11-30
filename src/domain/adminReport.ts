import type { Order, OrderStatus } from '../types/domain';

export type AdminReportFilter = {
  dateFrom?: string;
  dateTo?: string;
  restaurantIds?: string[];
  status?: OrderStatus;
};

export type AdminOrderReport = {
  orders: Order[];
  sales: Order[];
  cancellations: Order[];
  countsByStatus: Record<OrderStatus, number>;
  salesAfterDiscounts: number;
  refunds: number;
};

export const ORDER_STATUSES: readonly OrderStatus[] = [
  'received', 'preparing', 'ready', 'collected', 'on_the_way', 'delivered', 'cancelled',
];

function colombiaBoundary(date: string, nextDay = false): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Usa fechas con formato AAAA-MM-DD.');
  const [year, month, day] = date.split('-').map(Number);
  const utc = Date.UTC(year, month - 1, day + (nextDay ? 1 : 0), 5);
  const check = new Date(utc - (nextDay ? 1 : 0) * 86_400_000);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error('La fecha indicada no es válida.');
  }
  return utc;
}

export function filterAdminReportOrders(orders: readonly Order[], filter: AdminReportFilter): Order[] {
  const from = filter.dateFrom ? colombiaBoundary(filter.dateFrom) : Number.NEGATIVE_INFINITY;
  const until = filter.dateTo ? colombiaBoundary(filter.dateTo, true) : Number.POSITIVE_INFINITY;
  if (from > until) throw new Error('La fecha inicial debe ser anterior a la fecha final.');
  const restaurants = new Set(filter.restaurantIds ?? []);
  return orders.filter(order => {
    const created = Date.parse(order.createdAt);
    return created >= from && created < until
      && (!restaurants.size || restaurants.has(order.restaurantId))
      && (!filter.status || order.status === filter.status);
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function buildAdminOrderReport(orders: readonly Order[]): AdminOrderReport {
  const countsByStatus = Object.fromEntries(ORDER_STATUSES.map(status => [status, 0])) as Record<OrderStatus, number>;
  for (const order of orders) countsByStatus[order.status]++;
  const sales = orders.filter(order => (order.paid || order.total === 0)
    && (order.status === 'collected' || order.status === 'delivered'));
  const cancellations = orders.filter(order => order.status === 'cancelled');
  return {
    orders: [...orders],
    sales,
    cancellations,
    countsByStatus,
    salesAfterDiscounts: sales.reduce((sum, order) => sum + order.total, 0),
    refunds: orders.reduce((sum, order) => sum + (order.refund?.amount ?? 0), 0),
  };
}