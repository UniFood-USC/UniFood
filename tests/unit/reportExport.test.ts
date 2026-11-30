import { describe, expect, it, jest } from '@jest/globals';
import { datosExportacion, reporteExcelXml, reporteHtml } from '../../src/domain/reportExport';
import { exportarExcel, exportarPdf } from '../../src/features/reports/exportReport';
import { generarReporte } from '../../src/domain/reports';
import type { Order } from '../../src/types/domain';

// RF-20, RF-23 · Exportación del reporte en PDF y Excel con los mismos datos que la pantalla.
const pedido = (id: string, o: Partial<Order>): Order => ({
  id, studentId: 's1', restaurantId: 'rest-1', mode: 'pickup', status: 'collected', paymentMethod: 'nequi',
  total: 20000, paid: true, version: 1, createdAt: '2026-11-10T15:00:00.000Z', updatedAt: '2026-11-10T15:00:00.000Z', ...o,
});
const pedidos = [
  pedido('UC3001', {}),
  pedido('UC3002', { status: 'cancelled', total: 8000, refund: { amount: 8000, at: '2026-11-10T16:00:00.000Z' } }),
  pedido('UC3003', { restaurantId: 'rest-2', total: 15000, mode: 'delivery', status: 'delivered' }),
];
const filtro = { desde: '2026-11-10', hasta: '2026-11-10', estado: undefined };
const datos = () => datosExportacion(generarReporte(pedidos, filtro), filtro, {
  titulo: 'Reporte general', restaurantes: { 'rest-1': 'Burger <Campus>', 'rest-2': 'Pizza & Zona' }, ahora: new Date('2026-11-30T17:30:00.000Z'),
});

describe('datos fijados de una exportación', () => {
  it('conservan filtros, fecha de corte y totales', () => {
    const d = datos();
    expect(d.filtros).toEqual(['Período: 2026-11-10 a 2026-11-10', 'Restaurantes: todos', 'Estado: todos']);
    expect(d.corte).toBe('30/11/2026 12:30');
    expect(d.reporte.ventasCOP).toBe(35000);
    expect(d.archivo).toBe('reporte-2026-11-10_2026-11-10');
  });
});

describe('PDF (HTML)', () => {
  it('tiene filtros, resumen y detalle con los mismos importes, sin HTML inyectado', () => {
    const html = reporteHtml(datos());
    for (const texto of ['Reporte general', 'Período: 2026-11-10 a 2026-11-10', 'Corte: 30/11/2026 12:30', 'Ventas: $35.000 (2 pedidos)',
      'Reembolsos: $8.000 (1 pedido)', 'UC3001', 'UC3003', 'Burger &lt;Campus&gt;', 'Pizza &amp; Zona']) expect(html).toContain(texto);
    expect(html).not.toContain('<Campus>');
  });
});

describe('Excel (hoja XML)', () => {
  it('usa números para importes y fechas reales, y los mismos totales', () => {
    const xml = reporteExcelXml(datos());
    expect(xml.startsWith('<?xml version="1.0"?>')).toBe(true);
    expect(xml).toContain('<?mso-application progid="Excel.Sheet"?>');
    expect(xml).toContain('<Cell><Data ss:Type="Number">35000</Data></Cell>');
    expect(xml).toContain('<Cell ss:StyleID="fecha"><Data ss:Type="DateTime">2026-11-10T10:00:00.000</Data></Cell>');
    expect(xml).toContain('<Data ss:Type="String">UC3002</Data>');
    expect(xml).toContain('Pizza &amp; Zona');
    expect((xml.match(/<Row>/g) ?? []).length).toBeGreaterThanOrEqual(3 + 1);
  });
});

describe('descarga en el teléfono', () => {
  it('el PDF se genera, se guarda en la caché de la app con su nombre y se comparte como PDF', async () => {
    const print = jest.fn(async (_o: { html: string; base64: boolean }) => ({ uri: 'file:///otra/carpeta/x.pdf', numberOfPages: 1, base64: 'JVBERi0x' }));
    const write = jest.fn(async (_nombre: string, _contenido: string, _codificacion?: 'base64') => 'file:///cache/reporte-2026-11-10_2026-11-10.pdf');
    const share = jest.fn(async (_uri: string, _o: object) => {});
    await exportarPdf(datos(), { print, write, share, available: async () => true });
    expect(print).toHaveBeenCalledWith({ html: reporteHtml(datos()), base64: true });
    expect(write).toHaveBeenCalledWith('reporte-2026-11-10_2026-11-10.pdf', 'JVBERi0x', 'base64');
    expect(share).toHaveBeenCalledWith('file:///cache/reporte-2026-11-10_2026-11-10.pdf', { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Reporte general' });
  });

  it('el Excel se escribe en la caché con su nombre y se comparte', async () => {
    const write = jest.fn(async (_nombre: string, _contenido: string) => 'file:///cache/reporte-2026-11-10_2026-11-10.xls');
    const share = jest.fn(async (_uri: string, _o: object) => {});
    await exportarExcel(datos(), { write, share, available: async () => true });
    expect(write).toHaveBeenCalledWith('reporte-2026-11-10_2026-11-10.xls', reporteExcelXml(datos()));
    expect(share).toHaveBeenCalledWith('file:///cache/reporte-2026-11-10_2026-11-10.xls',
      { mimeType: 'application/vnd.ms-excel', UTI: 'com.microsoft.excel.xls', dialogTitle: 'Reporte general' });
  });

  it('sin opción de compartir lo informa en lugar de fallar en silencio', async () => {
    await expect(exportarPdf(datos(), { print: jest.fn(async () => ({ uri: 'x', base64: 'JVBE' })), write: jest.fn(async () => 'x'), share: jest.fn(async () => {}), available: async () => false }))
      .rejects.toThrow('Este dispositivo no permite guardar ni compartir archivos.');
  });
});
