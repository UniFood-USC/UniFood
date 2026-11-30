import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AdminReportScreen from '../../src/features/admin/AdminReportScreen';
import { callService } from '../../src/services/client';
import { exportAdminReport } from '../../src/features/admin/reportExport';
import type { AdminOrderReport } from '../../src/domain/adminReport';

jest.mock('../../src/services/client', () => ({ callService: jest.fn() }));
jest.mock('../../src/features/admin/reportExport', () => ({ exportAdminReport: jest.fn() }));

const report: AdminOrderReport & { filter: object } = {
  orders: [{
    id: 'order-1', studentId: 'student-1', restaurantId: 'rest-1', restaurantName: 'Burger Campus',
    mode: 'pickup', status: 'cancelled', paymentMethod: 'nequi', total: 24000, paid: true, version: 1,
    refund: { amount: 24000, at: '2026-10-13T04:30:00.000Z' },
    createdAt: '2026-10-14T04:59:59.999Z', updatedAt: '2026-10-14T04:59:59.999Z',
  }],
  sales: [],
  cancellations: [],
  countsByStatus: { received: 0, preparing: 0, ready: 0, collected: 0, on_the_way: 0, delivered: 0, cancelled: 1 },
  salesAfterDiscounts: 0,
  refunds: 24000,
  filter: {},
};

beforeEach(() => {
  (callService as jest.Mock).mockImplementation((action: string) => Promise.resolve(action === 'restaurants/admin-list'
    ? { codigo: 'OK', mensaje: '', datos: { restaurantes: [{ id: 'rest-1', nombre: 'Burger Campus' }, { id: 'rest-2', nombre: 'Pizza Zona' }] } }
    : { codigo: 'OK', mensaje: '', datos: report }));
});

test('combina fechas, varios restaurantes y estado, y exporta el mismo reporte visible', async () => {
  await render(<AdminReportScreen />);

  await waitFor(() => expect(screen.getByText('Burger Campus')).toBeTruthy());
  await fireEvent.changeText(screen.getByLabelText('Fecha inicial'), '2026-10-13');
  await fireEvent.changeText(screen.getByLabelText('Fecha final'), '2026-10-13');
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Burger Campus' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Pizza Zona' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Cancelado' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Generar reporte' }));

  await waitFor(() => expect(callService).toHaveBeenCalledWith('admin/report', {
    dateFrom: '2026-10-13', dateTo: '2026-10-13', restaurantIds: ['rest-1', 'rest-2'], status: 'cancelled',
  }));
  expect(await screen.findByText('Cancelaciones (0)')).toBeTruthy();
  expect(screen.getByText('Reembolsos')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Descargar reporte PDF' }));
  await waitFor(() => expect(exportAdminReport).toHaveBeenCalledWith(report, expect.any(Array), 'pdf'));
  await fireEvent.press(screen.getByRole('button', { name: 'Descargar reporte Excel' }));
  await waitFor(() => expect(exportAdminReport).toHaveBeenCalledWith(report, expect.any(Array), 'xlsx'));
});