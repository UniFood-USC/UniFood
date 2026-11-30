import type { DocumentData } from 'firebase-admin/firestore';
import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { response } from '../../src/domain/response';
import { createClock } from '../../src/domain/clock';
import { validateCartSave, type StoredCart } from '../../src/domain/cart';
import { productosConCambioDePromocion } from '../../src/domain/promotions';
import { descuentosVigentes } from './promotions';

// RF-07 · Carrito por cuenta (carts/{userId}). La cuenta sale siempre de la sesión
// comprobada, así que nadie consulta ni modifica el carrito de otra persona.
// Cerrar sesión no lo borra; se vacía al confirmar la compra.
async function studentCart(authorization: string | undefined) {
  const actor = await checkedIdentity(authorization, {});
  return actor.role === 'student' ? adminServices().db.doc(`carts/${actor.id}`) : null;
}

const current = (data: DocumentData | undefined) => ({
  cart: (data ? { restaurantId: data.restaurantId, lines: data.lines } : { restaurantId: null, lines: [] }) as StoredCart,
  version: (data?.version ?? 0) as number,
});

// RF-24 · Una promoción puede cambiar, vencer o retirarse mientras el producto está en el carrito. El carrito guarda el
// descuento que el estudiante aceptó por producto (`descuentos`); si el vigente ya es otro, la consulta lo avisa en
// `revision` (solo cuando hay algo que revisar) y el cobro se detiene hasta que el estudiante lo acepte.
export async function readCart(authorization: string | undefined) {
  const ref = await studentCart(authorization);
  if (!ref) return response('NO_AUTORIZADO', 'Solo los estudiantes tienen carrito.');
  const data = (await ref.get()).data();
  const stored = current(data);
  const restaurantId = stored.cart.restaurantId;
  if (!restaurantId || !stored.cart.lines.length) return response('OK', 'Carrito consultado.', stored);
  const actuales = await descuentosVigentes(adminServices().db, restaurantId, stored.cart.lines.map(line => line.productId), createClock().now());
  const cambiados = productosConCambioDePromocion(data?.descuentos, actuales);
  return response('OK', 'Carrito consultado.', cambiados.length ? { ...stored, revision: { productIds: cambiados } } : stored);
}

// Con varios dispositivos prevalece el último cambio confirmado: un cambio hecho
// sobre una versión anterior no se aplica y recibe el carrito vigente para revisarlo.
export async function saveCart(authorization: string | undefined, input: unknown) {
  const ref = await studentCart(authorization);
  if (!ref) return response('NO_AUTORIZADO', 'Solo los estudiantes tienen carrito.');
  let change;
  try { change = validateCartSave(input); }
  catch (error) { return response('VALIDACION', (error as Error).message); }
  if (change.cart.restaurantId) {
    const { db } = adminServices();
    const restaurant = await db.doc(`restaurantes/${change.cart.restaurantId}`).get();
    if (!restaurant.exists || restaurant.data()?.estado !== 'aprobado' || restaurant.data()?.activo !== true) {
      return response('VALIDACION', 'El restaurante no está disponible.');
    }
    const productIds = change.cart.lines.map(line => line.productId);
    const snapshots = await Promise.all(productIds.map(id => db.doc(`menus/${change.cart.restaurantId}/products/${id}`).get()));
    if (snapshots.some((snapshot, index) =>
      !snapshot.exists || snapshot.data()?.disponible !== true || snapshot.id !== productIds[index])) {
      return response('VALIDACION', 'Hay un producto agotado o que ya no pertenece al menú.');
    }
  }
  const { db } = adminServices();
  const actuales = change.cart.restaurantId
    ? await descuentosVigentes(db, change.cart.restaurantId, change.cart.lines.map(line => line.productId), createClock().now())
    : {};
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const stored = current(snapshot.data());
    if (stored.version !== change.version) return response('CONFLICTO_VERSION', 'Tu carrito cambió en otro dispositivo.', stored);
    const version = stored.version + 1;
    // RF-24 · Un producto que ya estaba en el carrito conserva el descuento que el estudiante aceptó, salvo que confirme
    // la revisión (`revisado`); un producto nuevo se acepta con el descuento que ve al agregarlo.
    const previos = (stored.cart.restaurantId === change.cart.restaurantId ? snapshot.data()?.descuentos : undefined) as Record<string, unknown> | undefined;
    const descuentos = Object.fromEntries(change.cart.lines.map(({ productId }) =>
      [productId, !change.revisado && typeof previos?.[productId] === 'number' ? previos[productId] : actuales[productId] ?? 0]));
    tx.set(ref, { ...change.cart, userId: ref.id, version, updatedAt: createClock().now().toISOString(), descuentos });
    return response('OK', 'Carrito guardado.', { cart: change.cart, version });
  });
}
