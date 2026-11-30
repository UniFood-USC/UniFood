import { fireEvent, render, screen } from '@testing-library/react-native';
import SearchScreen from '../../src/features/student/search/SearchScreen';
import { buscarPlatos } from '../../src/domain/dishSearch';
import { response } from '../../src/domain/response';

// RF-05 · Pestaña Buscar: restaurantes y platos del campus, sin distinguir tildes ni mayúsculas.
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));

const burger = { id: 'rest-burger', nombre: 'Burger Campus', disponible: true };
const cafe = { id: 'rest-cafe', nombre: 'Café Universitario', disponible: false, proximaApertura: 'Mañana 06:00' };
const menus: Record<string, object[]> = {
  'rest-burger': [
    { id: 'doble', nombre: 'Doble', precioCOP: 20000, disponible: true, promocion: { porcentaje: 15, precioFinalCOP: 17000 } },
    { id: 'sencilla', nombre: 'Sencilla', precioCOP: 14000, disponible: false },
  ],
  'rest-cafe': [{ id: 'cafe-leche', nombre: 'Café con leche', precioCOP: 3500, disponible: true }],
};
const servicio = () => jest.fn(async (accion: string, input: { restaurantId?: string }) => accion === 'restaurants/list'
  ? response('OK', 'ok', { restaurants: [burger, cafe] })
  : response('OK', 'ok', { restaurante: input.restaurantId === 'rest-cafe' ? cafe : burger, productos: menus[input.restaurantId!] }));
const buscar = async (texto: string) => { await fireEvent.changeText(await screen.findByLabelText('Buscar restaurantes o platos'), texto); };

describe('buscarPlatos', () => {
  const platos = [
    { producto: { id: 'doble', nombre: 'Doble', precioCOP: 20000, disponible: true }, restaurante: burger },
    { producto: { id: 'cafe-leche', nombre: 'Café con leche', precioCOP: 3500, disponible: true }, restaurante: cafe },
  ];
  it('coincide por subcadena sin tildes ni mayúsculas', () => {
    expect(buscarPlatos(platos, '  CAFE ').map(p => p.producto.id)).toEqual(['cafe-leche']);
    expect(buscarPlatos(platos, 'obl').map(p => p.producto.id)).toEqual(['doble']);
  });
  it('vacío o sin coincidencias no devuelve platos', () => {
    expect(buscarPlatos(platos, '   ')).toEqual([]);
    expect(buscarPlatos(platos, 'sushi')).toEqual([]);
  });
});

describe('pantalla Buscar', () => {
  beforeEach(() => mockPush.mockClear());

  it('con el campo vacío orienta al estudiante', async () => {
    await render(<SearchScreen service={servicio() as never} />);
    expect(await screen.findByText('Escribe el nombre de un restaurante o de un plato.')).toBeTruthy();
  });

  it('encuentra restaurantes y platos por separado, con su precio y restaurante', async () => {
    await render(<SearchScreen service={servicio() as never} />);
    await buscar('cafe');
    expect(await screen.findByText('Café Universitario')).toBeTruthy();
    expect(screen.getByText('Café con leche')).toBeTruthy();
    expect(screen.getByText('$3.500 · Café Universitario')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Restaurantes (1)' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Platos (1)' })).toBeTruthy();
  });

  it('muestra el precio con promoción y omite los agotados', async () => {
    await render(<SearchScreen service={servicio() as never} />);
    await buscar('doble');
    expect(await screen.findByText('$17.000 · Burger Campus')).toBeTruthy();
    await buscar('sencilla');
    expect(await screen.findByText('No encontramos restaurantes ni platos con «sencilla».')).toBeTruthy();
  });

  it('abrir un plato lleva a su detalle en su restaurante', async () => {
    await render(<SearchScreen service={servicio() as never} />);
    await buscar('doble');
    await fireEvent.press(await screen.findByRole('button', { name: /Doble/ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/product/[productId]', params: { productId: 'doble', restaurantId: 'rest-burger' } });
  });

  it('un error al cargar se informa y se reintenta', async () => {
    const service = servicio();
    service.mockRejectedValueOnce(new Error('sin red'));
    await render(<SearchScreen service={service as never} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Reintentar' }));
    await buscar('doble');
    expect(await screen.findByText('Doble')).toBeTruthy();
  });
});
