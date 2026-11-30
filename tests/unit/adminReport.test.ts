import { buildAdminOrderReport, filterAdminReportOrders } from '../../src/domain/adminReport';
import type { Order } from '../../src/types/domain';

const makeOrder = (overrides: Partial<Order> = {}): Order => ({
  id: 'order-1', studentId: 'student-1', restaurantId: 'restaurant-1', mode: 'pickup',
  status: 'collected', paymentMethod: 'nequi', total: 18000, paid: true, version: 1,
  createdAt: '2026-10-12T05:00:00.000Z', updatedAt: '2026-10-12T06:00:00.000Z',
  ...overrides,
});

test('filtra días inicial y final completos en hora de Colombia y combina restaurante y estado', () => {
  const orders = [
    makeOrder({ id: 'inicio', createdAt: '2026-10-12T05:00:00.000Z' }),
    makeOrder({ id: 'final', restaurantId: 'restaurant-2', status: 'cancelled', createdAt: '2026-10-14T04:59:59.999Z' }),
    makeOrder({ id: 'fuera', createdAt: '2026-10-14T05:00:00.000Z' }),
  ];
  expect(filterAdminReportOrders(orders, {
    dateFrom: '2026-10-12', dateTo: '2026-10-13',
    restaurantIds: ['restaurant-1', 'restaurant-2'], status: 'cancelled',
  }).map(order => order.id)).toEqual(['final']);
});

test('resume estados, ventas netas y reembolsos a partir del mismo conjunto', () => {
  const report = buildAdminOrderReport([
    makeOrder(),
    makeOrder({ id: 'cancelled', status: 'cancelled', total: 22000, refund: { amount: 22000, at: '2026-10-12T07:00:00.000Z' } }),
    makeOrder({ id: 'unpaid', status: 'delivered', paid: false, total: 10000 }),
  ]);
  expect(report.countsByStatus).toMatchObject({ collected: 1, delivered: 1, cancelled: 1 });
  expect(report.sales.map(order => order.id)).toEqual(['order-1']);
  expect(report.cancellations.map(order => order.id)).toEqual(['cancelled']);
  expect(report.salesAfterDiscounts).toBe(18000);
  expect(report.refunds).toBe(22000);
});

test('rechaza fechas inválidas y rangos invertidos', () => {
  expect(() => filterAdminReportOrders([], { dateFrom: '2026-02-30' })).toThrow();
  expect(() => filterAdminReportOrders([], { dateFrom: '2026-10-14', dateTo: '2026-10-12' })).toThrow();
});