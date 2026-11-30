import { describe, expect, it } from '@jest/globals';
import {
  CATALOGO_DEMO, destinosParaRestaurante, horariosProgramables, intervaloDe, validarBloque, validarConfigEntrega, validarDestino, validarTraslado,
} from '../../src/domain/fulfillment';

// RF-25 · Entrega al salón y RF-26 · Pedidos programados (reglas puras).
describe('catálogo de destinos de Pampalinda', () => {
  it('solo trae los rangos explícitos y deja sin habilitar los que tienen discrepancias', () => {
    const b1 = CATALOGO_DEMO.find(b => b.id === '1')!;
    expect(b1.nombre).toBe('Bloque 1 — Fundadores');
    expect(b1.salones.filter(s => s.habilitado)).toHaveLength(37 + 24 + 24);
    expect(b1.salones.some(s => s.codigo === '1501')).toBe(false);
    const b6 = CATALOGO_DEMO.find(b => b.id === '6')!;
    expect(b6.salones.map(s => s.codigo)).toContain('6310');
    expect(b6.salones.some(s => s.codigo.startsWith('65'))).toBe(false);
    expect(CATALOGO_DEMO.every(b => b.salones.every(s => /^\d{4}$/.test(s.codigo) && s.codigo[0] === b.id))).toBe(true);
  });

  it('el administrador corrige un bloque: salones de 4 dígitos que empiezan por su número, sin repetir', () => {
    expect(validarBloque({ id: '2', nombre: 'Bloque 2 — Egresados', habilitado: true, salones: [{ codigo: '2405', habilitado: true }] }).ok).toBe(true);
    for (const malo of [
      { id: '2', nombre: '', habilitado: true, salones: [] },
      { id: '2', nombre: 'B2', habilitado: true, salones: [{ codigo: '6310', habilitado: true }] },
      { id: '2', nombre: 'B2', habilitado: true, salones: [{ codigo: '24O5', habilitado: true }] },
      { id: '2', nombre: 'B2', habilitado: true, salones: [{ codigo: '2405', habilitado: true }, { codigo: '2405', habilitado: false }] },
      { id: '2/x', nombre: 'B2', habilitado: true, salones: [] },
    ]) expect(validarBloque(malo).ok).toBe(false);
  });
});

describe('configuración de entrega del restaurante', () => {
  it('decide si ofrece domicilio, los bloques atendidos, la tarifa fija y el cupo de programados', () => {
    expect(validarConfigEntrega({ domicilio: { activo: true, bloques: ['1', '6'], tarifaCOP: 2000 }, cupoProgramados: 3 }))
      .toEqual({ ok: true, config: { domicilio: { activo: true, bloques: ['1', '6'], tarifaCOP: 2000 }, cupoProgramados: 3 } });
    for (const malo of [
      { domicilio: { activo: true, bloques: [], tarifaCOP: 2000 }, cupoProgramados: 0 },
      { domicilio: { activo: true, bloques: ['1'], tarifaCOP: -1 }, cupoProgramados: 0 },
      { domicilio: { activo: true, bloques: ['1'], tarifaCOP: 1500.5 }, cupoProgramados: 0 },
      { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 51 },
      { domicilio: { activo: false, bloques: [], tarifaCOP: 0 }, cupoProgramados: 2, extra: 1 },
    ]) expect(validarConfigEntrega(malo).ok).toBe(false);
  });
});

describe('destino de la entrega', () => {
  const config = { activo: true, bloques: ['1', '6'], tarifaCOP: 2000 };
  const catalogo = CATALOGO_DEMO.map(b => b.id === '6' ? { ...b, salones: b.salones.map(s => s.codigo === '6201' ? { ...s, habilitado: false } : s) } : b);

  it('ofrece solo bloques cubiertos y salones habilitados', () => {
    const ofrecidos = destinosParaRestaurante(catalogo, config);
    expect(ofrecidos.map(b => b.id)).toEqual(['1', '6']);
    expect(ofrecidos.find(b => b.id === '6')!.salones).not.toContain('6201');
    expect(destinosParaRestaurante(catalogo, { ...config, activo: false })).toEqual([]);
  });

  it('exige bloque y salón válidos del mismo bloque, dentro de la cobertura', () => {
    expect(validarDestino(catalogo, config, { bloque: '6', salon: '6310' })).toEqual({ ok: true, destino: { bloque: '6', bloqueNombre: 'Bloque 6 — Bienestar e Ingeniería', salon: '6310' } });
    expect(validarDestino(catalogo, config, { bloque: '6' })).toMatchObject({ ok: false, error: 'Elige el bloque y después el salón.' });
    expect(validarDestino(catalogo, config, { salon: '6310' })).toMatchObject({ ok: false });
    expect(validarDestino(catalogo, config, { bloque: '1', salon: '6310' })).toMatchObject({ ok: false, error: 'Ese salón no pertenece al bloque elegido.' });
    expect(validarDestino(catalogo, config, { bloque: '6', salon: '6201' })).toMatchObject({ ok: false, error: 'Ese salón no está habilitado para entregas.' });
    expect(validarDestino(catalogo, { ...config, bloques: ['1'] }, { bloque: '6', salon: '6310' })).toMatchObject({ ok: false, error: 'El restaurante no entrega en ese bloque.' });
    expect(validarDestino(catalogo, { ...config, activo: false }, { bloque: '6', salon: '6310' })).toMatchObject({ ok: false, error: 'El restaurante no ofrece entrega al salón.' });
  });

  it('el traslado se estima en minutos enteros de 1 a 60', () => {
    expect(validarTraslado(1)).toBe(true);
    expect(validarTraslado(60)).toBe(true);
    for (const malo of [0, 61, 2.5, '10', undefined]) expect(validarTraslado(malo)).toBe(false);
  });
});

describe('horarios para programar', () => {
  // Lunes 30 nov 2026, 9:07 en Colombia (14:07 UTC).
  const ahora = new Date('2026-11-30T14:07:00.000Z');
  const semana = { lunes: { abre: '08:00', cierra: '12:00' }, martes: { abre: '08:00', cierra: '12:00' }, miercoles: { abre: '08:00', cierra: '12:00' } };

  it('desde 1 hora hasta 2 días, cada 15 minutos y dentro del horario de atención', () => {
    const horarios = horariosProgramables({ ahora, atencion: { horario: semana }, cupo: 2, ocupados: {} });
    expect(horarios[0]).toBe('2026-11-30T15:15:00.000Z');                 // 10:15, primer múltiplo de 15 tras 10:07
    expect(horarios).toContain('2026-11-30T16:45:00.000Z');               // 11:45, último antes de cerrar a las 12:00
    expect(horarios).not.toContain('2026-11-30T17:00:00.000Z');           // 12:00 ya está cerrado
    expect(horarios).toContain('2026-12-01T13:00:00.000Z');               // martes 8:00
    expect(horarios[horarios.length - 1]).toBe('2026-12-02T14:00:00.000Z'); // miércoles 9:00 = 2 días después de las 9:07, redondeado hacia abajo
    expect(horarios.every(h => new Date(h).getUTCMinutes() % 15 === 0)).toBe(true);
  });

  it('un intervalo con el cupo completo deja de ofrecerse; cupo cero no ofrece programados', () => {
    const lleno = '2026-11-30T15:15:00.000Z';
    expect(horariosProgramables({ ahora, atencion: { horario: semana }, cupo: 2, ocupados: { [lleno]: 2 } })).not.toContain(lleno);
    expect(horariosProgramables({ ahora, atencion: { horario: semana }, cupo: 2, ocupados: { [lleno]: 1 } })).toContain(lleno);
    expect(horariosProgramables({ ahora, atencion: { horario: semana }, cupo: 0, ocupados: {} })).toEqual([]);
  });

  it('un restaurante cerrado ahora acepta reservas para su próxima atención', () => {
    const domingo = new Date('2026-11-29T14:07:00.000Z');
    const horarios = horariosProgramables({ ahora: domingo, atencion: { horario: semana }, cupo: 1, ocupados: {} });
    expect(horarios[0]).toBe('2026-11-30T13:00:00.000Z'); // lunes 8:00
  });

  it('el intervalo de un instante es su cuarto de hora', () => {
    expect(intervaloDe('2026-11-30T15:15:00.000Z')).toBe('2026-11-30T15:15:00.000Z');
    expect(intervaloDe('2026-11-30T15:16:00.000Z')).toBeNull();
    expect(intervaloDe('no')).toBeNull();
  });
});
