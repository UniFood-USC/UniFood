import { estadoDeAtencion, type ConfigAtencion } from './restaurants';

// RF-25 · Entrega al salón y RF-26 · Pedidos programados. Reglas puras, compartidas por la app y el servicio.

export type Salon = { codigo: string; habilitado: boolean };
export type Bloque = { id: string; nombre: string; habilitado: boolean; salones: Salon[] };
export type Domicilio = { activo: boolean; bloques: string[]; tarifaCOP: number };
export type ConfigEntrega = { domicilio: Domicilio; cupoProgramados: number };
export type Destino = { bloque: string; bloqueNombre: string; salon: string };

export const TARIFA_MAX = 20_000;
export const CUPO_MAX = 50;
export const TRASLADO_MIN = 1;
export const TRASLADO_MAX = 60;
export const ANTICIPACION_MIN_MS = 60 * 60_000;
export const ANTICIPACION_MAX_MS = 2 * 24 * 60 * 60_000;
const INTERVALO_MS = 15 * 60_000;

const rango = (desde: number, hasta: number) => Array.from({ length: hasta - desde + 1 }, (_, i) => ({ codigo: String(desde + i), habilitado: true }));

// Catálogo de Pampalinda aportado como referencia (docs: «Catálogo de destinos»). Solo los rangos explícitos;
// 1501–1529 y 6501–6562 quedan fuera hasta confirmar, y las series «XX» las completa la administración.
export const CATALOGO_DEMO: Bloque[] = [
  { id: '1', nombre: 'Bloque 1 — Fundadores', habilitado: true, salones: [...rango(1101, 1137), ...rango(1301, 1324), ...rango(1401, 1424)] },
  { id: '2', nombre: 'Bloque 2 — Egresados', habilitado: false, salones: [] },
  { id: '3', nombre: 'Bloque 3 — Salud y Administración', habilitado: false, salones: [] },
  { id: '4', nombre: 'Bloque 4 — Derecho', habilitado: false, salones: [] },
  { id: '6', nombre: 'Bloque 6 — Bienestar e Ingeniería', habilitado: true, salones: [...rango(6201, 6229), ...rango(6301, 6319), ...rango(6401, 6427)] },
];

const esRegistro = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const soloClaves = (v: Record<string, unknown>, claves: string[]) => Object.keys(v).every(k => claves.includes(k));

export function validarBloque(entrada: unknown): { ok: true; bloque: Bloque } | { ok: false; error: string } {
  if (!esRegistro(entrada) || !soloClaves(entrada, ['id', 'nombre', 'habilitado', 'salones'])) return { ok: false, error: 'Revisa los datos del bloque.' };
  const { id, nombre, habilitado, salones } = entrada;
  if (typeof id !== 'string' || !/^\d$/.test(id)) return { ok: false, error: 'El bloque se identifica con un dígito.' };
  if (typeof nombre !== 'string' || !nombre.trim() || nombre.trim().length > 80) return { ok: false, error: 'Escribe el nombre del bloque (hasta 80 caracteres).' };
  if (typeof habilitado !== 'boolean' || !Array.isArray(salones) || salones.length > 300) return { ok: false, error: 'Revisa los salones del bloque.' };
  const vistos = new Set<string>();
  for (const s of salones) {
    if (!esRegistro(s) || !soloClaves(s, ['codigo', 'habilitado']) || typeof s.habilitado !== 'boolean'
      || typeof s.codigo !== 'string' || !/^\d{4}$/.test(s.codigo) || s.codigo[0] !== id) {
      return { ok: false, error: `Cada salón tiene 4 dígitos y empieza por ${id} (bloque, piso y aula).` };
    }
    if (vistos.has(s.codigo)) return { ok: false, error: `El salón ${s.codigo} está repetido.` };
    vistos.add(s.codigo);
  }
  return { ok: true, bloque: { id, nombre: nombre.trim(), habilitado, salones: (salones as Salon[]).map(({ codigo, habilitado: h }) => ({ codigo, habilitado: h })) } };
}

export function validarConfigEntrega(entrada: unknown): { ok: true; config: ConfigEntrega } | { ok: false; error: string } {
  if (!esRegistro(entrada) || !soloClaves(entrada, ['domicilio', 'cupoProgramados']) || !esRegistro(entrada.domicilio)
    || !soloClaves(entrada.domicilio, ['activo', 'bloques', 'tarifaCOP'])) return { ok: false, error: 'Revisa la configuración de entregas.' };
  const { activo, bloques, tarifaCOP } = entrada.domicilio;
  const cupo = entrada.cupoProgramados;
  if (typeof activo !== 'boolean' || !Array.isArray(bloques) || !bloques.every(b => typeof b === 'string' && /^\d$/.test(b))) return { ok: false, error: 'Revisa los bloques atendidos.' };
  if (activo && !bloques.length) return { ok: false, error: 'Elige al menos un bloque para ofrecer entregas.' };
  if (!Number.isInteger(tarifaCOP) || (tarifaCOP as number) < 0 || (tarifaCOP as number) > TARIFA_MAX) return { ok: false, error: `La tarifa es un valor entero de 0 a ${TARIFA_MAX.toLocaleString('es-CO')} COP.` };
  if (!Number.isInteger(cupo) || (cupo as number) < 0 || (cupo as number) > CUPO_MAX) return { ok: false, error: `El cupo por intervalo es un entero de 0 a ${CUPO_MAX}.` };
  return { ok: true, config: { domicilio: { activo, bloques: [...new Set(bloques as string[])], tarifaCOP: tarifaCOP as number }, cupoProgramados: cupo as number } };
}

// Lo que el estudiante puede elegir: bloques habilitados y cubiertos, con sus salones habilitados.
export function destinosParaRestaurante(catalogo: readonly Bloque[], domicilio: Domicilio | undefined) {
  if (!domicilio?.activo) return [];
  return catalogo
    .filter(b => b.habilitado && domicilio.bloques.includes(b.id))
    .map(b => ({ id: b.id, nombre: b.nombre, salones: b.salones.filter(s => s.habilitado).map(s => s.codigo) }))
    .filter(b => b.salones.length);
}

export function validarDestino(catalogo: readonly Bloque[], domicilio: Domicilio | undefined, entrada: unknown): { ok: true; destino: Destino } | { ok: false; error: string } {
  if (!domicilio?.activo) return { ok: false, error: 'El restaurante no ofrece entrega al salón.' };
  const { bloque, salon } = (esRegistro(entrada) ? entrada : {}) as { bloque?: unknown; salon?: unknown };
  if (typeof bloque !== 'string' || typeof salon !== 'string' || !bloque || !salon) return { ok: false, error: 'Elige el bloque y después el salón.' };
  const encontrado = catalogo.find(b => b.id === bloque && b.habilitado);
  if (!encontrado) return { ok: false, error: 'Ese bloque no está habilitado para entregas.' };
  if (!domicilio.bloques.includes(bloque)) return { ok: false, error: 'El restaurante no entrega en ese bloque.' };
  const s = encontrado.salones.find(x => x.codigo === salon);
  if (!s) return { ok: false, error: 'Ese salón no pertenece al bloque elegido.' };
  if (!s.habilitado) return { ok: false, error: 'Ese salón no está habilitado para entregas.' };
  return { ok: true, destino: { bloque, bloqueNombre: encontrado.nombre, salon } };
}

export const validarTraslado = (minutos: unknown): minutos is number =>
  typeof minutos === 'number' && Number.isInteger(minutos) && minutos >= TRASLADO_MIN && minutos <= TRASLADO_MAX;

/** El instante si cae exactamente en un cuarto de hora; si no, null. */
export function intervaloDe(iso: unknown): string | null {
  if (typeof iso !== 'string') return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t % INTERVALO_MS === 0 ? new Date(t).toISOString() : null;
}

/**
 * Horarios para programar: de 1 hora a 2 días de anticipación, cada 15 minutos, cuando el restaurante
 * atiende (horario, cierres especiales y cierre temporal) y con cupo libre en ese intervalo.
 */
export function horariosProgramables({ ahora, atencion, cupo, ocupados }: { ahora: Date; atencion: ConfigAtencion; cupo: number; ocupados: Record<string, number> }): string[] {
  if (cupo < 1) return [];
  const desde = Math.ceil((ahora.getTime() + ANTICIPACION_MIN_MS) / INTERVALO_MS) * INTERVALO_MS;
  const hasta = Math.floor((ahora.getTime() + ANTICIPACION_MAX_MS) / INTERVALO_MS) * INTERVALO_MS;
  const libres: string[] = [];
  for (let t = desde; t <= hasta; t += INTERVALO_MS) {
    const iso = new Date(t).toISOString();
    if ((ocupados[iso] ?? 0) < cupo && estadoDeAtencion(atencion, new Date(t)).disponible) libres.push(iso);
  }
  return libres;
}
