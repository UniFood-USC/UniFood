import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { callService } from '../../src/services/client';
import { serverRatingRepository } from '../../src/services/ratings/serverRatingRepository';
import { RatingError } from '../../src/domain/ratings';
import { response } from '../../src/domain/response';
import type { Order } from '../../src/types/domain';

// RF-14 · La pantalla de valoraciones usa el servicio: guarda, consulta la propia y la vista pública.
jest.mock('../../src/services/client', () => ({ callService: jest.fn() }));
const call = jest.mocked(callService);
const order = { id: 'UC3001', studentId: 's1', restaurantId: 'rest-1', status: 'collected' } as Order;
const stored = { id: 'UC3001', orderId: 'UC3001', authorId: 's1', restaurantId: 'rest-1', authorName: 'Ana', stars: 4, commentVisibility: 'approved', createdAt: 'a', updatedAt: 'a' };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => { call.mockReset(); });

describe('serverRatingRepository', () => {
  it('guarda solo pedido, estrellas y comentario, y devuelve la valoración del servicio', async () => {
    call.mockResolvedValue(response('OK', 'Valoración guardada.', { rating: stored }));
    expect(await serverRatingRepository.save(order, { id: 's1', role: 'student' }, 'Ana', { stars: 4, comment: 'Rica' })).toEqual(stored);
    expect(call).toHaveBeenCalledWith('ratings/save', { orderId: 'UC3001', stars: 4, comment: 'Rica' });
  });

  it('traduce los rechazos del servicio a los errores que muestra la pantalla', async () => {
    call.mockResolvedValueOnce(response('VALIDACION', 'x'));
    await expect(serverRatingRepository.save(order, { id: 's1', role: 'student' }, 'Ana', { stars: 9 })).rejects.toEqual(new RatingError('invalid_input'));
    call.mockResolvedValueOnce(response('NO_AUTORIZADO', 'x'));
    await expect(serverRatingRepository.save(order, { id: 's1', role: 'student' }, 'Ana', { stars: 5 })).rejects.toEqual(new RatingError('ineligible_order'));
  });

  it('consulta la propia y la vuelve a entregar tras guardar', async () => {
    call.mockResolvedValueOnce(response('OK', 'ok', { rating: null }));
    const seen: unknown[] = [];
    const stop = serverRatingRepository.subscribeOwn('UC3001', 's1', value => seen.push(value), () => {});
    await flush();
    call.mockResolvedValueOnce(response('OK', 'ok', { rating: stored }));
    await serverRatingRepository.save(order, { id: 's1', role: 'student' }, 'Ana', { stars: 4 });
    expect(seen).toEqual([null, stored]);
    stop();
    expect(call).toHaveBeenCalledWith('ratings/mine', { orderId: 'UC3001' });
  });

  it('la vista pública y un error de conexión llegan a quien escucha', async () => {
    call.mockResolvedValueOnce(response('OK', 'ok', { ratings: [{ authorName: 'Ana', stars: 5 }] }));
    const onChange = jest.fn();
    serverRatingRepository.subscribePublic('rest-1', onChange, () => {});
    await flush();
    expect(onChange).toHaveBeenCalledWith([{ authorName: 'Ana', stars: 5 }]);
    expect(call).toHaveBeenCalledWith('ratings/public', { restaurantId: 'rest-1' });
    call.mockRejectedValueOnce(new Error('sin red'));
    const onError = jest.fn();
    serverRatingRepository.subscribePublic('rest-1', () => {}, onError);
    await flush();
    expect(onError).toHaveBeenCalled();
  });
});
