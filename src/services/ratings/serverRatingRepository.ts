import { callService } from '../client';
import { RatingError, type PublicRating, type Rating } from '../../domain/ratings';
import type { RatingRepository } from './ratingRepository';

// RF-14 · Valoraciones guardadas en el servicio. El nombre del autor, el restaurante y la
// elegibilidad los decide el servidor con el pedido real; la app solo envía estrellas y comentario.
type Own = { orderId: string; onChange: (rating: Rating | null) => void };
const ownListeners = new Set<Own>();

function failure(codigo: string): RatingError {
  return new RatingError(codigo === 'VALIDACION' ? 'invalid_input' : codigo === 'NO_AUTORIZADO' ? 'ineligible_order' : 'not_found');
}

function fetchInto<T>(load: () => Promise<T>, onChange: (value: T) => void, onError: (error: Error) => void) {
  let active = true;
  load().then(value => { if (active) onChange(value); })
    .catch(error => { if (active) onError(error instanceof Error ? error : new Error('No pudimos cargar las valoraciones.')); });
  return () => { active = false; };
}

export const serverRatingRepository: RatingRepository = {
  async save(order, _actor, _authorName, input) {
    const { stars, comment } = (input ?? {}) as { stars?: unknown; comment?: unknown };
    const result = await callService<{ rating: Rating }>('ratings/save', { orderId: order.id, stars, ...(comment !== undefined ? { comment } : {}) });
    if (result.codigo !== 'OK' || !result.datos) throw failure(result.codigo);
    const { rating } = result.datos;
    for (const listener of ownListeners) if (listener.orderId === order.id) listener.onChange(rating);
    return rating;
  },

  subscribeOwn(orderId, _studentId, onChange, onError) {
    const listener = { orderId, onChange };
    ownListeners.add(listener);
    const stop = fetchInto(async () => {
      const result = await callService<{ rating: Rating | null }>('ratings/mine', { orderId });
      if (result.codigo !== 'OK' || !result.datos) throw new Error(result.mensaje);
      return result.datos.rating;
    }, onChange, onError);
    return () => { stop(); ownListeners.delete(listener); };
  },

  subscribePublic(restaurantId, onChange, onError) {
    return fetchInto(async () => {
      const result = await callService<{ ratings: PublicRating[] }>('ratings/public', { restaurantId });
      if (result.codigo !== 'OK' || !result.datos) throw new Error(result.mensaje);
      return result.datos.ratings;
    }, onChange, onError);
  },

  async setCommentVisibility(ratingId, visibility) {
    const result = await callService<{ visibility: Rating['commentVisibility'] }>('ratings/visibility', { id: ratingId, visibility });
    if (result.codigo !== 'OK' || !result.datos) throw failure(result.codigo);
    return { id: ratingId, commentVisibility: result.datos.visibility } as Rating;
  },

  // La anonimización ocurre en el servicio al eliminar la cuenta (RF-21), no desde la app.
  async anonymizeAuthor() { throw new RatingError('not_allowed'); },
};
