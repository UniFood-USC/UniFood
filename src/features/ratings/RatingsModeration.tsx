import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../../constants/theme';
import { Feedback } from '../../components/Feedback';
import { Stars } from './RestaurantRatings';
import type { RatingCommentVisibility } from '../../domain/ratings';
import type { ServiceResponse } from '../../domain/response';

type Service = (action: 'ratings/moderation' | 'ratings/visibility', input: unknown) => Promise<ServiceResponse>;
type Entry = { id: string; authorName: string; stars: number; comment?: string; commentVisibility: RatingCommentVisibility };

// RF-14 · Moderación administrativa: ocultar un comentario lo retira de la vista pública y conserva
// las estrellas; aprobarlo lo vuelve a mostrar. Sin comentario no hay nada que moderar.
export default function RatingsModeration({ restaurantId, service }: { restaurantId: string; service: Service }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => service('ratings/moderation', { restaurantId })
    .then(result => {
      if (result.codigo === 'OK') { setEntries((result.datos as { ratings: Entry[] }).ratings); setError(''); }
      else setError(result.mensaje);
    })
    .catch(() => setError('No pudimos consultar las valoraciones. Revisa la conexión y reintenta.')), [service, restaurantId]);
  useEffect(() => { void load(); }, [load]);

  async function change(entry: Entry, visibility: RatingCommentVisibility) {
    if (busy) return;
    setBusy(entry.id); setMessage('');
    try {
      const result = await service('ratings/visibility', { id: entry.id, visibility });
      setMessage(result.mensaje);
      if (result.codigo === 'OK') setEntries(list => list?.map(item => item.id === entry.id ? { ...item, commentVisibility: visibility } : item) ?? null);
    } catch {
      setMessage('No pudimos confirmar el cambio por la conexión. Revisa el estado antes de repetirlo.');
      void load();
    } finally { setBusy(null); }
  }

  return <View style={styles.box}>
    <Text accessibilityRole="header" style={styles.title}>Valoraciones</Text>
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
    {error ? <Feedback state="error" message={error} onRetry={() => { setError(''); void load(); }} />
      : !entries ? <Feedback state="loading" message="Consultando valoraciones…" />
        : !entries.length ? <Feedback state="empty" message="Este restaurante aún no tiene valoraciones." />
          : entries.map(entry => {
            const hidden = entry.commentVisibility === 'hidden';
            return <View key={entry.id} style={styles.item}>
              <View style={styles.row}><Text style={styles.author}>{entry.authorName}</Text><Stars value={entry.stars} /></View>
              {!!entry.comment && <>
                <Text style={[styles.comment, hidden && styles.hidden]}>{entry.comment}</Text>
                <Text accessibilityLabel={`Comentario de ${entry.authorName}: ${hidden ? 'oculto' : 'visible'}`} style={styles.state}>
                  {hidden ? 'Oculto para los estudiantes' : 'Visible para los estudiantes'}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`${hidden ? 'Aprobar' : 'Ocultar'} comentario de ${entry.authorName}`}
                  accessibilityState={{ disabled: !!busy }} disabled={!!busy} onPress={() => { void change(entry, hidden ? 'approved' : 'hidden'); }}
                  style={[styles.button, !!busy && styles.dim]}>
                  <Text style={styles.buttonText}>{hidden ? 'Aprobar comentario' : 'Ocultar comentario'}</Text>
                </Pressable>
              </>}
            </View>;
          })}
  </View>;
}

const styles = StyleSheet.create({
  box: { marginTop: 24, gap: 12 },
  title: { fontSize: 20, fontWeight: '700', color: colors.ink },
  message: { fontSize: 15, color: colors.ink, padding: 12, borderRadius: 12, backgroundColor: colors.accent },
  item: { padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  author: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  comment: { fontSize: 15, lineHeight: 22, color: colors.ink },
  hidden: { color: colors.muted, fontStyle: 'italic' },
  state: { fontSize: 14, color: colors.muted },
  button: { minHeight: 44, borderRadius: 12, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.primary, fontWeight: '700', fontSize: 15 },
  dim: { opacity: 0.5 },
});
