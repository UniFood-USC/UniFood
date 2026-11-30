import { fireEvent, render, screen } from '@testing-library/react-native';
import CartScreen from '../../src/features/cart/CartScreen';
import ProductPromotions from '../../src/features/restaurant/ProductPromotions';
import { response } from '../../src/domain/response';
import type { ProductoPropio } from '../../src/domain/productManagement';

// RF-24 · Carrito afectado por una promoción y panel de promociones del restaurante.
const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { useRouter: () => ({ push: mockPush }), useFocusEffect: (effect: () => void) => { useEffect(effect, [effect]); } };
});

describe('carrito con una promoción que cambió', () => {
  const menu = { restaurante: { id: 'r', nombre: 'Burger Campus', disponible: true }, productos: [{ id: 'doble', nombre: 'Doble', precioCOP: 20000, disponible: true, promocion: { porcentaje: 30, precioFinalCOP: 14000 } }] };
  const stored = { restaurantId: 'r', lines: [{ productId: 'doble', quantity: 1 }] };
  const servicio = (revision?: { productIds: string[] }) => jest.fn((accion: string, entrada: unknown) => Promise.resolve(
    accion === 'menu/list' ? response('OK', 'Menú consultado.', menu)
      : accion === 'cart/get' ? response('OK', 'Carrito consultado.', { cart: stored, version: 4, ...(revision ? { revision } : {}) })
        : response('OK', 'Carrito guardado.', { cart: stored, version: (entrada as { version: number }).version + 1 }))) as jest.Mock;

  test('avisa qué producto cambió y no deja continuar hasta revisarlo', async () => {
    const service = servicio({ productIds: ['doble'] });
    await render(<CartScreen service={service} />);
    expect(await screen.findByText(/Cambió la promoción de Doble/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Revisé los cambios' }));
    expect(service).toHaveBeenLastCalledWith('cart/save', { ...stored, version: 4, revisado: true });
    expect(await screen.findByRole('button', { name: 'Continuar' })).toBeTruthy();
    expect(screen.queryByText(/Cambió la promoción/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    expect(mockPush).toHaveBeenCalledWith('/checkout');
  });

  test('sin cambios el carrito continúa normalmente', async () => {
    await render(<CartScreen service={servicio()} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Continuar' }));
    expect(mockPush).toHaveBeenCalledWith('/checkout');
  });
});

describe('panel de promociones del restaurante', () => {
  const doble: ProductoPropio = { id: 'doble', nombre: 'Doble', descripcion: 'Dos carnes', precioCOP: 20000, disponible: true, fotos: [], version: 1 };
  const catalogo = [{ id: 'p10', nombre: 'Martes', porcentaje: 10 }, { id: 'p20', nombre: 'Fin de mes', porcentaje: 20 }];
  const vigente = { id: 'a1', promocionId: 'p10', nombre: 'Martes', porcentaje: 10, desde: '2026-12-01T19:30:00.000Z', hasta: null, estado: 'vigente' };
  const servicio = (asignaciones: object[] = [vigente], assign: () => unknown = () => response('OK', 'Promoción asignada.', {})) => jest.fn(async (accion: string) =>
    accion === 'promotions/list' ? response('OK', 'ok', { promociones: catalogo })
      : accion === 'promotions/assignments' ? response('OK', 'ok', { asignaciones })
        : accion === 'promotions/assign' ? assign() as ReturnType<typeof response> : response('OK', 'Promoción retirada del producto.', {}));

  test('muestra la asignada con fechas en hora de Colombia y permite retirarla', async () => {
    const service = servicio();
    await render(<ProductPromotions service={service} producto={doble} onClose={jest.fn()} />);
    // «Martes · 10 %» aparece en la asignada y en el catálogo para elegir; la asignada se reconoce por su estado.
    expect(await screen.findAllByText('Martes · 10 %')).not.toHaveLength(0);
    expect(screen.getByLabelText('Estado: Vigente')).toBeTruthy();
    expect(screen.getByText(/2026-12-01 14:30 → sin vencimiento/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Retirar Martes' }));
    expect(service).toHaveBeenCalledWith('promotions/retire', { id: 'a1' });
  });

  test('asigna una promoción del catálogo con fechas opcionales y sin porcentaje propio', async () => {
    const service = servicio([]);
    await render(<ProductPromotions service={service} producto={doble} onClose={jest.fn()} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir Fin de mes, 20 por ciento' }));
    await fireEvent.changeText(screen.getByLabelText('Inicio de la promoción'), '2026-12-01 08:00');
    await fireEvent.changeText(screen.getByLabelText('Fin de la promoción'), '2026-12-15');
    await fireEvent.press(screen.getByRole('button', { name: 'Asignar promoción' }));
    expect(service).toHaveBeenCalledWith('promotions/assign', { productId: 'doble', promocionId: 'p20', desde: '2026-12-01 08:00', hasta: '2026-12-15' });
  });

  test('un fin anterior al inicio se rechaza sin llamar al servicio', async () => {
    const service = servicio([]);
    await render(<ProductPromotions service={service} producto={doble} onClose={jest.fn()} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir Martes, 10 por ciento' }));
    await fireEvent.changeText(screen.getByLabelText('Inicio de la promoción'), '2026-12-10');
    await fireEvent.changeText(screen.getByLabelText('Fin de la promoción'), '2026-12-01');
    await fireEvent.press(screen.getByRole('button', { name: 'Asignar promoción' }));
    expect(await screen.findByText(/posterior a la de inicio/)).toBeTruthy();
    expect(service).not.toHaveBeenCalledWith('promotions/assign', expect.anything());
  });

  test('una superposición rechazada por el servicio se explica', async () => {
    const service = servicio([], () => response('CONFLICTO_PROMOCION', 'Este producto ya tiene otra promoción en ese periodo.'));
    await render(<ProductPromotions service={service} producto={doble} onClose={jest.fn()} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir Martes, 10 por ciento' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Asignar promoción' }));
    expect(await screen.findByText(/ya tiene otra promoción/)).toBeTruthy();
  });
});
