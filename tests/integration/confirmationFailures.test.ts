import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seedDemo } from '../../scripts/seed';
import { adminServices } from '../../functions/src/firebase';
import { registerAttempt, simulatePayment } from '../../functions/src/payments';

// RF-10 · Fallos en cada punto de la confirmación (antes del pago, después del pago y después de crear el pedido)
// y RF-18 · suspensión que coincide con la entrega: gana la primera acción confirmada.
const base = 'http://127.0.0.1:5001/demo-unifood/us-central1/api';
const post = async (path: string, body: unknown, token?: string) => (await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();
async function login(email: string) {
  const reply = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo1234', returnSecureToken: true }) })).json();
  assert.ok(reply.idToken, email);
  return reply.idToken as string;
}
const shop = 'rest-prueba-fallos';
const key = (n: string) => `${n}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const payments = async (orderId: string) => (await adminServices().db.collection('paymentMovements').where('orderId', '==', orderId).get()).size;
async function fillCart(token: string) {
  const { version } = (await post('cart/get', {}, token)).datos;
  assert.equal((await post('cart/save', { restaurantId: shop, lines: [{ productId: 'doble', quantity: 1 }], version }, token)).codigo, 'OK');
  return (await post('cart/get', {}, token)).datos.version as number;
}

before(async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-unifood');
  await seedDemo();
  const { db } = adminServices();
  await db.doc(`restaurantes/${shop}`).set({ nombre: 'Prueba Fallos', estado: 'aprobado', activo: true, version: 1 });
  await db.doc(`restaurantes/${shop}/productos/doble`).set({ nombre: 'Doble', precioCOP: 20000, disponible: true });
  await db.doc('users/demo-restaurant').update({ restaurantId: shop });
});
after(async () => {
  const { db } = adminServices();
  await db.recursiveDelete(db.doc(`restaurantes/${shop}`));
  for (const doc of (await db.collection('orders').where('restaurantId', '==', shop).get()).docs) await doc.ref.delete();
  await seedDemo();
});

test('RF-10: corte antes del pago — no hay pedido ni cobro y reintentar con la misma clave compra una vez', async () => {
  const student = await login('student@usc.edu.co');
  await fillCart(student);
  const attemptKey = key('antes');
  assert.equal((await post('checkout/status', { attemptKey }, student)).datos.order, null);
  const placed = await post('checkout/place', { attemptKey, method: 'nequi' }, student);
  assert.equal(placed.codigo, 'OK');
  assert.equal(await payments(placed.datos.order.id), 1);
});

test('RF-10: corte después del pago y antes del pedido — reintentar crea el pedido sin cobrar dos veces', async () => {
  const student = await login('student@usc.edu.co');
  const version = await fillCart(student);
  const attemptKey = key('pagado');
  // Lo que alcanzó a hacer la confirmación interrumpida: registrar el intento y completar el pago simulado.
  assert.equal((await registerAttempt('demo-student', { attemptKey, quoteId: `cart_${shop}_pickup`, quoteVersion: Math.max(version, 1), totalCOP: 20000, method: 'nequi' })).codigo, 'OK');
  assert.equal((await simulatePayment('demo-student', attemptKey, 'success')).codigo, 'OK');
  assert.equal((await post('checkout/status', { attemptKey }, student)).datos.order, null, 'todavía no hay pedido');
  const placed = await post('checkout/place', { attemptKey, method: 'nequi' }, student);
  assert.equal(placed.codigo, 'OK');
  assert.equal(await payments(placed.datos.order.id), 1, 'un solo movimiento de pago');
});

test('RF-10: corte después de crear el pedido — consultar o repetir devuelve el mismo pedido', async () => {
  const student = await login('student@usc.edu.co');
  await fillCart(student);
  const attemptKey = key('creado');
  const first = await post('checkout/place', { attemptKey, method: 'card' }, student);
  const status = await post('checkout/status', { attemptKey }, student);
  const again = await post('checkout/place', { attemptKey, method: 'card' }, student);
  assert.equal(status.datos.order.id, first.datos.order.id);
  assert.equal(again.datos.order.id, first.datos.order.id);
  assert.equal(await payments(first.datos.order.id), 1);
  assert.equal((await adminServices().db.collection('orders').where('attemptKey', '==', attemptKey).get()).size, 1);
});

test('RF-18: si la entrega se confirmó primero, la suspensión la conserva; si la suspensión fue primero, ya no se entrega', async () => {
  const { db } = adminServices();
  const admin = await login('admin1@usc.edu.co');
  const restaurant = await login('restaurant@example.test');
  const now = new Date().toISOString();
  const order = (id: string) => ({ id, studentId: 'demo-student', restaurantId: shop, mode: 'pickup', status: 'ready', paymentMethod: 'nequi', total: 20000, paid: true, version: 1, createdAt: now, updatedAt: now });
  await db.doc('orders/CARRERA-1').set(order('CARRERA-1'));
  await db.doc('orders/CARRERA-2').set(order('CARRERA-2'));
  const delivered = await post('orders/change', { id: 'CARRERA-1', change: { type: 'advance', orderNumber: 'CARRERA-1' }, expectedVersion: 1 }, restaurant);
  assert.equal(delivered.datos.result.order.status, 'collected');
  const version = (await db.doc(`restaurantes/${shop}`).get()).data()?.version ?? 1;
  assert.equal((await post('restaurants/state', { id: shop, version, accion: 'suspender', motivo: 'Revisión' }, admin)).codigo, 'OK');
  assert.equal((await db.doc('orders/CARRERA-1').get()).data()?.status, 'collected', 'la entrega previa se conserva');
  assert.equal((await db.doc('orders/CARRERA-2').get()).data()?.status, 'cancelled', 'el pedido aún no entregado se cancela');
  const late = await post('orders/change', { id: 'CARRERA-2', change: { type: 'advance', orderNumber: 'CARRERA-2' }, expectedVersion: 1 }, restaurant);
  assert.equal(late.datos.result.ok, false, 'después de la suspensión ya no se entrega');
});
