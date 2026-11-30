import { render, screen } from '@testing-library/react-native';
import SalesHistoryScreen from '../../src/features/restaurant/SalesHistoryScreen';
import { StaffOrdersView } from '../../src/components/StaffOrdersView';
import OrdersScreen from '../../src/features/student/orders/OrdersScreen';
import RestaurantLayout from '../../src/app/restaurant/_layout';
import AdminLayout from '../../src/app/admin/_layout';
import StudentLayout from '../../src/app/student/_layout';
import { RoleTabs } from '../../src/components/RoleTabs';
import type { OrderRepository } from '../../src/services/orders/orderRepository';

// Navegación de la lámina: las pestañas principales no tienen botón «Volver» y muestran un solo título.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: () => false }) }));
jest.mock('../../src/features/identity/SessionProvider', () => ({ useSession: () => ({ identity: { id: 'demo-student', role: 'student', state: 'active' } }) }));
jest.mock('../../src/components/RoleTabs', () => ({ RoleTabs: jest.fn(() => null) }));
jest.mock('../../src/services/orders/serverOrderRepository', () => ({
  serverOrderRepository: { subscribe: () => () => undefined, subscribeOrders: (_f: unknown, onChange: (o: []) => void) => { onChange([]); return () => undefined; }, change: jest.fn() },
}));
const repository = { subscribe: () => () => undefined, subscribeOrders: (_filter: unknown, onChange: (orders: []) => void) => { onChange([]); return () => undefined; }, change: jest.fn() } as unknown as OrderRepository;

test('Ventas, Pedidos del personal y Mis pedidos no tienen botón Volver', async () => {
  await render(<SalesHistoryScreen repository={repository} restaurantId="rest-burger" />);
  expect(screen.queryByRole('button', { name: 'Volver' })).toBeNull();
  await render(<StaffOrdersView title="Pedidos" filter={{ restaurantId: 'rest-burger' }} actor={{ id: 'r', role: 'restaurant', restaurantId: 'rest-burger' }} fallback="/restaurant" />);
  expect(screen.queryByRole('button', { name: 'Volver' })).toBeNull();
  expect(screen.queryAllByText('Pedidos')).toHaveLength(0);
  await render(<OrdersScreen />);
  expect(screen.queryByRole('button', { name: 'Volver' })).toBeNull();
});

test('las pestañas cuyo contenido ya tiene título ocultan el encabezado de la barra', async () => {
  for (const Layout of [RestaurantLayout, AdminLayout, StudentLayout]) await render(<Layout />);
  const tabs = jest.mocked(RoleTabs).mock.calls.flatMap(([props]) => props.tabs);
  const header = (name: string, title: string) => tabs.find(t => t.name === name && t.title === title)?.header ?? true;
  expect(header('promotions', 'Promociones')).toBe(false);
  expect(header('search', 'Buscar')).toBe(false);
});
