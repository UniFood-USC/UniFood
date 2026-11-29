import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { getFirestore } from 'firebase-admin/firestore';
import { seedDemo } from '../../scripts/seed';
import type { Order } from '../../src/types/domain';

const base = 'http://127.0.0.1:5001/demo-unifood/us-central1/api';
const post = async (path: string, body: object, token?: string) => {
  const reply = await fetch(`${base}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return reply.json();
};

async function token(email: string) {
  const reply = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234', returnSecureToken: true }),
  });
  const result = await reply.json();
  assert.ok(result.idToken);
  return result.idToken as string;
}

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: 'pedido-estudiante',
    studentId: 'demo-student',
    restaurantId: 'rest-burger',
    mode: 'pickup',
    status: 'received',
    paymentMethod: 'nequi',
    total: 24000,
    paid: true,
    version: 1,
    statusHistory: { received: '2026-10-12T10:00:00.000Z' },
    createdAt: '2026-10-12T10:00:00.000Z',
    updatedAt: '2026-10-12T10:00:00.000Z',
    ...overrides,
  };
}

before(async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-unifood');
  await seedDemo();
  const db = getFirestore();
  await Promise.all(['pedido-estudiante', 'pedido-otro-estudiante', 'pedido-otro-restaurante', 'pedido-efectivo-salon', 'pedido-efectivo-cancelar'].map(id => db.doc(`orders/${id}`).delete()));
  await db.doc('orders/pedido-estudiante').set(order());
  await db.doc('orders/pedido-otro-estudiante').set(order({ id: 'pedido-otro-estudiante', studentId: 'otro-estudiante' }));
  await db.doc('orders/pedido-otro-restaurante').set(order({
    id: 'pedido-otro-restaurante',
    studentId: 'otro-estudiante',
    restaurantId: 'rest-pizza',
  }));
  await db.doc('orders/pedido-efectivo-cancelar').set(order({ id: 'pedido-efectivo-cancelar', paymentMethod: 'cash', paid: false, total: 9000 }));
  await db.doc('orders/pedido-efectivo-salon').set(order({
    id: 'pedido-efectivo-salon', mode: 'delivery', status: 'on_the_way', paymentMethod: 'cash', paid: false, total: 18000,
  }));
});

test('el estudiante solo lista y consulta pedidos propios aunque solicite otro propietario', async () => {
  const student = await token('student@usc.edu.co');
  const result = await post('orders/list', {}, student);
  assert.equal(result.codigo, 'OK');
  const studentOrders: Order[] = result.datos.orders;
  assert.ok(studentOrders.some(item => item.id === 'pedido-estudiante'));
  assert.ok(studentOrders.every(item => item.studentId === 'demo-student'));
  assert.equal((await post('orders/list', { studentId: 'otro-estudiante' }, student)).codigo, 'NO_AUTORIZADO');
  const forbidden = await post('orders/get', { id: 'pedido-otro-estudiante' }, student);
  const missing = await post('orders/get', { id: 'pedido-no-existe' }, student);
  assert.equal(forbidden.codigo, 'NO_AUTORIZADO');
  assert.equal(forbidden.codigo, missing.codigo);
  assert.equal(forbidden.mensaje, missing.mensaje);
  assert.equal((await post('orders/get', { id: 'pedido-estudiante' })).codigo, 'SESION_REQUERIDA');
});

test('el restaurante consulta solo el restaurante asociado a su perfil', async () => {
  const restaurant = await token('restaurant@example.test');
  const result = await post('orders/list', {}, restaurant);
  assert.equal(result.codigo, 'OK');
  const restaurantOrders: Order[] = result.datos.orders;
  assert.ok(restaurantOrders.some(item => item.id === 'pedido-estudiante'));
  assert.ok(restaurantOrders.some(item => item.id === 'pedido-otro-estudiante'));
  assert.ok(restaurantOrders.every(item => item.restaurantId === 'rest-burger'));
  assert.equal((await post('orders/list', { restaurantId: 'rest-pizza' }, restaurant)).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('orders/get', { id: 'pedido-otro-restaurante' }, restaurant)).codigo, 'NO_AUTORIZADO');
});

test('el servidor deriva el actor al cambiar pedidos y bloquea cambios ajenos', async () => {
  const student = await token('student@usc.edu.co');
  const restaurant = await token('restaurant@example.test');
  const denied = await post('orders/change', {
    id: 'pedido-estudiante',
    change: { type: 'advance', estimateMinutes: 20 },
    expectedVersion: 1,
  }, student);
  assert.equal(denied.codigo, 'OK');
  assert.equal(denied.datos.result.ok, false);
  assert.equal(denied.datos.result.error, 'not_allowed');

  const changed = await post('orders/change', {
    id: 'pedido-estudiante',
    change: { type: 'advance', estimateMinutes: 20 },
    expectedVersion: 1,
  }, restaurant);
  assert.equal(changed.datos.result.ok, true);
  assert.equal(changed.datos.result.order.status, 'preparing');
  assert.equal((await getFirestore().doc('orders/pedido-estudiante').get()).data()?.updatedBy.id, 'demo-restaurant');

  const otherOrder = await post('orders/change', {
    id: 'pedido-otro-restaurante',
    change: { type: 'cancel', reason: 'Prueba' },
    expectedVersion: 1,
  }, restaurant);
  assert.equal(otherOrder.datos.result.ok, false);
  assert.equal(otherOrder.datos.result.error, 'not_found');
});

test('solo un administrador puede consultar todos los pedidos', async () => {
  const admin = await token('admin1@usc.edu.co');
  const result = await post('orders/list', {}, admin);
  assert.equal(result.codigo, 'OK');
  const ids = result.datos.orders.map((item: Order) => item.id);
  for (const id of ['pedido-estudiante', 'pedido-otro-estudiante', 'pedido-otro-restaurante']) {
    assert.ok(ids.includes(id));
  }
});

test('RF-09/RF-18: en efectivo al salón se entrega solo con el pago registrado por el restaurante y el número del estudiante', async () => {
  const student = await token('student@usc.edu.co');
  const restaurant = await token('restaurant@example.test');
  const change = async (change: object, expectedVersion: number, who = restaurant) =>
    (await post('orders/change', { id: 'pedido-efectivo-salon', change, expectedVersion }, who)).datos.result;

  const unpaid = await change({ type: 'advance', orderNumber: 'pedido-efectivo-salon' }, 1);
  assert.equal(unpaid.error, 'payment_required');
  assert.equal((await change({ type: 'registerPayment' }, 1, student)).error, 'not_allowed');
  const paid = await change({ type: 'registerPayment' }, 1);
  assert.equal(paid.ok, true);
  assert.equal(paid.order.paid, true);

  const wrong = await change({ type: 'advance', orderNumber: 'otro-numero' }, 2);
  assert.equal(wrong.error, 'number_mismatch');
  assert.equal((await change({ type: 'advance' }, 2)).error, 'number_mismatch');
  const delivered = await change({ type: 'advance', orderNumber: 'PEDIDO-EFECTIVO-SALON' }, 2);
  assert.equal(delivered.ok, true);
  assert.equal(delivered.order.status, 'delivered');
  assert.equal((await getFirestore().doc('orders/pedido-efectivo-salon').get()).data()?.status, 'delivered');
});

test('RF-18: el número de pedido enviado debe ser texto corto', async () => {
  const restaurant = await token('restaurant@example.test');
  const result = await post('orders/change', { id: 'pedido-otro-estudiante', change: { type: 'advance', orderNumber: 123 }, expectedVersion: 1 }, restaurant);
  assert.equal(result.codigo, 'VALIDACION');
});

test('RF-18: cancelar un pedido sin pagar no genera reembolso y se guarda sin campos vacíos', async () => {
  const student = await token('student@usc.edu.co');
  const cancelled = await post('orders/change', { id: 'pedido-efectivo-cancelar', change: { type: 'cancel' }, expectedVersion: 1 }, student);
  assert.equal(cancelled.codigo, 'OK');
  assert.equal(cancelled.datos.result.ok, true);
  const stored = (await getFirestore().doc('orders/pedido-efectivo-cancelar').get()).data();
  assert.equal(stored?.status, 'cancelled');
  assert.equal('refund' in (stored ?? {}), false);
  assert.equal('cancelReason' in (stored ?? {}), false);
});
