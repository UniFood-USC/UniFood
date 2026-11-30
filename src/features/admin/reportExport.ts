import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';
import type { AdminOrderReport } from '../../domain/adminReport';
import type { Order } from '../../types/domain';

type Restaurant = { id: string; nombre: string };
const statuses: Record<Order['status'], string> = {
  received: 'Recibido', preparing: 'Preparando', ready: 'Listo', collected: 'Recogido',
  on_the_way: 'En camino', delivered: 'Entregado', cancelled: 'Cancelado',
};
const money = (amount: number) => `$${amount.toLocaleString('es-CO')}`;
const date = (value: string) => new Date(value).toLocaleString('es-CO', { timeZone: 'America/Bogota' });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

function rowsFor(orders: Order[], section: string) {
  return orders.map(order => ({
    Grupo: section,
    Pedido: order.id,
    Restaurante: order.restaurantName ?? order.restaurantId,
    Estado: statuses[order.status],
    'Fecha de creación (Colombia)': date(order.createdAt),
    'Total después de descuentos': order.total,
    Reembolso: order.refund?.amount ?? 0,
  }));
}

export async function exportAdminReport(report: AdminOrderReport, restaurants: Restaurant[], format: 'pdf' | 'xlsx') {
  const restaurantName = new Map(restaurants.map(restaurant => [restaurant.id, restaurant.nombre]));
  const named = (orders: Order[]) => orders.map(order => ({
    ...order,
    restaurantName: order.restaurantName ?? restaurantName.get(order.restaurantId) ?? order.restaurantId,
  }));
  const sales = named(report.sales);
  const cancellations = named(report.cancellations);
  const all = named(report.orders);
  if (format === 'xlsx') {
    const summary = [
      { Indicador: 'Pedidos', Valor: report.orders.length },
      { Indicador: 'Ventas después de descuentos', Valor: report.salesAfterDiscounts },
      { Indicador: 'Reembolsos', Valor: report.refunds },
      ...Object.entries(report.countsByStatus).map(([status, count]) => ({ Indicador: `Pedidos ${statuses[status as Order['status']]}`, Valor: count })),
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summary), 'Resumen');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
      ...rowsFor(sales, 'Venta'), ...rowsFor(cancellations, 'Cancelación'),
      ...rowsFor(all.filter(order => order.status !== 'cancelled' && !sales.some(sale => sale.id === order.id)), 'Otro pedido'),
    ]), 'Pedidos');
    const content = XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });
    const uri = `${FileSystem.cacheDirectory}reporte-general.xlsx`;
    await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.Base64 });
    await Sharing.shareAsync(uri, { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dialogTitle: 'Reporte general Excel' });
    return;
  }

  const table = (title: string, orders: Order[]) => `<h2>${title} (${orders.length})</h2><table><thead><tr><th>Pedido</th><th>Restaurante</th><th>Estado</th><th>Creación</th><th>Total</th><th>Reembolso</th></tr></thead><tbody>${orders.map(order => `<tr><td>${escapeHtml(order.id)}</td><td>${escapeHtml(order.restaurantName ?? order.restaurantId)}</td><td>${statuses[order.status]}</td><td>${escapeHtml(date(order.createdAt))}</td><td>${money(order.total)}</td><td>${money(order.refund?.amount ?? 0)}</td></tr>`).join('')}</tbody></table>`;
  const other = all.filter(order => order.status !== 'cancelled' && !sales.some(sale => sale.id === order.id));
  const html = `<html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;color:#202b2a;padding:24px}h1{font-size:22px}h2{font-size:16px;margin-top:24px}table{width:100%;border-collapse:collapse;font-size:10px}th,td{text-align:left;padding:6px;border-bottom:1px solid #d5ddda}th{background:#edf2ef}.summary{display:flex;gap:24px;border-block:1px solid #d5ddda;padding:12px 0}.summary strong{display:block;margin-top:5px}</style></head><body><h1>Reporte general de pedidos</h1><p>Generado: ${escapeHtml(date(new Date().toISOString()))}</p><div class="summary"><div>Pedidos<strong>${report.orders.length}</strong></div><div>Ventas después de descuentos<strong>${money(report.salesAfterDiscounts)}</strong></div><div>Reembolsos<strong>${money(report.refunds)}</strong></div></div><p>${Object.entries(report.countsByStatus).map(([key, count]) => `${statuses[key as Order['status']]}: ${count}`).join(' · ')}</p>${table('Ventas', sales)}${table('Cancelaciones', cancellations)}${table('Otros pedidos', other)}</body></html>`;
  const file = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle: 'Reporte general PDF' });
}