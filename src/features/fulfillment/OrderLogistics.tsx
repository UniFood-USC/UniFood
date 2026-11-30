import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../constants/theme';
import { fechaHoraColombia } from '../../domain/reports';
import type { Order } from '../../types/domain';

// RF-25, RF-26 · Destino, programación, llegada estimada e incidentes de un pedido (estudiante y restaurante).
export function OrderLogistics({ order, ocultarProgramacion }: { order: Order; ocultarProgramacion?: boolean }) {
  const lineas = [
    order.destino && `Entrega: ${order.destino.bloqueNombre} · Salón ${order.destino.salon}`,
    !ocultarProgramacion && order.scheduledFor && `Programado para el ${fechaHoraColombia(order.scheduledFor)}`,
    order.status === 'on_the_way' && order.estimatedArrivalAt && `Llegada estimada: ${fechaHoraColombia(order.estimatedArrivalAt).slice(11)}`,
    ...(order.incidents ?? []).map(i => `Incidente ${fechaHoraColombia(i.at).slice(11)}: ${i.note}`),
  ].filter((linea): linea is string => !!linea);
  if (!lineas.length) return null;
  return <View style={styles.box}>{lineas.map(linea => <Text key={linea} style={styles.text}>{linea}</Text>)}</View>;
}

const styles = StyleSheet.create({
  box: { gap: 4, padding: 10, borderRadius: 12, backgroundColor: colors.accent },
  text: { fontSize: 15, lineHeight: 21, color: colors.ink },
});
