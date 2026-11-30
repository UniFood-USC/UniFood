import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feedback } from '../../../components/Feedback';
import { colors } from '../../../constants/theme';
import { menuRoutes } from './menuRoutes';
import { MENU_VACIO } from '../../../domain/menu';
import type { ServiceResponse } from '../../../domain/response';
import type { MenuRestaurante } from '../../../types/Menu';
import { ProductRow } from './ProductRow';

type Service = (action: 'menu/list', input: unknown) => Promise<ServiceResponse>;

// RF-06 · Menú de un restaurante: nombre y precio en COP de cada producto, con estados
// de carga, error, vacío y agotado. Solo muestra lo que el servicio devolvió para ESTE restaurante.
// Como en la lámina (vista 7): pestañas Menú, Información y Opiniones, con `resumen` (calificación
// «★ 4,8 (120)») bajo el nombre y `opiniones` (valoraciones públicas, RF-14) en su pestaña.
type Tab = 'Menú' | 'Información' | 'Opiniones';
const TABS: Tab[] = ['Menú', 'Información', 'Opiniones'];

export default function MenuScreen({ restaurantId, service, resumen, opiniones }: { restaurantId: string; service: Service; resumen?: ReactNode; opiniones?: ReactNode }) {
  const router = useRouter();
  const [menu, setMenu] = useState<MenuRestaurante | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('Menú');
  const latest = useRef(0);

  // Cada consulta lleva un número: una respuesta tardía de otro restaurante se descarta.
  const load = useCallback(() => {
    const mine = ++latest.current;
    return service('menu/list', { restaurantId }).then(result => {
      if (mine !== latest.current) return;
      if (result.codigo === 'OK' && (result.datos as MenuRestaurante).restaurante.id === restaurantId) { setMenu(result.datos as MenuRestaurante); setError(''); }
      else { setMenu(null); setError(result.codigo === 'OK' ? 'No pudimos consultar el menú. Reintenta.' : result.mensaje); }
    }).catch(() => {
      if (mine === latest.current) { setMenu(null); setError('No pudimos consultar el menú. Revisa la conexión y reintenta.'); }
    }).finally(() => { if (mine === latest.current) { setLoading(false); setRefreshing(false); } });
  }, [service, restaurantId]);

  // La ruta monta esta pantalla con key=restaurantId: otro restaurante = estado nuevo (cargando).
  useEffect(() => { void load(); return () => { latest.current += 1; }; }, [load]);

  const retry = () => { setLoading(true); setError(''); void load(); };
  const refresh = () => { setRefreshing(true); void load(); };
  const goBack = () => (router.canGoBack() ? router.back() : router.replace(menuRoutes.restaurantList));
  const header = <View>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={goBack} style={styles.back}><Text style={styles.backText}>‹</Text></Pressable>
      <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>{menu?.restaurante.nombre ?? 'Menú'}</Text>
      <View style={styles.back} />
    </View>
    {!!resumen && <View style={styles.summary}>{resumen}</View>}
    {menu && <View style={styles.status}>
      <Text style={styles.statusText}>{menu.restaurante.disponible ? 'Abierto ahora' : `Cerrado${menu.restaurante.proximaApertura ? ` · Abre ${menu.restaurante.proximaApertura}` : ''}`}</Text>
    </View>}
    {menu && <View accessibilityRole="tablist" style={styles.tabs}>
      {TABS.map(name => <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: tab === name }}
        onPress={() => setTab(name)} style={[styles.tab, tab === name && styles.tabOn]}>
        <Text style={[styles.tabText, tab === name && styles.tabTextOn]}>{name}</Text>
      </Pressable>)}
    </View>}
    {tab === 'Menú' && <Text style={styles.subtitle}>Precios en pesos colombianos (COP).</Text>}
  </View>;

  const info = menu && <View style={styles.panel}>
    <Text style={styles.panelTitle}>Atención</Text>
    <Text style={styles.panelText}>{menu.restaurante.disponible ? 'Atiende en este momento.' : `No atiende en este momento.${menu.restaurante.proximaApertura ? ` Abre ${menu.restaurante.proximaApertura}.` : ''}`}</Text>
    <Text style={styles.panelTitle}>Pagos</Text>
    <Text style={styles.panelText}>Nequi, tarjeta de débito o crédito, o efectivo al recoger. Los precios están en pesos colombianos (COP).</Text>
  </View>;

  return <SafeAreaView style={styles.screen}>
    {loading || error || !menu
      ? <View style={styles.content}>{header}{loading ? <Feedback state="loading" message="Consultando el menú…" /> : <Feedback state="error" message={error || 'No pudimos consultar el menú.'} onRetry={retry} />}</View>
      : <FlatList
        data={tab === 'Menú' ? menu.productos : []}
        keyExtractor={producto => producto.id}
        contentContainerStyle={styles.content}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        ListHeaderComponent={header}
        ListEmptyComponent={tab === 'Menú' ? <Feedback state="empty" message={MENU_VACIO} />
          : tab === 'Información' ? (info ?? undefined) : (opiniones ? <>{opiniones}</> : <Feedback state="empty" message="Este restaurante aún no tiene valoraciones." />)}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />}
        renderItem={({ item }) => <ProductRow producto={item} onPress={() => router.push(menuRoutes.productDetail(restaurantId, item.id))} />}
      />}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 48, gap: 0 },
  gap: { height: 12 },
  header: { flexDirection: 'row', alignItems: 'center' },
  back: { width: 44, height: 44, justifyContent: 'center' },
  backText: { fontSize: 32, color: colors.ink, lineHeight: 36 },
  title: { flex: 1, textAlign: 'center', fontSize: 24, fontWeight: '700', color: colors.ink },
  status: { alignSelf: 'center', marginTop: 4, backgroundColor: colors.accent, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4 },
  statusText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  subtitle: { fontSize: 14, color: colors.muted, textAlign: 'center', marginVertical: 12 },
  summary: { alignSelf: 'center', marginTop: 2 },
  tabs: { flexDirection: 'row', marginTop: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: colors.primary },
  tabText: { fontSize: 15, fontWeight: '600', color: colors.muted },
  tabTextOn: { color: colors.primary },
  panel: { marginTop: 16, gap: 8, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  panelTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, marginTop: 4 },
  panelText: { fontSize: 15, lineHeight: 22, color: colors.ink },
});
