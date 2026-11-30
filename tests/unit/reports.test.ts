import { describe, expect, it } from '@jest/globals';
import { generarReporte, rangoColombia, ReporteError } from '../../src/domain/reports';
import type { Order } from '../../src/types/domain';

// RF-19, RF-20, RF-23 · Reporte por fechas de creación en hora de Colombia (UTC-5, sin horario de verano).
const pedido = (id: string, o: Partial<Order>): Order => ({
  id, studentId: 's1', restaurantId: 'rest-1', mode: 'pickup', status: 'collected', paymentMethod: 'nequi',
  total: 10000, paid: true, version: 1, createdAt: '2026-11-10T15:00:00.000Z', updatedAt: '2026-11-10T15:00:00.000Z', ...o,
});

describe('rangoColombia', () => {
  it('incluye completos el primer y el último día en hora de Colombia', () => {
    expect(rangoColombia('2026-11-10', '2026-11-12')).toEqual({ inicio: '2026-11-10T05:00:00.000Z', fin: '2026-11-13T05:00:00.000Z' });
    expect(rangoColombia('2026-11-10', '2026-11-10')).toEqual({ inicio: '2026-11-10T05:00:00.000Z', fin: '2026-11-11T05:00:00.000Z' });
  });
  it('rechaza un período invertido o una fecha inválida', () => {
    expect(() => rangoColombia('2026-11-12', '2026-11-10')).toThrow(new ReporteError('La fecha inicial no puede ser posterior a la final.'));
    for (const mala of ['2026-13-01', '10/11/2026', '', '2026-02-30']) expect(() => rangoColombia(mala, '2026-11-10')).toThrow(ReporteError);
  });
});

describe('generarReporte', () => {
  const pedidos = [
    pedido('A', { total: 20000 }),                                                        // venta pagada recogida
    pedido('B', { status: 'delivered', mode: 'delivery', total: 15000 }),                // venta pagada entregada
    pedido('C', { status: 'cancelled', total: 8000, refund: { amount: 8000, at: '2026-11-10T16:00:00.000Z' } }),
    pedido('D', { status: 'preparing', total: 5000 }),                                    // en curso: no es venta
    pedido('E', { status: 'collected', paymentMethod: 'cash', paid: false, total: 7000 }), // sin pago: no es venta
    pedido('F', { createdAt: '2026-11-10T04:59:59.000Z' }),                               // 9 nov 23:59 en Colombia: fuera
    pedido('G', { createdAt: '2026-11-11T04:59:59.000Z', total: 1000 }),                   // 10 nov 23:59 en Colombia: dentro
    pedido('H', { restaurantId: 'rest-2', total: 99000 }),
  ];

  it('cuenta por estado, suma ventas después de descuentos y reembolsos, y lista el detalle', () => {
    const r = generarReporte(pedidos, { desde: '2026-11-10', hasta: '2026-11-10', restaurantIds: ['rest-1'] });
    expect(r.cantidad).toBe(6);
    expect(r.porEstado).toEqual({ collected: 3, delivered: 1, cancelled: 1, preparing: 1 });
    expect(r.ventasCOP).toBe(20000 + 15000 + 1000);
    expect(r.cantidadVentas).toBe(3);
    expect(r.reembolsosCOP).toBe(8000);
    expect(r.cantidadReembolsos).toBe(1);
    expect(r.pedidos.map(p => p.id)).toEqual(['G', 'A', 'B', 'C', 'D', 'E']);
  });

  it('combina restaurantes y estado; sin restaurantes indicados incluye todos', () => {
    expect(generarReporte(pedidos, { desde: '2026-11-10', hasta: '2026-11-10', estado: 'collected' }).pedidos.map(p => p.id)).toEqual(['G', 'A', 'E', 'H']);
    expect(generarReporte(pedidos, { desde: '2026-11-10', hasta: '2026-11-10', restaurantIds: ['rest-2'] }).ventasCOP).toBe(99000);
  });

  it('un período sin actividad da un reporte vacío', () => {
    const r = generarReporte(pedidos, { desde: '2026-12-01', hasta: '2026-12-31' });
    expect(r).toMatchObject({ cantidad: 0, porEstado: {}, ventasCOP: 0, reembolsosCOP: 0, pedidos: [] });
  });
});
