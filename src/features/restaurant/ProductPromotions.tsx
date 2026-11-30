import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feedback } from '../../components/Feedback';
import { colors } from '../../constants/theme';
import { mostrarFechaColombia, resolverVigencia, type EstadoAsignacion } from '../../domain/promotions';
import type { ProductoPropio } from '../../domain/productManagement';
import type { ServiceResponse } from '../../domain/response';

// RF-24 · Promociones de un producto propio: el restaurante elige una del catálogo (su porcentaje lo fijó la administración
// y aquí no se puede cambiar), indica fechas de vigencia opcionales en hora de Colombia, o la retira a mano.
export type PromotionService = (action: 'promotions/list' | 'promotions/assign' | 'promotions/retire' | 'promotions/assignments', input: unknown) => Promise<ServiceResponse>;
type Catalogo = { id: string; nombre: string; porcentaje: number };
type Asignacion = { id: string; promocionId: string; nombre: string; porcentaje: number; desde: string; hasta: string | null; estado: EstadoAsignacion };
type Aviso = { tipo: 'ok' | 'error'; texto: string } | null;

const ETIQUETA: Record<EstadoAsignacion, string> = {
  vigente: 'Vigente', programada: 'Programada', vencida: 'Vencida', retirada: 'Retirada', desactivada: 'Desactivada por la administración',
};

export default function ProductPromotions({ service, producto, onClose }: { service: PromotionService; producto: ProductoPropio; onClose: () => void }) {
  const [catalogo, setCatalogo] = useState<Catalogo[]>([]);
  const [asignaciones, setAsignaciones] = useState<Asignacion[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [elegida, setElegida] = useState<string | null>(null);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [errores, setErrores] = useState<{ desde?: string; hasta?: string }>({});
  const [aviso, setAviso] = useState<Aviso>(null);
  const [ocupado, setOcupado] = useState(false);
  const mounted = useRef(true);
  const enviando = useRef(false);

  // Las actualizaciones de estado ocurren solo cuando llega la respuesta, nunca al iniciar el efecto.
  const cargar = useCallback(() => Promise.all([service('promotions/list', {}), service('promotions/assignments', { productId: producto.id })])
    .then(([lista, propias]) => {
      if (!mounted.current) return;
      if (lista.codigo !== 'OK') setErrorCarga(lista.mensaje);
      else if (propias.codigo !== 'OK') setErrorCarga(propias.mensaje);
      else {
        setCatalogo((lista.datos as { promociones: Catalogo[] }).promociones);
        setAsignaciones((propias.datos as { asignaciones: Asignacion[] }).asignaciones);
        setErrorCarga('');
      }
    })
    .catch(() => { if (mounted.current) setErrorCarga('No pudimos consultar las promociones. Revisa la conexión y reintenta.'); })
    .finally(() => { if (mounted.current) setCargando(false); }), [service, producto.id]);
  useEffect(() => { mounted.current = true; void cargar(); return () => { mounted.current = false; }; }, [cargar]);

  async function enviar(action: 'promotions/assign' | 'promotions/retire', cuerpo: Record<string, unknown>, alOk?: () => void) {
    if (enviando.current) return;
    enviando.current = true; setOcupado(true); setAviso(null);
    try {
      const result = await service(action, cuerpo);
      if (!mounted.current) return;
      if (result.codigo === 'OK') { setAviso({ tipo: 'ok', texto: result.mensaje }); alOk?.(); await cargar(); }
      else {
        const detalle = (result.datos as { errores?: { desde?: string; hasta?: string } } | null)?.errores;
        if (detalle) setErrores(detalle);
        setAviso({ tipo: 'error', texto: result.mensaje });
      }
    } catch { if (mounted.current) { setAviso({ tipo: 'error', texto: 'No pudimos confirmar el cambio por la conexión. Revisa las promociones del producto antes de repetirlo.' }); void cargar(); } }
    finally { enviando.current = false; if (mounted.current) setOcupado(false); }
  }

  const asignar = () => {
    if (!elegida) { setAviso({ tipo: 'error', texto: 'Elige una promoción del catálogo.' }); return; }
    const vigencia = resolverVigencia({ desde, hasta }, new Date());
    if (!vigencia.ok) { setErrores(vigencia.errores); return; }   // fechas ilegibles o fin no posterior al inicio
    setErrores({});
    void enviar('promotions/assign', { productId: producto.id, promocionId: elegida, ...(desde.trim() ? { desde: desde.trim() } : {}), ...(hasta.trim() ? { hasta: hasta.trim() } : {}) },
      () => { setElegida(null); setDesde(''); setHasta(''); });
  };

  const rango = (a: Asignacion) => `${mostrarFechaColombia(a.desde)} → ${a.hasta ? mostrarFechaColombia(a.hasta) : 'sin vencimiento'}`;

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text accessibilityRole="header" style={styles.title}>Promociones de «{producto.nombre}»</Text>
    {aviso && <Text accessibilityRole={aviso.tipo === 'error' ? 'alert' : 'text'} accessibilityLiveRegion="polite" style={[styles.aviso, aviso.tipo === 'error' && styles.avisoError]}>{aviso.texto}</Text>}
    {cargando ? <Feedback state="loading" message="Cargando promociones…" />
      : errorCarga ? <Feedback state="error" message={errorCarga} onRetry={() => { setCargando(true); setErrorCarga(''); void cargar(); }} />
      : <>
        <Text style={styles.section}>Asignadas</Text>
        {asignaciones.length === 0 ? <Text style={styles.hint}>Este producto no tiene promociones asignadas.</Text>
          : asignaciones.map(a => <View key={a.id} style={styles.card}>
            <Text style={styles.name}>{a.nombre} · {a.porcentaje} %</Text>
            <Text style={styles.hint}>{rango(a)} (hora de Colombia)</Text>
            <Text accessibilityLabel={`Estado: ${ETIQUETA[a.estado]}`} style={[styles.chip, (a.estado === 'vencida' || a.estado === 'retirada') && styles.chipOff]}>{ETIQUETA[a.estado]}</Text>
            {(a.estado === 'vigente' || a.estado === 'programada' || a.estado === 'desactivada') && <Pressable accessibilityRole="button" accessibilityLabel={`Retirar ${a.nombre}`} disabled={ocupado}
              onPress={() => void enviar('promotions/retire', { id: a.id })} style={[styles.secondary, ocupado && styles.dim]}><Text style={styles.dangerLink}>Retirar promoción</Text></Pressable>}
          </View>)}

        <Text style={styles.section}>Asignar una promoción</Text>
        {catalogo.length === 0 ? <Text style={styles.hint}>La administración todavía no tiene promociones activas.</Text> : <>
          <View style={styles.actions}>
            {catalogo.map(c => <Pressable key={c.id} accessibilityRole="button" accessibilityState={{ selected: elegida === c.id }} accessibilityLabel={`Elegir ${c.nombre}, ${c.porcentaje} por ciento`}
              onPress={() => setElegida(c.id)} style={[styles.choice, elegida === c.id && styles.choiceOn]}><Text style={[styles.choiceText, elegida === c.id && styles.choiceTextOn]}>{c.nombre} · {c.porcentaje} %</Text></Pressable>)}
          </View>
          <Text style={styles.hint}>El porcentaje lo define la administración y no se puede cambiar.</Text>
          <Text style={styles.label}>Inicio (opcional, hora de Colombia)</Text>
          <TextInput accessibilityLabel="Inicio de la promoción" value={desde} onChangeText={setDesde} placeholder="AAAA-MM-DD HH:mm · vacío = desde ahora" style={[styles.input, errores.desde && styles.inputError]} />
          {errores.desde && <Text accessibilityRole="alert" style={styles.error}>{errores.desde}</Text>}
          <Text style={styles.label}>Fin (opcional, el instante exacto ya no incluye la promoción)</Text>
          <TextInput accessibilityLabel="Fin de la promoción" value={hasta} onChangeText={setHasta} placeholder="AAAA-MM-DD HH:mm · vacío = sin vencimiento" style={[styles.input, errores.hasta && styles.inputError]} />
          {errores.hasta && <Text accessibilityRole="alert" style={styles.error}>{errores.hasta}</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel="Asignar promoción" disabled={ocupado} onPress={asignar} style={[styles.primary, ocupado && styles.dim]}><Text style={styles.primaryText}>{ocupado ? 'Guardando…' : 'Asignar promoción'}</Text></Pressable>
        </>}
      </>}
    <Pressable accessibilityRole="button" accessibilityLabel="Volver a mis productos" onPress={onClose} style={styles.secondary}><Text style={styles.secondaryText}>Volver</Text></Pressable>
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, gap: 12, width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 48 },
  title: { fontSize: 22, fontWeight: '700', color: colors.ink },
  section: { marginTop: 8, fontSize: 17, fontWeight: '700', color: colors.ink },
  aviso: { padding: 12, borderRadius: 12, backgroundColor: colors.accent, color: colors.ink, fontSize: 15, lineHeight: 22 },
  avisoError: { borderWidth: 1, borderColor: colors.primary },
  card: { padding: 14, gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.surface },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  chip: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.accent, color: colors.ink, fontSize: 13, fontWeight: '600', overflow: 'hidden' },
  chipOff: { backgroundColor: colors.ink, color: colors.surface },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  primary: { minHeight: 48, paddingHorizontal: 18, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: colors.primary },
  primaryText: { color: colors.surface, fontWeight: '700', fontSize: 15 },
  secondary: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', alignSelf: 'flex-start', borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  secondaryText: { color: colors.ink, fontWeight: '600', fontSize: 14 },
  dangerLink: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  label: { marginTop: 4, color: colors.ink, fontSize: 14, fontWeight: '600' },
  input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, color: colors.ink, fontSize: 16 },
  inputError: { borderColor: colors.primary, borderWidth: 2 },
  error: { color: colors.primary, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  choice: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  choiceOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  choiceText: { color: colors.ink, fontWeight: '600' },
  choiceTextOn: { color: colors.surface },
  dim: { opacity: 0.5 },
});
