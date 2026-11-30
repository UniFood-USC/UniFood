import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { useRouter } from 'expo-router';
import { Feedback } from '../../../components/Feedback';
import { colors } from '../../../constants/theme';
import { formatCOP } from '../../../domain/cart';
import { buscarRestaurantes } from '../../../domain/restaurantSearch';
import { buscarPlatos, type PlatoEncontrado } from '../../../domain/dishSearch';
import type { ServiceResponse } from '../../../domain/response';
import type { RestaurantePublico } from '../../../types/Estado_Restaurante';
import type { MenuRestaurante } from '../../../types/Menu';
import { RestaurantCard } from '../restaurants/RestaurantCard';
import { menuRoutes } from '../menu/menuRoutes';
import type { RatingSummaries } from '../../ratings/RatingSummary';

type Service = (action: 'restaurants/list' | 'menu/list', input: unknown) => Promise<ServiceResponse>;

// RF-05 · Pestaña Buscar: restaurantes (del listado RF-04) y platos disponibles de sus menús (RF-06).
// Los datos se cargan una vez al abrir; la búsqueda filtra en el teléfono mientras se escribe.
export default function SearchScreen({ service, resumenes = {} }: { service: Service; resumenes?: RatingSummaries }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [restaurants, setRestaurants] = useState<RestaurantePublico[]>([]);
  const [dishes, setDishes] = useState<PlatoEncontrado[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(() => service('restaurants/list', {})
    .then(async result => {
      if (result.codigo !== 'OK') { setError(result.mensaje); return; }
      const found = (result.datos as { restaurants: RestaurantePublico[] }).restaurants;
      const menus = await Promise.all(found.map(restaurante => service('menu/list', { restaurantId: restaurante.id })
        .then(menu => menu.codigo === 'OK' ? (menu.datos as MenuRestaurante).productos.filter(p => p.disponible).map(producto => ({ producto, restaurante })) : [])
        .catch(() => [] as PlatoEncontrado[])));
      setRestaurants(found); setDishes(menus.flat()); setError('');
    })
    .catch(() => setError('No pudimos cargar la búsqueda. Revisa la conexión y reintenta.'))
    .finally(() => setLoading(false)), [service]);
  useEffect(() => { void load(); }, [load]);

  const searched = query.trim().length > 0;
  const foundRestaurants = searched ? buscarRestaurantes(restaurants, query) : [];
  const foundDishes = buscarPlatos(dishes, query);

  return <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={styles.title}>Buscar</Text>
      <View style={styles.search}>
        <Feather name="search" size={20} color={colors.muted} accessible={false} />
        <TextInput accessibilityLabel="Buscar restaurantes o platos" placeholder="Buscar restaurantes o platos…" placeholderTextColor={colors.muted}
          value={query} onChangeText={setQuery} autoCorrect={false} returnKeyType="search" style={styles.input} />
      </View>
      {loading ? <Feedback state="loading" message="Preparando la búsqueda…" />
        : error ? <Feedback state="error" message={error} onRetry={() => { setLoading(true); setError(''); void load(); }} />
          : !searched ? <Text style={styles.hint}>Escribe el nombre de un restaurante o de un plato.</Text>
            : !foundRestaurants.length && !foundDishes.length ? <Feedback state="empty" message={`No encontramos restaurantes ni platos con «${query.trim()}».`} />
              : <>
                {!!foundRestaurants.length && <>
                  <Text accessibilityRole="header" style={styles.section}>{`Restaurantes (${foundRestaurants.length})`}</Text>
                  {foundRestaurants.map(r => <RestaurantCard key={r.id} restaurant={r} resumen={resumenes[r.id]} />)}
                </>}
                {!!foundDishes.length && <>
                  <Text accessibilityRole="header" style={styles.section}>{`Platos (${foundDishes.length})`}</Text>
                  {foundDishes.map(({ producto, restaurante }) => {
                    const detail = `${formatCOP(producto.promocion?.precioFinalCOP ?? producto.precioCOP)} · ${restaurante.nombre}`;
                    return <Pressable key={`${restaurante.id}-${producto.id}`} accessibilityRole="button" accessibilityLabel={`${producto.nombre}, ${detail}`}
                      onPress={() => router.push(menuRoutes.productDetail(restaurante.id, producto.id))} style={styles.dish}>
                      <View style={styles.dishText}>
                        <Text style={styles.dishName}>{producto.nombre}</Text>
                        <Text style={styles.dishDetail}>{detail}</Text>
                      </View>
                      <Feather name="chevron-right" size={20} color={colors.muted} accessible={false} />
                    </Pressable>;
                  })}
                </>}
              </>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 48 },
  title: { fontSize: 28, fontWeight: '700', color: colors.ink },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  input: { flex: 1, fontSize: 16, color: colors.ink, paddingVertical: 12 },
  hint: { fontSize: 15, lineHeight: 22, color: colors.muted },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  dish: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  dishText: { flex: 1, gap: 4 },
  dishName: { fontSize: 16, fontWeight: '700', color: colors.ink },
  dishDetail: { fontSize: 14, color: colors.muted },
});
