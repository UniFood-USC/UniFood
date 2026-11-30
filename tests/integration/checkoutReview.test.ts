import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seedDemo } from '../../scripts/seed';
import { adminServices } from '../../functions/src/firebase';

// RF-08, RF-09, RF-10, RF-18, RF-21, RF-26 · Revisión ante cambios, total cero, confirmación incierta,
// suspensión del estudiante y último cupo.
const base = 'http://127.0.0.1:5001/demo-unifood/us-central1/api';
const post = async (path: string, body: unknown, token?: string) => (await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();
async function login(email: string, password = 'Demo1234') {
  const reply = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json();
  assert.ok(reply.idToken, email);
  return reply.idToken as string;
}
const shop = 'rest-prueba-revision';
const key = (n: string) => `${n}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
async function prepareShop() {
  const { db } = adminServices();
  await db.doc(`restaurantes/${shop}`).set({ nombre: 'Prueba Revisión', estado: 'aprobado', activo: true, entrega: { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 1 } });
  await db.doc(`restaurantes/${shop}/productos/doble`).set({ nombre: 'Doble', precioCOP: 20000, disponible: true });
  await db.doc('users/demo-restaurant').update({ restaurantId: shop });
}
async function fillCart(token: string, lines = [{ productId: 'doble', quantity: 1 }]) {
  const { version } = (await post('cart/get', {}, token)).datos;
  assert.equal((await post('cart/save', { restaurantId: shop, lines, version }, token)).codigo, 'OK');
}

before(async () => { assert.equal(process.env.GCLOUD_PROJECT, 'demo-unifood'); await seedDemo(); await prepareShop(); });
after(async () => {
  const { db } = adminServices();
  await db.recursiveDelete(db.doc(`restaurantes/${shop}`));
  for (const doc of (await db.collection('orders').where('restaurantId', '==', shop).get()).docs) await doc.ref.delete();
  await seedDemo();
});

test('RF-08: si el precio cambió desde que el estudiante revisó, no se cobra y se pide revisar el nuevo total', async () => {
  const student = await login('student@usc.edu.co');
  await fillCart(student);
  await adminServices().db.doc(`restaurantes/${shop}/productos/doble`).update({ precioCOP: 22000 });
  const stale = await post('checkout/place', { attemptKey: key('viejo'), method: 'nequi', totalEsperado: 20000 }, student);
  assert.equal(stale.codigo, 'REQUIERE_REVISION');
  assert.equal(stale.mensaje, 'El total cambió de $20.000 a $22.000. Revisa tu compra y vuelve a confirmar.');
  assert.equal(stale.datos.totalCOP, 22000);
  assert.equal((await adminServices().db.collection('paymentMovements').where('totalCOP', '==', 22000).get()).size, 0, 'no se cobró');
  const ok = await post('checkout/place', { attemptKey: key('nuevo'), method: 'nequi', totalEsperado: 22000 }, student);
  assert.equal(ok.codigo, 'OK');
  assert.equal(ok.datos.order.total, 22000);
  await adminServices().db.doc(`restaurantes/${shop}/productos/doble`).update({ precioCOP: 20000 });
});

test('RF-08/RF-09: un total cero se confirma sin método ni pago', async () => {
  const { db } = adminServices();
  const student = await login('student@usc.edu.co');
  // $1 con 90 % de descuento: un solo redondeo por línea deja $0.
  await db.doc(`restaurantes/${shop}/productos/cero`).set({ nombre: 'Cortesía', precioCOP: 1, disponible: true, promocion: { porcentaje: 90 } });
  await fillCart(student, [{ productId: 'cero', quantity: 1 }]);
  const placed = await post('checkout/place', { attemptKey: key('cero'), totalEsperado: 0 }, student);
  assert.equal(placed.codigo, 'OK');
  assert.equal(placed.datos.order.total, 0);
  assert.equal(placed.datos.order.paid, false);
  assert.equal((await db.collection('paymentMovements').where('orderId', '==', placed.datos.order.id).get()).size, 0);
});

test('RF-10: tras una respuesta perdida, consultar por la clave devuelve el pedido creado o permite reintentar', async () => {
  const student = await login('student@usc.edu.co');
  const unknown = await post('checkout/status', { attemptKey: key('nunca') }, student);
  assert.equal(unknown.codigo, 'OK');
  assert.equal(unknown.datos.order, null);
  await fillCart(student);
  const attemptKey = key('perdida');
  const placed = await post('checkout/place', { attemptKey, method: 'card' }, student);
  const status = await post('checkout/status', { attemptKey }, student);
  assert.equal(status.datos.order.id, placed.datos.order.id);
  assert.equal((await post('checkout/status', { attemptKey }, await login('admin1@usc.edu.co'))).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('checkout/status', { attemptKey: 'a/b' }, student)).codigo, 'VALIDACION');
});

test('RF-18/RF-21: suspender o eliminar a un estudiante cancela sus pedidos activos y reembolsa los pagados', async () => {
  const { db } = adminServices();
  const admin = await login('admin1@usc.edu.co');
  const email = `susp.${Date.now()}@usc.edu.co`;
  const id = (await post('users/create', { name: 'Estudiante Suspendido', email, role: 'student', password: 'Demo1234', confirmPassword: 'Demo1234' }, admin)).datos.profile.id;
  const now = new Date().toISOString();
  const order = (n: string, extra: object) => ({ id: n, studentId: id, restaurantId: shop, mode: 'pickup', paymentMethod: 'nequi', total: 10000, version: 1, createdAt: now, updatedAt: now, ...extra });
  await db.doc('orders/SUSP-1').set(order('SUSP-1', { status: 'preparing', paid: true }));
  await db.doc('orders/SUSP-2').set(order('SUSP-2', { status: 'received', paid: false, paymentMethod: 'cash' }));
  await db.doc('orders/SUSP-3').set(order('SUSP-3', { status: 'collected', paid: true }));
  const version = (await db.doc(`users/${id}`).get()).data()?.version;
  assert.equal((await post('users/state', { id, state: 'suspended', version }, admin)).codigo, 'OK');
  const [a, b, c] = await Promise.all(['SUSP-1', 'SUSP-2', 'SUSP-3'].map(async n => (await db.doc(`orders/${n}`).get()).data()!));
  assert.equal(a.status, 'cancelled'); assert.equal(a.refund.amount, 10000);
  assert.equal(b.status, 'cancelled'); assert.equal(b.refund, undefined);
  assert.equal(c.status, 'collected', 'un pedido ya completado no se toca');
  const notice = await db.doc(`notifications/cancelled-SUSP-1_${id}`).get();
  assert.equal(notice.exists, true, 'se avisa la cancelación');

  await db.doc('orders/SUSP-4').set(order('SUSP-4', { status: 'ready', paid: true }));
  assert.equal((await post('users/delete', { id }, admin)).codigo, 'OK');
  assert.equal((await db.doc('orders/SUSP-4').get()).data()?.status, 'cancelled', 'eliminar también cancela');
});

test('RF-26: dos compras simultáneas por el último lugar crean una sola reserva', async () => {
  const student = await login('student@usc.edu.co');
  const other = await login('pruebas.cupo@usc.edu.co').catch(() => null);
  const admin = await login('admin1@usc.edu.co');
  let second = other;
  if (!second) {
    await post('users/create', { name: 'Segundo Estudiante', email: 'pruebas.cupo@usc.edu.co', role: 'student', password: 'Demo1234', confirmPassword: 'Demo1234' }, admin);
    second = await login('pruebas.cupo@usc.edu.co');
  }
  const [slot] = (await post('checkout/options', { restaurantId: shop }, student)).datos.horarios as string[];
  await fillCart(student); await fillCart(second);
  const results = await Promise.all([student, second].map((token, i) => post('checkout/place', { attemptKey: key(`cupo${i}`), method: 'nequi', scheduledFor: slot }, token)));
  assert.deepEqual(results.map(r => r.codigo).sort(), ['OK', 'SIN_CUPO']);
  const reserved = await adminServices().db.collection('orders').where('restaurantId', '==', shop).where('scheduledFor', '==', slot).get();
  assert.equal(reserved.size, 1, 'no se excede la capacidad');
  const loser = results.find(r => r.codigo === 'SIN_CUPO');
  assert.ok(loser);
});

test('RF-26: cancelar libera el lugar una sola vez y bajar el cupo no cancela reservas existentes', async () => {
  const { db } = adminServices();
  const student = await login('student@usc.edu.co');
  const restaurant = await login('restaurant@example.test');
  const opciones = async () => (await post('checkout/options', { restaurantId: shop }, student)).datos.horarios as string[];
  const reserved = (await db.collection('orders').where('restaurantId', '==', shop).where('status', '==', 'received').get()).docs.find(d => d.data().scheduledFor)!;
  const slot = reserved.data().scheduledFor as string;
  assert.ok(!(await opciones()).includes(slot), 'lleno');
  assert.equal((await post('restaurants/fulfillment', { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 0 }, restaurant)).codigo, 'OK');
  assert.equal((await db.doc(`orders/${reserved.id}`).get()).data()?.status, 'received', 'bajar el cupo no cancela la reserva');
  await post('restaurants/fulfillment', { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 1 }, restaurant);
  const owner = reserved.data().studentId === 'demo-student' ? student : await login('pruebas.cupo@usc.edu.co');
  const cancelled = await post('orders/change', { id: reserved.id, change: { type: 'cancel' }, expectedVersion: reserved.data().version }, owner);
  assert.equal(cancelled.datos.result.ok, true);
  assert.ok((await opciones()).includes(slot), 'cancelar libera el lugar');
  const again = await post('orders/change', { id: reserved.id, change: { type: 'cancel' }, expectedVersion: reserved.data().version + 1 }, owner);
  assert.equal(again.datos.result.ok, false, 'cancelar otra vez no cambia nada');
});
