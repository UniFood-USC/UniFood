import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { adminServices } from './firebase';
import { checkedIdentity } from './identity';
import { response } from '../../src/domain/response';
import {
  destinosParaRestaurante, horariosProgramables, validarBloque, validarConfigEntrega, type Bloque, type ConfigEntrega,
} from '../../src/domain/fulfillment';
import { estadoDeAtencion } from '../../src/domain/restaurants';
import type { RestauranteDoc } from '../../src/types/Estado_Restaurante';

// RF-25 · Entrega al salón y RF-26 · Pedidos programados: destinos, configuración del restaurante y
// opciones de compra. Las reglas viven en src/domain/fulfillment.ts.
const SIN_ENTREGA: ConfigEntrega = { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 0 };
const esRegistro = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const idSeguro = (v: unknown): v is string => typeof v === 'string' && !!v && !v.includes('/') && v.length <= 100;
const ESTADOS_ACTIVOS = ['received', 'preparing', 'ready', 'on_the_way'];

export const configDe = (data: Partial<RestauranteDoc> & { entrega?: ConfigEntrega } | undefined): ConfigEntrega => data?.entrega ?? SIN_ENTREGA;

export async function catalogo(db: Firestore = adminServices().db): Promise<Bloque[]> {
  return (await db.collection('destinos').get()).docs.map(doc => doc.data() as Bloque).sort((a, b) => a.id.localeCompare(b.id));
}

/** Pedidos programados activos por intervalo (ISO) de un restaurante. Dentro de una transacción si se pasa `tx`. */
export async function ocupados(db: Firestore, restaurantId: string, tx?: Transaction): Promise<Record<string, number>> {
  const query = db.collection('orders').where('restaurantId', '==', restaurantId).where('status', 'in', ESTADOS_ACTIVOS);
  const snapshot = tx ? await tx.get(query) : await query.get();
  const conteo: Record<string, number> = {};
  for (const doc of snapshot.docs) {
    const at = doc.data().scheduledFor;
    if (typeof at === 'string') conteo[at] = (conteo[at] ?? 0) + 1;
  }
  return conteo;
}

async function propietario(authorization: string | undefined) {
  const actor = await checkedIdentity(authorization, {});
  return actor.role === 'restaurant' && actor.restaurantId ? actor.restaurantId : null;
}

export async function saveFulfillment(authorization: string | undefined, input: unknown) {
  const restaurantId = await propietario(authorization);
  if (!restaurantId) return response('NO_AUTORIZADO', 'Solo el restaurante configura sus entregas.');
  const valid = validarConfigEntrega(input);
  if (!valid.ok) return response('VALIDACION', valid.error);
  const { db } = adminServices();
  const bloques = new Set((await catalogo(db)).map(b => b.id));
  if (valid.config.domicilio.bloques.some(b => !bloques.has(b))) return response('VALIDACION', 'Elige bloques del catálogo del campus.');
  await db.doc(`restaurantes/${restaurantId}`).update({ entrega: valid.config });
  return response('OK', 'Configuración de entregas guardada.', { config: valid.config });
}

export async function readFulfillment(authorization: string | undefined) {
  const restaurantId = await propietario(authorization);
  if (!restaurantId) return response('NO_AUTORIZADO', 'Solo el restaurante consulta sus entregas.');
  const { db } = adminServices();
  const [restaurante, bloques] = await Promise.all([db.doc(`restaurantes/${restaurantId}`).get(), catalogo(db)]);
  return response('OK', 'Configuración consultada.', { config: configDe(restaurante.data()), bloques: bloques.filter(b => b.habilitado).map(({ id, nombre }) => ({ id, nombre })) });
}

// Lo que el estudiante puede elegir al comprar: pedido inmediato (si atiende ahora), destinos y horarios.
export async function checkoutOptions(authorization: string | undefined, input: unknown, now = new Date()) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'student') return response('NO_AUTORIZADO', 'Solo los estudiantes compran.');
  if (!esRegistro(input) || Object.keys(input).some(k => k !== 'restaurantId') || !idSeguro(input.restaurantId)) return response('VALIDACION', 'Indica un restaurante válido.');
  const { db } = adminServices();
  const snapshot = await db.doc(`restaurantes/${input.restaurantId}`).get();
  const data = snapshot.data() as (Partial<RestauranteDoc> & { entrega?: ConfigEntrega }) | undefined;
  if (!data || data.estado !== 'aprobado' || data.activo !== true) return response('RESTAURANTE_CERRADO', 'El restaurante no está disponible.');
  const config = configDe(data);
  const [bloques, conteo] = await Promise.all([catalogo(db), ocupados(db, input.restaurantId)]);
  const destinos = destinosParaRestaurante(bloques, config.domicilio);
  return response('OK', 'Opciones consultadas.', {
    inmediato: estadoDeAtencion(data, now).disponible,
    domicilio: destinos.length ? { tarifaCOP: config.domicilio.tarifaCOP, bloques: destinos } : null,
    horarios: horariosProgramables({ ahora: now, atencion: data, cupo: config.cupoProgramados, ocupados: conteo }),
  });
}

export async function listDestinations(authorization: string | undefined) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo la administración gestiona los destinos.');
  return response('OK', 'Destinos consultados.', { bloques: await catalogo() });
}

// Crear, corregir y habilitar un bloque con sus salones. Deshabilitar no cambia pedidos ya confirmados:
// cada pedido guarda una copia de su destino.
export async function saveDestination(authorization: string | undefined, input: unknown) {
  const actor = await checkedIdentity(authorization, {});
  if (actor.role !== 'admin') return response('NO_AUTORIZADO', 'Solo la administración gestiona los destinos.');
  const valid = validarBloque(input);
  if (!valid.ok) return response('VALIDACION', valid.error);
  await adminServices().db.doc(`destinos/${valid.bloque.id}`).set(valid.bloque);
  return response('OK', 'Bloque guardado.', { bloque: valid.bloque });
}
