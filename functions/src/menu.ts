import type { DocumentData } from 'firebase-admin/firestore';
import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { response } from '../../src/domain/response';
import type { MenuProduct } from '../../src/domain/cart';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function publicProduct(id: string, data: DocumentData): MenuProduct | null {
  const nombre = data.nombre;
  const precioCOP = data.precioCOP;
  if (typeof nombre !== 'string' || !nombre.trim() || !Number.isInteger(precioCOP) || precioCOP < 1) return null;
  if (typeof data.disponible !== 'boolean') return null;
  const result: MenuProduct = { id, nombre: nombre.trim(), precioCOP, disponible: data.disponible };
  if (isRecord(data.promocion)) {
    const porcentaje = data.promocion.porcentaje;
    const precioFinalCOP = data.promocion.precioFinalCOP;
    if (typeof porcentaje !== 'number' || typeof precioFinalCOP !== 'number') return result;
    if (Number.isInteger(porcentaje) && porcentaje >= 5 && porcentaje <= 90 &&
      Number.isInteger(precioFinalCOP) && precioFinalCOP >= 1) {
      result.promocion = { porcentaje: porcentaje as number, precioFinalCOP: precioFinalCOP as number };
    }
  }
  return result;
}

export async function listMenu(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'student') return response('NO_AUTORIZADO', 'Solo los estudiantes consultan menús.');
  if (!isRecord(input) || Object.keys(input).some(key => key !== 'restaurantId') ||
    typeof input.restaurantId !== 'string' || !input.restaurantId) {
    return response('VALIDACION', 'Indica el restaurante del menú.');
  }
  const { db } = adminServices();
  const restaurant = await db.doc(`restaurantes/${input.restaurantId}`).get();
  if (!restaurant.exists || restaurant.data()?.estado !== 'aprobado' || restaurant.data()?.activo !== true) {
    return response('RESTAURANTE_CERRADO', 'El restaurante no está disponible.');
  }
  const snapshot = await db.collection(`menus/${input.restaurantId}/products`).get();
  const products = snapshot.docs
    .map(doc => publicProduct(doc.id, doc.data()))
    .filter((product): product is MenuProduct => product !== null)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return response('OK', products.length ? 'Menú consultado.' : 'Este restaurante aún no tiene productos.', { products });
import type { Firestore } from 'firebase-admin/firestore';
import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { conPromociones, cargarPromociones } from './promotions';
import { aProductoDetalle, listarMenu, MENU_VACIO, PRODUCTO_NO_DISPONIBLE, RESTAURANTE_NO_DISPONIBLE, validarConsultaMenu, validarConsultaProducto } from '../../src/domain/menu';
import { aRestaurantePublico } from '../../src/domain/restaurants';
import { response } from '../../src/domain/response';
import type { RestauranteDoc } from '../../src/types/Estado_Restaurante';
import type { ProductoDoc } from '../../src/types/Menu';

// RF-06 · Consulta del menú de un restaurante para el estudiante.
// Las reglas de Firestore bloquean el acceso directo del cliente, así que la lectura pasa por aquí.
// Los productos viven en restaurantes/{restaurantId}/productos: la consulta solo toca esa
// subcolección, por lo que nunca devuelve productos de otro establecimiento.
type Dependencies = { db?: Firestore; now?: () => Date };

async function studentOnly(authorization: string | undefined) {
  const actor = await checkedIdentity(authorization, {});
  return actor.role === 'student';
}

// Solo restaurantes aprobados y activos (los mismos que lista RF-04). Uno cerrado por horario
// sí se puede consultar: el estudiante compara su menú aunque todavía no pueda pedir.
async function publicRestaurant(db: Firestore, restaurantId: string, ahora: Date) {
  const snapshot = await db.doc(`restaurantes/${restaurantId}`).get();
  return snapshot.exists ? aRestaurantePublico({ id: snapshot.id, data: snapshot.data() as Partial<RestauranteDoc> }, ahora) : null;
}

export async function readMenu(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  if (!await studentOnly(authorization)) return response('NO_AUTORIZADO', 'Solo los estudiantes consultan el menú.');
  let query;
  try { query = validarConsultaMenu(input); }
  catch (error) { return response('VALIDACION', (error as Error).message); }
  const ahora = now();
  const restaurante = await publicRestaurant(db, query.restaurantId, ahora);
  if (!restaurante) return response('VALIDACION', RESTAURANTE_NO_DISPONIBLE);
  const snapshot = await db.collection(`restaurantes/${query.restaurantId}/productos`).get();
  // RF-24 · La promoción de cada producto sale de sus asignaciones vigentes y del catálogo administrativo.
  const docs = conPromociones(snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() as Partial<ProductoDoc> })), await cargarPromociones(db, query.restaurantId), ahora);
  const productos = listarMenu(docs, ahora);
  return response('OK', productos.length ? 'Menú consultado.' : MENU_VACIO, { restaurante, productos });
}

export async function readProduct(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  if (!await studentOnly(authorization)) return response('NO_AUTORIZADO', 'Solo los estudiantes consultan el menú.');
  let query;
  try { query = validarConsultaProducto(input); }
  catch (error) { return response('VALIDACION', (error as Error).message); }
  const ahora = now();
  const restaurante = await publicRestaurant(db, query.restaurantId, ahora);
  if (!restaurante) return response('VALIDACION', RESTAURANTE_NO_DISPONIBLE);
  const snapshot = await db.doc(`restaurantes/${query.restaurantId}/productos/${query.productId}`).get();
  const [guardado] = snapshot.exists ? conPromociones([{ id: snapshot.id, data: snapshot.data() as Partial<ProductoDoc> }], await cargarPromociones(db, query.restaurantId), ahora) : [];
  const producto = guardado ? aProductoDetalle(guardado, ahora) : null;
  if (!producto) return response('VALIDACION', PRODUCTO_NO_DISPONIBLE);
  return response('OK', 'Producto consultado.', { restaurante, producto });
}
