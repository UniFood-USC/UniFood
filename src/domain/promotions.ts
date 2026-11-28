// RF-24 · Promociones (lógica pura, sin Firebase ni React).
// La usan el servicio (functions/src/promotions.ts), las pantallas y las pruebas.
//
// Modelo:
// - Catálogo administrativo  promociones/{id}: { nombre, porcentaje (entero 5-90), activa, version }.
//   Solo el administrador lo crea, modifica o desactiva.
// - Asignación               asignacionesPromocion/{id}: un restaurante elige una promoción del catálogo para UNO de
//   sus productos, con vigencia opcional. El porcentaje NO se copia: se lee del catálogo en cada consulta, de modo que
//   modificar o desactivar una promoción se refleja solo en todos los productos que la usan.
// - Intervalo de vigencia [desde, hasta): inicio inclusivo, fin exclusivo, fechas en hora de Colombia.

export const PORCENTAJE_MIN = 5;
export const PORCENTAJE_MAX = 90;
export const NOMBRE_PROMOCION_MAX = 60;

export const SOLO_ADMIN = 'Solo la administración gestiona el catálogo de promociones.';
export const PORCENTAJE_INVALIDO = `El descuento debe ser un número entero de ${PORCENTAJE_MIN} a ${PORCENTAJE_MAX} %.`;
export const PORCENTAJE_FIJO = 'El porcentaje de una promoción lo define la administración y no se puede cambiar desde el restaurante.';
export const FECHA_INVALIDA = 'Escribe la fecha como AAAA-MM-DD o AAAA-MM-DD HH:mm (hora de Colombia).';
export const FIN_NO_POSTERIOR = 'La fecha de fin debe ser posterior a la de inicio.';
export const SUPERPUESTA = 'Este producto ya tiene otra promoción en ese periodo. Una promoción puede empezar justo cuando termina la anterior, pero no se acumulan.';
export const PROMOCION_INACTIVA = 'Esa promoción no está activa en el catálogo.';
export const REVISAR_PROMOCION = 'Una promoción de tu carrito cambió. Revisa los precios y vuelve a continuar.';

// ---------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------
export type PromocionEntrada = { nombre: string; porcentaje: number };
export type ErroresPromocion = Partial<Record<'nombre' | 'porcentaje' | 'general', string>>;
export type ResultadoPromocion = { ok: true; valor: PromocionEntrada } | { ok: false; errores: ErroresPromocion };

export const porcentajeValido = (valor: unknown): valor is number =>
  typeof valor === 'number' && Number.isInteger(valor) && valor >= PORCENTAJE_MIN && valor <= PORCENTAJE_MAX;

export const nombrePorDefecto = (porcentaje: number) => `Descuento del ${porcentaje} %`;

const CAMPOS_CATALOGO = ['nombre', 'porcentaje', 'id', 'version'];
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
export const idSeguro = (valor: unknown): valor is string => typeof valor === 'string' && idPattern.test(valor);

// Valida el contenido de una promoción del catálogo. El nombre es opcional: sin él se usa «Descuento del N %».
export function validarPromocion(input: unknown): ResultadoPromocion {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errores: { general: 'Revisa los datos de la promoción.' } };
  const data = input as Record<string, unknown>;
  const errores: ErroresPromocion = {};
  if (Object.keys(data).some(clave => !CAMPOS_CATALOGO.includes(clave))) errores.general = 'Revisa los datos de la promoción.';
  if (!porcentajeValido(data.porcentaje)) errores.porcentaje = PORCENTAJE_INVALIDO;
  let nombre = '';
  if (data.nombre !== undefined && data.nombre !== null) {
    nombre = typeof data.nombre === 'string' ? data.nombre.trim() : '';
    if (typeof data.nombre !== 'string' || Array.from(nombre).length > NOMBRE_PROMOCION_MAX) errores.nombre = `El nombre admite hasta ${NOMBRE_PROMOCION_MAX} caracteres.`;
  }
  if (Object.keys(errores).length) return { ok: false, errores };
  const porcentaje = data.porcentaje as number;
  return { ok: true, valor: { nombre: nombre || nombrePorDefecto(porcentaje), porcentaje } };
}

export type GuardarPromocion =
  | { ok: true; id: string | null; version: number | null; valor: PromocionEntrada; nombreIndicado: boolean }
  | { ok: false; errores: ErroresPromocion };

// Sin id = crear; con id = modificar (la versión vista es opcional, pero si llega debe ser válida).
export function validarGuardadoPromocion(input: unknown): GuardarPromocion {
  const base = validarPromocion(input);
  if (!base.ok) return base;
  const { id, version, nombre } = input as Record<string, unknown>;
  if (id !== undefined && !idSeguro(id)) return { ok: false, errores: { general: 'Selecciona una promoción válida.' } };
  if (version !== undefined && (typeof version !== 'number' || !Number.isInteger(version) || version < 1)) return { ok: false, errores: { general: 'La versión de la promoción no es válida.' } };
  if (id === undefined && version !== undefined) return { ok: false, errores: { general: 'Una promoción nueva no lleva versión.' } };
  return { ok: true, id: (id as string | undefined) ?? null, version: (version as number | undefined) ?? null, valor: base.valor, nombreIndicado: typeof nombre === 'string' && nombre.trim() !== '' };
}

export function validarEstadoPromocion(input: unknown): { id: string; activa: boolean; version: number | null } {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(clave => !['id', 'activa', 'version'].includes(clave))) {
    throw new Error('Revisa los datos de la promoción.');
  }
  const { id, activa, version } = input as Record<string, unknown>;
  if (!idSeguro(id)) throw new Error('Selecciona una promoción válida.');
  if (typeof activa !== 'boolean') throw new Error('Indica si la promoción queda activa o desactivada.');
  if (version !== undefined && (typeof version !== 'number' || !Number.isInteger(version) || version < 1)) throw new Error('La versión de la promoción no es válida.');
  return { id, activa, version: (version as number | undefined) ?? null };
}

// ---------------------------------------------------------------------------
// Fechas en hora de Colombia (UTC-5 todo el año, sin horario de verano)
// ---------------------------------------------------------------------------
const OFFSET_COLOMBIA_H = 5;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const ABSOLUTA = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

// «2026-12-01» o «2026-12-01 14:30» se leen como hora de Colombia. Una fecha con zona explícita (Z o ±hh:mm)
// ya es un instante exacto y se respeta. Devuelve null si no es una fecha de calendario real.
export function leerFechaColombia(valor: unknown): Date | null {
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  const local = LOCAL.exec(texto);
  if (local) {
    const [anio, mes, dia, hora = 0, minuto = 0, segundo = 0] = local.slice(1).map(parte => (parte === undefined ? 0 : Number(parte)));
    const instante = new Date(Date.UTC(anio!, mes! - 1, dia!, hora! + OFFSET_COLOMBIA_H, minuto!, segundo!));
    const fecha = new Date(Date.UTC(anio!, mes! - 1, dia!, hora!, minuto!, segundo!));
    // Ida y vuelta: rechaza 2026-02-30, 25:00, etc.
    const coincide = fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes! - 1 && fecha.getUTCDate() === dia
      && fecha.getUTCHours() === hora && fecha.getUTCMinutes() === minuto && fecha.getUTCSeconds() === segundo;
    return coincide ? instante : null;
  }
  if (ABSOLUTA.test(texto)) {
    const instante = Date.parse(texto.replace(' ', 'T'));
    return Number.isNaN(instante) ? null : new Date(instante);
  }
  return null;
}

// Muestra un instante en hora de Colombia: «2026-12-01 14:30».
export function mostrarFechaColombia(instante: string | Date | null | undefined): string {
  if (!instante) return '';
  const fecha = typeof instante === 'string' ? new Date(instante) : instante;
  if (Number.isNaN(fecha.getTime())) return '';
  const local = new Date(fecha.getTime() - OFFSET_COLOMBIA_H * 3_600_000);
  return local.toISOString().slice(0, 16).replace('T', ' ');
}

// ---------------------------------------------------------------------------
// Intervalos de vigencia [desde, hasta)
// ---------------------------------------------------------------------------
export type Intervalo = { desde: number; hasta: number };   // hasta = Infinity: sin vencimiento

// Dos intervalos semiabiertos se superponen solo si cada uno empieza antes de que el otro termine.
// Por eso «A termina a las 10:00» y «B empieza a las 10:00» NO se superponen.
export const seSuperponen = (a: Intervalo, b: Intervalo) => a.desde < b.hasta && b.desde < a.hasta;

export type VigenciaEntrada = { desde?: unknown; hasta?: unknown };
export type VigenciaResuelta = { ok: true; desde: Date; hasta: Date | null } | { ok: false; errores: Partial<Record<'desde' | 'hasta', string>> };

const vacio = (valor: unknown) => valor === undefined || valor === null || (typeof valor === 'string' && valor.trim() === '');

// Sin inicio: empieza al asignarla. Sin fin: dura hasta retirarla o desactivarla. Con ambos, el fin debe ser posterior.
export function resolverVigencia({ desde, hasta }: VigenciaEntrada, ahora: Date): VigenciaResuelta {
  const errores: Partial<Record<'desde' | 'hasta', string>> = {};
  let inicio = ahora;
  let fin: Date | null = null;
  if (!vacio(desde)) { const fecha = leerFechaColombia(desde); if (fecha) inicio = fecha; else errores.desde = FECHA_INVALIDA; }
  if (!vacio(hasta)) { const fecha = leerFechaColombia(hasta); if (fecha) fin = fecha; else errores.hasta = FECHA_INVALIDA; }
  if (Object.keys(errores).length) return { ok: false, errores };
  if (fin && fin.getTime() <= inicio.getTime()) return { ok: false, errores: { hasta: FIN_NO_POSTERIOR } };
  return { ok: true, desde: inicio, hasta: fin };
}

// ---------------------------------------------------------------------------
// Asignaciones
// ---------------------------------------------------------------------------
export type AsignacionDoc = {
  promocionId: string; productId: string; restaurantId?: string;
  desde: string; hasta?: string | null; retiradaEn?: string | null; creadaEn?: string;
};
export type PromocionDocCatalogo = { nombre?: string; porcentaje?: number; activa?: boolean; version?: number };
export type PromocionAplicable = { promocionId: string; porcentaje: number; desde: string; hasta?: string };

const ms = (valor: unknown, defecto: number) => {
  if (typeof valor !== 'string') return defecto;
  const t = Date.parse(valor);
  return Number.isNaN(t) ? Number.NaN : t;
};

// Intervalo realmente ocupado por una asignación: termina en su fecha final o cuando se retiró, lo que ocurra primero.
// Devuelve null si nunca estuvo vigente (retirada antes de empezar) o si sus fechas no se pueden leer.
export function intervaloEfectivo(asignacion: Pick<AsignacionDoc, 'desde' | 'hasta' | 'retiradaEn'>): Intervalo | null {
  const desde = ms(asignacion.desde, Number.NaN);
  const hasta = ms(asignacion.hasta ?? undefined, Infinity);
  const retirada = ms(asignacion.retiradaEn ?? undefined, Infinity);
  if (Number.isNaN(desde) || Number.isNaN(hasta) || Number.isNaN(retirada)) return null;
  const fin = Math.min(hasta, retirada);
  return fin > desde ? { desde, hasta: fin } : null;
}

// ¿Cabe una nueva vigencia entre las asignaciones que ya tiene el producto?
export function haySuperposicion(existentes: readonly Pick<AsignacionDoc, 'desde' | 'hasta' | 'retiradaEn'>[], nueva: { desde: Date; hasta: Date | null }): boolean {
  const intervalo = { desde: nueva.desde.getTime(), hasta: nueva.hasta ? nueva.hasta.getTime() : Infinity };
  return existentes.some(asignacion => { const otra = intervaloEfectivo(asignacion); return otra !== null && seSuperponen(otra, intervalo); });
}

export type EstadoAsignacion = 'vigente' | 'programada' | 'vencida' | 'retirada' | 'desactivada';

// Estado que ve el restaurante. «desactivada» = el administrador desactivó la promoción del catálogo.
export function estadoAsignacion(asignacion: Pick<AsignacionDoc, 'desde' | 'hasta' | 'retiradaEn'>, catalogo: PromocionDocCatalogo | undefined, ahora: Date): EstadoAsignacion {
  const t = ahora.getTime();
  const intervalo = intervaloEfectivo(asignacion);
  // Retirada a mano antes de su fin natural (o antes de empezar); si ya había vencido, se dice «vencida».
  const retirada = ms(asignacion.retiradaEn ?? undefined, Infinity);
  if (Number.isFinite(retirada) && retirada <= t && retirada <= ms(asignacion.hasta ?? undefined, Infinity)) return 'retirada';
  if (!intervalo) return 'vencida';
  if (t >= intervalo.hasta) return 'vencida';
  if (t < intervalo.desde) return 'programada';
  return catalogo?.activa === true && porcentajeValido(catalogo.porcentaje) ? 'vigente' : 'desactivada';
}

// Cero o una promoción por producto en un instante. Respeta retiro, vencimiento y estado del catálogo;
// no hay límite de usos por estudiante ni por cantidad de pedidos. Si los datos trajeran dos vigentes
// (no debería: el servicio lo impide) gana la que empezó más tarde, nunca se suman.
export function promocionAplicable(
  asignaciones: readonly (AsignacionDoc & { id?: string })[],
  catalogo: ReadonlyMap<string, PromocionDocCatalogo> | Record<string, PromocionDocCatalogo>,
  ahora: Date,
): PromocionAplicable | null {
  const buscar = (id: string) => (catalogo instanceof Map ? catalogo.get(id) : (catalogo as Record<string, PromocionDocCatalogo>)[id]);
  let mejor: { aplicable: PromocionAplicable; desde: number } | null = null;
  for (const asignacion of asignaciones) {
    if (estadoAsignacion(asignacion, buscar(asignacion.promocionId), ahora) !== 'vigente') continue;
    const intervalo = intervaloEfectivo(asignacion)!;
    if (mejor && intervalo.desde <= mejor.desde) continue;
    const { porcentaje } = buscar(asignacion.promocionId)!;
    mejor = {
      desde: intervalo.desde,
      aplicable: {
        promocionId: asignacion.promocionId, porcentaje: porcentaje as number,
        desde: new Date(intervalo.desde).toISOString(),
        ...(Number.isFinite(intervalo.hasta) ? { hasta: new Date(intervalo.hasta).toISOString() } : {}),
      },
    };
  }
  return mejor?.aplicable ?? null;
}

// ---------------------------------------------------------------------------
// Asignar / retirar: entradas
// ---------------------------------------------------------------------------
export type AsignarEntrada = { productId: string; promocionId: string; desde?: unknown; hasta?: unknown };

export function validarAsignacion(input: unknown): AsignarEntrada {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Revisa los datos de la promoción.');
  const data = input as Record<string, unknown>;
  // El restaurante elige del catálogo; cualquier intento de llevar su propio porcentaje se rechaza con un mensaje claro.
  if (['porcentaje', 'descuento', 'descuentoPorcentaje', 'discountPercent', 'percent'].some(clave => clave in data)) throw new Error(PORCENTAJE_FIJO);
  if (Object.keys(data).some(clave => !['productId', 'promocionId', 'desde', 'hasta', 'restaurantId'].includes(clave))) throw new Error('Revisa los datos de la promoción.');
  if (!idSeguro(data.productId)) throw new Error('Selecciona un producto válido.');
  if (!idSeguro(data.promocionId)) throw new Error('Selecciona una promoción del catálogo.');
  if (data.restaurantId !== undefined && !idSeguro(data.restaurantId)) throw new Error('Revisa los datos de la promoción.');
  return { productId: data.productId, promocionId: data.promocionId, desde: data.desde, hasta: data.hasta };
}

export function validarRetiroAsignacion(input: unknown): { id: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(clave => !['id', 'restaurantId'].includes(clave))) throw new Error('Revisa los datos de la promoción.');
  const { id } = input as Record<string, unknown>;
  if (!idSeguro(id)) throw new Error('Selecciona la promoción que quieres retirar.');
  return { id };
}

// ---------------------------------------------------------------------------
// Revisión de carritos: ¿cambió algún descuento desde la última vez que el estudiante lo aceptó?
// ---------------------------------------------------------------------------
export type DescuentosVistos = Record<string, number>;

export function productosConCambioDePromocion(vistos: unknown, actuales: Readonly<Record<string, number>>): string[] {
  if (!vistos || typeof vistos !== 'object' || Array.isArray(vistos)) return [];
  const previos = vistos as Record<string, unknown>;
  return Object.keys(actuales).filter(productId => productId in previos && previos[productId] !== actuales[productId]);
}
