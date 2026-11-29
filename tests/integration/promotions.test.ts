import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { seedDemo } from '../../scripts/seed';

// RF-24 · Criterios de aceptación de las promociones, contra los emuladores.
const base = 'http://127.0.0.1:5001/demo-unifood/us-central1/api';
const post = async (path: string, body: object, token?: string) => (await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })).json();
async function login(email: string, password = 'Demo1234') {
  const reply = await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json();
  assert.ok(reply.idToken);
  return reply.idToken as string;
}

// Restaurante propio de la prueba, siempre abierto (sin horario). El producto «a» cuesta 20.000; los demás, 10.000.
// Cada prueba usa productos distintos para que sus asignaciones no se crucen.
const shop = 'rest-prueba-promo';
let admin: string; let student: string; let owner: string; let pizza: string;
const menu = async () => (await post('menu/list', { restaurantId: shop }, student)).datos.productos as { id: string; precioCOP: number; promocion?: { porcentaje: number; precioFinalCOP: number } }[];
const promoDe = async (id: string) => (await menu()).find(p => p.id === id)?.promocion;
const crear = async (porcentaje: number, nombre?: string) => (await post('promotions/save', { porcentaje, ...(nombre ? { nombre } : {}) }, admin)).datos.promocion as { id: string; version: number; porcentaje: number };
const asignar = (productId: string, promocionId: string, extra: object = {}, token = owner) => post('promotions/assign', { productId, promocionId, ...extra }, token);
const key = (name: string) => `${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

before(async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-unifood');
  await seedDemo();
  const db = getFirestore();
  await db.doc(`restaurantes/${shop}`).set({ nombre: 'Prueba Promo', estado: 'aprobado', activo: true });
  for (const [id, precioCOP] of [['a', 20000], ['b', 10000], ['c', 10000], ['d', 10000], ['e', 10000], ['f', 10000], ['g', 10000]] as const) await db.doc(`restaurantes/${shop}/productos/${id}`).set({ nombre: `Producto ${id}`, precioCOP, disponible: true });
  await db.doc('users/demo-restaurant').update({ restaurantId: shop });
  try { await getAuth().createUser({ uid: 'demo-restaurant-pizza', email: 'pizza@example.test', password: 'Demo1234', displayName: 'Pizza Zona' }); } catch { /* ya existe */ }
  await db.doc('users/demo-restaurant-pizza').set({ id: 'demo-restaurant-pizza', name: 'Pizza Zona', email: 'pizza@example.test', role: 'restaurant', restaurantId: 'rest-pizza', state: 'active', version: 1, sessionVersion: 1, createdAt: '2026-10-04T00:00:00Z' });
  admin = await login('admin1@usc.edu.co'); student = await login('student@usc.edu.co'); owner = await login('restaurant@example.test'); pizza = await login('pizza@example.test');
});
after(async () => { await getFirestore().recursiveDelete(getFirestore().doc(`restaurantes/${shop}`)); await seedDemo(); });

test('RF-24 · criterio 5: estudiantes y restaurantes no crean, modifican ni desactivan promociones del catálogo', async () => {
  const promo = await crear(10);
  for (const ruta of ['promotions/save', 'promotions/state']) assert.equal((await post(ruta, { porcentaje: 10 })).codigo, 'SESION_REQUERIDA');
  for (const token of [student, owner]) {
    assert.equal((await post('promotions/save', { porcentaje: 10 }, token)).codigo, 'NO_AUTORIZADO');
    assert.equal((await post('promotions/save', { id: promo.id, porcentaje: 80 }, token)).codigo, 'NO_AUTORIZADO');
    assert.equal((await post('promotions/state', { id: promo.id, activa: false }, token)).codigo, 'NO_AUTORIZADO');
  }
  assert.equal((await post('promotions/list', {}, student)).codigo, 'NO_AUTORIZADO');
  assert.equal((await post('promotions/assign', { productId: 'a', promocionId: promo.id }, admin)).codigo, 'NO_AUTORIZADO', 'el administrador no asigna promociones a productos');
  const intacta = (await post('promotions/list', {}, admin)).datos.promociones.find((p: { id: string }) => p.id === promo.id);
  assert.deepEqual([intacta.porcentaje, intacta.activa, intacta.version], [10, true, 1]);
});

test('RF-24 · criterios 1, 2 y 6: el administrador mantiene varias promociones enteras de 5 a 90 %', async () => {
  for (const porcentaje of [5, 90]) assert.equal((await post('promotions/save', { porcentaje }, admin)).codigo, 'OK');
  for (const porcentaje of [4, 91, 0, 5.5, 89.9, '10', null]) {
    const rechazo = await post('promotions/save', { porcentaje }, admin);
    assert.equal(rechazo.codigo, 'VALIDACION', `rechaza ${String(porcentaje)}`);
    assert.ok(rechazo.datos.errores.porcentaje);
  }
  const promo = await crear(15, 'Quincena');
  const editada = await post('promotions/save', { id: promo.id, version: promo.version, nombre: 'Quincena', porcentaje: 25 }, admin);
  assert.equal(editada.codigo, 'OK');
  assert.deepEqual([editada.datos.promocion.porcentaje, editada.datos.promocion.version], [25, 2]);
  assert.equal((await post('promotions/save', { id: promo.id, version: 1, porcentaje: 30 }, admin)).codigo, 'CONFLICTO_VERSION');
  assert.equal((await post('promotions/save', { id: promo.id, porcentaje: 91 }, admin)).codigo, 'VALIDACION');
  const lista = (await post('promotions/list', {}, admin)).datos.promociones as { porcentaje: number }[];
  assert.ok(lista.length >= 3);
  assert.ok(lista.every(p => Number.isInteger(p.porcentaje) && p.porcentaje >= 5 && p.porcentaje <= 90));
});

test('RF-24 · criterios 3, 4, 7 y 8: el restaurante elige del catálogo, el menú refleja cada producto y el porcentaje no se cambia', async () => {
  const diez = await crear(10); const veinte = await crear(20);
  assert.equal((await asignar('a', diez.id)).codigo, 'OK');
  assert.equal((await asignar('b', veinte.id)).codigo, 'OK');
  assert.deepEqual(await promoDe('a'), { porcentaje: 10, precioFinalCOP: 18000 });
  assert.deepEqual(await promoDe('b'), { porcentaje: 20, precioFinalCOP: 8000 });
  assert.equal(await promoDe('c'), undefined, 'un producto sin asignación no tiene descuento');
  // El restaurante no puede fijar ni cambiar el porcentaje.
  for (const clave of ['porcentaje', 'descuento', 'discountPercent']) assert.equal((await asignar('c', diez.id, { [clave]: 90 })).codigo, 'VALIDACION');
  assert.equal(await promoDe('c'), undefined);
  // Solo ve las activas del catálogo y no puede editarlas.
  const visibles = (await post('promotions/list', {}, owner)).datos.promociones as { activa: boolean }[];
  assert.ok(visibles.length >= 2 && visibles.every(p => p.activa));
  // Un producto de otro restaurante, o una promoción inexistente, no se tocan.
  assert.equal((await asignar('a', diez.id, {}, pizza)).codigo, 'NO_AUTORIZADO');
  assert.equal((await asignar('a', diez.id, { restaurantId: 'rest-pizza' })).codigo, 'NO_AUTORIZADO');
  assert.equal((await asignar('c', 'no-existe')).codigo, 'VALIDACION');
  assert.equal((await asignar('no-existe', diez.id)).codigo, 'NO_AUTORIZADO');
});

test('RF-24 · criterios 8, 14, 15 y 16: una sola promoción por producto, fechas válidas y sin superposición', async () => {
  const p = await crear(10); const q = await crear(30);
  assert.equal((await asignar('c', p.id, { desde: '2099-01-10 00:00', hasta: '2099-01-20 00:00' })).codigo, 'OK');
  // Sin acumulación: ninguna otra promoción puede solaparse con ese periodo.
  for (const periodo of [{ desde: '2099-01-15 00:00' }, { desde: '2099-01-12 00:00', hasta: '2099-01-14 00:00' }, { desde: '2099-01-01 00:00' }, {}]) {
    assert.equal((await asignar('c', q.id, periodo)).codigo, 'CONFLICTO_PROMOCION', JSON.stringify(periodo));
  }
  // Contigua: puede empezar exactamente cuando termina la otra, y terminar justo cuando empieza otra.
  assert.equal((await asignar('c', q.id, { desde: '2099-01-20 00:00', hasta: '2099-01-25 00:00' })).codigo, 'OK');
  assert.equal((await asignar('c', q.id, { desde: '2099-01-05 00:00', hasta: '2099-01-10 00:00' })).codigo, 'OK');
  // Fin igual o anterior al inicio, o fechas que no existen.
  for (const periodo of [{ desde: '2099-03-01', hasta: '2099-03-01' }, { desde: '2099-03-02', hasta: '2099-03-01' }, { desde: '2099-02-30' }, { hasta: 'pronto' }]) {
    assert.equal((await asignar('b', p.id, periodo)).codigo, 'VALIDACION', JSON.stringify(periodo));
  }
});

test('RF-24 · criterio 15: dos asignaciones simultáneas del mismo producto no quedan superpuestas', async () => {
  const p = await crear(10); const q = await crear(40);
  const [x, y] = await Promise.all([asignar('g', p.id, { desde: '2098-01-01', hasta: '2098-06-01' }), asignar('g', q.id, { desde: '2098-03-01', hasta: '2098-09-01' })]);
  assert.deepEqual([x.codigo, y.codigo].sort(), ['CONFLICTO_PROMOCION', 'OK']);
  const propias = (await post('promotions/assignments', { productId: 'g' }, owner)).datos.asignaciones as unknown[];
  assert.equal(propias.length, 1, 'solo una de las dos quedó guardada');
});

test('RF-24 · criterios 9, 10, 13 y 14: vigencia en hora de Colombia, inicio inclusivo, fin exclusivo y sin vencimiento', async () => {
  const p = await crear(50);
  // 2099-06-01 00:00 en Colombia son las 05:00 UTC; el fin 08:30 son las 13:30 UTC.
  const programada = await asignar('d', p.id, { desde: '2099-06-01', hasta: '2099-06-02 08:30' });
  assert.equal(programada.codigo, 'OK');
  assert.equal(programada.datos.asignacion.desde, '2099-06-01T05:00:00.000Z');
  assert.equal(programada.datos.asignacion.hasta, '2099-06-02T13:30:00.000Z');
  assert.equal(programada.datos.asignacion.estado, 'programada');
  assert.equal(await promoDe('d'), undefined, 'aún no empieza');
  // Una vigencia que ya terminó no se aplica.
  assert.equal((await asignar('d', p.id, { desde: '2020-01-01', hasta: '2020-02-01' })).codigo, 'OK');
  assert.equal(await promoDe('d'), undefined, 'ya venció');
  // Sin inicio empieza al asignarla; sin fin se mantiene hasta retirarla o desactivarla.
  const abierta = await asignar('e', p.id);
  assert.equal(abierta.codigo, 'OK');
  assert.equal(abierta.datos.asignacion.hasta, null);
  assert.equal(abierta.datos.asignacion.estado, 'vigente');
  assert.deepEqual(await promoDe('e'), { porcentaje: 50, precioFinalCOP: 5000 });
  assert.equal((await asignar('e', p.id, { desde: '2099-01-01' })).codigo, 'CONFLICTO_PROMOCION', 'sin vencimiento ocupa el producto');
  // Sin inicio y con un fin que ya pasó, el fin no es posterior al inicio.
  assert.equal((await asignar('f', p.id, { hasta: '2020-01-01' })).codigo, 'VALIDACION');
});

test('RF-24 · criterios 10 y 12: retirar quita solo el descuento de ese producto y no limita los usos', async () => {
  const db = getFirestore();
  await db.recursiveDelete(db.collection('asignacionesPromocion')); await db.recursiveDelete(db.collection('bloqueosPromocion'));
  const diez = await crear(10); const veinte = await crear(20);
  const a = await asignar('a', diez.id); const b = await asignar('b', veinte.id);
  assert.deepEqual([await promoDe('a'), await promoDe('b')].map(x => x?.porcentaje), [10, 20]);
  assert.equal((await post('promotions/retire', { id: a.datos.asignacion.id }, pizza)).codigo, 'NO_AUTORIZADO', 'otro restaurante no retira');
  assert.equal((await post('promotions/retire', { id: a.datos.asignacion.id }, student)).codigo, 'NO_AUTORIZADO');
  const retirada = await post('promotions/retire', { id: a.datos.asignacion.id }, owner);
  assert.equal(retirada.codigo, 'OK');
  assert.equal(retirada.datos.asignacion.estado, 'retirada');
  assert.equal(await promoDe('a'), undefined, 'desaparece el descuento de a');
  assert.equal((await promoDe('b'))?.porcentaje, 20, 'b conserva el suyo');
  // Retirar libera el producto: otra promoción puede empezar de inmediato.
  assert.equal((await asignar('a', veinte.id)).codigo, 'OK');
  // Sin límite de usos: el mismo estudiante compra varias veces con el descuento.
  for (let i = 0; i < 3; i++) {
    const { version } = (await post('cart/get', {}, student)).datos;
    assert.equal((await post('cart/save', { restaurantId: shop, lines: [{ productId: 'b', quantity: 2 }], version }, student)).codigo, 'OK');
    const pedido = await post('checkout/place', { attemptKey: key('uso'), method: 'cash' }, student);
    assert.equal(pedido.codigo, 'OK');
    assert.equal(pedido.datos.order.total, 16000, '2 × 10.000 − 20 %');
  }
});

test('RF-24 · criterios 3, 4 y 11: el total refleja el descuento; modificar o desactivar el catálogo se propaga sin alterar pedidos confirmados', async () => {
  const db = getFirestore();
  await db.recursiveDelete(db.collection('asignacionesPromocion')); await db.recursiveDelete(db.collection('bloqueosPromocion'));
  const promo = await crear(20);
  await asignar('a', promo.id);
  const llenar = async (lines = [{ productId: 'a', quantity: 1 }, { productId: 'c', quantity: 1 }]) => {
    const { version } = (await post('cart/get', {}, student)).datos;
    assert.equal((await post('cart/save', { restaurantId: shop, lines, version }, student)).codigo, 'OK');
  };
  // Cumple las condiciones: 20.000 − 20 % + 10.000 sin promoción.
  await llenar();
  const confirmado = await post('checkout/place', { attemptKey: key('total'), method: 'cash' }, student);
  assert.equal(confirmado.datos.order.total, 26000);
  assert.deepEqual(confirmado.datos.order.lines.map((l: { productId: string; discountPercent: number }) => [l.productId, l.discountPercent]), [['a', 20], ['c', 0]]);

  // El carrito se llena con precios del 20 % y el administrador cambia la promoción antes de pagar.
  await llenar();
  const cambio = await post('promotions/save', { id: promo.id, version: promo.version, porcentaje: 50 }, admin);
  assert.equal(cambio.codigo, 'OK'); assert.equal(cambio.datos.promocion.version, promo.version + 1);
  assert.equal((await promoDe('a'))?.porcentaje, 50, 'el menú ya refleja el cambio');
  const revisar = await post('cart/get', {}, student);
  assert.deepEqual(revisar.datos.revision, { productIds: ['a'] }, 'el carrito afectado exige revisión');
  const bloqueado = await post('checkout/place', { attemptKey: key('sin-revisar'), method: 'cash' }, student);
  assert.equal(bloqueado.codigo, 'REQUIERE_REVISION');
  // Tras revisarlo (guardar con revisado), el total usa el nuevo porcentaje.
  const { version } = revisar.datos;
  assert.equal((await post('cart/save', { ...revisar.datos.cart, version, revisado: true }, student)).codigo, 'OK');
  assert.equal((await post('cart/get', {}, student)).datos.revision, undefined);
  const nuevo = await post('checkout/place', { attemptKey: key('revisado'), method: 'cash' }, student);
  assert.equal(nuevo.codigo, 'OK'); assert.equal(nuevo.datos.order.total, 20000, '20.000 − 50 % + 10.000');

  // Desactivar la promoción la quita del menú; el pedido ya confirmado conserva su total y su descuento.
  assert.equal((await post('promotions/state', { id: promo.id, activa: false }, admin)).codigo, 'OK');
  assert.equal(await promoDe('a'), undefined);
  assert.equal((await post('promotions/assignments', { productId: 'a' }, owner)).datos.asignaciones[0].estado, 'desactivada');
  const guardado = (await db.doc(`orders/${confirmado.datos.order.id}`).get()).data()!;
  assert.equal(guardado.total, 26000);
  assert.equal(guardado.lines[0].discountPercent, 20);
  // Reactivarla restablece la aplicación de las asignaciones que ya tenía.
  assert.equal((await post('promotions/state', { id: promo.id, activa: true }, admin)).codigo, 'OK');
  assert.equal((await promoDe('a'))?.porcentaje, 50);
  // Una promoción desactivada no se puede asignar.
  await post('promotions/state', { id: promo.id, activa: false }, admin);
  assert.equal((await asignar('b', promo.id)).codigo, 'VALIDACION');
});
