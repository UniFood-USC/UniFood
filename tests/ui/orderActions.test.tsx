import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { describe, expect, it } from '@jest/globals';
import { OrderActions } from '../../src/components/OrderActions';
import { MOCK_ACTORS, createMockRepository } from '../../src/services/orders/orderRepository';
import type { Order } from '../../src/types/domain';

// Cada test recibe su propio repositorio con datos de ejemplo limpios.
function setup() {
  const { repo } = createMockRepository();
  const get = (id: string): Order => {
    const box: { order: Order | null } = { order: null };
    repo.subscribe(id, (o) => { box.order = o; }, () => {})();
    if (!box.order) throw new Error(`No existe el pedido ${id}`);
    return box.order;
  };
  return { repo, get };
}

const startMinutes = () => screen.getByLabelText(/Tiempo estimado de preparación en minutos/);

describe('OrderActions: iniciar preparación (restaurante)', () => {
  it('pide la estimación al iniciar la preparación', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1024')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    expect(startMinutes()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Iniciar preparación' })).toBeTruthy();
  });

  it('sin minutos muestra el mensaje y no cambia el estado', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1024')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar preparación' }));
    expect(screen.getByText(/Indica el tiempo estimado/)).toBeTruthy();
    expect(get('UC1024').status).toBe('received');
  });

  it.each(['0', '181', '2.5', 'abc'])('rechaza "%s" minutos', async (value) => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1024')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.changeText(startMinutes(), value);
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar preparación' }));
    expect(screen.getByText(/Indica el tiempo estimado/)).toBeTruthy();
    expect(get('UC1024').status).toBe('received');
  });

  it('con minutos válidos pasa a en preparación con su estimación', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1024')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.changeText(startMinutes(), '20');
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar preparación' }));

    await waitFor(() => expect(get('UC1024').status).toBe('preparing'));
    expect(get('UC1024').estimateMinutes).toBe(20);
  });
});

describe('OrderActions: actualizar la estimación', () => {
  it('el restaurante actualiza los minutos de un pedido en preparación', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1028')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.changeText(screen.getByLabelText(/Nueva estimación de preparación/), '30');
    await fireEvent.press(screen.getByRole('button', { name: 'Actualizar estimación' }));

    await waitFor(() => expect(get('UC1028').estimateMinutes).toBe(30));
    expect(get('UC1028').status).toBe('preparing');
  });

  it('rechaza una estimación fuera de rango', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1028')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.changeText(screen.getByLabelText(/Nueva estimación de preparación/), '181');
    await fireEvent.press(screen.getByRole('button', { name: 'Actualizar estimación' }));
    expect(screen.getByText(/Indica el nuevo tiempo estimado/)).toBeTruthy();
    expect(get('UC1028').estimateMinutes).toBe(20);
  });
});

describe('OrderActions: según el rol', () => {
  it('el estudiante no ve la estimación ni "Iniciar preparación", pero sí puede cancelar', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1024')} actor={MOCK_ACTORS.student} repository={repo} />);
    expect(screen.queryByRole('button', { name: 'Iniciar preparación' })).toBeNull();
    expect(screen.queryByLabelText(/Tiempo estimado de preparación/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancelar pedido' })).toBeTruthy();
  });
});
// RF-09, RF-18 · El restaurante registra el efectivo y finaliza con el número que muestra el estudiante.
describe('OrderActions: efectivo y número al finalizar (restaurante)', () => {
  const numberField = () => screen.getByLabelText('Número de pedido que muestra el estudiante');

  it('con efectivo pendiente solo ofrece registrar el pago', async () => {
    const { repo, get } = setup();
    await render(<OrderActions order={get('UC1027')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    expect(screen.getByText('Registra el pago antes de confirmar la entrega.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Registrar pago' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirmar entrega' })).toBeNull();
  });

  it('tras registrar el efectivo, un número distinto no finaliza y el correcto sí', async () => {
    const { repo, get } = setup();
    const view = await render(<OrderActions order={get('UC1027')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar pago' }));
    await waitFor(() => expect(get('UC1027').paid).toBe(true));
    await view.rerender(<OrderActions order={get('UC1027')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.changeText(numberField(), 'UC9999');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar entrega' }));
    expect(screen.getByText('El número no coincide con el que muestra el estudiante.')).toBeTruthy();
    expect(get('UC1027').status).toBe('ready');
    await fireEvent.changeText(numberField(), '#uc1027');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar entrega' }));
    await waitFor(() => expect(get('UC1027').status).toBe('collected'));
  });

  it('en salón la entrega final también pide el número y lo envía al servicio', async () => {
    const { repo, get } = setup();
    await repo.change('UC1026', { type: 'advance' }, MOCK_ACTORS.restaurant, get('UC1026').version);
    await repo.change('UC1026', { type: 'advance', transitMinutes: 10 }, MOCK_ACTORS.restaurant, get('UC1026').version);
    expect(get('UC1026').status).toBe('on_the_way');
    await render(<OrderActions order={get('UC1026')} actor={MOCK_ACTORS.restaurant} repository={repo} />);
    await fireEvent.changeText(numberField(), 'UC1026');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar entrega' }));
    await waitFor(() => expect(get('UC1026').status).toBe('delivered'));
  });
});
