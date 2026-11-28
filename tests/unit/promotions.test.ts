import {
  estadoAsignacion, haySuperposicion, leerFechaColombia, mostrarFechaColombia, productosConCambioDePromocion, promocionAplicable,
  resolverVigencia, validarAsignacion, validarEstadoPromocion, validarGuardadoPromocion, validarPromocion,
} from '../../src/domain/promotions';
import { validateCartSave } from '../../src/domain/cart';

// RF-24 · Reglas puras de promociones.
const iso = (texto: string) => new Date(texto);
const A = { desde: '2026-12-01T05:00:00.000Z', hasta: '2026-12-10T05:00:00.000Z' };
const nueva = (desde: string, hasta?: string) => ({ desde: iso(desde), hasta: hasta ? iso(hasta) : null });
const catalogo = new Map([['p20', { nombre: 'Veinte', porcentaje: 20, activa: true, version: 1 }], ['off', { nombre: 'Apagada', porcentaje: 10, activa: false, version: 1 }]]);
const asignacion = { id: 'a1', productId: 'doble', promocionId: 'p20', ...A };

describe('catálogo: porcentaje entero de 5 a 90', () => {
  test.each([5, 6, 50, 89, 90])('acepta %p', porcentaje => expect(validarPromocion({ porcentaje }).ok).toBe(true));
  test.each([4, 91, 0, -5, 5.5, 89.9, '10', Number.NaN, null, undefined, Infinity])('rechaza %p', porcentaje => expect(validarPromocion({ porcentaje }).ok).toBe(false));
  test('sin nombre usa «Descuento del N %» y no admite campos de más', () => {
    expect(validarPromocion({ porcentaje: 15 })).toEqual({ ok: true, valor: { nombre: 'Descuento del 15 %', porcentaje: 15 } });
    expect(validarPromocion({ porcentaje: 15, activa: false }).ok).toBe(false);
  });
  test('crear no lleva versión; editar necesita un id seguro', () => {
    expect(validarGuardadoPromocion({ porcentaje: 10, version: 1 }).ok).toBe(false);
    expect(validarGuardadoPromocion({ id: '../x', porcentaje: 10 }).ok).toBe(false);
    expect(validarGuardadoPromocion({ id: 'abc', version: 2, porcentaje: 10 })).toMatchObject({ ok: true, id: 'abc', version: 2 });
  });
  test('estado exige un booleano', () => {
    expect(validarEstadoPromocion({ id: 'abc', activa: false })).toEqual({ id: 'abc', activa: false, version: null });
    expect(() => validarEstadoPromocion({ id: 'abc', activa: 'no' })).toThrow();
  });
});

describe('fechas en hora de Colombia', () => {
  test('una fecha sin zona se lee como UTC-5', () => {
    expect(leerFechaColombia('2026-12-01')?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(leerFechaColombia('2026-12-01 14:30')?.toISOString()).toBe('2026-12-01T19:30:00.000Z');
    expect(leerFechaColombia('2026-12-01T23:30')?.toISOString()).toBe('2026-12-02T04:30:00.000Z');
  });
  test('una zona explícita se respeta', () => expect(leerFechaColombia('2026-12-01T10:00:00Z')?.toISOString()).toBe('2026-12-01T10:00:00.000Z'));
  test.each(['2026-02-30', '2026-13-01', '2026-12-01 25:00', 'hoy', '', 5, null])('rechaza %p', valor => expect(leerFechaColombia(valor)).toBeNull());
  test('se muestra en hora de Colombia', () => expect(mostrarFechaColombia('2026-12-01T19:30:00.000Z')).toBe('2026-12-01 14:30'));
});

describe('vigencia: inicio por defecto, fin opcional y fin posterior al inicio', () => {
  const ahora = iso('2026-11-25T15:00:00Z');
  test('sin fechas empieza ahora y no vence', () => {
    const v = resolverVigencia({}, ahora);
    expect(v).toMatchObject({ ok: true, hasta: null });
    expect(v.ok && v.desde.getTime()).toBe(ahora.getTime());
  });
  test('fin igual o anterior al inicio se rechaza', () => {
    expect(resolverVigencia({ desde: '2026-12-01', hasta: '2026-12-01' }, ahora).ok).toBe(false);
    expect(resolverVigencia({ desde: '2026-12-02', hasta: '2026-12-01' }, ahora).ok).toBe(false);
    expect(resolverVigencia({ hasta: '2026-11-25 10:00' }, ahora).ok).toBe(false);   // 10:00 en Colombia = 15:00 UTC = ahora
    expect(resolverVigencia({ hasta: '2026-11-25 10:00:01' }, ahora).ok).toBe(true);
  });
  test('una fecha ilegible se rechaza en su campo', () => expect(resolverVigencia({ desde: 'mañana' }, ahora)).toMatchObject({ ok: false, errores: { desde: expect.any(String) } }));
});

describe('intervalos [desde, hasta): contiguos sí, superpuestos no', () => {
  test('uno puede empezar exactamente cuando termina otro', () => {
    expect(haySuperposicion([A], nueva('2026-12-10T05:00:00.000Z'))).toBe(false);
    expect(haySuperposicion([A], nueva('2026-11-20T05:00:00.000Z', '2026-12-01T05:00:00.000Z'))).toBe(false);
  });
  test('cualquier solapamiento se rechaza', () => {
    expect(haySuperposicion([A], nueva('2026-12-09T05:00:00.000Z'))).toBe(true);
    expect(haySuperposicion([A], nueva('2026-12-03T05:00:00.000Z', '2026-12-04T05:00:00.000Z'))).toBe(true);
    expect(haySuperposicion([A], nueva('2026-11-01T05:00:00.000Z'))).toBe(true);
    expect(haySuperposicion([{ desde: A.desde }], nueva('2030-01-01T00:00:00Z'))).toBe(true);   // sin fin ocupa para siempre
  });
  test('una asignación retirada solo ocupa hasta su retiro', () => {
    const retirada = { ...A, retiradaEn: '2026-12-02T05:00:00.000Z' };
    expect(haySuperposicion([retirada], nueva('2026-12-02T05:00:00.000Z'))).toBe(false);
    expect(haySuperposicion([retirada], nueva('2026-12-01T10:00:00.000Z'))).toBe(true);
    expect(haySuperposicion([{ ...A, retiradaEn: '2026-11-30T00:00:00.000Z' }], nueva('2026-12-01T05:00:00.000Z'))).toBe(false);
  });
});

describe('promoción aplicable en un instante', () => {
  test('inicio inclusivo y fin exclusivo', () => {
    expect(promocionAplicable([asignacion], catalogo, iso('2026-11-30T23:59:59Z'))).toBeNull();
    expect(promocionAplicable([asignacion], catalogo, iso('2026-12-01T05:00:00Z'))?.porcentaje).toBe(20);
    expect(promocionAplicable([asignacion], catalogo, iso('2026-12-10T04:59:59.999Z'))?.porcentaje).toBe(20);
    expect(promocionAplicable([asignacion], catalogo, iso('2026-12-10T05:00:00Z'))).toBeNull();
  });
  test('retiro, desactivación y catálogo modificado se reflejan sin tocar la asignación', () => {
    const dentro = iso('2026-12-05T00:00:00Z');
    expect(promocionAplicable([{ ...asignacion, retiradaEn: '2026-12-03T00:00:00Z' }], catalogo, dentro)).toBeNull();
    expect(promocionAplicable([{ ...asignacion, promocionId: 'off' }], catalogo, dentro)).toBeNull();
    expect(promocionAplicable([asignacion], new Map([['p20', { porcentaje: 50, activa: true, version: 2 }]]), dentro)?.porcentaje).toBe(50);
  });
  test('nunca se acumulan: gana la que empezó más tarde', () => {
    const otra = { ...asignacion, id: 'a2', promocionId: 'p20', desde: '2026-12-04T05:00:00.000Z' };
    const cat = new Map([['p20', { porcentaje: 20, activa: true, version: 1 }]]);
    expect(promocionAplicable([asignacion, otra], cat, iso('2026-12-05T00:00:00Z'))).toMatchObject({ porcentaje: 20, desde: '2026-12-04T05:00:00.000Z' });
  });
  test('estado visible para el restaurante', () => {
    const cat = catalogo.get('p20');
    expect(estadoAsignacion(A, cat, iso('2026-11-30T00:00:00Z'))).toBe('programada');
    expect(estadoAsignacion(A, cat, iso('2026-12-05T00:00:00Z'))).toBe('vigente');
    expect(estadoAsignacion(A, cat, iso('2026-12-11T00:00:00Z'))).toBe('vencida');
    expect(estadoAsignacion({ ...A, retiradaEn: '2026-12-02T00:00:00Z' }, cat, iso('2026-12-05T00:00:00Z'))).toBe('retirada');
    expect(estadoAsignacion(A, catalogo.get('off'), iso('2026-12-05T00:00:00Z'))).toBe('desactivada');
  });
});

describe('el restaurante no modifica el porcentaje', () => {
  test('elige del catálogo y cualquier porcentaje propio se rechaza', () => {
    expect(validarAsignacion({ productId: 'doble', promocionId: 'p20' })).toMatchObject({ productId: 'doble', promocionId: 'p20' });
    for (const clave of ['porcentaje', 'descuento', 'discountPercent']) expect(() => validarAsignacion({ productId: 'doble', promocionId: 'p20', [clave]: 90 })).toThrow(/administración/);
    expect(() => validarAsignacion({ productId: 'doble', promocionId: 'p20', activa: true })).toThrow();
  });
});

describe('revisión de carritos', () => {
  test('solo se marcan los productos cuyo descuento aceptado cambió', () => {
    expect(productosConCambioDePromocion({ a: 10, b: 0 }, { a: 20, b: 0, c: 5 })).toEqual(['a']);
    expect(productosConCambioDePromocion({ a: 10 }, { a: 0 })).toEqual(['a']);   // la promoción venció o se retiró
    expect(productosConCambioDePromocion(undefined, { a: 20 })).toEqual([]);      // carritos anteriores a RF-24
  });
  test('guardar el carrito acepta la confirmación de revisión', () => {
    const cart = { restaurantId: 'r', lines: [{ productId: 'p', quantity: 1 }] };
    expect(validateCartSave({ ...cart, version: 1, revisado: true })).toEqual({ cart, version: 1, revisado: true });
    expect(validateCartSave({ ...cart, version: 1 })).toEqual({ cart, version: 1 });
    expect(() => validateCartSave({ ...cart, version: 1, revisado: 'si' })).toThrow();
  });
});
