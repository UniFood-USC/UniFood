import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { emailKey } from '../functions/src/identity';
import { readAdminControl } from '../functions/src/adminControl';
import { seedMenus } from './seed-menu';
import type { Order } from '../src/types/domain';

export async function seedDemo() {
  if (process.env.GCLOUD_PROJECT !== 'demo-unifood' || !process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Los datos ficticios solo se crean en los emuladores demo-unifood.');
  }
  if (!getApps().length) initializeApp({ projectId: 'demo-unifood' });
  const users = [
    { id: 'demo-admin-1', email: 'admin1@usc.edu.co', name: 'Administrador Demo Uno', role: 'admin' },
    { id: 'demo-admin-2', email: 'admin2@example.test', name: 'Administrador Demo Dos', role: 'admin' },
    { id: 'demo-student', email: 'student@usc.edu.co', name: 'Estudiante Demo', role: 'student' },
    { id: 'demo-restaurant', email: 'restaurant@example.test', name: 'Restaurante Demo', role: 'restaurant', restaurantId: 'rest-burger' },
    // RF-22 · Cuentas para probar el registro pendiente y la corrección de un registro rechazado.
    { id: 'demo-restaurant-nuevo', email: 'pendiente@example.test', name: 'Sabores Nuevos', role: 'restaurant', restaurantId: 'rest-nuevo' },
    { id: 'demo-restaurant-rechazado', email: 'rechazado@example.test', name: 'Cocina Rechazada', role: 'restaurant', restaurantId: 'rest-rechazado' },
  ];
  for (const user of users) {
    try { await getAuth().createUser({ uid: user.id, email: user.email, password: 'Demo1234', displayName: user.name }); }
    catch (error) { if ((error as { code: string }).code !== 'auth/uid-already-exists') throw error; }
    const db = getFirestore();
    await db.runTransaction(async tx => {
      const ref = db.doc(`users/${user.id}`);
      const old = (await tx.get(ref)).data();
      const control = user.role === 'admin' ? await readAdminControl(tx, db) : null;
      // La cuenta de restaurante administra Burger Campus: el servicio de pedidos filtra por este campo.
      tx.set(ref, { ...user, state: 'active', version: 1, sessionVersion: 1, createdAt: '2026-10-04T00:00:00Z' });
      tx.set(db.doc(`emailReservations/${emailKey(user.email)}`), { userId: user.id });
      if (control) tx.set(control.ref, { activeCount: control.activeCount + (old?.role === 'admin' && old.state === 'active' ? 0 : 1), version: control.version + 1 });
    });
  }
  // El estudiante demo empieza con el carrito vacío: cada demo arranca desde el menú.
  await getFirestore().doc('carts/demo-student').set({ userId: 'demo-student', restaurantId: null, lines: [], version: 1, updatedAt: '2026-10-04T00:00:00Z' });
  await seedRestaurants();
  await seedMenus();   // RF-06: sin esto los restaurantes quedarían sin ningún producto
  await seedOrders();
}

export async function seedMenus() {
  const db = getFirestore();
  const menus: Record<string, Array<{ id: string; nombre: string; precioCOP: number; disponible: boolean; promocion?: { porcentaje: number; precioFinalCOP: number } }>> = {
    'rest-burger': [
      { id: 'doble', nombre: 'Doble', precioCOP: 20000, disponible: true, promocion: { porcentaje: 15, precioFinalCOP: 17000 } },
      { id: 'papas', nombre: 'Papas', precioCOP: 6000, disponible: true },
      { id: 'gaseosa', nombre: 'Gaseosa', precioCOP: 4000, disponible: true },
      { id: 'clasica', nombre: 'Clásica', precioCOP: 16000, disponible: true },
    ],
    'rest-pizza': [
      { id: 'pizza-carnes', nombre: 'Pizza carnes', precioCOP: 18000, disponible: true },
      { id: 'pizza-hawaiana', nombre: 'Pizza hawaiana', precioCOP: 17000, disponible: true },
      { id: 'pizza-vegetariana', nombre: 'Pizza vegetariana', precioCOP: 16000, disponible: false },
    ],
    'rest-sazon': [
      { id: 'almuerzo-corriente', nombre: 'Almuerzo corriente', precioCOP: 14000, disponible: true },
      { id: 'sopa-casa', nombre: 'Sopa de la casa', precioCOP: 7000, disponible: true },
    ],
    'rest-cafe': [
      { id: 'cafe', nombre: 'Café', precioCOP: 4500, disponible: true },
      { id: 'sandwich', nombre: 'Sándwich', precioCOP: 8000, disponible: true },
      { id: 'tostada', nombre: 'Tostada', precioCOP: 6000, disponible: true },
    ],
    'rest-fruta': [
      { id: 'ensalada-frutas', nombre: 'Ensalada de frutas', precioCOP: 9000, disponible: true },
      { id: 'jugo-natural', nombre: 'Jugo natural', precioCOP: 6000, disponible: true },
    ],
    'rest-arepas': [
      { id: 'arepa-carne', nombre: 'Arepa de carne', precioCOP: 12000, disponible: true },
      { id: 'arepa-pollo', nombre: 'Arepa de pollo', precioCOP: 11000, disponible: true },
    ],
  };
  await Promise.all(Object.entries(menus).flatMap(([restaurantId, products]) =>
    products.map(product => db.doc(`menus/${restaurantId}/products/${product.id}`).set(product)),
  ));
}

// Pedidos de ejemplo guardados (colección orders, con la forma de Order del módulo de pedidos)
// para que el seguimiento, los estados y las ventas se prueben con datos persistidos. Crear
// pedidos desde la compra llegará después; estos solo sirven a la demo y a las pruebas.
export async function seedOrders(now = Date.now()) {
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const history = (steps: [string, number][]) => Object.fromEntries(steps.map(([status, minutes]) => [status, at(minutes)]));
  const base = { studentId: 'demo-student', restaurantId: 'rest-burger', paymentMethod: 'nequi', total: 23250, paid: true, version: 1 } as const;
  const orders: Order[] = [
    { ...base, id: 'UC2001', mode: 'pickup', status: 'received', statusHistory: history([['received', 2]]), createdAt: at(2), updatedAt: at(2) },
    { ...base, id: 'UC2002', mode: 'delivery', status: 'preparing', estimateMinutes: 20, estimatedReadyAt: at(-12),
      statusHistory: history([['received', 15], ['preparing', 8]]), createdAt: at(15), updatedAt: at(8) },
    { ...base, id: 'UC2003', mode: 'pickup', status: 'ready', paymentMethod: 'cash', paid: false, total: 18000,
      statusHistory: history([['received', 30], ['preparing', 25], ['ready', 3]]), createdAt: at(30), updatedAt: at(3) },
    { ...base, id: 'UC2004', mode: 'pickup', status: 'collected',
      statusHistory: history([['received', 240], ['preparing', 230], ['ready', 220], ['collected', 210]]), createdAt: at(240), updatedAt: at(210) },
    { ...base, id: 'UC2005', mode: 'delivery', status: 'delivered',
      statusHistory: history([['received', 1500], ['preparing', 1490], ['ready', 1480], ['on_the_way', 1470], ['delivered', 1460]]), createdAt: at(1500), updatedAt: at(1460) },
    { ...base, id: 'UC2006', mode: 'pickup', status: 'cancelled', cancelledBy: 'restaurant', cancelReason: 'Producto agotado',
      refund: { amount: 23250, at: at(2890) }, statusHistory: history([['received', 2900], ['cancelled', 2890]]), createdAt: at(2900), updatedAt: at(2890) },
    { ...base, id: 'UC2007', restaurantId: 'rest-pizza', mode: 'pickup', status: 'collected', total: 18000,
      statusHistory: history([['received', 3000], ['preparing', 2990], ['ready', 2980], ['collected', 2970]]), createdAt: at(3000), updatedAt: at(2970) },
  ];
  const db = getFirestore();
  await Promise.all(orders.map(({ id, ...order }) => db.doc(`orders/${id}`).set(order)));
}

// RF-04 · Restaurantes ficticios del campus (colección `restaurantes`).
// Aprobados y activos: 6 (el listado muestra más de 5, con abiertos y cerrados según la hora).
// NO deben aparecer: uno inactivo, uno pendiente, uno suspendido y uno eliminado.
// ownerId y ownerEmail simulan campos privados que el servicio nunca debe exponer.
const tramo = (abre: string, cierra: string) => ({ abre, cierra });
const semana = (dias: string[], abre: string, cierra: string) => Object.fromEntries(dias.map(dia => [dia, tramo(abre, cierra)]));
const LUN_SAB = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const LUN_VIE = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes'];
const logo = (texto: string) => `https://placehold.co/160x160/C8440A/FFFFFF/png?text=${texto}`;

export async function seedRestaurants() {
  const db = getFirestore();
  const restaurantes = [
    { id: 'rest-burger', nombre: 'Burger Campus', logo: logo('BC'), estado: 'aprobado', activo: true, horario: semana(LUN_SAB, '07:00', '20:00') },
    { id: 'rest-pizza', nombre: 'Pizza Zona', logo: logo('PZ'), estado: 'aprobado', activo: true, horario: semana(LUN_SAB, '11:00', '21:00') },
    { id: 'rest-sazon', nombre: 'Sazón USC', logo: logo('SU'), estado: 'aprobado', activo: true, horario: semana(LUN_VIE, '06:30', '15:00') },
    { id: 'rest-cafe', nombre: 'Café Universitario', estado: 'aprobado', activo: true, horario: semana(LUN_SAB, '06:00', '19:00') },
    // Sin horario definido: disponible mientras esté activo (siempre hay uno abierto en la demo).
    { id: 'rest-fruta', nombre: 'Fruta Fresca', estado: 'aprobado', activo: true },
    { id: 'rest-arepas', nombre: 'Arepas del Valle', logo: logo('AV'), estado: 'aprobado', activo: true, horario: semana(LUN_VIE, '07:00', '16:00') },
    // No se listan para el estudiante.
    { id: 'rest-wok', nombre: 'Wok Express', logo: logo('WE'), estado: 'aprobado', activo: false, horario: semana(LUN_SAB, '10:00', '18:00') },
    { id: 'rest-nuevo', nombre: 'Sabores Nuevos', estado: 'pendiente', activo: true, horario: semana(LUN_VIE, '08:00', '17:00') },
    { id: 'rest-rechazado', nombre: 'Cocina Rechazada', estado: 'rechazado', activo: true, motivoRechazo: 'Falta indicar la ubicación exacta dentro del campus.', horario: semana(LUN_VIE, '09:00', '15:00') },
    { id: 'rest-baja', nombre: 'Taquería Suspendida', estado: 'suspendido', activo: true },
    { id: 'rest-eliminado', nombre: 'Fonda Cerrada', estado: 'eliminado', activo: false },
  ];
  // Cuentas propietarias (una por establecimiento). El resto simula establecimientos sin cuenta asociada.
  const propietarios: Record<string, string> = { 'rest-burger': 'demo-restaurant', 'rest-pizza': 'demo-restaurant-pizza', 'rest-nuevo': 'demo-restaurant-nuevo', 'rest-rechazado': 'demo-restaurant-rechazado' };
  const correos: Record<string, string> = { 'rest-burger': 'restaurant@example.test', 'rest-pizza': 'pizza@example.test', 'rest-nuevo': 'pendiente@example.test', 'rest-rechazado': 'rechazado@example.test' };
  for (const { id, ...datos } of restaurantes) {
    await db.doc(`restaurantes/${id}`).set({
      descripcion: `Comida de ${datos.nombre} para la comunidad USC.`, ubicacion: 'Cafetería central, primer piso', telefono: '3001234567',
      correo: correos[id] ?? `${id}@example.test`, cierresEspeciales: [], cierreTemporal: null, motivoRechazo: null, version: 1,
      ...datos, ...(propietarios[id] ? { ownerId: propietarios[id] } : {}),
    });
  }
}

// La ruta usa \ en Windows y / en Linux/macOS. Los valores por defecto son los de los emuladores
// y solo se aplican al correr `npm run seed`: seedDemo() sigue negándose a tocar un proyecto real.
if (/[\\/]seed\.ts$/.test(process.argv[1] ?? '')) {
  process.env.GCLOUD_PROJECT ??= 'demo-unifood';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
  seedDemo().then(() => console.log('Seis identidades, once restaurantes y sus menús ficticios preparados en demo-unifood.')).catch(error => { console.error(error.message); process.exitCode = 1; });
}
