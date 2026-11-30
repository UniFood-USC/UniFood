import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '../../constants/theme';
import { formatCOP } from '../../domain/cart';
import { generarReporte, ReporteError, type FiltroReporte, type Reporte } from '../../domain/reports';
import { statusLabel } from '../../services/orders/statusFlow';
import type { Order, OrderStatus } from '../../types/domain';

type Restaurante = { id: string; nombre: string };
const ESTADOS: OrderStatus[] = ['received', 'preparing', 'ready', 'on_the_way', 'collected', 'delivered', 'cancelled'];
const COLOMBIA_MS = 5 * 3_600_000;

// Fecha y hora en Colombia (UTC-5) sin depender del soporte de zonas horarias del teléfono.
const enColombia = (iso: string) => new Date(Date.parse(iso) - COLOMBIA_MS);
export const hoyEnColombia = (ahora = new Date()) => enColombia(ahora.toISOString()).toISOString().slice(0, 10);
const restarDias = (fecha: string, dias: number) => new Date(Date.parse(`${fecha}T00:00:00.000Z`) - dias * 86_400_000).toISOString().slice(0, 10);
const dos = (n: number) => String(n).padStart(2, '0');
export function fechaHora(iso: string) {
  const d = enColombia(iso);
  return `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())}`;
}
const pedidosTexto = (n: number) => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;
// En el resumen general la etiqueta de «listo» no depende de la modalidad.
const etiqueta = (estado: OrderStatus) => estado === 'ready' ? 'Listo' : statusLabel(estado, 'pickup');

// RF-20 · Reporte del restaurante: solo fechas (el servicio ya limita a sus pedidos).
// RF-23 · Con `restaurantes`, administración también filtra por uno o varios restaurantes y por estado.
// `acciones` recibe el reporte generado (por ejemplo, para descargarlo).
export default function ReportPanel({ orders, restaurantes, hoy = hoyEnColombia(), acciones }: {
  orders: readonly Order[]; restaurantes?: Restaurante[]; hoy?: string; acciones?: (reporte: Reporte, filtro: FiltroReporte) => ReactNode;
}) {
  const [desde, setDesde] = useState(restarDias(hoy, 6));
  const [hasta, setHasta] = useState(hoy);
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [estado, setEstado] = useState<OrderStatus | null>(null);
  const [resultado, setResultado] = useState<{ reporte: Reporte; filtro: FiltroReporte } | null>(null);
  const [error, setError] = useState('');
  const admin = !!restaurantes;
  const nombre = (id: string) => restaurantes?.find(r => r.id === id)?.nombre ?? id;

  function generar() {
    const filtro: FiltroReporte = { desde: desde.trim(), hasta: hasta.trim(), ...(elegidos.length ? { restaurantIds: elegidos } : {}), ...(estado ? { estado } : {}) };
    try { setResultado({ reporte: generarReporte(orders, filtro), filtro }); setError(''); }
    catch (e) { setResultado(null); setError(e instanceof ReporteError ? e.message : 'No pudimos generar el reporte.'); }
  }

  const campo = (label: string, value: string, onChange: (v: string) => void) => <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={`${label}, fecha en formato año-mes-día`} value={value} onChangeText={onChange} placeholder="AAAA-MM-DD"
      placeholderTextColor={colors.muted} keyboardType="numbers-and-punctuation" maxLength={10} style={styles.input} />
  </View>;
  const chip = (role: 'checkbox' | 'radio', texto: string, activo: boolean, onPress: () => void) =>
    <Pressable key={texto} accessibilityRole={role} accessibilityLabel={texto} accessibilityState={{ checked: activo }} onPress={onPress}
      style={[styles.chip, activo && styles.chipOn]}><Text style={[styles.chipText, activo && styles.chipTextOn]}>{texto}</Text></Pressable>;

  const r = resultado?.reporte;
  return <View style={styles.box}>
    <Text accessibilityRole="header" style={styles.title}>Reporte por fechas</Text>
    <View style={styles.row}>{campo('Desde', desde, setDesde)}{campo('Hasta', hasta, setHasta)}</View>
    {admin && <>
      <Text style={styles.label}>Restaurantes (sin elegir: todos)</Text>
      <View style={styles.chips}>{restaurantes.map(rest => chip('checkbox', rest.nombre, elegidos.includes(rest.id),
        () => setElegidos(lista => lista.includes(rest.id) ? lista.filter(id => id !== rest.id) : [...lista, rest.id])))}</View>
      <Text style={styles.label}>Estado</Text>
      <View style={styles.chips}>
        {chip('radio', 'Todos', !estado, () => setEstado(null))}
        {ESTADOS.map(e => chip('radio', etiqueta(e), estado === e, () => setEstado(e)))}
      </View>
    </>}
    <Pressable accessibilityRole="button" onPress={generar} style={styles.button}><Text style={styles.buttonText}>Generar reporte</Text></Pressable>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {r && (!r.cantidad ? <Text style={styles.muted}>No hay pedidos en ese período.</Text> : <>
      <View style={styles.summary}>
        <Text style={styles.summaryTitle}>{`${pedidosTexto(r.cantidad)} en el período`}</Text>
        {ESTADOS.filter(e => r.porEstado[e]).map(e => <Text key={e} style={styles.text}>{`${etiqueta(e)}: ${r.porEstado[e]}`}</Text>)}
        <Text style={styles.strong}>{`Ventas: ${formatCOP(r.ventasCOP)} (${pedidosTexto(r.cantidadVentas)})`}</Text>
        <Text style={styles.text}>{`Reembolsos: ${formatCOP(r.reembolsosCOP)} (${pedidosTexto(r.cantidadReembolsos)})`}</Text>
      </View>
      {acciones?.(r, resultado.filtro)}
      {r.pedidos.map(p => <View key={p.id} style={styles.item}>
        <Text style={styles.text}>{`#${p.id} · ${statusLabel(p.status, p.mode)} · ${formatCOP(p.total)}${admin ? ` · ${nombre(p.restaurantId)}` : ''}`}</Text>
        <Text style={styles.muted}>{fechaHora(p.createdAt)}</Text>
      </View>)}
    </>)}
  </View>;
}

const styles = StyleSheet.create({
  box: { gap: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  row: { flexDirection: 'row', gap: 12 },
  field: { flex: 1, gap: 6 },
  label: { fontSize: 14, fontWeight: '600', color: colors.ink },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.background },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 14, color: colors.ink },
  chipTextOn: { color: colors.surface, fontWeight: '700' },
  button: { minHeight: 48, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.surface, fontSize: 16, fontWeight: '700' },
  error: { fontSize: 15, color: colors.ink, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  summary: { gap: 4, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  summaryTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  strong: { fontSize: 15, fontWeight: '700', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  item: { gap: 2, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
});
