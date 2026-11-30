import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { colors } from '../../constants/theme';
import type { ServiceResponse } from '../../domain/response';

export type RatingSummaryData = { promedio: number; cantidad: number };
export type RatingSummaries = Record<string, RatingSummaryData>;
type Service = (action: 'ratings/summaries', input: unknown) => Promise<ServiceResponse>;

// RF-14 · Resúmenes de calificación por restaurante. Si el servicio falla, simplemente no se muestran:
// el listado y el menú siguen funcionando sin ellos.
export async function loadRatingSummaries(service: Service): Promise<RatingSummaries> {
  try {
    const result = await service('ratings/summaries', {});
    return result.codigo === 'OK' ? (result.datos as { resumenes?: RatingSummaries } | null)?.resumenes ?? {} : {};
  } catch { return {}; }
}

export function useRatingSummaries(service: Service) {
  const [summaries, setSummaries] = useState<RatingSummaries>({});
  useEffect(() => {
    let active = true;
    void loadRatingSummaries(service).then(value => { if (active) setSummaries(value); });
    return () => { active = false; };
  }, [service]);
  return summaries;
}

// «★ 4,8 (120)», como en la lámina (vistas 6 y 7). Sin valoraciones no se muestra nada.
export function RatingSummary({ resumen }: { resumen?: RatingSummaryData }) {
  if (!resumen?.cantidad) return null;
  const promedio = resumen.promedio.toFixed(1).replace('.', ',');
  return <Text accessibilityLabel={`Calificación ${promedio} de 5, ${resumen.cantidad} ${resumen.cantidad === 1 ? 'valoración' : 'valoraciones'}`} style={styles.text}>
    <Text style={styles.star}>★</Text> {promedio} ({resumen.cantidad})
  </Text>;
}

const styles = StyleSheet.create({
  text: { fontSize: 14, fontWeight: '600', color: colors.ink },
  star: { color: '#F5A623' },
});
