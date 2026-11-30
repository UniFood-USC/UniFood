import { formatCOP } from './cart';
import { enColombia, fechaHoraColombia, type FiltroReporte, type Reporte } from './reports';
import { statusLabel } from '../services/orders/statusFlow';
import type { OrderStatus } from '../types/domain';

// RF-20, RF-23 · Datos fijados de una exportación (filtros, fecha de corte y reporte) y sus dos formatos:
// HTML para el PDF y hoja de Excel en XML (SpreadsheetML), sin librerías externas. Ambos salen del
// mismo reporte que se ve en pantalla, así los totales coinciden.
export const ESTADOS_REPORTE: OrderStatus[] = ['received', 'preparing', 'ready', 'on_the_way', 'collected', 'delivered', 'cancelled'];
export const pedidosTexto = (n: number) => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;
// En el resumen la etiqueta de «listo» no depende de la modalidad.
export const etiquetaEstado = (estado: OrderStatus) => estado === 'ready' ? 'Listo' : statusLabel(estado, 'pickup');

export interface DatosExportacion {
  titulo: string;
  filtros: string[];
  corte: string;
  archivo: string;
  reporte: Reporte;
  restaurante: (id: string) => string;
  conRestaurante: boolean;
}

export function datosExportacion(reporte: Reporte, filtro: FiltroReporte, opciones: { titulo: string; restaurantes?: Record<string, string>; ahora?: Date }): DatosExportacion {
  const nombres = opciones.restaurantes;
  const restaurante = (id: string) => nombres?.[id] ?? id;
  return {
    titulo: opciones.titulo,
    filtros: [
      `Período: ${filtro.desde} a ${filtro.hasta}`,
      ...(nombres ? [`Restaurantes: ${filtro.restaurantIds?.length ? filtro.restaurantIds.map(restaurante).join(', ') : 'todos'}`] : []),
      ...(nombres ? [`Estado: ${filtro.estado ? etiquetaEstado(filtro.estado) : 'todos'}`] : []),
    ],
    corte: fechaHoraColombia((opciones.ahora ?? new Date()).toISOString()),
    archivo: `reporte-${filtro.desde}_${filtro.hasta}`,
    reporte, restaurante, conRestaurante: !!nombres,
  };
}

const escapar = (texto: string) => texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function resumen({ reporte: r }: DatosExportacion) {
  return [
    `${pedidosTexto(r.cantidad)} en el período`,
    ...ESTADOS_REPORTE.filter(e => r.porEstado[e]).map(e => `${etiquetaEstado(e)}: ${r.porEstado[e]}`),
    `Ventas: ${formatCOP(r.ventasCOP)} (${pedidosTexto(r.cantidadVentas)})`,
    `Reembolsos: ${formatCOP(r.reembolsosCOP)} (${pedidosTexto(r.cantidadReembolsos)})`,
  ];
}

export function reporteHtml(d: DatosExportacion) {
  const filas = d.reporte.pedidos.map(p => `<tr><td>#${escapar(p.id)}</td><td>${fechaHoraColombia(p.createdAt)}</td>`
    + `${d.conRestaurante ? `<td>${escapar(d.restaurante(p.restaurantId))}</td>` : ''}<td>${escapar(statusLabel(p.status, p.mode))}</td>`
    + `<td class="n">${formatCOP(p.total)}</td><td class="n">${p.refund ? formatCOP(p.refund.amount) : ''}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { margin: 24px; } body { font-family: Helvetica, Arial, sans-serif; color: #172027; font-size: 12px; }
h1 { color: #C8440A; font-size: 20px; margin: 0 0 8px; } .meta { color: #62666B; margin: 2px 0; }
.box { background: #FFF0DF; border-radius: 8px; padding: 10px; margin: 12px 0; } .box p { margin: 2px 0; }
table { width: 100%; border-collapse: collapse; } th, td { border-bottom: 1px solid #DDDAD6; padding: 6px 4px; text-align: left; } .n { text-align: right; }
</style></head><body>
<h1>${escapar(d.titulo)}</h1>
${d.filtros.map(f => `<p class="meta">${escapar(f)}</p>`).join('')}
<p class="meta">Corte: ${d.corte} (hora de Colombia)</p>
<div class="box">${resumen(d).map(linea => `<p>${escapar(linea)}</p>`).join('')}</div>
${d.reporte.cantidad ? `<table><thead><tr><th>Pedido</th><th>Fecha</th>${d.conRestaurante ? '<th>Restaurante</th>' : ''}<th>Estado</th><th class="n">Total</th><th class="n">Reembolso</th></tr></thead><tbody>${filas}</tbody></table>`
    : '<p>No hay pedidos en ese período.</p>'}
</body></html>`;
}

// Hoja de cálculo de Excel 2003 en XML: Excel la abre con números y fechas reales.
const texto = (valor: string) => `<Cell><Data ss:Type="String">${escapar(valor)}</Data></Cell>`;
const numero = (valor: number) => `<Cell><Data ss:Type="Number">${valor}</Data></Cell>`;
const fecha = (iso: string) => `<Cell ss:StyleID="fecha"><Data ss:Type="DateTime">${enColombia(iso).toISOString().slice(0, 23)}</Data></Cell>`;
const fila = (celdas: string[]) => `<Row>${celdas.join('')}</Row>`;

export function reporteExcelXml(d: DatosExportacion) {
  const r = d.reporte;
  const resumenFilas = [
    fila([texto(d.titulo)]),
    ...d.filtros.map(f => fila([texto(f)])),
    fila([texto('Corte (hora de Colombia)'), texto(d.corte)]),
    fila([texto('Pedidos en el período'), numero(r.cantidad)]),
    ...ESTADOS_REPORTE.filter(e => r.porEstado[e]).map(e => fila([texto(etiquetaEstado(e)), numero(r.porEstado[e] ?? 0)])),
    fila([texto('Ventas (COP)'), numero(r.ventasCOP)]),
    fila([texto('Pedidos vendidos'), numero(r.cantidadVentas)]),
    fila([texto('Reembolsos (COP)'), numero(r.reembolsosCOP)]),
    fila([texto('Pedidos reembolsados'), numero(r.cantidadReembolsos)]),
  ];
  const detalle = [
    fila(['Pedido', 'Fecha', ...(d.conRestaurante ? ['Restaurante'] : []), 'Estado', 'Total (COP)', 'Reembolso (COP)'].map(texto)),
    ...r.pedidos.map(p => fila([texto(p.id), fecha(p.createdAt), ...(d.conRestaurante ? [texto(d.restaurante(p.restaurantId))] : []),
      texto(statusLabel(p.status, p.mode)), numero(p.total), p.refund ? numero(p.refund.amount) : texto('')])),
  ];
  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="fecha"><NumberFormat ss:Format="dd/mm/yyyy hh:mm"/></Style></Styles>
<Worksheet ss:Name="Resumen"><Table>${resumenFilas.join('')}</Table></Worksheet>
<Worksheet ss:Name="Detalle"><Table>${detalle.join('')}</Table></Worksheet>
</Workbook>`;
}
