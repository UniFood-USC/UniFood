import type { Order, OrderStatus } from '../types/domain';

// RF-19, RF-20, RF-23 · Reporte de pedidos por fecha de creación en hora de Colombia (UTC-5, sin horario
// de verano). Lógica pura: el servicio de pedidos ya entrega a cada rol solo lo que puede ver.
// Ventas: pedidos recogidos o entregados, pagados o de importe cero, por su total (ya con descuentos).
export class ReporteError extends Error {
  constructor(message: string) { super(message); this.name = 'ReporteError'; }
}

const COLOMBIA_OFFSET_HORAS = 5;
const COLOMBIA_MS = COLOMBIA_OFFSET_HORAS * 3_600_000;
const dos = (n: number) => String(n).padStart(2, '0');

/** La misma hora vista en Colombia, como fecha UTC (para leerla con getUTC*). */
export const enColombia = (iso: string) => new Date(Date.parse(iso) - COLOMBIA_MS);
/** «10/11/2026 10:00» en hora de Colombia, sin depender de las zonas horarias del teléfono. */
export function fechaHoraColombia(iso: string) {
  const d = enColombia(iso);
  return `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())}`;
}
const DIA_MS = 86_400_000;

function inicioDelDia(fecha: string): number {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!partes) throw new ReporteError('Usa fechas con el formato AAAA-MM-DD.');
  const [anio, mes, dia] = partes.slice(1).map(Number);
  const utc = Date.UTC(anio, mes - 1, dia, COLOMBIA_OFFSET_HORAS);
  const comprobada = new Date(utc - COLOMBIA_OFFSET_HORAS * 3_600_000);
  if (comprobada.getUTCFullYear() !== anio || comprobada.getUTCMonth() !== mes - 1 || comprobada.getUTCDate() !== dia) {
    throw new ReporteError('Esa fecha no existe en el calendario.');
  }
  return utc;
}

/** Del inicio del primer día al inicio del día siguiente al último (fin exclusivo), en UTC. */
export function rangoColombia(desde: string, hasta: string) {
  const inicio = inicioDelDia(desde);
  const finDia = inicioDelDia(hasta);
  if (inicio > finDia) throw new ReporteError('La fecha inicial no puede ser posterior a la final.');
  return { inicio: new Date(inicio).toISOString(), fin: new Date(finDia + DIA_MS).toISOString() };
}

export type FiltroReporte = { desde: string; hasta: string; restaurantIds?: string[]; estado?: OrderStatus };

export interface Reporte {
  pedidos: Order[];
  cantidad: number;
  porEstado: Partial<Record<OrderStatus, number>>;
  ventasCOP: number;
  cantidadVentas: number;
  reembolsosCOP: number;
  cantidadReembolsos: number;
}

export const esVenta = (pedido: Order) => (pedido.status === 'collected' || pedido.status === 'delivered') && (pedido.paid || pedido.total === 0);

export function generarReporte(todos: readonly Order[], filtro: FiltroReporte): Reporte {
  const { inicio, fin } = rangoColombia(filtro.desde, filtro.hasta);
  const desde = Date.parse(inicio), hasta = Date.parse(fin);
  const pedidos = todos
    .filter(p => { const t = Date.parse(p.createdAt); return t >= desde && t < hasta; })
    .filter(p => !filtro.restaurantIds?.length || filtro.restaurantIds.includes(p.restaurantId))
    .filter(p => !filtro.estado || p.status === filtro.estado)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const porEstado: Reporte['porEstado'] = {};
  for (const p of pedidos) porEstado[p.status] = (porEstado[p.status] ?? 0) + 1;
  const ventas = pedidos.filter(esVenta);
  const reembolsos = pedidos.filter(p => p.refund);
  return {
    pedidos, cantidad: pedidos.length, porEstado,
    ventasCOP: ventas.reduce((s, p) => s + p.total, 0), cantidadVentas: ventas.length,
    reembolsosCOP: reembolsos.reduce((s, p) => s + (p.refund?.amount ?? 0), 0), cantidadReembolsos: reembolsos.length,
  };
}
