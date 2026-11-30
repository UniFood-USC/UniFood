import { fireEvent, render, screen } from '@testing-library/react-native';
import CheckoutScreen from '../../src/features/cart/CheckoutScreen';
import { response } from '../../src/domain/response';

// RF-25 · Entrega al salón y RF-26 · Pedidos programados en la pantalla de compra.
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }));

const opciones = (cambios = {}) => ({
  inmediato: true,
  domicilio: { tarifaCOP: 2000, bloques: [{ id: '1', nombre: 'Bloque 1 — Fundadores', salones: ['1101', '1102'] }, { id: '6', nombre: 'Bloque 6 — Bienestar e Ingeniería', salones: ['6310'] }] },
  horarios: ['2026-11-30T15:15:00.000Z', '2026-11-30T15:30:00.000Z', '2026-12-01T13:00:00.000Z'],
  ...cambios,
});
const pedido = { id: 'UC3009', total: 20000, paid: true, paymentMethod: 'nequi', status: 'received', mode: 'delivery',
  destino: { bloque: '6', bloqueNombre: 'Bloque 6 — Bienestar e Ingeniería', salon: '6310' }, scheduledFor: '2026-11-30T15:15:00.000Z' };
const servicio = (o = opciones()) => jest.fn(async (accion: string) =>
  accion === 'cart/get' ? response('OK', 'ok', { cart: { restaurantId: 'rest-1', lines: [{ productId: 'doble', quantity: 1 }] }, version: 3 })
    : accion === 'checkout/options' ? response('OK', 'ok', o)
      : accion === 'menu/list' ? response('OK', 'ok', { restaurante: { id: 'rest-1', nombre: 'Burger', disponible: true }, productos: [{ id: 'doble', nombre: 'Doble', precioCOP: 20000, disponible: true, promocion: { porcentaje: 10, precioFinalCOP: 18000 } }] })
        : response('OK', 'Pedido confirmado.', { order: pedido }));
const confirmar = async () => { await fireEvent.press(screen.getByRole('button', { name: 'Confirmar pedido' })); };

describe('entrega al salón', () => {
  it('se elige bloque y después salón; cambiar de bloque borra el salón', async () => {
    await render(<CheckoutScreen service={servicio()} />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Entrega al salón' }));
    expect(screen.queryByRole('radio', { name: 'Salón 1101' })).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Bloque 1 — Fundadores' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Salón 1101' }));
    expect(screen.getByRole('radio', { name: 'Salón 1101' }).props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByRole('radio', { name: 'Bloque 6 — Bienestar e Ingeniería' }));
    expect(screen.queryByRole('radio', { name: 'Salón 1101' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Salón 6310' }).props.accessibilityState).toEqual({ checked: false });
  });

  it('sin salón no se confirma; con destino muestra la tarifa sin descuento y la envía', async () => {
    const service = servicio();
    await render(<CheckoutScreen service={service} />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Entrega al salón' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Bloque 6 — Bienestar e Ingeniería' }));
    await confirmar();
    expect(screen.getByText('Elige el bloque y después el salón.')).toBeTruthy();
    expect(service).not.toHaveBeenCalledWith('checkout/place', expect.anything());
    await fireEvent.press(screen.getByRole('radio', { name: 'Salón 6310' }));
    expect(screen.getByText('Productos: $18.000')).toBeTruthy();
    expect(screen.getByText('Entrega al salón: $2.000')).toBeTruthy();
    expect(screen.getByText('Total: $20.000')).toBeTruthy();
    await confirmar();
    expect(service).toHaveBeenCalledWith('checkout/place', { attemptKey: expect.any(String), method: 'nequi', mode: 'delivery', destino: { bloque: '6', salon: '6310' }, totalEsperado: 20000 });
    expect(await screen.findByText('Entrega: Bloque 6 — Bienestar e Ingeniería · Salón 6310')).toBeTruthy();
  });

  it('sin domicilio del restaurante solo se ofrece recoger', async () => {
    await render(<CheckoutScreen service={servicio(opciones({ domicilio: null }))} />);
    expect(await screen.findByText('Total: $18.000')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Entrega al salón' })).toBeNull();
  });
});

describe('pedido programado', () => {
  it('se elige día y hora entre los ofrecidos y se envía el horario', async () => {
    const service = servicio();
    await render(<CheckoutScreen service={service} />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Programar' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Día 01/12' }));
    expect(screen.queryByRole('radio', { name: 'Hora 10:15' })).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Día 30/11' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Hora 10:15' }));
    await confirmar();
    expect(service).toHaveBeenCalledWith('checkout/place', { attemptKey: expect.any(String), method: 'nequi', scheduledFor: '2026-11-30T15:15:00.000Z', totalEsperado: 18000 });
    expect(await screen.findByText('Programado para el 30/11/2026 10:15')).toBeTruthy();
  });

  it('programar sin hora no confirma', async () => {
    const service = servicio();
    await render(<CheckoutScreen service={service} />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Programar' }));
    await confirmar();
    expect(screen.getByText('Elige el día y la hora del pedido.')).toBeTruthy();
    expect(service).not.toHaveBeenCalledWith('checkout/place', expect.anything());
  });

  it('con el restaurante cerrado solo se puede programar', async () => {
    await render(<CheckoutScreen service={servicio(opciones({ inmediato: false }))} />);
    expect(await screen.findByText('El restaurante no atiende ahora: programa tu pedido para su próximo horario.')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Ahora' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Día 30/11' })).toBeTruthy();
  });

  it('cerrado y sin horarios disponibles no permite confirmar', async () => {
    await render(<CheckoutScreen service={servicio(opciones({ inmediato: false, horarios: [] }))} />);
    expect(await screen.findByText('El restaurante no atiende ahora y no tiene horarios para programar.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar pedido' }).props.accessibilityState).toMatchObject({ disabled: true });
  });
});
