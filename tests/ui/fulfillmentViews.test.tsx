import { fireEvent, render, screen } from '@testing-library/react-native';
import { OrderLogistics } from '../../src/features/fulfillment/OrderLogistics';
import FulfillmentSettings from '../../src/features/fulfillment/FulfillmentSettings';
import DestinationsAdmin from '../../src/features/fulfillment/DestinationsAdmin';
import { OrderActions } from '../../src/components/OrderActions';
import { response } from '../../src/domain/response';
import type { Order } from '../../src/types/domain';

// RF-25 y RF-26 · Lo que ven el estudiante, el restaurante y la administración.
const base: Order = { id: 'UC4001', studentId: 's1', restaurantId: 'rest-1', mode: 'delivery', status: 'on_the_way', paymentMethod: 'nequi',
  total: 20000, paid: true, version: 3, createdAt: '2026-11-30T15:00:00.000Z', updatedAt: '2026-11-30T15:20:00.000Z' };

describe('datos de entrega y programación de un pedido', () => {
  it('muestra destino, programación, llegada estimada e incidentes', async () => {
    await render(<OrderLogistics order={{ ...base, destino: { bloque: '6', bloqueNombre: 'Bloque 6 — Bienestar e Ingeniería', salon: '6310' },
      scheduledFor: '2026-11-30T16:00:00.000Z', estimatedArrivalAt: '2026-11-30T15:35:00.000Z', incidents: [{ note: 'Salón cerrado', at: '2026-11-30T15:30:00.000Z' }] }} />);
    expect(screen.getByText('Entrega: Bloque 6 — Bienestar e Ingeniería · Salón 6310')).toBeTruthy();
    expect(screen.getByText('Programado para el 30/11/2026 11:00')).toBeTruthy();
    expect(screen.getByText('Llegada estimada: 10:35')).toBeTruthy();
    expect(screen.getByText('Incidente 10:30: Salón cerrado')).toBeTruthy();
  });
  it('un pedido para recoger e inmediato no muestra nada extra', async () => {
    const { toJSON } = await render(<OrderLogistics order={{ ...base, mode: 'pickup', status: 'received' }} />);
    expect(toJSON()).toBeNull();
  });
});

describe('acciones de la entrega (restaurante)', () => {
  const actor = { role: 'restaurant' as const, id: 'r1', restaurantId: 'rest-1' };
  const repo = () => ({ subscribe: jest.fn(), subscribeOrders: jest.fn(), change: jest.fn(async (_id: string, _c: object) => ({ ok: true as const, order: base })) });

  it('marcar la salida pide el traslado de 1 a 60 minutos', async () => {
    const repository = repo();
    await render(<OrderActions order={{ ...base, status: 'ready' }} actor={actor} repository={repository} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Marcar: En camino' }));
    expect(screen.getByText('Indica el tiempo estimado de traslado. Minutos enteros, de 1 a 60.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Tiempo estimado de traslado en minutos. Minutos enteros, de 1 a 60'), '15');
    await fireEvent.press(screen.getByRole('button', { name: 'Marcar: En camino' }));
    expect(repository.change).toHaveBeenCalledWith('UC4001', { type: 'advance', transitMinutes: 15 }, actor, 3);
  });

  it('en camino se puede registrar un incidente sin cambiar el estado', async () => {
    const repository = repo();
    await render(<OrderActions order={base} actor={actor} repository={repository} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar incidente' }));
    await fireEvent.changeText(screen.getByLabelText('Describe el incidente: destinatario ausente o salón inaccesible'), 'Nadie en el salón');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar incidente' }));
    expect(repository.change).toHaveBeenCalledWith('UC4001', { type: 'incident', note: 'Nadie en el salón' }, actor, 3);
  });
});

describe('configuración de entregas del restaurante', () => {
  const config = { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 0 };
  const bloques = [{ id: '1', nombre: 'Bloque 1 — Fundadores' }, { id: '6', nombre: 'Bloque 6 — Bienestar e Ingeniería' }];
  const servicio = () => jest.fn(async (accion: string, input?: unknown) => accion === 'restaurants/fulfillment-get'
    ? response('OK', 'ok', { config, bloques }) : response('OK', 'Configuración de entregas guardada.', { config: input }));

  it('activa domicilio, elige bloques, tarifa y cupo, y guarda', async () => {
    const service = servicio();
    await render(<FulfillmentSettings service={service} />);
    await fireEvent.press(await screen.findByRole('switch', { name: 'Ofrezco entrega al salón' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Bloque 6 — Bienestar e Ingeniería' }));
    await fireEvent.changeText(screen.getByLabelText('Tarifa de entrega en pesos'), '2000');
    await fireEvent.changeText(screen.getByLabelText('Pedidos programados por intervalo de 15 minutos'), '3');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar entregas' }));
    expect(service).toHaveBeenCalledWith('restaurants/fulfillment', { domicilio: { activo: true, bloques: ['6'], tarifaCOP: 2000 }, cupoProgramados: 3 });
    expect(await screen.findByText('Configuración de entregas guardada.')).toBeTruthy();
  });

  it('valida antes de enviar', async () => {
    const service = servicio();
    await render(<FulfillmentSettings service={service} />);
    await fireEvent.press(await screen.findByRole('switch', { name: 'Ofrezco entrega al salón' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar entregas' }));
    expect(screen.getByText('Elige al menos un bloque para ofrecer entregas.')).toBeTruthy();
    expect(service).not.toHaveBeenCalledWith('restaurants/fulfillment', expect.anything());
  });
});

describe('destinos (administración)', () => {
  const bloques = [
    { id: '2', nombre: 'Bloque 2 — Egresados', habilitado: false, salones: [] },
    { id: '6', nombre: 'Bloque 6 — Bienestar e Ingeniería', habilitado: true, salones: [{ codigo: '6310', habilitado: true }] },
  ];
  const servicio = () => jest.fn(async (accion: string, input?: unknown) => accion === 'destinations/list'
    ? response('OK', 'ok', { bloques }) : response('OK', 'Bloque guardado.', { bloque: input }));

  it('agrega un salón, habilita el bloque y guarda', async () => {
    const service = servicio();
    await render(<DestinationsAdmin service={service} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Editar Bloque 2 — Egresados' }));
    await fireEvent.changeText(screen.getByLabelText('Código del salón nuevo'), '2405');
    await fireEvent.press(screen.getByRole('button', { name: 'Agregar salón' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'Bloque habilitado' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar bloque' }));
    expect(service).toHaveBeenCalledWith('destinations/save', { id: '2', nombre: 'Bloque 2 — Egresados', habilitado: true, salones: [{ codigo: '2405', habilitado: true }] });
    expect(await screen.findByText('Bloque guardado.')).toBeTruthy();
  });

  it('deshabilita un salón y rechaza un código de otro bloque', async () => {
    const service = servicio();
    await render(<DestinationsAdmin service={service} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Editar Bloque 6 — Bienestar e Ingeniería' }));
    await fireEvent.changeText(screen.getByLabelText('Código del salón nuevo'), '1101');
    await fireEvent.press(screen.getByRole('button', { name: 'Agregar salón' }));
    expect(screen.getByText('Cada salón tiene 4 dígitos y empieza por 6 (bloque, piso y aula).')).toBeTruthy();
    await fireEvent.press(screen.getByRole('switch', { name: 'Salón 6310 habilitado' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar bloque' }));
    expect(service).toHaveBeenCalledWith('destinations/save', { id: '6', nombre: 'Bloque 6 — Bienestar e Ingeniería', habilitado: true, salones: [{ codigo: '6310', habilitado: false }] });
  });
});

// Conexión con las pantallas existentes.
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));

describe('conexión de entregas y destinos', () => {
  it('Mi restaurante incluye la configuración de entregas al final', async () => {
    const { default: RestaurantInfoScreen } = jest.requireActual('../../src/features/restaurant/RestaurantInfoScreen');
    const { Text } = jest.requireActual('react-native');
    const restaurante = { id: 'rest-1', nombre: 'Burger', descripcion: 'x', ubicacion: 'Bloque 1', telefono: '3001234567', correo: 'r@x.com',
      estado: 'aprobado', version: 1, horario: {}, cierresEspeciales: [], condicion: 'abierto', disponible: true, acciones: [] };
    await render(<RestaurantInfoScreen service={jest.fn(async () => response('OK', 'ok', { restaurante }))} extra={<Text>Bloque de entregas</Text>} />);
    expect(await screen.findByText('Bloque de entregas')).toBeTruthy();
  });

  it('el listado de restaurantes de administración muestra los destinos arriba', async () => {
    const { default: RestaurantsAdminScreen } = jest.requireActual('../../src/features/admin/RestaurantsAdminScreen');
    const { Text } = jest.requireActual('react-native');
    await render(<RestaurantsAdminScreen service={jest.fn(async () => response('OK', 'ok', { restaurantes: [] }))} encabezado={<Text>Destinos de entrega</Text>} />);
    expect(await screen.findByText('Destinos de entrega')).toBeTruthy();
  });

  it('el seguimiento no repite la programación cuando ya la explica', async () => {
    await render(<OrderLogistics order={{ ...base, status: 'received', mode: 'pickup', scheduledFor: '2026-11-30T16:00:00.000Z' }} ocultarProgramacion />);
    expect(screen.queryByText(/Programado para/)).toBeNull();
  });
});
