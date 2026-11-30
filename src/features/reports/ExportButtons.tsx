import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../../constants/theme';
import { datosExportacion, type DatosExportacion } from '../../domain/reportExport';
import type { FiltroReporte, Reporte } from '../../domain/reports';
import { exportarNativo } from './nativeExport';

type Exportar = { pdf: (d: DatosExportacion) => Promise<void>; excel: (d: DatosExportacion) => Promise<void> };

// RF-20, RF-23 · Descargar el reporte generado en PDF o Excel (mismos datos que en pantalla).
export default function ExportButtons({ reporte, filtro, titulo, restaurantes, exportar }: {
  reporte: Reporte; filtro: FiltroReporte; titulo: string; restaurantes?: Record<string, string>; exportar?: Exportar;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState('');

  async function descargar(formato: keyof Exportar) {
    if (ocupado) return;
    setOcupado(true); setMensaje('');
    try {
      // Import normal: en Expo Go, cargar este módulo bajo demanda reiniciaba la app.
      const destino = exportar ?? exportarNativo;
      await destino[formato](datosExportacion(reporte, filtro, { titulo, restaurantes }));
      setMensaje('Listo: elige dónde guardar o compartir el archivo.');
    } catch (error) {
      setMensaje(error instanceof Error && error.message ? error.message : 'No pudimos generar el archivo. Inténtalo de nuevo.');
    } finally { setOcupado(false); }
  }

  const boton = (formato: keyof Exportar, texto: string) => <Pressable accessibilityRole="button" accessibilityLabel={texto}
    accessibilityState={{ disabled: ocupado }} disabled={ocupado} onPress={() => { void descargar(formato); }} style={[styles.button, ocupado && styles.dim]}>
    <Text style={styles.text}>{texto}</Text>
  </Pressable>;

  return <View style={styles.box}>
    <View style={styles.row}>{boton('pdf', 'Descargar PDF')}{boton('excel', 'Descargar Excel')}</View>
    {!!mensaje && <Text accessibilityLiveRegion="polite" style={styles.message}>{mensaje}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  row: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, minHeight: 44, borderRadius: 12, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  text: { color: colors.primary, fontWeight: '700', fontSize: 15 },
  dim: { opacity: 0.5 },
  message: { fontSize: 14, color: colors.ink },
});
