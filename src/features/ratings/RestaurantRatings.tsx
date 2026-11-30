import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../constants/theme';
import { Feedback } from '../../components/Feedback';
import type { PublicRating } from '../../domain/ratings';
import type { ServiceResponse } from '../../domain/response';

type Service = (action: 'ratings/public', input: unknown) => Promise<ServiceResponse>;

export const Stars = ({ value }: { value: number }) =>
  <Text accessibilityLabel={`${value} de 5 estrellas`} style={styles.stars}>{'★'.repeat(value)}{'☆'.repeat(5 - value)}</Text>;

// RF-14 · Valoraciones públicas de un restaurante: nombre de pila, estrellas y comentario aprobado.
// El servicio ya entrega solo lo público; los comentarios ocultos nunca llegan a la app del estudiante.
export default function RestaurantRatings({ restaurantId, service, title = 'Valoraciones' }: { restaurantId: string; service: Service; title?: string | null }) {
  const [ratings, setRatings] = useState<PublicRating[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => service('ratings/public', { restaurantId })
    .then(result => {
      if (result.codigo === 'OK') { setRatings((result.datos as { ratings: PublicRating[] }).ratings); setError(''); }
      else setError(result.mensaje);
    })
    .catch(() => setError('No pudimos consultar las valoraciones. Revisa la conexión y reintenta.')), [service, restaurantId]);
  useEffect(() => { void load(); }, [load]);

  const average = ratings?.length ? ratings.reduce((sum, r) => sum + r.stars, 0) / ratings.length : 0;
  return <View style={styles.box}>
    {!!title && <Text accessibilityRole="header" style={styles.title}>{title}</Text>}
    {error ? <Feedback state="error" message={error} onRetry={() => { setError(''); void load(); }} />
      : !ratings ? <Feedback state="loading" message="Consultando valoraciones…" />
        : !ratings.length ? <Feedback state="empty" message="Este restaurante aún no tiene valoraciones." />
          : <>
            <Text style={styles.summary}>{`${average.toFixed(1).replace('.', ',')} de 5 · ${ratings.length} ${ratings.length === 1 ? 'valoración' : 'valoraciones'}`}</Text>
            {ratings.map((rating, index) => <View key={index} style={styles.item}>
              <View style={styles.row}><Text style={styles.author}>{rating.authorName}</Text><Stars value={rating.stars} /></View>
              {!!rating.comment && <Text style={styles.comment}>{rating.comment}</Text>}
            </View>)}
          </>}
  </View>;
}

const styles = StyleSheet.create({
  box: { marginTop: 16, gap: 12 },
  title: { fontSize: 20, fontWeight: '700', color: colors.ink },
  summary: { fontSize: 15, color: colors.muted },
  item: { padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  author: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  stars: { fontSize: 16, color: colors.primary },
  comment: { fontSize: 15, lineHeight: 22, color: colors.ink },
});
