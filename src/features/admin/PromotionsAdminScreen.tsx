import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feedback } from '../../components/Feedback';
import { colors } from '../../constants/theme';
import { NOMBRE_PROMOCION_MAX, nombrePorDefecto, PORCENTAJE_MAX, PORCENTAJE_MIN, validarGuardadoPromocion, type ErroresPromocion } from '../../domain/promotions';
import type { ServiceResponse } from '../../domain/response';

// RF-24 · Catálogo administrativo de promociones: el administrador lista, crea, cambia el porcentaje (entero de 5 a 90),
// desactiva y reactiva. Las reglas viven en el servicio; la pantalla solo las muestra y asocia cada error a su campo.
export type PromotionsAdminService = (action: 'promotions/list' | 'promotions/save' | 'promotions/state', input: unknown) => Promise<ServiceResponse>;
export type PromocionCatalogo = { id: string; nombre: string; porcentaje: number; activa: boolean; version: number };
type Aviso = { tipo: 'ok' | 'error'; texto: string } | null;

// «10» -> 10; «10,5», «diez» o vacío -> NaN (el dominio los rechaza con el mensaje del rango).
const leerPorcentaje = (texto: string) => (/^\d+$/.test(texto.trim()) ? Number(texto.trim()) : Number.NaN);

export default function PromotionsAdminScreen({ service }: { service: PromotionsAdminService }) {
  const [lista, setLista] = useState<PromocionCatalogo[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorLista, setErrorLista] = useState('');
  const [aviso, setAviso] = useState<Aviso>(null);
  const [editando, setEditando] = useState<PromocionCatalogo | 'nueva' | null>(null);
  const [nombre, setNombre] = useState('');
  const [porcentaje, setPorcentaje] = useState('');
  const [errores, setErrores] = useState<ErroresPromocion>({});
  const [ocupado, setOcupado] = useState(false);
  const mounted = useRef(true);
  const enviando = useRef(false);

  const cargar = useCallback(() => service('promotions/list', {}).then(result => {
    if (!mounted.current) return;
    if (result.codigo === 'OK') { setLista((result.datos as { promociones: PromocionCatalogo[] }).promociones); setErrorLista(''); }
    else setErrorLista(result.mensaje);
  }).catch(() => { if (mounted.current) setErrorLista('No pudimos consultar las promociones. Revisa la conexión y reintenta.'); })
    .finally(() => { if (mounted.current) setCargando(false); }), [service]);
  useEffect(() => { mounted.current = true; void cargar(); return () => { mounted.current = false; }; }, [cargar]);
  const reintentar = () => { setCargando(true); setErrorLista(''); void cargar(); };

  const abrir = (promocion: PromocionCatalogo | 'nueva') => {
    setAviso(null); setErrores({}); setEditando(promocion);
    setNombre(promocion === 'nueva' ? '' : promocion.nombre);
    setPorcentaje(promocion === 'nueva' ? '' : String(promocion.porcentaje));
  };

  // Una desconexión no demuestra que el cambio falló: se dice así y se vuelve a consultar el catálogo real.
  const sinConfirmar = () => { setAviso({ tipo: 'error', texto: 'No pudimos confirmar el cambio por la conexión. Revisa el catálogo antes de repetirlo.' }); void cargar(); };

  async function enviar(action: 'promotions/save' | 'promotions/state', cuerpo: Record<string, unknown>, alOk?: () => void) {
    if (enviando.current) return;
    enviando.current = true; setOcupado(true); setAviso(null);
    try {
      const result = await service(action, cuerpo);
      if (!mounted.current) return;
      if (result.codigo === 'OK') { setAviso({ tipo: 'ok', texto: result.mensaje }); alOk?.(); await cargar(); }
      else {
        const detalle = (result.datos as { errores?: ErroresPromocion } | null)?.errores;
        if (detalle) setErrores(detalle);
        setAviso({ tipo: 'error', texto: result.mensaje });
        if (result.codigo === 'CONFLICTO_VERSION') await cargar();
      }
    } catch { if (mounted.current) sinConfirmar(); }
    finally { enviando.current = false; if (mounted.current) setOcupado(false); }
  }

  const guardar = () => {
    if (!editando) return;
    // Un nombre automático («Descuento del N %») sigue al porcentaje: no se envía para que el servicio lo regenere.
    const automatico = editando !== 'nueva' && nombre.trim() === nombrePorDefecto(editando.porcentaje);
    const entrada = { ...(editando !== 'nueva' ? { id: editando.id, version: editando.version } : {}), nombre: automatico ? undefined : nombre.trim() || undefined, porcentaje: leerPorcentaje(porcentaje) };
    const revision = validarGuardadoPromocion(entrada);
    if (!revision.ok) { setErrores(revision.errores); return; }   // 4, 91, fracciones o texto bloquean guardar
    setErrores({});
    void enviar('promotions/save', entrada, () => setEditando(null));
  };
  const cambiarEstado = (promocion: PromocionCatalogo) => void enviar('promotions/state', { id: promocion.id, version: promocion.version, activa: !promocion.activa });

  if (editando) return <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>{editando === 'nueva' ? 'Nueva promoción' : 'Editar promoción'}</Text>
        {aviso && <Text accessibilityRole={aviso.tipo === 'error' ? 'alert' : 'text'} style={[styles.aviso, aviso.tipo === 'error' && styles.avisoError]}>{aviso.texto}</Text>}
        {errores.general && <Text accessibilityRole="alert" style={styles.error}>{errores.general}</Text>}

        <Text style={styles.label}>Nombre (opcional)</Text>
        <TextInput accessibilityLabel="Nombre de la promoción" value={nombre} onChangeText={setNombre} maxLength={NOMBRE_PROMOCION_MAX} placeholder="Ej. Martes de descuento" style={[styles.input, errores.nombre && styles.inputError]} />
        {errores.nombre && <Text accessibilityRole="alert" style={styles.error}>{errores.nombre}</Text>}

        <Text style={styles.label}>Descuento (% entero de {PORCENTAJE_MIN} a {PORCENTAJE_MAX})</Text>
        <TextInput accessibilityLabel="Porcentaje de descuento" value={porcentaje} onChangeText={setPorcentaje} keyboardType="number-pad" placeholder="Ej. 15" style={[styles.input, errores.porcentaje && styles.inputError]} />
        {errores.porcentaje && <Text accessibilityRole="alert" style={styles.error}>{errores.porcentaje}</Text>}
        {editando !== 'nueva' && <Text style={styles.hint}>El cambio se aplica solo a todos los productos que usan esta promoción. Los pedidos ya confirmados no se modifican.</Text>}

        <View style={styles.actions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Guardar promoción" disabled={ocupado} onPress={guardar} style={[styles.primary, ocupado && styles.dim]}>
            <Text style={styles.primaryText}>{ocupado ? 'Guardando…' : 'Guardar'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancelar" disabled={ocupado} onPress={() => { setEditando(null); setErrores({}); }} style={styles.secondary}><Text style={styles.secondaryText}>Cancelar</Text></Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;

  return <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Promociones</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Nueva promoción" onPress={() => abrir('nueva')} style={styles.primary}><Text style={styles.primaryText}>+ Nueva promoción</Text></Pressable>
      </View>
      {aviso && <Text accessibilityRole={aviso.tipo === 'error' ? 'alert' : 'text'} accessibilityLiveRegion="polite" style={[styles.aviso, aviso.tipo === 'error' && styles.avisoError]}>{aviso.texto}</Text>}
      {cargando ? <Feedback state="loading" message="Cargando promociones…" />
        : errorLista ? <Feedback state="error" message={errorLista} onRetry={reintentar} />
        : lista.length === 0 ? <Feedback state="empty" message="Todavía no hay promociones. Crea la primera con «Nueva promoción»." />
        : lista.map(promocion => <View key={promocion.id} style={styles.card}>
          <View style={styles.info}>
            <Text style={styles.name}>{promocion.nombre}</Text>
            <Text style={styles.percent}>{promocion.porcentaje} % de descuento</Text>
            <Text accessibilityLabel={promocion.activa ? 'Estado: activa' : 'Estado: desactivada'} style={[styles.chip, !promocion.activa && styles.chipOff]}>{promocion.activa ? 'Activa' : 'Desactivada'}</Text>
          </View>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Editar ${promocion.nombre}`} disabled={ocupado} onPress={() => abrir(promocion)} style={styles.secondary}><Text style={styles.secondaryText}>Editar</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={promocion.activa ? `Desactivar ${promocion.nombre}` : `Activar ${promocion.nombre}`} disabled={ocupado} onPress={() => cambiarEstado(promocion)} style={[styles.secondary, ocupado && styles.dim]}>
              <Text style={promocion.activa ? styles.dangerLink : styles.secondaryText}>{promocion.activa ? 'Desactivar' : 'Activar'}</Text>
            </Pressable>
          </View>
        </View>)}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, gap: 12, width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 48 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  title: { fontSize: 24, fontWeight: '700', color: colors.ink },
  aviso: { padding: 12, borderRadius: 12, backgroundColor: colors.accent, color: colors.ink, fontSize: 15, lineHeight: 22 },
  avisoError: { borderWidth: 1, borderColor: colors.primary },
  card: { padding: 14, gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.surface },
  info: { gap: 4 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  percent: { fontSize: 16, fontWeight: '700', color: colors.primary },
  chip: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.accent, color: colors.ink, fontSize: 13, fontWeight: '600', overflow: 'hidden' },
  chipOff: { backgroundColor: colors.ink, color: colors.surface },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  primary: { minHeight: 48, paddingHorizontal: 18, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: colors.primary },
  primaryText: { color: colors.surface, fontWeight: '700', fontSize: 15 },
  secondary: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  secondaryText: { color: colors.ink, fontWeight: '600', fontSize: 14 },
  dangerLink: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  label: { marginTop: 8, color: colors.ink, fontSize: 15, fontWeight: '600' },
  input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, color: colors.ink, fontSize: 16 },
  inputError: { borderColor: colors.primary, borderWidth: 2 },
  error: { color: colors.primary, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  dim: { opacity: 0.5 },
});
