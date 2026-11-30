import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Toggle } from './Toggle';
import { colors } from '../../constants/theme';
import { Feedback } from '../../components/Feedback';
import { validarBloque, type Bloque } from '../../domain/fulfillment';
import type { ServiceResponse } from '../../domain/response';

type Service = (action: 'destinations/list' | 'destinations/save', input: unknown) => Promise<ServiceResponse>;

// RF-25 · La administración crea, corrige y habilita bloques y salones (4 dígitos: bloque, piso y aula).
// Deshabilitar un salón impide nuevos pedidos hacia él sin cambiar los pedidos anteriores.
export default function DestinationsAdmin({ service }: { service: Service }) {
  const [bloques, setBloques] = useState<Bloque[] | null>(null);
  const [editando, setEditando] = useState<Bloque | null>(null);
  const [nuevo, setNuevo] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState('');

  const cargar = useCallback(() => service('destinations/list', {}).then(result => {
    if (result.codigo === 'OK') setBloques((result.datos as { bloques: Bloque[] }).bloques); else setError(result.mensaje);
  }).catch(() => setError('No pudimos consultar los destinos. Revisa la conexión.')), [service]);
  useEffect(() => { void cargar(); }, [cargar]);

  function agregar() {
    if (!editando) return;
    const codigo = nuevo.trim();
    const valid = validarBloque({ ...editando, salones: [...editando.salones, { codigo, habilitado: true }] });
    if (!valid.ok) { setMensaje(valid.error); return; }
    setEditando(valid.bloque); setNuevo(''); setMensaje('');
  }

  async function guardar() {
    if (!editando) return;
    const valid = validarBloque(editando);
    if (!valid.ok) { setMensaje(valid.error); return; }
    try {
      const result = await service('destinations/save', valid.bloque);
      setMensaje(result.mensaje);
      if (result.codigo === 'OK') { setEditando(null); void cargar(); }
    } catch { setMensaje('No pudimos confirmar el cambio por la conexión.'); }
  }

  if (error) return <Feedback state="error" message={error} />;
  if (!bloques) return <Feedback state="loading" message="Consultando destinos…" />;
  return <View style={styles.box}>
    <Text accessibilityRole="header" style={styles.title}>Destinos de entrega (bloques y salones)</Text>
    {!!mensaje && <Text accessibilityLiveRegion="polite" style={styles.message}>{mensaje}</Text>}
    {!editando ? bloques.map(b => <Pressable key={b.id} accessibilityRole="button" accessibilityLabel={`Editar ${b.nombre}`}
      onPress={() => { setEditando(b); setMensaje(''); }} style={styles.item}>
      <Text style={styles.name}>{b.nombre}</Text>
      <Text style={styles.muted}>{`${b.habilitado ? 'Habilitado' : 'Sin habilitar'} · ${b.salones.filter(s => s.habilitado).length} de ${b.salones.length} salones habilitados`}</Text>
    </Pressable>) : <>
      <Text style={styles.name}>{editando.nombre}</Text>
      <View style={styles.row}>
        <Text style={styles.label}>Bloque habilitado</Text>
        <Toggle label="Bloque habilitado" value={editando.habilitado} onChange={v => setEditando({ ...editando, habilitado: v })} />
      </View>
      {editando.salones.map(s => <View key={s.codigo} style={styles.row}>
        <Text style={styles.label}>{`Salón ${s.codigo}`}</Text>
        <Toggle label={`Salón ${s.codigo} habilitado`} value={s.habilitado}
          onChange={v => setEditando({ ...editando, salones: editando.salones.map(x => x.codigo === s.codigo ? { ...x, habilitado: v } : x) })} />
      </View>)}
      <View style={styles.row}>
        <TextInput accessibilityLabel="Código del salón nuevo" placeholder={`${editando.id}101`} value={nuevo} onChangeText={setNuevo}
          keyboardType="number-pad" maxLength={4} style={[styles.input, { flex: 1 }]} />
        <Pressable accessibilityRole="button" accessibilityLabel="Agregar salón" onPress={agregar} style={styles.secondary}>
          <Text style={styles.secondaryText}>Agregar salón</Text>
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Guardar bloque" onPress={() => { void guardar(); }} style={styles.button}>
        <Text style={styles.buttonText}>Guardar bloque</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => { setEditando(null); setMensaje(''); }} style={styles.secondary}>
        <Text style={styles.secondaryText}>Volver a los bloques</Text>
      </Pressable>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  box: { gap: 10, marginBottom: 16, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  item: { gap: 2, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  label: { fontSize: 15, color: colors.ink },
  input: { minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.background },
  message: { fontSize: 15, color: colors.ink, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  button: { minHeight: 48, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.surface, fontSize: 16, fontWeight: '700' },
  secondary: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.primary, fontWeight: '700', fontSize: 15 },
});
