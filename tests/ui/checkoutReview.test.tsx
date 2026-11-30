import { act, fireEvent, render, screen } from '@testing-library/react-native';
import CheckoutScreen from '../../src/features/cart/CheckoutScreen';
import { response } from '../../src/domain/response';

// RF-08, RF-09, RF-10 · Resumen revisable, total cero, cambio de precio y confirmación incierta.
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }));

const opciones = { inmediato: true, domicilio: null, horarios: [] };
const menu = (precio = 20000, promo?: number) => response('OK', 'ok', { restaurante: { id: 'rest-1', nombre: 'Burger', disponible: true },
  productos: [{ id: 'doble', nombre: 'Doble', precioCOP: precio, disponible: true, ...(promo ? { promocion: { porcentaje: promo, precioFinalCOP: 0 } } : {}) }] });
const pedido = { id: 'UC3010', total: 17000, paid: true, paymentMethod: 'nequi', status: 'received', mode: 'pickup' };
function servicio(place: (input: Record<string, unknown>) => unknown, menus = [menu(20000, 15)]) {
  let m = 0;
  return jest.fn(async (accion: string, input: Record<string, unknown>) => {
    if (accion === 'cart/get') return response('OK', 'ok', { cart: { restaurantId: 'rest-1', lines: [{ productId: 'doble', quantity: 2 }] }, version: 2 });
    if (accion === 'checkout/options') return response('OK', 'ok', opciones);
    if (accion === 'menu/list') return menus[Math.min(m++, menus.length - 1)];
    return place(input) as ReturnType<typeof response>;
  });
}
const confirmar = async () => { await fireEvent.press(screen.getByRole('button', { name: 'Confirmar pedido' })); };

it('el resumen muestra cada línea con cantidad, descuento e importe, y envía el total revisado', async () => {
  const service = servicio(() => response('OK', 'Pedido confirmado.', { order: pedido }));
  await render(<CheckoutScreen service={service as never} />);
  expect(await screen.findByText('2 × Doble · $34.000 (−15 %)')).toBeTruthy();
  expect(screen.getByText('Total: $34.000')).toBeTruthy();
  await confirmar();
  expect(service).toHaveBeenCalledWith('checkout/place', { attemptKey: expect.any(String), method: 'nequi', totalEsperado: 34000 });
});

it('si el total cambió, muestra el aviso, actualiza el resumen y no confirma', async () => {
  const service = servicio(() => response('REQUIERE_REVISION', 'El total cambió de $34.000 a $40.000. Revisa tu compra y vuelve a confirmar.', { totalCOP: 40000 }),
    [menu(20000, 15), menu(20000)]);
  await render(<CheckoutScreen service={service as never} />);
  await screen.findByText('Total: $34.000');
  await confirmar();
  expect(await screen.findByText('El total cambió de $34.000 a $40.000. Revisa tu compra y vuelve a confirmar.')).toBeTruthy();
  expect(await screen.findByText('Total: $40.000')).toBeTruthy();
  expect(screen.queryByText('¡Pedido confirmado!')).toBeNull();
});

it('un total cero no pide método de pago', async () => {
  const service = servicio(() => response('OK', 'Pedido confirmado.', { order: { ...pedido, total: 0, paid: false } }), [menu(1, 90)]);
  await render(<CheckoutScreen service={service as never} />);
  expect(await screen.findByText('Pedido sin costo: no se requiere pago.')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: 'Nequi' })).toBeNull();
  await confirmar();
  expect(service).toHaveBeenCalledWith('checkout/place', { attemptKey: expect.any(String), totalEsperado: 0 });
  expect(await screen.findByText('Pedido sin costo.')).toBeTruthy();
});

describe('confirmación incierta', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('muestra «Estamos verificando tu pedido», bloquea repetir y presenta el pedido creado', async () => {
    let estado = 0;
    const service = servicio(() => { throw new Error('sin red'); });
    service.mockImplementation(async (accion: string) => {
      if (accion === 'checkout/place') throw new Error('sin red');
      if (accion === 'checkout/status') return (++estado < 2 ? Promise.reject(new Error('sin red')) : response('OK', 'Pedido encontrado.', { order: pedido })) as never;
      if (accion === 'cart/get') return response('OK', 'ok', { cart: { restaurantId: 'rest-1', lines: [{ productId: 'doble', quantity: 2 }] }, version: 2 });
      if (accion === 'checkout/options') return response('OK', 'ok', opciones);
      return menu(20000, 15);
    });
    await render(<CheckoutScreen service={service as never} />);
    await screen.findByText('Total: $34.000');
    await confirmar();
    expect(await screen.findByText('Estamos verificando tu pedido…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar pedido' }).props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { jest.advanceTimersByTime(5000); });
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(await screen.findByText('¡Pedido confirmado!')).toBeTruthy();
    const keys = service.mock.calls.filter(([a]) => a === 'checkout/status').map(([, i]) => (i as { attemptKey: string }).attemptKey);
    expect(new Set(keys).size).toBe(1);
  });

  it('si la compra no se creó, permite reintentar con la misma clave', async () => {
    const calls: string[] = [];
    const service = servicio(() => null);
    service.mockImplementation(async (accion: string, input: Record<string, unknown>) => {
      if (accion === 'checkout/place') { calls.push(input.attemptKey as string); if (calls.length === 1) throw new Error('sin red'); return response('OK', 'Pedido confirmado.', { order: pedido }); }
      if (accion === 'checkout/status') return response('OK', 'La compra no se creó.', { order: null });
      if (accion === 'cart/get') return response('OK', 'ok', { cart: { restaurantId: 'rest-1', lines: [{ productId: 'doble', quantity: 2 }] }, version: 2 });
      if (accion === 'checkout/options') return response('OK', 'ok', opciones);
      return menu(20000, 15);
    });
    await render(<CheckoutScreen service={service as never} />);
    await screen.findByText('Total: $34.000');
    await confirmar();
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(await screen.findByText('El pedido no se creó. Puedes volver a confirmar: no se cobrará dos veces.')).toBeTruthy();
    await confirmar();
    expect(await screen.findByText('¡Pedido confirmado!')).toBeTruthy();
    expect(calls[0]).toBe(calls[1]);
  });

  it('sin conexión durante 30 segundos deja reintentar sin duplicar', async () => {
    const service = servicio(() => null);
    service.mockImplementation(async (accion: string) => {
      if (accion === 'checkout/place' || accion === 'checkout/status') throw new Error('sin red');
      if (accion === 'cart/get') return response('OK', 'ok', { cart: { restaurantId: 'rest-1', lines: [{ productId: 'doble', quantity: 2 }] }, version: 2 });
      if (accion === 'checkout/options') return response('OK', 'ok', opciones);
      return menu(20000, 15);
    });
    await render(<CheckoutScreen service={service as never} />);
    await screen.findByText('Total: $34.000');
    await confirmar();
    for (let i = 0; i < 6; i++) await act(async () => { jest.advanceTimersByTime(5000); });
    expect(await screen.findByText('No pudimos verificar tu pedido. Revisa la conexión y vuelve a pulsar Confirmar: no se cobrará dos veces.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar pedido' }).props.accessibilityState).toMatchObject({ disabled: false });
  });
});
