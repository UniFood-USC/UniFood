import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { getFirestore } from 'firebase-admin/firestore';
import { seedDemo } from '../../scripts/seed';
import type { Order } from '../../src/types/domain';

// RF-14 · Valoraciones guardadas en el servicio: una por pedido elegible, proyección pública
// sin datos privados, moderación administrativa y anonimato al eliminar la cuenta del autor.
const base = 'http://127.0.0.1:5001/demo-unifood/us-central1/api';
const post = async (path: string, body: object, token?: string) => (await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();
async function login(email: string) {
  const reply = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo1234', returnSecureToken: true }) })).json();
  assert.ok(reply.idToken);
  return reply.idToken as string;
}
const shop = 'rest-resenas';
const order = (id: string, o: Partial<Order> = {}): Order => ({
  id, studentId: 'demo-student', restaurantId: shop, mode: 'pickup', status: 'collected', paymentMethod: 'nequi',
  total: 12000, paid: true, version: 4, createdAt: '2026-11-20T15:00:00.000Z', updatedAt: '2026-11-20T15:30:00.000Z', ...o,
});

before(async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-unifood');
  await seedDemo();
  const db = getFirestore();
  await db.recursiveDelete(db.collection('ratings'));
  await Promise.all([
    db.doc('orders/RES-1').set(order('RES-1')),
    db.doc('orders/RES-2').set(order('RES-2', { mode: 'delivery', status: 'delivered' })),
    db.doc('orders/RES-EN-CURSO').set(order('RES-EN-CURSO', { status: 'preparing' })),
    db.doc('orders/RES-AJENO').set(order('RES-AJENO', { studentId: 'otro-estudiante' })),
  ]);
});

test('RF-14: el autor de un pedido recogido o entregado guarda una valoración y la edita sin duplicarla', async () => {
  const student = await login('student@usc.edu.co');
  const first = await post('ratings/save', { orderId: 'RES-1', stars: 4, comment: '  Muy rica  ' }, student);
  assert.equal(first.codigo, 'OK');
  assert.equal(first.datos.rating.stars, 4);
  assert.equal(first.datos.rating.comment, 'Muy rica');
  const edited = await post('ratings/save', { orderId: 'RES-1', stars: 5 }, student);
  assert.equal(edited.codigo, 'OK');
  assert.equal(edited.datos.rating.stars, 5);
  assert.equal(edited.datos.rating.comment, undefined);
  assert.equal(edited.datos.rating.createdAt, first.datos.rating.createdAt);
  assert.equal((await getFirestore().collection('ratings').where('orderId', '==', 'RES-1').get()).size, 1);
  assert.equal((await post('ratings/save', { orderId: 'RES-2', stars: 3 }, student)).codigo, 'OK', 'entregado al salón también se valora');
  const mine = await post('ratings/mine', { orderId: 'RES-1' }, student);
  assert.equal(mine.datos.rating.stars, 5);
  assert.equal((await post('ratings/mine', { orderId: 'RES-EN-CURSO' }, student)).datos.rating, null);
});

test('RF-14: no se valora un pedido ajeno, en curso o inexistente, ni con datos inválidos', async () => {
  const student = await login('student@usc.edu.co');
  for (const orderId of ['RES-AJENO', 'RES-EN-CURSO', 'NO-EXISTE']) {
    assert.equal((await post('ratings/save', { orderId, stars: 5 }, student)).codigo, 'NO_AUTORIZADO', orderId);
  }
  for (const stars of [0, 6, 4.5, '5']) {
    assert.equal((await post('ratings/save', { orderId: 'RES-1', stars }, student)).codigo, 'VALIDACION', String(stars));
  }
  assert.equal((await post('ratings/save', { orderId: 'RES-1', stars: 5, comment: 'x'.repeat(501) }, student)).codigo, 'VALIDACION');
  assert.equal((await post('ratings/save', { orderId: 'RES-1', stars: 5, authorId: 'otro' }, student)).codigo, 'VALIDACION');
  assert.equal((await post('ratings/save', { orderId: 'RES-1', stars: 5 }, await login('restaurant@example.test'))).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('ratings/save', { orderId: 'RES-1', stars: 5 })).codigo, 'SESION_REQUERIDA');
});

test('RF-14: la vista pública muestra nombre de pila y estrellas, sin correo, pedido ni comentario oculto', async () => {
  const student = await login('student@usc.edu.co');
  const admin = await login('admin1@usc.edu.co');
  await post('ratings/save', { orderId: 'RES-1', stars: 5, comment: 'Excelente' }, student);
  const shown = await post('ratings/public', { restaurantId: shop }, student);
  assert.equal(shown.codigo, 'OK');
  const one = shown.datos.ratings.find((r: { comment?: string }) => r.comment === 'Excelente');
  assert.deepEqual(one, { authorName: 'Estudiante', stars: 5, comment: 'Excelente' });
  assert.ok(!JSON.stringify(shown.datos).includes('RES-1'), 'sin número de pedido');
  assert.ok(!JSON.stringify(shown.datos).includes('@'), 'sin correo');

  const listed = await post('ratings/moderation', { restaurantId: shop }, admin);
  assert.equal(listed.codigo, 'OK');
  const target = listed.datos.ratings.find((r: { id: string }) => r.id === 'RES-1');
  assert.equal(target.comment, 'Excelente');
  assert.equal((await post('ratings/visibility', { id: 'RES-1', visibility: 'hidden' }, admin)).codigo, 'OK');
  const hidden = (await post('ratings/public', { restaurantId: shop }, student)).datos.ratings;
  assert.ok(hidden.some((r: { stars: number; comment?: string }) => r.stars === 5 && r.comment === undefined), 'ocultar conserva las estrellas');
  assert.ok(!JSON.stringify(hidden).includes('Excelente'));

  await post('ratings/save', { orderId: 'RES-1', stars: 4, comment: 'Lo edité' }, student);
  assert.ok(!JSON.stringify((await post('ratings/public', { restaurantId: shop }, student)).datos).includes('Lo edité'), 'editar no lo vuelve público');
  assert.equal((await post('ratings/visibility', { id: 'RES-1', visibility: 'approved' }, admin)).codigo, 'OK');
  assert.ok(JSON.stringify((await post('ratings/public', { restaurantId: shop }, student)).datos).includes('Lo edité'));
});

test('RF-14: solo un administrador modera, y solo comentarios existentes', async () => {
  const student = await login('student@usc.edu.co');
  const restaurant = await login('restaurant@example.test');
  const admin = await login('admin1@usc.edu.co');
  assert.equal((await post('ratings/visibility', { id: 'RES-1', visibility: 'hidden' }, student)).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('ratings/visibility', { id: 'RES-1', visibility: 'hidden' }, restaurant)).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('ratings/moderation', { restaurantId: shop }, restaurant)).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('ratings/visibility', { id: 'RES-2', visibility: 'hidden' }, admin)).codigo, 'VALIDACION', 'RES-2 no tiene comentario');
  assert.equal((await post('ratings/visibility', { id: 'NO-EXISTE', visibility: 'hidden' }, admin)).codigo, 'VALIDACION');
  assert.equal((await post('ratings/visibility', { id: 'RES-1', visibility: 'otro' }, admin)).codigo, 'VALIDACION');
});

test('RF-14/RF-21: al eliminar la cuenta del autor sus estrellas quedan como «Usuario eliminado» y se respeta la moderación', async () => {
  const db = getFirestore();
  const admin = await login('admin1@usc.edu.co');
  const email = `autor.${Date.now()}@usc.edu.co`;
  const id = (await post('users/create', { name: 'Autora Temporal Pérez', email, role: 'student', password: 'Demo1234', confirmPassword: 'Demo1234' }, admin)).datos.profile.id;
  await db.doc('orders/RES-AUTORA').set(order('RES-AUTORA', { studentId: id }));
  const author = await login(email);
  assert.equal((await post('ratings/save', { orderId: 'RES-AUTORA', stars: 2, comment: 'Frío' }, author)).codigo, 'OK');
  assert.ok(JSON.stringify((await post('ratings/public', { restaurantId: shop }, author)).datos).includes('"Autora"'));
  await post('ratings/visibility', { id: 'RES-AUTORA', visibility: 'hidden' }, admin);

  assert.equal((await post('users/delete', { id }, admin)).codigo, 'OK');
  const stored = (await db.doc('ratings/RES-AUTORA').get()).data();
  assert.equal(stored?.authorId, null);
  assert.equal(stored?.authorName, 'Usuario eliminado');
  assert.equal(stored?.commentVisibility, 'hidden');
  const shown = (await post('ratings/public', { restaurantId: shop }, await login('student@usc.edu.co'))).datos.ratings;
  assert.ok(shown.some((r: { authorName: string; stars: number; comment?: string }) => r.authorName === 'Usuario eliminado' && r.stars === 2 && r.comment === undefined));
  assert.ok(!JSON.stringify(shown).includes('Autora'));
});

test('RF-14: el resumen por restaurante da promedio y cantidad, y requiere sesión', async () => {
  const student = await login('student@usc.edu.co');
  const result = await post('ratings/summaries', {}, student);
  assert.equal(result.codigo, 'OK');
  const stored = (await getFirestore().collection('ratings').where('restaurantId', '==', shop).get()).docs.map(doc => doc.data().stars as number);
  const promedio = Math.round((stored.reduce((a, b) => a + b, 0) / stored.length) * 10) / 10;
  assert.deepEqual(result.datos.resumenes[shop], { promedio, cantidad: stored.length });
  assert.equal(result.datos.resumenes['rest-sin-valoraciones'], undefined);
  assert.equal((await post('ratings/summaries', {})).codigo, 'SESION_REQUERIDA');
  assert.equal((await post('ratings/summaries', { extra: 1 }, student)).codigo, 'VALIDACION');
});
