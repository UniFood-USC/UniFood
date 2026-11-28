import { render, screen } from '@testing-library/react-native';
import OrderTrackingScreen from '../../src/features/student/tracking/OrderTrackingScreen';
import { StaffOrdersView } from '../../src/components/StaffOrdersView';
import { MOCK_ACTORS, mockOrders } from '../../src/services/orders/orderRepository';

// RF-11, RF-18 · El resultado de una cancelación muestra su motivo y el reembolso simulado, una sola vez.
jest.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => false, back: jest.fn(), replace: jest.fn(), push: jest.fn() }) }));
jest.mock('../../src/features/identity/SessionProvider', () => ({
  useSession: () => ({ identity: { id: 'mock-student', role: 'student', state: 'active' } }),
}));
jest.mock('../../src/services/orders/serverOrderRepository', () => ({
  serverOrderRepository: jest.requireActual('../../src/services/orders/orderRepository').mockOrders.repo,
}));

const refundText = /Reembolso simulado: \$32[.,\s]?000/;

test('el estudiante ve la cancelación del restaurante con su motivo y el reembolso', async () => {
  await render(<OrderTrackingScreen orderId="UC1017" repository={mockOrders.repo} />);
  expect(screen.getByText('Cancelado')).toBeTruthy();
  expect(screen.getByText('Motivo: Producto agotado')).toBeTruthy();
  expect(screen.getAllByText(refundText)).toHaveLength(1);
});

test('una cancelación sin motivo no muestra un motivo vacío', async () => {
  await render(<OrderTrackingScreen orderId="UC1016" repository={mockOrders.repo} />);
  expect(screen.getByText('Cancelado')).toBeTruthy();
  expect(screen.queryByText(/Motivo:/)).toBeNull();
  expect(screen.getAllByText(refundText)).toHaveLength(1);
});

test('un pedido cancelado no ofrece más acciones a ningún actor', async () => {
  await render(<OrderTrackingScreen orderId="UC1016" repository={mockOrders.repo} />);
  expect(screen.queryByRole('button', { name: 'Cancelar pedido' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Marcar|Iniciar|Confirmar/ })).toBeNull();
});

test('el restaurante ve en Finalizados el motivo o «Sin motivo indicado» y el reembolso', async () => {
  await render(<StaffOrdersView title="Pedidos" filter={{ restaurantId: 'rest-burger' }} actor={MOCK_ACTORS.restaurant} fallback="/restaurant" />);
  expect(await screen.findByText(/Sin motivo indicado · Reembolso simulado: \$32[.,\s]?000/)).toBeTruthy();
});
