import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { attemptId, refundInTransaction, registerAttempt, simulatePayment, type PurchaseAttempt } from './payments';
import { materializeNotices } from './notifications';
import { catalogo, configDe, ocupados } from './fulfillment';
import { horariosProgramables, intervaloDe, validarDestino, type ConfigEntrega, type Destino } from '../../src/domain/fulfillment';
import { cargarPromociones, conPromociones } from './promotions';
import { productosConCambioDePromocion, REVISAR_PROMOCION } from '../../src/domain/promotions';
import { response } from '../../src/domain/response';
import { createClock } from '../../src/domain/clock';
import { cartTotals, formatCOP, toProduct, type CartLine, type StoredCart } from '../../src/domain/cart';
import { aProductoMenu } from '../../src/domain/menu';
import { aRestaurantePublico } from '../../src/domain/restaurants';
import type { ProductoDoc } from '../../src/types/Menu';
import type { RestauranteDoc } from '../../src/types/Estado_Restaurante';
import type { Order, PaymentMethod } from '../../src/types/domain';

// RF-07, RF-09, RF-10 · Confirmar la compra del carrito. El total se calcula aquí con el menú
// vigente (nunca con lo que envía la app); Nequi y tarjeta se cobran con el pago simulado antes
// de crear el pedido; el efectivo queda pendiente. La clave del intento hace que repetir la
// confirmación devuelva el mismo pedido. RF-25: entrega al salón con destino validado y tarifa fija
// sin descuento. RF-26: horario programado dentro de la oferta, con el cupo comprobado en la transacción.
const FIRST_NUMBER = 3001;

export async function placeOrder(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'student') return response('NO_AUTORIZADO', 'Solo los estudiantes confirman compras.');
  const data = (input ?? {}) as Record<string, unknown>;
  if (Object.keys(data).some(key => !['attemptKey', 'method', 'mode', 'destino', 'scheduledFor', 'totalEsperado'].includes(key)) || typeof data.attemptKey !== 'string'
    || (data.mode !== undefined && data.mode !== 'pickup' && data.mode !== 'delivery')) return response('VALIDACION', 'Revisa los datos de la compra.');
  const mode = data.mode === 'delivery' ? 'delivery' : 'pickup';
  const { db } = adminServices();
  const clock = createClock();
  const attemptRef = db.doc(`purchaseAttempts/${attemptId(actor.id, data.attemptKey)}`);
  const previous = (await attemptRef.get()).data() as PurchaseAttempt | undefined;
  if (previous?.orderId) return response('OK', 'Pedido confirmado.', { order: (await db.doc(`orders/${previous.orderId}`).get()).data() });

  const cartRef = db.doc(`carts/${actor.id}`);
  const cartData = (await cartRef.get()).data();
  const cart: StoredCart = { restaurantId: cartData?.restaurantId ?? null, lines: cartData?.lines ?? [] };
  if (!cart.restaurantId || !cart.lines.length) return response('VALIDACION', 'Tu carrito está vacío.');
  const restaurantId = cart.restaurantId;
  const now = clock.now();
  const restaurant = await db.doc(`restaurantes/${restaurantId}`).get();
  const restaurantData = restaurant.data() as (Partial<RestauranteDoc> & { entrega?: ConfigEntrega }) | undefined;
  const open = restaurant.exists ? aRestaurantePublico({ id: restaurantId, data: restaurantData as Partial<RestauranteDoc> }, now) : null;
  const config = configDe(restaurantData);
  // RF-26: un programado debe ser uno de los horarios ofrecidos; un inmediato exige que atienda ahora.
  let scheduledFor: string | null = null;
  if (data.scheduledFor !== undefined && data.scheduledFor !== null) {
    scheduledFor = intervaloDe(data.scheduledFor);
    const ofrecidos = open && restaurantData ? horariosProgramables({ ahora: now, atencion: restaurantData, cupo: config.cupoProgramados, ocupados: await ocupados(db, restaurantId) }) : [];
    if (!scheduledFor || !ofrecidos.includes(scheduledFor)) {
      return response(scheduledFor && open && restaurantData && horariosProgramables({ ahora: now, atencion: restaurantData, cupo: config.cupoProgramados, ocupados: {} }).includes(scheduledFor)
        ? 'SIN_CUPO' : 'VALIDACION', scheduledFor ? 'Ese horario ya no está disponible. Elige otro.' : 'Elige un horario disponible.');
    }
  } else if (!open?.disponible) return response('RESTAURANTE_CERRADO', 'El restaurante no está atendiendo ahora. Intenta en su horario.');
  // RF-25: destino validado contra el catálogo y la cobertura del restaurante.
  let destino: Destino | null = null;
  if (mode === 'delivery') {
    const valid = validarDestino(await catalogo(db), config.domicilio, data.destino);
    if (!valid.ok) return response('VALIDACION', valid.error);
    destino = valid.destino;
  } else if (data.destino !== undefined) return response('VALIDACION', 'El destino solo aplica a la entrega al salón.');
  const deliveryFeeCOP = mode === 'delivery' ? config.domicilio.tarifaCOP : 0;
  const lines: CartLine[] = [];
  // RF-24 · Las promociones se resuelven en este instante, con las asignaciones y el catálogo vigentes.
  const promotions = await cargarPromociones(db, restaurantId);
  for (const { productId, quantity } of cart.lines) {
    const snapshot = await db.doc(`restaurantes/${restaurantId}/productos/${productId}`).get();
    const [stored] = snapshot.exists ? conPromociones([{ id: productId, data: snapshot.data() as Partial<ProductoDoc> }], promotions, now) : [];
    const product = stored ? aProductoMenu(stored, now) : null;
    if (!product?.disponible) return response('REQUIERE_REVISION', 'Un producto del carrito ya no está disponible. Revisa tu carrito.');
    const { name, priceCOP, discountPercent } = toProduct(restaurantId, product);
    lines.push({ productId, name, priceCOP, quantity, discountPercent });
  }
  // RF-24 · Si una promoción cambió o venció desde que el estudiante aceptó los precios de su carrito, no se cobra: debe revisarlo.
  const seen = cartData?.descuentos;
  if (productosConCambioDePromocion(seen, Object.fromEntries(lines.map(line => [line.productId, line.discountPercent]))).length) {
    return response('REQUIERE_REVISION', REVISAR_PROMOCION);
  }
  const { totalCOP } = cartTotals(lines, deliveryFeeCOP);
  // RF-08 · Si el precio o la promoción cambiaron desde que el estudiante revisó, no se cobra: se pide revisar.
  if (typeof data.totalEsperado === 'number' && data.totalEsperado !== totalCOP) {
    return response('REQUIERE_REVISION', `El total cambió de ${formatCOP(data.totalEsperado)} a ${formatCOP(totalCOP)}. Revisa tu compra y vuelve a confirmar.`, { totalCOP });
  }
  const quotedVersion = Number(cartData?.version ?? 0);
  const method = totalCOP > 0 ? data.method : null;
  const quoteId = [`cart_${restaurantId}`, mode, destino?.salon, scheduledFor].filter(Boolean).join('_');
  const attempt = await registerAttempt(actor.id, { attemptKey: data.attemptKey, quoteId, quoteVersion: Math.max(quotedVersion, 1), totalCOP, method });
  if (attempt.codigo !== 'OK') return attempt;
  if (attempt.datos!.attempt.plan === 'simulate') {
    const payment = await simulatePayment(actor.id, data.attemptKey, 'success');
    if (payment.codigo !== 'OK') return payment;
  }

  const result = await db.runTransaction(async tx => {
    const counterRef = db.doc('counters/orders');
    const [attemptSnapshot, cartSnapshot, counterSnapshot, conteo, profileSnapshot] = await Promise.all([
      tx.get(attemptRef), tx.get(cartRef), tx.get(counterRef), scheduledFor ? ocupados(db, restaurantId, tx) : Promise.resolve({} as Record<string, number>),
      tx.get(db.doc(`users/${actor.id}`)),
    ]);
    const stored = attemptSnapshot.data() as PurchaseAttempt;
    if (stored.orderId) return response('OK', 'Pedido confirmado.', { order: (await tx.get(db.doc(`orders/${stored.orderId}`))).data() as Order, created: false });
    // RF-09 · Si la cuenta se suspendió o eliminó durante el pago, no se confirma y el pago simulado se reembolsa.
    if (profileSnapshot.data()?.state !== 'active') {
      if (stored.paymentId) await refundInTransaction(tx, db, stored.paymentId, { reason: 'La cuenta dejó de estar activa durante el pago.' });
      return response('ACCESO_BLOQUEADO', 'Tu cuenta no está activa. No se confirmó el pedido y no se cobró.');
    }
    // RF-26: el último lugar del intervalo lo toma una sola compra; la otra se reembolsa si pagó.
    if (scheduledFor && (conteo[scheduledFor] ?? 0) >= config.cupoProgramados) {
      if (stored.paymentId) await refundInTransaction(tx, db, stored.paymentId, { reason: 'El horario se llenó durante el pago.' });
      return response('SIN_CUPO', 'Ese horario se llenó mientras confirmabas. Elige otro.');
    }
    // El carrito cambió durante el pago: no se confirma y el pago simulado se reembolsa.
    if (Number(cartSnapshot.data()?.version ?? 0) !== quotedVersion) {
      if (stored.paymentId) await refundInTransaction(tx, db, stored.paymentId, { reason: 'El carrito cambió durante el pago.' });
      return response('REQUIERE_REVISION', 'Tu carrito cambió mientras confirmabas. Revísalo y vuelve a confirmar.');
    }
    const number = Number(counterSnapshot.data()?.next ?? FIRST_NUMBER);
    const at = clock.now().toISOString();
    const order: Order & { attemptKey: string; lines: CartLine[] } = {
      id: `UC${number}`, studentId: actor.id, restaurantId, mode, status: 'received',
      ...(destino ? { destino, deliveryFeeCOP } : {}), ...(scheduledFor ? { scheduledFor } : {}),
      paymentMethod: (method ?? 'cash') as PaymentMethod, total: totalCOP, paid: stored.plan === 'simulate', version: 1,
      statusHistory: { received: at }, createdAt: at, updatedAt: at, attemptKey: data.attemptKey as string, lines,
    };
    tx.create(db.doc(`orders/${order.id}`), order);
    tx.set(counterRef, { next: number + 1 });
    tx.update(attemptRef, { orderId: order.id });
    if (stored.paymentId) tx.update(db.doc(`paymentMovements/${stored.paymentId}`), { orderId: order.id });
    tx.set(cartRef, { userId: actor.id, restaurantId: null, lines: [], descuentos: {}, version: quotedVersion + 1, updatedAt: at });
    return response('OK', 'Pedido confirmado.', { order, created: true });
  });
  if (result.codigo !== 'OK' || !result.datos) return result;
  const { order, created } = result.datos;
  if (created) {
    const staff = await db.collection('users').where('role', '==', 'restaurant').where('restaurantId', '==', restaurantId).get();
    const recipients = staff.docs.filter(doc => doc.data().state === 'active').map(doc => doc.id);
    if (recipients.length) await materializeNotices({ id: `new_order-${order.id}`, kind: 'new_order', orderId: order.id, orderNumber: order.id, recipients, occurredAt: order.createdAt });
  }
  return response('OK', 'Pedido confirmado.', { order });
}

// RF-10 · Confirmación incierta: si se perdió la respuesta, la app consulta por la misma clave y recibe el pedido
// creado o null (entonces puede reintentar con esa misma clave sin duplicar).
export async function readAttemptStatus(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'student') return response('NO_AUTORIZADO', 'Solo los estudiantes consultan sus compras.');
  const data = (input ?? {}) as Record<string, unknown>;
  if (Object.keys(data).some(key => key !== 'attemptKey') || typeof data.attemptKey !== 'string' || !data.attemptKey || data.attemptKey.includes('/') || data.attemptKey.length > 120) {
    return response('VALIDACION', 'Indica la compra que quieres consultar.');
  }
  const { db } = adminServices();
  const attempt = (await db.doc(`purchaseAttempts/${attemptId(actor.id, data.attemptKey)}`).get()).data() as PurchaseAttempt | undefined;
  const order = attempt?.orderId ? (await db.doc(`orders/${attempt.orderId}`).get()).data() ?? null : null;
  return response('OK', order ? 'Pedido encontrado.' : 'La compra no se creó.', { order });
}
