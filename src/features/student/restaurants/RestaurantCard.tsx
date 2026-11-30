import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../../../constants/theme';

import { useRouter } from 'expo-router';
import { menuRoutes } from '../menu/menuRoutes';
import type { RestaurantePublico } from '../../../types/Estado_Restaurante';
import { RatingSummary, type RatingSummaryData } from '../../ratings/RatingSummary';

// `resumen`: calificación «★ 4,6 (98)» bajo el nombre, como en la lámina (RF-14).
export function RestaurantCard({ restaurant, resumen }: { restaurant: RestaurantePublico; resumen?: RatingSummaryData }) {
  const router = useRouter();
  const [logoFailed, setLogoFailed] = useState(false);
  const { nombre, logo, disponible, proximaApertura } = restaurant;
  const label = `${nombre}. ${disponible ? 'Abierto' : 'Cerrado'}${proximaApertura ? `. Abre ${proximaApertura}` : ''}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Ver el menú" onPress={onPress ?? (() => router.push(menuRoutes.restaurantMenu(restaurant.id)))} style={styles.card}>
      {logo && !logoFailed
        ? <Image source={{ uri: logo }} onError={() => setLogoFailed(true)} accessibilityIgnoresInvertColors style={styles.logo} />
        : <View importantForAccessibility="no-hide-descendants" style={[styles.logo, styles.placeholder]}>
          <Text style={styles.initial}>{nombre.charAt(0).toUpperCase()}</Text>
        </View>}
      <View style={styles.body}>
        <Text numberOfLines={2} style={styles.name}>{nombre}</Text>
        <RatingSummary resumen={resumen} />
        <View style={[styles.chip, !disponible && styles.chipClosed]}>
          <View style={[styles.dot, disponible ? styles.dotOpen : styles.dotClosed]} />
          <Text style={styles.chipText}>{disponible ? 'Abierto' : 'Cerrado'}</Text>
        </View>
        {!!proximaApertura && <Text style={styles.opens}>Abre: {proximaApertura}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.surface },
  logo: { width: 64, height: 64, borderRadius: 14, backgroundColor: colors.accent },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  initial: { fontSize: 26, fontWeight: '700', color: colors.primary },
  body: { flex: 1, gap: 6 },
  name: { fontSize: 18, fontWeight: '700', color: colors.ink },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: '#E6F4EA', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  chipClosed: { backgroundColor: colors.accent },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotOpen: { backgroundColor: '#1E7B3A' },
  dotClosed: { backgroundColor: colors.muted },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  opens: { fontSize: 14, color: colors.muted },
});
