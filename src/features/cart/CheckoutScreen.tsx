import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { colors } from '../../constants/theme';
import { routes } from '../../constants/routes';
import { cartTotals, formatCOP, lineAmounts, resolveCart, toProduct, type CartLine, type MenuProduct, type StoredCart } from '../../domain/cart';
import { fechaHoraColombia } from '../../domain/reports';
import type { ServiceResponse } from '../../domain/response';
import type { Order, PaymentMethod } from '../../types/domain';

type Service = (action: 'checkout/place' | 'checkout/status' | 'cart/get' | 'checkout/options' | 'menu/list', input: unknown) => Promise<ServiceResponse>;
const VERIFY_EVERY_MS = 5_000;
const VERIFY_TRIES = 6; // 30 segundos
type Opciones = { inmediato: boolean; domicilio: { tarifaCOP: number; bloques: { id: string; nombre: string; salones: string[] }[] } | null; horarios: string[] };
const methods: { value: PaymentMethod; label: string; detail?: string; icon: 'smartphone' | 'credit-card' | 'dollar-sign' }[] = [
  { value: 'nequi', label: 'Nequi', icon: 'smartphone' },
  { value: 'card', label: 'Tarjeta de débito o crédito', icon: 'credit-card' },
  { value: 'cash', label: 'Efectivo', detail: 'Pagas al recibir tu pedido', icon: 'dollar-sign' },
];
const newKey = () => `compra_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
// «30/11/2026 10:15» → día «30/11» y hora «10:15» en Colombia.
const dia = (iso: string) => fechaHoraColombia(iso).slice(0, 5);
const hora = (iso: string) => fechaHoraColombia(iso).slice(11);

// Precios del menú vigente para mostrar el resumen; el servicio vuelve a calcular el total al confirmar.
async function cargarOpciones(service: Service) {
  const carrito = await service('cart/get', {});
  const stored = (carrito.datos as { cart?: StoredCart } | null)?.cart;
  if (carrito.codigo !== 'OK' || !stored?.restaurantId) return null;
  const restaurantId = stored.restaurantId;
  const [opciones, menu] = await Promise.all([service('checkout/options', { restaurantId }), service('menu/list', { restaurantId })]);
  if (opciones.codigo !== 'OK' || !opciones.datos) return null;
  const productos = menu.codigo === 'OK' ? ((menu.datos as { productos?: MenuProduct[] } | null)?.productos ?? []).map(p => toProduct(restaurantId, p)) : [];
  const lineas = resolveCart(stored, productos).lines;
  return { opciones: opciones.datos as Opciones, lineas, productosCOP: lineas.length ? cartTotals(lineas).totalCOP : null };
}

// RF-09, RF-10 · Método de pago y confirmación. Los pagos son simulados: nunca se piden datos
// financieros. La misma clave se reutiliza al reintentar tras perder la conexión, así el servicio
// devuelve el mismo pedido; tras un rechazo, el siguiente intento es una compra nueva.
// RF-25 · Recoger o entrega al salón (bloque y después salón, con tarifa sin descuento).
// RF-26 · Ahora o programado (día y hora entre los horarios que ofrece el restaurante).
export default function CheckoutScreen({ service }: { service: Service }) {
  const router = useRouter();
  const [method, setMethod] = useState<PaymentMethod>('nequi');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [order, setOrder] = useState<Order | null>(null);
  const [datos, setDatos] = useState<{ opciones: Opciones; lineas: CartLine[]; productosCOP: number | null } | null>(null);
  const [verificando, setVerificando] = useState(false);
  const [mode, setMode] = useState<'pickup' | 'delivery'>('pickup');
  const [bloque, setBloque] = useState<string | null>(null);
  const [salon, setSalon] = useState<string | null>(null);
  const [cuando, setCuando] = useState<'ahora' | 'programar'>('ahora');
  const [diaElegido, setDiaElegido] = useState<string | null>(null);
  const [horario, setHorario] = useState<string | null>(null);
  const attemptKey = useRef(newKey());

  const activo = useRef(true);
  useEffect(() => {
    activo.current = true;
    cargarOpciones(service).then(valor => {
      if (!activo.current || !valor) return;
      setDatos(valor);
      if (!valor.opciones.inmediato) setCuando('programar');
    }).catch(() => {});
    return () => { activo.current = false; };
  }, [service]);
  const recargar = () => cargarOpciones(service).then(valor => { if (activo.current && valor) setDatos(valor); }).catch(() => {});

  // RF-10 · Confirmación incierta: se consulta por la misma clave cada 5 s durante 30 s.
  // Si el pedido existe se muestra; si no se creó, se puede reintentar con la misma clave sin duplicar.
  async function verificar() {
    setVerificando(true); setMessage('Estamos verificando tu pedido…');
    for (let intento = 0; intento < VERIFY_TRIES && activo.current; intento++) {
      await new Promise(resolve => setTimeout(resolve, VERIFY_EVERY_MS));
      try {
        const result = await service('checkout/status', { attemptKey: attemptKey.current });
        if (result.codigo !== 'OK') continue;
        const encontrado = (result.datos as { order: Order | null }).order;
        if (encontrado) { setOrder(encontrado); setMessage(''); }
        else setMessage('El pedido no se creó. Puedes volver a confirmar: no se cobrará dos veces.');
        setVerificando(false);
        return;
      } catch { /* sigue sin conexión: se reintenta */ }
    }
    if (!activo.current) return;
    setVerificando(false);
    setMessage('No pudimos verificar tu pedido. Revisa la conexión y vuelve a pulsar Confirmar: no se cobrará dos veces.');
  }

  const opciones = datos?.opciones;
  const domicilio = opciones?.domicilio ?? null;
  const horarios = opciones?.horarios ?? [];
  const dias = [...new Set(horarios.map(dia))];
  const sinOpcion = !!opciones && !opciones.inmediato && !horarios.length;
  const tarifa = mode === 'delivery' && domicilio ? domicilio.tarifaCOP : 0;
  const totalRevisado = datos?.productosCOP != null ? datos.productosCOP + tarifa : null;
  const sinCosto = totalRevisado === 0;
  const bloqueElegido = domicilio?.bloques.find(b => b.id === bloque);

  function elegirBloque(id: string) { setBloque(id); setSalon(null); setMessage(''); }

  async function confirm() {
    if (busy || sinOpcion || verificando) return;
    if (mode === 'delivery' && (!bloque || !salon)) { setMessage('Elige el bloque y después el salón.'); return; }
    if (cuando === 'programar' && !horario) { setMessage('Elige el día y la hora del pedido.'); return; }
    setBusy(true); setMessage('');
    const input = {
      attemptKey: attemptKey.current, ...(sinCosto ? {} : { method }),
      ...(mode === 'delivery' ? { mode, destino: { bloque, salon } } : {}),
      ...(cuando === 'programar' && horario ? { scheduledFor: horario } : {}),
      ...(totalRevisado != null ? { totalEsperado: totalRevisado } : {}),
    };
    try {
      const result = await service('checkout/place', input);
      if (result.codigo === 'OK') setOrder((result.datos as { order: Order }).order);
      else {
        setMessage(result.mensaje); attemptKey.current = newKey();
        // RF-08 · El precio o la promoción cambiaron: se actualiza el resumen para revisarlo antes de confirmar.
        if (result.codigo === 'REQUIERE_REVISION') void recargar();
      }
    } catch {
      setBusy(false);
      await verificar();
      return;
    } finally { setBusy(false); }
  }

  if (order) return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <View style={styles.done}><Feather name="check-circle" size={56} color={colors.primary} accessible={false} /></View>
    <Text accessibilityRole="header" style={styles.title}>¡Pedido confirmado!</Text>
    <Text style={styles.muted}>Número de pedido</Text>
    <Text style={styles.number}>#{order.id}</Text>
    <Text style={styles.body}>{order.paid ? `Pago simulado aprobado: ${formatCOP(order.total)}` : order.total ? `Pagas ${formatCOP(order.total)} en efectivo al ${order.mode === 'delivery' ? 'recibir' : 'recoger'}.` : 'Pedido sin costo.'}</Text>
    {order.destino && <Text style={styles.body}>{`Entrega: ${order.destino.bloqueNombre} · Salón ${order.destino.salon}`}</Text>}
    {order.scheduledFor && <Text style={styles.body}>{`Programado para el ${fechaHoraColombia(order.scheduledFor)}`}</Text>}
    <Pressable accessibilityRole="button" onPress={() => router.replace(routes.orderTracking(order.id))} style={styles.button}>
      <Text style={styles.buttonText}>Ver estado del pedido</Text>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={() => router.replace('/student')} style={styles.link}>
      <Text style={styles.linkText}>Volver al inicio</Text>
    </Pressable>
  </ScrollView>;

  const chip = (label: string, accessibilityLabel: string, activo: boolean, onPress: () => void) =>
    <Pressable key={accessibilityLabel} accessibilityRole="radio" accessibilityLabel={accessibilityLabel} accessibilityState={{ checked: activo }}
      onPress={onPress} style={[styles.chip, activo && styles.chipOn]}><Text style={[styles.chipText, activo && styles.chipTextOn]}>{label}</Text></Pressable>;

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    {!!domicilio && <>
      <Text accessibilityRole="header" style={styles.section}>¿Cómo lo recibes?</Text>
      <View style={styles.chips}>
        {chip('Recoger en el restaurante', 'Recoger', mode === 'pickup', () => { setMode('pickup'); setMessage(''); })}
        {chip(`Entrega al salón · ${formatCOP(domicilio.tarifaCOP)}`, 'Entrega al salón', mode === 'delivery', () => { setMode('delivery'); setMessage(''); })}
      </View>
      {mode === 'delivery' && <>
        <Text style={styles.label}>Bloque</Text>
        <View style={styles.chips}>{domicilio.bloques.map(b => chip(b.nombre, b.nombre, bloque === b.id, () => elegirBloque(b.id)))}</View>
        {bloqueElegido && <>
          <Text style={styles.label}>Salón</Text>
          <View style={styles.chips}>{bloqueElegido.salones.map(s => chip(s, `Salón ${s}`, salon === s, () => { setSalon(s); setMessage(''); }))}</View>
        </>}
      </>}
    </>}

    {!!opciones && (sinOpcion
      ? <Text style={styles.notice}>El restaurante no atiende ahora y no tiene horarios para programar.</Text>
      : (!!horarios.length || !opciones.inmediato) && <>
        <Text accessibilityRole="header" style={styles.section}>¿Cuándo?</Text>
        {!opciones.inmediato && <Text style={styles.notice}>El restaurante no atiende ahora: programa tu pedido para su próximo horario.</Text>}
        <View style={styles.chips}>
          {opciones.inmediato && chip('Ahora', 'Ahora', cuando === 'ahora', () => { setCuando('ahora'); setMessage(''); })}
          {!!horarios.length && chip('Programar', 'Programar', cuando === 'programar', () => { setCuando('programar'); setMessage(''); })}
        </View>
        {cuando === 'programar' && <>
          <Text style={styles.label}>Día</Text>
          <View style={styles.chips}>{dias.map(d => chip(d, `Día ${d}`, diaElegido === d, () => { setDiaElegido(d); setHorario(null); }))}</View>
          {diaElegido && <>
            <Text style={styles.label}>Hora (en Colombia)</Text>
            <View style={styles.chips}>{horarios.filter(h => dia(h) === diaElegido).map(h => chip(hora(h), `Hora ${hora(h)}`, horario === h, () => { setHorario(h); setMessage(''); }))}</View>
          </>}
        </>}
      </>)}

    <Text accessibilityRole="header" style={styles.section}>Método de pago</Text>
    {sinCosto ? <Text style={styles.notice}>Pedido sin costo: no se requiere pago.</Text> : <>
    <Text style={styles.muted}>Pago simulado: no se hacen cobros reales ni se piden datos de tarjeta.</Text>
    {methods.map(option => <Pressable key={option.value} accessibilityRole="radio" accessibilityLabel={option.label}
      accessibilityState={{ checked: method === option.value }} onPress={() => setMethod(option.value)}
      style={[styles.option, method === option.value && styles.selected]}>
      <Feather name={option.icon} size={22} color={colors.primary} accessible={false} />
      <View style={styles.optionText}>
        <Text style={styles.optionLabel}>{option.label}</Text>
        {option.detail && <Text style={styles.muted}>{option.detail}</Text>}
      </View>
      {method === option.value && <Feather name="check-circle" size={20} color={colors.primary} accessible={false} />}
    </Pressable>)}
    </>}

    {datos?.productosCOP != null && <View style={styles.summary}>
      {datos.lineas.map(line => <Text key={line.productId} style={styles.summaryText}>
        {`${line.quantity} × ${line.name} · ${formatCOP(lineAmounts(line).netCOP)}${line.discountPercent ? ` (−${line.discountPercent} %)` : ''}`}
      </Text>)}
      <Text style={styles.summaryText}>{`Productos: ${formatCOP(datos.productosCOP)}`}</Text>
      {!!tarifa && <Text style={styles.summaryText}>{`Entrega al salón: ${formatCOP(tarifa)}`}</Text>}
      <Text style={styles.summaryTotal}>{`Total: ${formatCOP(datos.productosCOP + tarifa)}`}</Text>
    </View>}
    {!!message && <Text accessibilityRole="alert" style={styles.message}>{message}</Text>}
    <Pressable accessibilityRole="button" accessibilityLabel="Confirmar pedido" accessibilityState={{ disabled: busy || sinOpcion || verificando }} disabled={busy || sinOpcion || verificando}
      onPress={() => { void confirm(); }} style={[styles.button, (busy || sinOpcion || verificando) && styles.dimmed]}>
      <Text style={styles.buttonText}>{busy ? 'Confirmando…' : 'Confirmar pedido'}</Text>
    </Pressable>
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 4 },
  label: { fontSize: 14, fontWeight: '600', color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 15, color: colors.ink },
  chipTextOn: { color: colors.surface, fontWeight: '700' },
  notice: { fontSize: 15, lineHeight: 22, color: colors.ink, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  selected: { borderColor: colors.primary, borderWidth: 2 },
  optionText: { flex: 1, gap: 2 },
  optionLabel: { fontSize: 16, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: 'center' },
  summary: { gap: 4, padding: 14, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  summaryText: { fontSize: 15, color: colors.ink },
  summaryTotal: { fontSize: 18, fontWeight: '700', color: colors.ink },
  message: { fontSize: 15, lineHeight: 22, color: colors.ink, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  button: { minHeight: 54, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  buttonText: { color: colors.surface, fontSize: 18, fontWeight: '700' },
  dimmed: { opacity: 0.5 },
  done: { alignItems: 'center', marginTop: 24 },
  title: { fontSize: 26, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  number: { fontSize: 28, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 24, color: colors.ink, textAlign: 'center' },
  link: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  linkText: { color: colors.primary, fontSize: 16, fontWeight: '700' },
});
