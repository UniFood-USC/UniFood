import { fireEvent, render, screen } from '@testing-library/react-native';
import PromotionsAdminScreen from '../../src/features/admin/PromotionsAdminScreen';
import { response } from '../../src/domain/response';
import { PORCENTAJE_INVALIDO } from '../../src/domain/promotions';

// RF-24 · Pantalla del catálogo administrativo.
const diez = { id: 'p10', nombre: 'Martes', porcentaje: 10, activa: true, version: 1 };
const veinte = { id: 'p20', nombre: 'Fin de mes', porcentaje: 20, activa: false, version: 3 };

function servicio(promociones = [diez, veinte]) {
  return jest.fn(async (accion: string) => accion === 'promotions/list' ? response('OK', 'Promociones consultadas.', { promociones }) : response('OK', 'Hecho.', { promocion: diez }));
}
const abrirNueva = async () => { await fireEvent.press(await screen.findByRole('button', { name: 'Nueva promoción' })); };

test('lista varias promociones con su porcentaje y estado', async () => {
  await render(<PromotionsAdminScreen service={servicio()} />);
  expect(await screen.findByText('Martes')).toBeTruthy();
  expect(screen.getByText('Fin de mes')).toBeTruthy();
  expect(screen.getByText('10 % de descuento')).toBeTruthy();
  expect(screen.getByLabelText('Estado: activa')).toBeTruthy();
  expect(screen.getByLabelText('Estado: desactivada')).toBeTruthy();
});

test('crea una promoción con un porcentaje válido', async () => {
  const service = servicio();
  await render(<PromotionsAdminScreen service={service} />);
  await abrirNueva();
  await fireEvent.changeText(screen.getByLabelText('Porcentaje de descuento'), '35');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar promoción' }));
  expect(service).toHaveBeenCalledWith('promotions/save', { porcentaje: 35 });
  expect(await screen.findByText('Hecho.')).toBeTruthy();
});

test.each(['4', '91', '10,5', '12.5', 'diez', ''])('rechaza %p sin llamar al servicio', async texto => {
  const service = servicio();
  await render(<PromotionsAdminScreen service={service} />);
  await abrirNueva();
  await fireEvent.changeText(screen.getByLabelText('Porcentaje de descuento'), texto);
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar promoción' }));
  expect(await screen.findByText(PORCENTAJE_INVALIDO)).toBeTruthy();
  expect(service).not.toHaveBeenCalledWith('promotions/save', expect.anything());
});

test('modifica el porcentaje dentro del rango enviando la versión vista', async () => {
  const service = servicio();
  await render(<PromotionsAdminScreen service={service} />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Editar Martes' }));
  await fireEvent.changeText(screen.getByLabelText('Porcentaje de descuento'), '25');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar promoción' }));
  expect(service).toHaveBeenCalledWith('promotions/save', { id: 'p10', version: 1, nombre: 'Martes', porcentaje: 25 });
});

test('desactiva y reactiva con la versión vista', async () => {
  const service = servicio();
  await render(<PromotionsAdminScreen service={service} />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Desactivar Martes' }));
  expect(service).toHaveBeenCalledWith('promotions/state', { id: 'p10', version: 1, activa: false });
  await fireEvent.press(await screen.findByRole('button', { name: 'Activar Fin de mes' }));
  expect(service).toHaveBeenCalledWith('promotions/state', { id: 'p20', version: 3, activa: true });
});

test('un rechazo del servicio se muestra y no se da por guardado', async () => {
  const service = jest.fn(async (accion: string) => accion === 'promotions/list' ? response('OK', 'ok', { promociones: [diez] }) : response('NO_AUTORIZADO', 'Solo la administración gestiona el catálogo de promociones.'));
  await render(<PromotionsAdminScreen service={service} />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Desactivar Martes' }));
  expect(await screen.findByText('Solo la administración gestiona el catálogo de promociones.')).toBeTruthy();
});
