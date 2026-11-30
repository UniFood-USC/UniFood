import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import MenuScreen from '../../src/features/student/menu/MenuScreen';
import RestaurantsAdminScreen from '../../src/features/admin/RestaurantsAdminScreen';
import RestaurantRatings from '../../src/features/ratings/RestaurantRatings';
import RatingsModeration from '../../src/features/ratings/RatingsModeration';
import { RatingSummary, loadRatingSummaries } from '../../src/features/ratings/RatingSummary';
import { RestaurantCard } from '../../src/features/student/restaurants/RestaurantCard';
import RestaurantsScreen from '../../src/features/student/restaurants/RestaurantsScreen';
import { response } from '../../src/domain/response';

// RF-14 · Valoraciones públicas en el menú del restaurante y moderación administrativa.
describe('valoraciones públicas del restaurante', () => {
  const publicas = [{ authorName: 'Ana', stars: 5, comment: 'Excelente' }, { authorName: 'Usuario eliminado', stars: 3 }];

  it('muestra promedio, cantidad, nombre de pila, estrellas y comentario aprobado', async () => {
    const service = jest.fn(async () => response('OK', 'ok', { ratings: publicas }));
    await render(<RestaurantRatings restaurantId="rest-1" service={service} />);
    expect(await screen.findByText('4,0 de 5 · 2 valoraciones')).toBeTruthy();
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(screen.getByLabelText('5 de 5 estrellas')).toBeTruthy();
    expect(screen.getByText('Excelente')).toBeTruthy();
    expect(screen.getByText('Usuario eliminado')).toBeTruthy();
    expect(service).toHaveBeenCalledWith('ratings/public', { restaurantId: 'rest-1' });
  });

  it('sin valoraciones lo informa', async () => {
    await render(<RestaurantRatings restaurantId="rest-1" service={jest.fn(async () => response('OK', 'ok', { ratings: [] }))} />);
    expect(await screen.findByText('Este restaurante aún no tiene valoraciones.')).toBeTruthy();
  });

  it('un error se informa y se reintenta al pulsar', async () => {
    const service = jest.fn().mockRejectedValueOnce(new Error('sin red')).mockResolvedValue(response('OK', 'ok', { ratings: publicas }));
    await render(<RestaurantRatings restaurantId="rest-1" service={service as never} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Excelente')).toBeTruthy();
  });
});

describe('moderación de valoraciones (administración)', () => {
  const visibles = [
    { id: 'UC1', authorName: 'Ana', stars: 5, comment: 'Excelente', commentVisibility: 'approved' },
    { id: 'UC2', authorName: 'Luis', stars: 1, comment: 'Grosero', commentVisibility: 'hidden' },
    { id: 'UC3', authorName: 'Eva', stars: 4, commentVisibility: 'approved' },
  ];
  const servicio = () => jest.fn(async (accion: string, input: { visibility?: string }) => accion === 'ratings/moderation'
    ? response('OK', 'ok', { ratings: visibles }) : response('OK', 'Visibilidad actualizada.', { visibility: input.visibility }));

  it('lista los comentarios con su estado, incluidos los ocultos', async () => {
    await render(<RatingsModeration restaurantId="rest-1" service={servicio() as never} />);
    expect(await screen.findByText('Excelente')).toBeTruthy();
    expect(screen.getByText('Grosero')).toBeTruthy();
    expect(screen.getByLabelText('Comentario de Ana: visible')).toBeTruthy();
    expect(screen.getByLabelText('Comentario de Luis: oculto')).toBeTruthy();
  });

  it('oculta y aprueba comentarios; sin comentario no hay nada que moderar', async () => {
    const service = servicio();
    await render(<RatingsModeration restaurantId="rest-1" service={service as never} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Ocultar comentario de Ana' }));
    expect(service).toHaveBeenCalledWith('ratings/visibility', { id: 'UC1', visibility: 'hidden' });
    expect(await screen.findByLabelText('Comentario de Ana: oculto')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Aprobar comentario de Luis' }));
    expect(service).toHaveBeenCalledWith('ratings/visibility', { id: 'UC2', visibility: 'approved' });
    expect(screen.queryByRole('button', { name: /comentario de Eva/ })).toBeNull();
  });

  it('un rechazo del servicio se muestra y no cambia el estado', async () => {
    const service = jest.fn(async (accion: string) => accion === 'ratings/moderation'
      ? response('OK', 'ok', { ratings: visibles }) : response('NO_AUTORIZADO', 'Solo un administrador modera valoraciones.'));
    await render(<RatingsModeration restaurantId="rest-1" service={service as never} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Ocultar comentario de Ana' }));
    expect(await screen.findByText('Solo un administrador modera valoraciones.')).toBeTruthy();
    expect(screen.getByLabelText('Comentario de Ana: visible')).toBeTruthy();
  });
});

// Conexión según la lámina (vista 7): el menú tiene pestañas Menú, Información y Opiniones, y el
// resumen «★ 4,8 (120)» bajo el nombre. La administración modera dentro del detalle de cada restaurante.
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));

describe('conexión con las pantallas', () => {
  const menu = { restaurante: { id: 'rest-1', nombre: 'Burger Campus', disponible: false, proximaApertura: 'Mañana 07:00' }, productos: [{ id: 'doble', nombre: 'Doble', precioCOP: 20000, disponible: true }] };
  const renderMenu = () => render(<MenuScreen restaurantId="rest-1" service={jest.fn(async () => response('OK', 'ok', menu))}
    resumen={<Text>Resumen de calificación</Text>} opiniones={<Text>Bloque de opiniones</Text>} />);

  it('el menú abre en la pestaña Menú con el resumen bajo el nombre', async () => {
    await renderMenu();
    expect(await screen.findByText('Doble')).toBeTruthy();
    expect(screen.getByText('Resumen de calificación')).toBeTruthy();
    for (const tab of ['Menú', 'Información', 'Opiniones']) expect(screen.getByRole('tab', { name: tab })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Menú' }).props.accessibilityState).toEqual({ selected: true });
    expect(screen.queryByText('Bloque de opiniones')).toBeNull();
  });

  it('Opiniones muestra las valoraciones y oculta los productos', async () => {
    await renderMenu();
    await fireEvent.press(await screen.findByRole('tab', { name: 'Opiniones' }));
    expect(screen.getByText('Bloque de opiniones')).toBeTruthy();
    expect(screen.queryByText('Doble')).toBeNull();
    expect(screen.getByText('Resumen de calificación')).toBeTruthy();
  });

  it('Información muestra si atiende y cuándo abre', async () => {
    await renderMenu();
    await fireEvent.press(await screen.findByRole('tab', { name: 'Información' }));
    expect(screen.getByText('No atiende en este momento. Abre Mañana 07:00.')).toBeTruthy();
    expect(screen.queryByText('Doble')).toBeNull();
  });

  it('el detalle de un restaurante en administración incluye su moderación', async () => {
    const pendiente = {
      id: 'rest-nuevo', nombre: 'Sabores Nuevos', descripcion: 'Comida casera', ubicacion: 'Bloque A', telefono: '3001234567', correo: 'nuevo@example.test',
      estado: 'pendiente', version: 1, horario: {}, cierresEspeciales: [], condicion: 'pendiente', disponible: false, acciones: ['aprobar'],
    };
    const moderacion = jest.fn((id: string) => <Text>Moderación de {id}</Text>);
    await render(<RestaurantsAdminScreen service={jest.fn(async () => response('OK', 'ok', { restaurantes: [pendiente] })) as never} moderacion={moderacion} />);
    expect(screen.queryByText(/Moderación de/)).toBeNull();
    await fireEvent.press(await screen.findByRole('button', { name: /Sabores Nuevos, Pendiente de aprobación/ }));
    expect(screen.getByText('Moderación de rest-nuevo')).toBeTruthy();
  });
});

describe('resumen de calificación (lámina, vistas 6 y 7)', () => {
  it('se muestra como «★ 4,8 (120)» con una etiqueta legible', async () => {
    await render(<RatingSummary resumen={{ promedio: 4.8, cantidad: 120 }} />);
    expect(screen.getByText('★ 4,8 (120)')).toBeTruthy();
    expect(screen.getByLabelText('Calificación 4,8 de 5, 120 valoraciones')).toBeTruthy();
  });

  it('sin valoraciones no se muestra', async () => {
    await render(<RatingSummary resumen={{ promedio: 0, cantidad: 0 }} />);
    expect(screen.queryByText(/★/)).toBeNull();
    await render(<RatingSummary />);
    expect(screen.queryByText(/★/)).toBeNull();
  });

  it('la tarjeta del restaurante incluye su resumen', async () => {
    await render(<RestaurantCard restaurant={{ id: 'rest-1', nombre: 'Pizza Zona', disponible: true }} resumen={{ promedio: 4.6, cantidad: 98 }} />);
    expect(screen.getByText('★ 4,6 (98)')).toBeTruthy();
  });

  it('el listado pasa a cada tarjeta su resumen', async () => {
    const restaurants = [{ id: 'rest-1', nombre: 'Pizza Zona', disponible: true }, { id: 'rest-2', nombre: 'Café', disponible: true }];
    await render(<RestaurantsScreen service={jest.fn(async () => response('OK', 'ok', { restaurants })) as never} resumenes={{ 'rest-1': { promedio: 4.6, cantidad: 98 } }} />);
    expect(await screen.findByText('★ 4,6 (98)')).toBeTruthy();
    expect(screen.getAllByText(/★/)).toHaveLength(1);
  });

  it('los resúmenes se piden al servicio una vez', async () => {
    const service = jest.fn(async () => response('OK', 'ok', { resumenes: { 'rest-1': { promedio: 4.6, cantidad: 98 } } }));
    expect(await loadRatingSummaries(service)).toEqual({ 'rest-1': { promedio: 4.6, cantidad: 98 } });
    expect(service).toHaveBeenCalledWith('ratings/summaries', {});
    expect(await loadRatingSummaries(jest.fn(async () => response('SERVICIO_NO_DISPONIBLE', 'x')))).toEqual({});
  });
});
