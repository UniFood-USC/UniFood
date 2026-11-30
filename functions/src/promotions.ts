import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { aProductoMenu, type ProductoGuardado } from '../../src/domain/menu';
import { PRODUCTO_AJENO } from '../../src/domain/productManagement';
import { puedePrepararInformacion } from '../../src/domain/restaurantManagement';
import {
  estadoAsignacion, haySuperposicion, nombrePorDefecto, promocionAplicable, resolverVigencia, SOLO_ADMIN, SUPERPUESTA, PROMOCION_INACTIVA,
  validarAsignacion, validarEstadoPromocion, validarGuardadoPromocion, validarRetiroAsignacion,
  type AsignacionDoc, type PromocionDocCatalogo,
} from '../../src/domain/promotions';
import { response } from '../../src/domain/response';
import type { RestauranteDoc } from '../../src/types/Estado_Restaurante';
import type { ProductoDoc } from '../../src/types/Menu';

// RF-24 · Promociones.
// - Catálogo (promociones/{id}): solo el administrador lo crea, modifica o desactiva.
// - Asignaciones (asignacionesPromocion/{id}): el restaurante elige una promoción del catálogo para un producto PROPIO;
//   el porcentaje nunca se copia, así que modificar o desactivar el catálogo se refleja solo en los productos que la usan.
// - Un producto tiene como máximo una promoción en cada instante. La exclusión mutua se logra dentro de una transacción
//   que lee Y escribe un documento de bloqueo por producto (bloqueosPromocion/{restaurante}__{producto}): dos asignaciones
//   simultáneas del mismo producto se serializan y la segunda ve a la primera.
// - Los pedidos confirmados guardan su propia copia de nombre, precio y descuento: nada de lo anterior los altera.
type Dependencies = { db?: Firestore; now?: () => Date };
type Asignacion = AsignacionDoc & { id: string };

const COLECCION_CATALOGO = 'promociones';
const COLECCION_ASIGNACIONES = 'asignacionesPromocion';
const COLECCION_BLOQUEOS = 'bloqueosPromocion';

const iso = (fecha: Date) => fecha.toISOString();

// ---------------------------------------------------------------------------
// Lectura compartida: menú, carrito y pedido usan la misma resolución
// ---------------------------------------------------------------------------
export type PromocionesCargadas = { asignaciones: Asignacion[]; catalogo: Map<string, PromocionDocCatalogo> };

export async function cargarPromociones(db: Firestore, restaurantId: string, tx?: Transaction): Promise<PromocionesCargadas> {
  const asignaciones = db.collection(COLECCION_ASIGNACIONES).where('restaurantId', '==', restaurantId);
  const catalogo = db.collection(COLECCION_CATALOGO);
  const [a, c] = await Promise.all([tx ? tx.get(asignaciones) : asignaciones.get(), tx ? tx.get(catalogo) : catalogo.get()]);
  return {
    asignaciones: a.docs.map(doc => ({ id: doc.id, ...(doc.data() as AsignacionDoc) })),
    catalogo: new Map(c.docs.map(doc => [doc.id, doc.data() as PromocionDocCatalogo])),
  };
}

// Sustituye la promoción de cada producto por la que corresponde en `ahora`. Si un producto tiene asignaciones
// (aunque ya estén retiradas o vencidas) ellas mandan; solo un producto que nunca tuvo asignaciones conserva el
// campo `promocion` heredado de los datos de demostración.
export function conPromociones(docs: readonly ProductoGuardado[], { asignaciones, catalogo }: PromocionesCargadas, ahora: Date): ProductoGuardado[] {
  return docs.map(doc => {
    const propias = asignaciones.filter(asignacion => asignacion.productId === doc.id);
    if (!propias.length) return doc;
    const aplicable = promocionAplicable(propias, catalogo, ahora);
    return { id: doc.id, data: { ...doc.data, promocion: aplicable ? { porcentaje: aplicable.porcentaje, desde: aplicable.desde, ...(aplicable.hasta ? { hasta: aplicable.hasta } : {}) } : null } };
  });
}

// Porcentaje vigente por producto, tal como lo cobraría el menú ahora mismo (0 = sin descuento).
export async function descuentosVigentes(db: Firestore, restaurantId: string, productIds: readonly string[], ahora: Date): Promise<Record<string, number>> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return {};
  const snapshots = await db.getAll(...ids.map(id => db.doc(`restaurantes/${restaurantId}/productos/${id}`)));
  const docs = snapshots.filter(snapshot => snapshot.exists).map(snapshot => ({ id: snapshot.id, data: snapshot.data() as Partial<ProductoDoc> }));
  const cargadas = await cargarPromociones(db, restaurantId);
  const porId = new Map(conPromociones(docs, cargadas, ahora).map(doc => [doc.id, aProductoMenu(doc, ahora)]));
  return Object.fromEntries(ids.map(id => [id, porId.get(id)?.promocion?.porcentaje ?? 0]));
}

// ---------------------------------------------------------------------------
// Actores
// ---------------------------------------------------------------------------
async function propietario(authorization: string | undefined, db: Firestore) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'restaurant' || !actor.restaurantId) return { error: response('NO_AUTORIZADO', 'Solo un restaurante asigna promociones a sus productos.') };
  const restaurante = (await db.doc(`restaurantes/${actor.restaurantId}`).get()).data() as Partial<RestauranteDoc> | undefined;
  if (!restaurante || !puedePrepararInformacion(restaurante.estado)) return { error: response('NO_AUTORIZADO', 'Tu restaurante no puede gestionar promociones en este momento.') };
  return { restaurantId: actor.restaurantId, actorId: actor.id };
}

// ---------------------------------------------------------------------------
// Catálogo administrativo
// ---------------------------------------------------------------------------
type PromocionGuardada = PromocionDocCatalogo & { creadaEn?: string; actualizadaEn?: string };
const vistaPromocion = (id: string, data: PromocionGuardada) => ({
  id, nombre: data.nombre ?? '', porcentaje: data.porcentaje ?? 0, activa: data.activa === true, version: typeof data.version === 'number' ? data.version : 1,
});

// El administrador ve todas (activas e inactivas). El restaurante solo ve las activas, para elegir: no puede modificarlas.
export async function listPromotions(authorization: string | undefined, { db = adminServices().db }: Dependencies = {}) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role === 'student') return response('NO_AUTORIZADO', 'Solo la administración y los restaurantes consultan el catálogo de promociones.');
  const snapshot = await db.collection(COLECCION_CATALOGO).get();
  const todas = snapshot.docs.map(doc => vistaPromocion(doc.id, doc.data() as PromocionGuardada));
  const promociones = (actor.role === 'admin' ? todas : todas.filter(promocion => promocion.activa))
    .sort((a, b) => a.porcentaje - b.porcentaje || a.nombre.localeCompare(b.nombre, 'es'));
  return response('OK', promociones.length ? 'Promociones consultadas.' : 'Todavía no hay promociones en el catálogo.', { promociones });
}

// Crea (sin id) o modifica (con id) una promoción del catálogo. Un restaurante o un estudiante nunca llegan a validar nada.
export async function savePromotion(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', SOLO_ADMIN);
  const parsed = validarGuardadoPromocion(input);
  if (!parsed.ok) return response('VALIDACION', 'Revisa los campos de la promoción.', { errores: parsed.errores });
  const ahora = iso(now());
  const { valor } = parsed;

  if (parsed.id === null) {
    const ref = db.collection(COLECCION_CATALOGO).doc();
    const data = { nombre: valor.nombre, porcentaje: valor.porcentaje, activa: true, version: 1, creadaEn: ahora, actualizadaEn: ahora, actualizadaPor: actor.id };
    await ref.create(data);
    return response('OK', 'Promoción creada.', { promocion: vistaPromocion(ref.id, data) });
  }

  const ref = db.doc(`${COLECCION_CATALOGO}/${parsed.id}`);
  return db.runTransaction(async tx => {
    const actual = (await tx.get(ref)).data() as PromocionGuardada | undefined;
    if (!actual) return response('VALIDACION', 'Esa promoción no existe en el catálogo.');
    const version = typeof actual.version === 'number' ? actual.version : 1;
    if (parsed.version !== null && parsed.version !== version) {
      return response('CONFLICTO_VERSION', 'Esta promoción cambió en otro dispositivo. Revisa los datos actuales.', { promocion: vistaPromocion(ref.id, actual) });
    }
    // Si el nombre era el automático («Descuento del N %») y no se escribió otro, sigue al nuevo porcentaje.
    const eraAutomatico = actual.nombre === nombrePorDefecto(actual.porcentaje ?? 0);
    const nombre = parsed.nombreIndicado ? valor.nombre : eraAutomatico ? nombrePorDefecto(valor.porcentaje) : actual.nombre ?? valor.nombre;
    if (nombre === actual.nombre && valor.porcentaje === actual.porcentaje) return response('OK', 'La promoción ya tenía esa configuración.', { promocion: vistaPromocion(ref.id, actual) });
    const cambios = { nombre, porcentaje: valor.porcentaje, version: version + 1, actualizadaEn: ahora, actualizadaPor: actor.id };
    tx.update(ref, cambios);
    return response('OK', 'Promoción actualizada. Los productos que la usan ya reflejan el cambio.', { promocion: vistaPromocion(ref.id, { ...actual, ...cambios }) });
  });
}

// Desactivar o volver a activar. Desactivada, deja de aplicarse en todos los productos sin borrar sus asignaciones.
export async function setPromotionState(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', SOLO_ADMIN);
  let datos;
  try { datos = validarEstadoPromocion(input); }
  catch (error) { return response('VALIDACION', (error as Error).message); }
  const ref = db.doc(`${COLECCION_CATALOGO}/${datos.id}`);
  return db.runTransaction(async tx => {
    const actual = (await tx.get(ref)).data() as PromocionGuardada | undefined;
    if (!actual) return response('VALIDACION', 'Esa promoción no existe en el catálogo.');
    const version = typeof actual.version === 'number' ? actual.version : 1;
    if (datos.version !== null && datos.version !== version) {
      return response('CONFLICTO_VERSION', 'Esta promoción cambió en otro dispositivo. Revisa los datos actuales.', { promocion: vistaPromocion(ref.id, actual) });
    }
    if ((actual.activa === true) === datos.activa) return response('OK', datos.activa ? 'La promoción ya estaba activa.' : 'La promoción ya estaba desactivada.', { promocion: vistaPromocion(ref.id, actual) });
    const cambios = { activa: datos.activa, version: version + 1, actualizadaEn: iso(now()), actualizadaPor: actor.id };
    tx.update(ref, cambios);
    return response('OK', datos.activa ? 'Promoción activada.' : 'Promoción desactivada. Dejó de aplicarse en los productos que la usan.', { promocion: vistaPromocion(ref.id, { ...actual, ...cambios }) });
  });
}

// ---------------------------------------------------------------------------
// Asignaciones del restaurante
// ---------------------------------------------------------------------------
function vistaAsignacion(asignacion: Asignacion, catalogo: PromocionDocCatalogo | undefined, ahora: Date) {
  const retiradaAntes = asignacion.retiradaEn && (!asignacion.hasta || asignacion.retiradaEn < asignacion.hasta);
  return {
    id: asignacion.id, productId: asignacion.productId, promocionId: asignacion.promocionId,
    nombre: catalogo?.nombre ?? '', porcentaje: catalogo?.porcentaje ?? 0, promocionVersion: catalogo?.version ?? 1,
    desde: asignacion.desde, hasta: (retiradaAntes ? asignacion.retiradaEn : asignacion.hasta) ?? null,
    estado: estadoAsignacion(asignacion, catalogo, ahora),
  };
}

export async function listAssignments(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  const own = await propietario(authorization, db);
  if ('error' in own) return own.error;
  const data = (input ?? {}) as Record<string, unknown>;
  if (typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(clave => clave !== 'productId')) return response('VALIDACION', 'Revisa los datos de la consulta.');
  if (data.productId !== undefined && (typeof data.productId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.productId))) return response('VALIDACION', 'Selecciona un producto válido.');
  const { asignaciones, catalogo } = await cargarPromociones(db, own.restaurantId);
  const ahora = now();
  const asignacionesVista = asignaciones
    .filter(asignacion => data.productId === undefined || asignacion.productId === data.productId)
    .map(asignacion => vistaAsignacion(asignacion, catalogo.get(asignacion.promocionId), ahora))
    .sort((a, b) => b.desde.localeCompare(a.desde));
  return response('OK', asignacionesVista.length ? 'Promociones del producto consultadas.' : 'Este producto no tiene promociones asignadas.', { asignaciones: asignacionesVista });
}

export async function assignPromotion(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  const own = await propietario(authorization, db);
  if ('error' in own) return own.error;
  let entrada;
  try { entrada = validarAsignacion(input); }
  catch (error) { return response('VALIDACION', (error as Error).message); }
  // Pedir explícitamente otro restaurante es un intento de tocar el menú ajeno.
  const pedido = (input as { restaurantId?: string }).restaurantId;
  if (pedido !== undefined && pedido !== own.restaurantId) return response('NO_AUTORIZADO', PRODUCTO_AJENO);
  const ahora = now();
  const vigencia = resolverVigencia(entrada, ahora);
  if (!vigencia.ok) return response('VALIDACION', 'Revisa las fechas de la promoción.', { errores: vigencia.errores });

  const productoRef = db.doc(`restaurantes/${own.restaurantId}/productos/${entrada.productId}`);
  const promocionRef = db.doc(`${COLECCION_CATALOGO}/${entrada.promocionId}`);
  const bloqueoRef = db.doc(`${COLECCION_BLOQUEOS}/${own.restaurantId}__${entrada.productId}`);
  const propias = db.collection(COLECCION_ASIGNACIONES).where('restaurantId', '==', own.restaurantId).where('productId', '==', entrada.productId);
  const nuevaRef = db.collection(COLECCION_ASIGNACIONES).doc();

  return db.runTransaction(async tx => {
    const [producto, promocion, bloqueo] = await tx.getAll(productoRef, promocionRef, bloqueoRef);
    const existentes = (await tx.get(propias)).docs.map(doc => doc.data() as AsignacionDoc);
    const datosProducto = producto.data() as Partial<ProductoDoc> | undefined;
    // Un producto que no está en MI menú (de otro restaurante, inexistente o retirado) se trata igual: no se toca nada.
    if (!datosProducto || datosProducto.activo === false) return response('NO_AUTORIZADO', PRODUCTO_AJENO);
    const catalogo = promocion.data() as PromocionDocCatalogo | undefined;
    if (!catalogo) return response('VALIDACION', 'Esa promoción no existe en el catálogo.');
    if (catalogo.activa !== true) return response('VALIDACION', PROMOCION_INACTIVA);
    if (haySuperposicion(existentes, vigencia)) return response('CONFLICTO_PROMOCION', SUPERPUESTA);
    const data: AsignacionDoc & { creadaPor: string } = {
      restaurantId: own.restaurantId, productId: entrada.productId, promocionId: entrada.promocionId,
      desde: iso(vigencia.desde), hasta: vigencia.hasta ? iso(vigencia.hasta) : null, retiradaEn: null, creadaEn: iso(ahora), creadaPor: own.actorId,
    };
    tx.create(nuevaRef, data);
    // Escribir el bloqueo es lo que serializa a dos asignaciones simultáneas del mismo producto.
    tx.set(bloqueoRef, { version: Number(bloqueo.data()?.version ?? 0) + 1, actualizadoEn: iso(ahora) });
    return response('OK', 'Promoción asignada.', { asignacion: vistaAsignacion({ id: nuevaRef.id, ...data }, catalogo, ahora) });
  });
}

// Retirar a mano: la asignación termina en este instante (fin exclusivo). Si aún no empezaba, queda sin efecto.
export async function retireAssignment(authorization: string | undefined, input: unknown, { db = adminServices().db, now = () => new Date() }: Dependencies = {}) {
  const own = await propietario(authorization, db);
  if ('error' in own) return own.error;
  let datos;
  try { datos = validarRetiroAsignacion(input); }
  catch (error) { return response('VALIDACION', (error as Error).message); }
  const pedido = (input as { restaurantId?: string }).restaurantId;
  if (pedido !== undefined && pedido !== own.restaurantId) return response('NO_AUTORIZADO', PRODUCTO_AJENO);
  const ref = db.doc(`${COLECCION_ASIGNACIONES}/${datos.id}`);
  const ahora = now();
  return db.runTransaction(async tx => {
    const actual = (await tx.get(ref)).data() as AsignacionDoc | undefined;
    if (!actual || actual.restaurantId !== own.restaurantId) return response('NO_AUTORIZADO', PRODUCTO_AJENO);
    const catalogo = (await tx.get(db.doc(`${COLECCION_CATALOGO}/${actual.promocionId}`))).data() as PromocionDocCatalogo | undefined;
    const estado = estadoAsignacion(actual, catalogo, ahora);
    if (estado === 'retirada') return response('OK', 'La promoción ya estaba retirada.', { asignacion: vistaAsignacion({ id: ref.id, ...actual }, catalogo, ahora) });
    if (estado === 'vencida') return response('OK', 'La promoción ya había vencido.', { asignacion: vistaAsignacion({ id: ref.id, ...actual }, catalogo, ahora) });
    const retirada = { ...actual, retiradaEn: iso(ahora) };
    tx.update(ref, { retiradaEn: retirada.retiradaEn });
    return response('OK', 'Promoción retirada del producto.', { asignacion: vistaAsignacion({ id: ref.id, ...retirada }, catalogo, ahora) });
  });
}
