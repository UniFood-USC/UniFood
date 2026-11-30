import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { response } from '../../src/domain/response';
import { anonymizeRating, RatingError, saveRating, setRatingCommentVisibility, toPublicRatings, type Rating } from '../../src/domain/ratings';
import type { Order } from '../../src/types/domain';

// RF-14 · Valoraciones: una por pedido (`ratings/{pedido}`). Las reglas viven en el dominio;
// aquí se comprueba la identidad, se lee el pedido real y se guarda en transacción.
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const safeId = (value: unknown): value is string => typeof value === 'string' && !!value && !value.includes('/') && value.length <= 100;
const onlyKeys = (input: Record<string, unknown>, keys: string[]) => Object.keys(input).every(key => keys.includes(key));
const ratingsOf = async (restaurantId: string) => (await adminServices().db.collection('ratings').where('restaurantId', '==', restaurantId).get()).docs
  .map(doc => doc.data() as Rating).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export async function saveOwnRating(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'student') return response('NO_AUTORIZADO', 'Solo los estudiantes valoran pedidos.');
  if (!isRecord(input) || !onlyKeys(input, ['orderId', 'stars', 'comment']) || !safeId(input.orderId)) return response('VALIDACION', 'Revisa los datos de la valoración.');
  const { orderId, ...value } = input;
  const { db } = adminServices();
  try {
    const rating = await db.runTransaction(async tx => {
      const [orderSnapshot, profileSnapshot, ratingSnapshot] = await Promise.all([
        tx.get(db.doc(`orders/${orderId}`)), tx.get(db.doc(`users/${actor.id}`)), tx.get(db.doc(`ratings/${orderId}`)),
      ]);
      if (!orderSnapshot.exists) throw new RatingError('ineligible_order');
      const order = { ...orderSnapshot.data(), id: orderSnapshot.id } as Order;
      const saved = saveRating(order, actor, String(profileSnapshot.data()?.name ?? ''), value, ratingSnapshot.data() as Rating | undefined);
      tx.set(ratingSnapshot.ref, JSON.parse(JSON.stringify(saved)));
      return saved;
    });
    return response('OK', 'Valoración guardada.', { rating });
  } catch (error) {
    if (!(error instanceof RatingError)) throw error;
    return error.code === 'invalid_input'
      ? response('VALIDACION', 'Usa de 1 a 5 estrellas enteras y un comentario de hasta 500 caracteres.')
      : response('NO_AUTORIZADO', 'Solo puedes valorar tus pedidos recogidos o entregados.');
  }
}

export async function readOwnRating(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'student') return response('NO_AUTORIZADO', 'Solo los estudiantes consultan sus valoraciones.');
  if (!isRecord(input) || !onlyKeys(input, ['orderId']) || !safeId(input.orderId)) return response('VALIDACION', 'Indica un pedido válido.');
  const rating = (await adminServices().db.doc(`ratings/${input.orderId}`).get()).data() as Rating | undefined;
  return response('OK', 'Valoración consultada.', { rating: rating?.authorId === actor.id ? rating : null });
}

// Lo que cualquiera con sesión ve: nombre de pila, estrellas y comentario aprobado.
export async function listPublicRatings(authorization: string | undefined, input: unknown) {
  await checkedIdentity(authorization, {});
  if (!isRecord(input) || !onlyKeys(input, ['restaurantId']) || !safeId(input.restaurantId)) return response('VALIDACION', 'Indica un restaurante válido.');
  return response('OK', 'Valoraciones consultadas.', { ratings: toPublicRatings(await ratingsOf(input.restaurantId)) });
}

// Resumen por restaurante («★ 4,8 (120)» en la lámina): promedio con un decimal y cantidad.
export async function listRatingSummaries(authorization: string | undefined, input: unknown) {
  await checkedIdentity(authorization, {});
  if (input !== undefined && (!isRecord(input) || Object.keys(input).length)) return response('VALIDACION', 'Esta consulta no recibe datos.');
  const totals: Record<string, { suma: number; cantidad: number }> = {};
  for (const doc of (await adminServices().db.collection('ratings').get()).docs) {
    const { restaurantId, stars } = doc.data() as Rating;
    totals[restaurantId] = { suma: (totals[restaurantId]?.suma ?? 0) + stars, cantidad: (totals[restaurantId]?.cantidad ?? 0) + 1 };
  }
  const resumenes = Object.fromEntries(Object.entries(totals).map(([id, { suma, cantidad }]) => [id, { promedio: Math.round((suma / cantidad) * 10) / 10, cantidad }]));
  return response('OK', 'Resúmenes consultados.', { resumenes });
}

// Solo administración ve los comentarios ocultos para moderarlos; nunca el correo ni la cuenta.
export async function listForModeration(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo un administrador modera valoraciones.');
  if (!isRecord(input) || !onlyKeys(input, ['restaurantId']) || !safeId(input.restaurantId)) return response('VALIDACION', 'Indica un restaurante válido.');
  const ratings = (await ratingsOf(input.restaurantId)).map(({ id, authorName, stars, comment, commentVisibility, updatedAt }) =>
    ({ id, authorName, stars, ...(comment ? { comment } : {}), commentVisibility, updatedAt }));
  return response('OK', 'Valoraciones consultadas.', { ratings });
}

export async function changeCommentVisibility(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo un administrador modera valoraciones.');
  if (!isRecord(input) || !onlyKeys(input, ['id', 'visibility']) || !safeId(input.id) || !['approved', 'hidden'].includes(input.visibility as string)) {
    return response('VALIDACION', 'Revisa la valoración y su visibilidad.');
  }
  const { db } = adminServices();
  const ref = db.doc(`ratings/${input.id}`);
  try {
    const rating = await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data() as Rating | undefined;
      if (!current) throw new RatingError('not_found');
      const updated = setRatingCommentVisibility(current, input.visibility as Rating['commentVisibility'], actor);
      tx.set(ref, updated);
      return updated;
    });
    return response('OK', 'Visibilidad actualizada.', { visibility: rating.commentVisibility });
  } catch (error) {
    if (!(error instanceof RatingError)) throw error;
    return response('VALIDACION', 'Esa valoración no tiene un comentario para moderar.');
  }
}

// RF-21 · Al eliminar una cuenta, sus valoraciones quedan como «Usuario eliminado»
// con las mismas estrellas y moderación. Repetirlo no cambia nada más.
export async function anonymizeAuthorRatings(authorId: string) {
  const { db } = adminServices();
  const owned = await db.collection('ratings').where('authorId', '==', authorId).get();
  if (owned.empty) return;
  const batch = db.batch();
  for (const doc of owned.docs) batch.set(doc.ref, anonymizeRating(doc.data() as Rating));
  await batch.commit();
}
