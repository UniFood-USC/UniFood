import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Toggle } from './Toggle';
import { colors } from '../../constants/theme';
import { Feedback } from '../../components/Feedback';
import { validarConfigEntrega, type ConfigEntrega } from '../../domain/fulfillment';
import type { ServiceResponse } from '../../domain/response';

type Service = (action: 'restaurants/fulfillment-get' | 'restaurants/fulfillment', input: unknown) => Promise<ServiceResponse>;
const entero = (texto: string) => (/^\d+$/.test(texto.trim()) ? Number(texto.trim()) : NaN);

// RF-25 · El restaurante decide si entrega al salón, en qué bloques y con qué tarifa fija.
// RF-26 · Cupo de pedidos programados por intervalo de 15 minutos (0 = no acepta programados).
export default function FulfillmentSettings({ service }: { service: Service }) {
  const [bloques, setBloques] = useState<{ id: string; nombre: string }[] | null>(null);
  const [activo, setActivo] = useState(false);
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [tarifa, setTarifa] = useState('0');
  const [cupo, setCupo] = useState('0');
  const [mensaje, setMensaje] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    service('restaurants/fulfillment-get', {}).then(result => {
      if (!active) return;
      if (result.codigo !== 'OK') { setError(result.mensaje); return; }
      const { config, bloques: lista } = result.datos as { config: ConfigEntrega; bloques: { id: string; nombre: string }[] };
      setBloques(lista); setActivo(config.domicilio.activo); setElegidos(config.domicilio.bloques);
      setTarifa(String(config.domicilio.tarifaCOP)); setCupo(String(config.cupoProgramados));
    }).catch(() => { if (active) setError('No pudimos consultar tus entregas. Revisa la conexión.'); });
    return () => { active = false; };
  }, [service]);

  async function guardar() {
    const entrada = { domicilio: { activo, bloques: elegidos, tarifaCOP: entero(tarifa) }, cupoProgramados: entero(cupo) };
    const valid = validarConfigEntrega(entrada);
    if (!valid.ok) { setMensaje(valid.error); return; }
    setOcupado(true); setMensaje('');
    try { setMensaje((await service('restaurants/fulfillment', valid.config)).mensaje); }
    catch { setMensaje('No pudimos confirmar el cambio por la conexión. Revisa antes de repetirlo.'); }
    finally { setOcupado(false); }
  }

  if (error) return <Feedback state="error" message={error} />;
  if (!bloques) return <Feedback state="loading" message="Consultando entregas…" />;
  return <View style={styles.box}>
    <Text accessibilityRole="header" style={styles.title}>Entregas y pedidos programados</Text>
    <View style={styles.row}>
      <Text style={styles.label}>Ofrezco entrega al salón</Text>
      <Toggle label="Ofrezco entrega al salón" value={activo} onChange={setActivo} />
    </View>
    {activo && <>
      <Text style={styles.label}>Bloques que atiendo</Text>
      <View style={styles.chips}>{bloques.map(b => {
        const on = elegidos.includes(b.id);
        return <Pressable key={b.id} accessibilityRole="checkbox" accessibilityLabel={b.nombre} accessibilityState={{ checked: on }}
          onPress={() => setElegidos(lista => on ? lista.filter(id => id !== b.id) : [...lista, b.id])} style={[styles.chip, on && styles.chipOn]}>
          <Text style={[styles.chipText, on && styles.chipTextOn]}>{b.nombre}</Text>
        </Pressable>;
      })}</View>
      <Text style={styles.label}>Tarifa fija por entrega (COP, sin descuentos)</Text>
      <TextInput accessibilityLabel="Tarifa de entrega en pesos" value={tarifa} onChangeText={setTarifa} keyboardType="number-pad" style={styles.input} />
    </>}
    <Text style={styles.label}>Pedidos programados por intervalo de 15 minutos (0: no recibo programados)</Text>
    <TextInput accessibilityLabel="Pedidos programados por intervalo de 15 minutos" value={cupo} onChangeText={setCupo} keyboardType="number-pad" style={styles.input} />
    {!!mensaje && <Text accessibilityLiveRegion="polite" style={styles.message}>{mensaje}</Text>}
    <Pressable accessibilityRole="button" accessibilityLabel="Guardar entregas" disabled={ocupado} onPress={() => { void guardar(); }} style={[styles.button, ocupado && styles.dim]}>
      <Text style={styles.buttonText}>Guardar entregas</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  box: { gap: 12, marginTop: 24, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 14, color: colors.ink },
  chipTextOn: { color: colors.surface, fontWeight: '700' },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.background },
  message: { fontSize: 15, color: colors.ink, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  button: { minHeight: 48, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.surface, fontSize: 16, fontWeight: '700' },
  dim: { opacity: 0.5 },
});
