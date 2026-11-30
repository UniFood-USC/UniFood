import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../../constants/theme';
import { Feedback } from '../../components/Feedback';
import type { ServiceResponse } from '../../domain/response';
import type { OrderRepository } from '../../services/orders/orderRepository';
import { serverOrderRepository } from '../../services/orders/serverOrderRepository';
import { useOrders } from '../../services/orders/useOrders';
import ReportPanel from './ReportPanel';
import ExportButtons from './ExportButtons';

type Service = (action: 'restaurants/admin-list', input: unknown) => Promise<ServiceResponse>;

// RF-23 · Reporte general de administración: todos los pedidos (el servicio solo los entrega a un
// administrador), con filtros por fechas, uno o varios restaurantes y estado.
export default function AdminReportsScreen({ service, repository = serverOrderRepository }: { service: Service; repository?: OrderRepository }) {
  const { orders, error, loading } = useOrders(repository, {});
  const [restaurantes, setRestaurantes] = useState<{ id: string; nombre: string }[]>([]);
  useEffect(() => {
    let active = true;
    service('restaurants/admin-list', {}).then(result => {
      if (active && result.codigo === 'OK') setRestaurantes((result.datos as { restaurantes: { id: string; nombre: string }[] }).restaurantes.map(({ id, nombre }) => ({ id, nombre })));
    }).catch(() => {});
    return () => { active = false; };
  }, [service]);

  return <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>Reportes</Text>
      <Text style={styles.subtitle}>Pedidos de todos los restaurantes por fecha de creación (hora de Colombia).</Text>
      {loading ? <Feedback state="loading" message="Consultando pedidos…" />
        : error ? <Feedback state="error" message="No pudimos consultar los pedidos. Intenta de nuevo más tarde." />
          : <ReportPanel orders={orders} restaurantes={restaurantes} acciones={(reporte, filtro) => <ExportButtons reporte={reporte} filtro={filtro}
            titulo="Reporte general de UniFood" restaurantes={Object.fromEntries(restaurantes.map(r => [r.id, r.nombre]))} />} />}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 48 },
  title: { fontSize: 28, fontWeight: '700', color: colors.ink },
  subtitle: { fontSize: 15, lineHeight: 22, color: colors.muted },
});
