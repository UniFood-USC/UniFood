import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seedDemo } from '../../scripts/seed';
import { adminServices } from '../../functions/src/firebase';

// RF-25 · Entrega al salón y RF-26 · Pedidos programados, contra los emuladores.
const base = 'http://127.0.0.1:5001/demo-unifood/us-central1/api';
const post = async (path: string, body: unknown, token?: string) => (await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();
async function login(email: string) {
  const reply = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo1234', returnSecureToken: true }) })).json();
  assert.ok(reply.idToken);
  return reply.idToken as string;
}
const shop = 'rest-prueba-entrega';
const key = (n: string) => `${n}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const config = { domicilio: { activo: true, bloques: ['1', '6'], tarifaCOP: 2000 }, cupoProgramados: 1 };

async function fillCart(token: string) {
  const { version } = (await post('cart/get', {}, token)).datos;
  assert.equal((await post('cart/save', { restaurantId: shop, lines: [{ productId: 'doble', quantity: 1 }], version }, token)).codigo, 'OK');
}
async function prepareShop(extra: object = {}) {
  const { db } = adminServices();
  await db.doc(`restaurantes/${shop}`).set({ nombre: 'Prueba Entrega', estado: 'aprobado', activo: true, ...extra });
  await db.doc(`restaurantes/${shop}/productos/doble`).set({ nombre: 'Doble', precioCOP: 20000, disponible: true, promocion: { porcentaje: 10 } });
  await db.doc('users/demo-restaurant').update({ restaurantId: shop });
}

before(async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-unifood');
  await seedDemo();
  await prepareShop();
});
after(async () => {
  const { db } = adminServices();
  await db.recursiveDelete(db.doc(`restaurantes/${shop}`));
  for (const doc of (await db.collection('orders').where('restaurantId', '==', shop).get()).docs) await doc.ref.delete();
  await seedDemo();
});

test('RF-25/RF-26: el restaurante configura domicilio (bloques y tarifa) y cupo de programados; nadie más puede', async () => {
  const restaurant = await login('restaurant@example.test');
  assert.equal((await post('restaurants/fulfillment', config, await login('student@usc.edu.co'))).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('restaurants/fulfillment', { ...config, cupoProgramados: -1 }, restaurant)).codigo, 'VALIDACION');
  const saved = await post('restaurants/fulfillment', config, restaurant);
  assert.equal(saved.codigo, 'OK');
  assert.deepEqual((await adminServices().db.doc(`restaurantes/${shop}`).get()).data()?.entrega, config);
  assert.deepEqual((await post('restaurants/fulfillment-get', {}, restaurant)).datos.config, config);
});

test('RF-25: el estudiante ve la tarifa y solo los bloques cubiertos con salones habilitados', async () => {
  const student = await login('student@usc.edu.co');
  const options = await post('checkout/options', { restaurantId: shop }, student);
  assert.equal(options.codigo, 'OK');
  assert.equal(options.datos.inmediato, true);
  assert.equal(options.datos.domicilio.tarifaCOP, 2000);
  assert.deepEqual(options.datos.domicilio.bloques.map((b: { id: string }) => b.id), ['1', '6']);
  assert.ok(options.datos.domicilio.bloques[1].salones.includes('6310'));
  assert.ok(options.datos.horarios.length > 0);
});

test('RF-25: la entrega al salón exige bloque y salón válidos y suma la tarifa sin descuento', async () => {
  const student = await login('student@usc.edu.co');
  await fillCart(student);
  for (const [destino, mensaje] of [
    [{ bloque: '6' }, 'Elige el bloque y después el salón.'],
    [{ bloque: '1', salon: '6310' }, 'Ese salón no pertenece al bloque elegido.'],
    [{ bloque: '2', salon: '2405' }, 'Ese bloque no está habilitado para entregas.'],
  ] as const) {
    const r = await post('checkout/place', { attemptKey: key('malo'), method: 'nequi', mode: 'delivery', destino }, student);
    assert.equal(r.codigo, 'VALIDACION'); assert.equal(r.mensaje, mensaje);
  }
  const placed = await post('checkout/place', { attemptKey: key('salon'), method: 'nequi', mode: 'delivery', destino: { bloque: '6', salon: '6310' } }, student);
  assert.equal(placed.codigo, 'OK');
  const order = placed.datos.order;
  assert.equal(order.mode, 'delivery');
  assert.deepEqual(order.destino, { bloque: '6', bloqueNombre: 'Bloque 6 — Bienestar e Ingeniería', salon: '6310' });
  assert.equal(order.deliveryFeeCOP, 2000);
  assert.equal(order.total, 18000 + 2000, '20.000 − 10 % + 2.000 de domicilio sin descuento');
  const seen = (await post('orders/get', { id: order.id }, await login('restaurant@example.test'))).datos.order;
  assert.deepEqual(seen.destino, order.destino, 'el restaurante ve el bloque y el salón');
});

test('RF-25: la salida exige traslado de 1 a 60 minutos y un incidente mantiene el pedido en camino', async () => {
  const { db } = adminServices();
  const restaurant = await login('restaurant@example.test');
  const now = new Date().toISOString();
  await db.doc('orders/UCENTREGA').set({ id: 'UCENTREGA', studentId: 'demo-student', restaurantId: shop, mode: 'delivery', status: 'ready', paymentMethod: 'nequi',
    total: 20000, paid: true, version: 1, destino: { bloque: '6', bloqueNombre: 'Bloque 6', salon: '6310' }, createdAt: now, updatedAt: now });
  const change = async (c: object, v: number) => (await post('orders/change', { id: 'UCENTREGA', change: c, expectedVersion: v }, restaurant)).datos.result;
  assert.equal((await change({ type: 'advance' }, 1)).error, 'invalid_transit');
  assert.equal((await change({ type: 'advance', transitMinutes: 61 }, 1)).error, 'invalid_transit');
  const out = await change({ type: 'advance', transitMinutes: 15 }, 1);
  assert.equal(out.order.status, 'on_the_way');
  assert.equal(out.order.transitMinutes, 15);
  assert.ok(out.order.estimatedArrivalAt);
  const incident = await change({ type: 'incident', note: 'Salón cerrado' }, 2);
  assert.equal(incident.ok, true);
  assert.equal(incident.order.status, 'on_the_way');
  assert.equal(incident.order.incidents[0].note, 'Salón cerrado');
  assert.equal((await change({ type: 'incident', note: '' }, 3)).error, 'invalid_incident');
  const stored = (await db.doc('orders/UCENTREGA').get()).data();
  assert.equal(stored?.destino.salon, '6310', 'el destino se conserva');
});

test('RF-26: programar guarda el horario, respeta el cupo y se permite con el restaurante cerrado', async () => {
  const student = await login('student@usc.edu.co');
  const [first] = (await post('checkout/options', { restaurantId: shop }, student)).datos.horarios as string[];
  await fillCart(student);
  assert.equal((await post('checkout/place', { attemptKey: key('mal'), method: 'card', scheduledFor: '2026-01-01T10:07:00.000Z' }, student)).codigo, 'VALIDACION');
  const placed = await post('checkout/place', { attemptKey: key('prog'), method: 'card', scheduledFor: first }, student);
  assert.equal(placed.codigo, 'OK');
  assert.equal(placed.datos.order.scheduledFor, first);
  assert.equal(placed.datos.order.status, 'received');
  await fillCart(student);
  const full = await post('checkout/place', { attemptKey: key('lleno'), method: 'card', scheduledFor: first }, student);
  assert.equal(full.codigo, 'SIN_CUPO');
  assert.ok(!(await post('checkout/options', { restaurantId: shop }, student)).datos.horarios.includes(first), 'el intervalo lleno deja de ofrecerse');

  // Cerrado ahora (cierre temporal de 3 horas): no hay pedido inmediato, pero sí reserva posterior.
  await adminServices().db.doc(`restaurantes/${shop}`).update({ cierreTemporal: { hasta: new Date(Date.now() + 3 * 3_600_000).toISOString() } });
  const closed = (await post('checkout/options', { restaurantId: shop }, student)).datos;
  assert.equal(closed.inmediato, false);
  assert.ok(Date.parse(closed.horarios[0]) >= Date.now() + 3 * 3_600_000 - 15 * 60_000);
  assert.equal((await post('checkout/place', { attemptKey: key('cerrado'), method: 'card' }, student)).codigo, 'RESTAURANTE_CERRADO');
  const later = await post('checkout/place', { attemptKey: key('despues'), method: 'card', scheduledFor: closed.horarios[0] }, student);
  assert.equal(later.codigo, 'OK');
  await adminServices().db.doc(`restaurantes/${shop}`).update({ cierreTemporal: null });
});

test('RF-26: el restaurante recibe un recordatorio 30 minutos antes de un programado, una sola vez', async () => {
  const { db } = adminServices();
  const restaurant = await login('restaurant@example.test');
  const now = new Date();
  const soon = new Date(now.getTime() + 20 * 60_000).toISOString(); // siempre dentro de los 30 minutos
  await db.doc('orders/UCPROGRAMADO').set({ id: 'UCPROGRAMADO', studentId: 'demo-student', restaurantId: shop, mode: 'pickup', status: 'received', paymentMethod: 'card',
    total: 18000, paid: true, version: 1, scheduledFor: soon, createdAt: now.toISOString(), updatedAt: now.toISOString() });
  const titles = async () => (await post('notifications/list', {}, restaurant)).datos.notices.filter((n: { title: string }) => n.title === 'Pedido programado');
  assert.equal((await titles()).length, 1);
  assert.equal((await titles()).length, 1, 'consultar otra vez no lo duplica');
});

test('RF-25: la administración gestiona bloques y salones; deshabilitar no cambia pedidos anteriores', async () => {
  const admin = await login('admin1@usc.edu.co');
  const student = await login('student@usc.edu.co');
  assert.equal((await post('destinations/save', { id: '2', nombre: 'Bloque 2 — Egresados', habilitado: true, salones: [{ codigo: '2405', habilitado: true }] }, student)).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('destinations/save', { id: '2', nombre: 'B2', habilitado: true, salones: [{ codigo: '6310', habilitado: true }] }, admin)).codigo, 'VALIDACION');
  assert.equal((await post('destinations/save', { id: '2', nombre: 'Bloque 2 — Egresados', habilitado: true, salones: [{ codigo: '2405', habilitado: true }] }, admin)).codigo, 'OK');
  const list = (await post('destinations/list', {}, admin)).datos.bloques;
  assert.deepEqual(list.find((b: { id: string }) => b.id === '2').salones, [{ codigo: '2405', habilitado: true }]);
  const b6 = list.find((b: { id: string }) => b.id === '6');
  await post('destinations/save', { ...b6, salones: b6.salones.map((s: { codigo: string }) => s.codigo === '6310' ? { ...s, habilitado: false } : s) }, admin);
  await fillCart(student);
  assert.equal((await post('checkout/place', { attemptKey: key('des'), method: 'nequi', mode: 'delivery', destino: { bloque: '6', salon: '6310' } }, student)).mensaje, 'Ese salón no está habilitado para entregas.');
  assert.equal((await adminServices().db.doc('orders/UCENTREGA').get()).data()?.destino.salon, '6310');
});
