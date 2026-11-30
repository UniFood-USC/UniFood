import { buildAdminOrderReport, filterAdminReportOrders, ORDER_STATUSES, type AdminReportFilter } from '../../src/domain/adminReport';
import type { OrderStatus } from '../../src/types/domain';
import { response } from '../../src/domain/response';
import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { toOrder } from './orders';

function parseFilter(input: unknown): AdminReportFilter | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some(key => !['dateFrom', 'dateTo', 'restaurantIds', 'status'].includes(key))) return null;
  if (['dateFrom', 'dateTo'].some(key => data[key] !== undefined && (typeof data[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data[key] as string)))) return null;
  if (data.restaurantIds !== undefined && (!Array.isArray(data.restaurantIds)
    || data.restaurantIds.some(id => typeof id !== 'string' || !id.trim() || id.includes('/')))) return null;
  if (data.status !== undefined && !ORDER_STATUSES.includes(data.status as OrderStatus)) return null;
  return {
    ...(typeof data.dateFrom === 'string' ? { dateFrom: data.dateFrom } : {}),
    ...(typeof data.dateTo === 'string' ? { dateTo: data.dateTo } : {}),
    ...(Array.isArray(data.restaurantIds) ? { restaurantIds: [...new Set(data.restaurantIds as string[])] } : {}),
    ...(typeof data.status === 'string' ? { status: data.status as OrderStatus } : {}),
  };
}

export async function readAdminOrderReport(authorization: string | undefined, input: unknown) {
  const identity = await checkedIdentity(authorization, {});
  if (identity.role !== 'admin') return response('NO_AUTORIZADO', 'Solo la administración puede consultar el reporte general.');
  const filter = parseFilter(input);
  if (!filter) return response('VALIDACION', 'Revisa los filtros del reporte.');

  const { db } = adminServices();
  const [ordersSnapshot, restaurantsSnapshot] = await Promise.all([
    db.collection('orders').get(),
    db.collection('restaurantes').get(),
  ]);
  const names = new Map(restaurantsSnapshot.docs.map(doc => [doc.id, String(doc.data().nombre ?? doc.id)]));
  const orders = ordersSnapshot.docs.map(doc => ({
    ...toOrder(doc.id, doc.data()),
    restaurantName: names.get(String(doc.data().restaurantId)) ?? String(doc.data().restaurantId),
  }));
  try {
    const filtered = filterAdminReportOrders(orders, filter);
    return response('OK', 'Reporte general consultado.', { ...buildAdminOrderReport(filtered), filter });
  } catch (error) {
    if (error instanceof Error) return response('VALIDACION', error.message);
    throw error;
  }
}