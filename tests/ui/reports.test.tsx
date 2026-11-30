import { fireEvent, render, screen } from '@testing-library/react-native';
import ReportPanel from '../../src/features/reports/ReportPanel';
import type { Order } from '../../src/types/domain';

// RF-20 (restaurante) y RF-23 (administración) · Reporte por fechas en pantalla.
const pedido = (id: string, o: Partial<Order>): Order => ({
  id, studentId: 's1', restaurantId: 'rest-1', mode: 'pickup', status: 'collected', paymentMethod: 'nequi',
  total: 10000, paid: true, version: 1, createdAt: '2026-11-10T15:00:00.000Z', updatedAt: '2026-11-10T15:00:00.000Z', ...o,
});
const pedidos = [
  pedido('UC3001', { total: 20000 }),
  pedido('UC3002', { status: 'cancelled', total: 8000, refund: { amount: 8000, at: '2026-11-10T16:00:00.000Z' } }),
  pedido('UC3003', { restaurantId: 'rest-2', total: 30000, createdAt: '2026-11-11T15:00:00.000Z' }),
];
const fechas = async (desde: string, hasta: string) => {
  await fireEvent.changeText(screen.getByLabelText('Desde, fecha en formato año-mes-día'), desde);
  await fireEvent.changeText(screen.getByLabelText('Hasta, fecha en formato año-mes-día'), hasta);
  await fireEvent.press(screen.getByRole('button', { name: 'Generar reporte' }));
};

describe('reporte del restaurante', () => {
  it('muestra pedidos por estado, ventas, reembolsos y el detalle del período', async () => {
    await render(<ReportPanel orders={pedidos.filter(p => p.restaurantId === 'rest-1')} hoy="2026-11-30" />);
    await fechas('2026-11-10', '2026-11-10');
    expect(screen.getByText('2 pedidos en el período')).toBeTruthy();
    expect(screen.getByText('Recogido: 1')).toBeTruthy();
    expect(screen.getByText('Cancelado: 1')).toBeTruthy();
    expect(screen.getByText('Ventas: $20.000 (1 pedido)')).toBeTruthy();
    expect(screen.getByText('Reembolsos: $8.000 (1 pedido)')).toBeTruthy();
    expect(screen.getByText('#UC3001 · Recogido · $20.000')).toBeTruthy();
    expect(screen.getAllByText('10/11/2026 10:00')).toHaveLength(2);
  });

  it('un período invertido se rechaza y no muestra resultados', async () => {
    await render(<ReportPanel orders={pedidos} hoy="2026-11-30" />);
    await fechas('2026-11-12', '2026-11-10');
    expect(screen.getByText('La fecha inicial no puede ser posterior a la final.')).toBeTruthy();
    expect(screen.queryByText(/en el período/)).toBeNull();
  });

  it('un período sin actividad lo informa', async () => {
    await render(<ReportPanel orders={pedidos} hoy="2026-11-30" />);
    await fechas('2026-12-01', '2026-12-31');
    expect(screen.getByText('No hay pedidos en ese período.')).toBeTruthy();
  });

  it('propone por defecto los últimos 7 días', async () => {
    await render(<ReportPanel orders={pedidos} hoy="2026-11-30" />);
    expect(screen.getByLabelText('Desde, fecha en formato año-mes-día').props.value).toBe('2026-11-24');
    expect(screen.getByLabelText('Hasta, fecha en formato año-mes-día').props.value).toBe('2026-11-30');
  });
});

describe('reporte general de administración', () => {
  const restaurantes = [{ id: 'rest-1', nombre: 'Burger Campus' }, { id: 'rest-2', nombre: 'Pizza Zona' }];

  it('combina varios restaurantes y estado, y muestra el restaurante de cada pedido', async () => {
    await render(<ReportPanel orders={pedidos} restaurantes={restaurantes} hoy="2026-11-30" />);
    await fechas('2026-11-10', '2026-11-11');
    expect(screen.getByText('3 pedidos en el período')).toBeTruthy();
    expect(screen.getByText('#UC3003 · Recogido · $30.000 · Pizza Zona')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Pizza Zona' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Generar reporte' }));
    expect(screen.getByText('1 pedido en el período')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Burger Campus' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Cancelado' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Generar reporte' }));
    expect(screen.getByText('1 pedido en el período')).toBeTruthy();
    expect(screen.getByText('#UC3002 · Cancelado · $8.000 · Burger Campus')).toBeTruthy();
  });

  it('el restaurante no ve filtros de restaurante ni de estado', async () => {
    await render(<ReportPanel orders={pedidos} hoy="2026-11-30" />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});

// Conexión: pestaña Ventas del restaurante y pestaña Reportes de administración.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));

const repositorio = (lista: Order[]) => ({
  subscribe: () => () => {},
  subscribeOrders: (_filtro: object, onChange: (o: Order[]) => void) => { onChange(lista); return () => {}; },
  change: async () => ({ ok: false as const, error: 'not_found' as const, message: 'x' }),
});

describe('conexión de los reportes', () => {
  it('la pestaña Ventas incluye el reporte solo con los pedidos de su restaurante', async () => {
    const { default: SalesHistoryScreen } = jest.requireActual('../../src/features/restaurant/SalesHistoryScreen');
    await render(<SalesHistoryScreen repository={repositorio(pedidos)} restaurantId="rest-1" />);
    expect(await screen.findByText('Reporte por fechas')).toBeTruthy();
    await fechas('2026-11-10', '2026-11-11');
    expect(screen.getByText('2 pedidos en el período')).toBeTruthy();
  });

  it('Reportes de administración carga todos los pedidos y los nombres de los restaurantes', async () => {
    const { default: AdminReportsScreen } = jest.requireActual('../../src/features/reports/AdminReportsScreen');
    const service = jest.fn(async () => ({ resultado: 'exito', codigo: 'OK', mensaje: 'ok', recuperable: false,
      datos: { restaurantes: [{ id: 'rest-1', nombre: 'Burger Campus' }, { id: 'rest-2', nombre: 'Pizza Zona' }] } }));
    await render(<AdminReportsScreen repository={repositorio(pedidos)} service={service} />);
    expect(await screen.findByRole('checkbox', { name: 'Pizza Zona' })).toBeTruthy();
    expect(service).toHaveBeenCalledWith('restaurants/admin-list', {});
    await fechas('2026-11-10', '2026-11-11');
    expect(screen.getByText('3 pedidos en el período')).toBeTruthy();
  });
});

describe('botones de descarga', () => {
  const { default: ExportButtons } = jest.requireActual('../../src/features/reports/ExportButtons');
  const { generarReporte } = jest.requireActual('../../src/domain/reports');
  const filtro = { desde: '2026-11-10', hasta: '2026-11-10' };
  const reporte = generarReporte(pedidos, filtro);

  it('descarga PDF y Excel con los datos del reporte y confirma', async () => {
    const pdf = jest.fn(async () => {}), excel = jest.fn(async () => {});
    await render(<ExportButtons reporte={reporte} filtro={filtro} titulo="Reporte de ventas" exportar={{ pdf, excel }} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Descargar PDF' }));
    expect(pdf).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'Reporte de ventas', archivo: 'reporte-2026-11-10_2026-11-10', reporte }));
    expect(await screen.findByText('Listo: elige dónde guardar o compartir el archivo.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Descargar Excel' }));
    expect(excel).toHaveBeenCalledWith(expect.objectContaining({ reporte }));
  });

  it('un fallo se informa', async () => {
    const pdf = jest.fn(async () => { throw new Error('Este dispositivo no permite guardar ni compartir archivos.'); });
    await render(<ExportButtons reporte={reporte} filtro={filtro} titulo="Reporte" exportar={{ pdf, excel: jest.fn() }} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Descargar PDF' }));
    expect(await screen.findByText('Este dispositivo no permite guardar ni compartir archivos.')).toBeTruthy();
  });

  it('el reporte en pantalla ofrece la descarga una vez generado', async () => {
    await render(<ReportPanel orders={pedidos} hoy="2026-11-30" acciones={() => <ExportButtons reporte={reporte} filtro={filtro} titulo="R" exportar={{ pdf: jest.fn(), excel: jest.fn() }} />} />);
    expect(screen.queryByRole('button', { name: 'Descargar PDF' })).toBeNull();
    await fechas('2026-11-10', '2026-11-10');
    expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeTruthy();
  });
});
