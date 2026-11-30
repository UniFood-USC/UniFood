import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { callService } from '../../services/client';
import { colors } from '../../constants/theme';
import { ORDER_STATUSES, type AdminOrderReport, type AdminReportFilter } from '../../domain/adminReport';
import type { Order, OrderStatus } from '../../types/domain';
import { exportAdminReport } from './reportExport';

type Restaurant = { id: string; nombre: string };
type ReportResponse = AdminOrderReport & { filter: AdminReportFilter };
const STATUS_LABELS: Record<OrderStatus, string> = {
  received: 'Recibido', preparing: 'Preparando', ready: 'Listo', collected: 'Recogido',
  on_the_way: 'En camino', delivered: 'Entregado', cancelled: 'Cancelado',
};
const money = (amount: number) => `$${amount.toLocaleString('es-CO')}`;

export default function AdminReportScreen() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantIds, setRestaurantIds] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    void callService<{ restaurantes: Restaurant[] }>('restaurants/admin-list', {}).then(result => {
      if (active && result.codigo === 'OK' && result.datos) setRestaurants(result.datos.restaurantes);
    }).catch(() => { if (active) setError('No pudimos consultar los restaurantes disponibles.'); });
    return () => { active = false; };
  }, []);

  async function loadReport() {
    setLoading(true);
    setError('');
    try {
      const filter: AdminReportFilter = {
        ...(dateFrom ? { dateFrom: dateFrom.trim() } : {}),
        ...(dateTo ? { dateTo: dateTo.trim() } : {}),
        ...(restaurantIds.length ? { restaurantIds } : {}),
        ...(status ? { status } : {}),
      };
      const result = await callService<ReportResponse>('admin/report', filter);
      if (result.codigo !== 'OK' || !result.datos) throw new Error(result.mensaje);
      setReport(result.datos);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No pudimos consultar el reporte.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }

  async function download(format: 'pdf' | 'xlsx') {
    if (!report) return;
    setExporting(true);
    setError('');
    try {
      await exportAdminReport(report, restaurants, format);
    } catch {
      setError('No pudimos generar el archivo. Intenta de nuevo.');
    } finally {
      setExporting(false);
    }
  }

  const toggleRestaurant = (id: string) => setRestaurantIds(current => current.includes(id)
    ? current.filter(item => item !== id) : [...current, id]);

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <Text accessibilityRole="header" style={styles.title}>Reporte general</Text>
    <View style={styles.filters}>
      <Text style={styles.label}>Fecha de creación · hora de Colombia</Text>
      <View style={styles.dateRow}>
        <TextInput accessibilityLabel="Fecha inicial" placeholder="Desde AAAA-MM-DD" value={dateFrom} onChangeText={value => { setDateFrom(value); setReport(null); }} style={styles.input} />
        <TextInput accessibilityLabel="Fecha final" placeholder="Hasta AAAA-MM-DD" value={dateTo} onChangeText={value => { setDateTo(value); setReport(null); }} style={styles.input} />
      </View>
      <Text style={styles.label}>Restaurantes</Text>
      <View style={styles.chips}>
        {restaurants.map(restaurant => <Pressable key={restaurant.id} accessibilityRole="checkbox"
          accessibilityState={{ checked: restaurantIds.includes(restaurant.id) }} onPress={() => { toggleRestaurant(restaurant.id); setReport(null); }}
          style={[styles.chip, restaurantIds.includes(restaurant.id) && styles.selected]}>
          <Text style={[styles.chipText, restaurantIds.includes(restaurant.id) && styles.selectedText]}>{restaurant.nombre}</Text>
        </Pressable>)}
      </View>
      <Text style={styles.label}>Estado</Text>
      <View style={styles.chips}>
        <FilterChip label="Todos" selected={!status} onPress={() => { setStatus(''); setReport(null); }} />
        {ORDER_STATUSES.map(item => <FilterChip key={item} label={STATUS_LABELS[item]} selected={status === item} onPress={() => { setStatus(status === item ? '' : item); setReport(null); }} />)}
      </View>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => void loadReport()} disabled={loading} style={styles.primaryButton}>
          <Text style={styles.primaryText}>{loading ? 'Consultando…' : 'Generar reporte'}</Text>
        </Pressable>
        {!!report && <>
          <Pressable accessibilityRole="button" accessibilityLabel="Descargar reporte PDF" onPress={() => void download('pdf')} disabled={exporting} style={styles.secondaryButton}>
            <Text style={styles.secondaryText}>PDF</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Descargar reporte Excel" onPress={() => void download('xlsx')} disabled={exporting} style={styles.secondaryButton}>
            <Text style={styles.secondaryText}>Excel</Text>
          </Pressable>
        </>}
      </View>
    </View>

    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {loading && <ActivityIndicator color={colors.primary} accessibilityLabel="Generando reporte general" />}
    {report && !loading && <>
      <View style={styles.summary}>
        <Summary label="Pedidos" value={String(report.orders.length)} />
        <Summary label="Ventas después de descuentos" value={money(report.salesAfterDiscounts)} />
        <Summary label="Reembolsos" value={money(report.refunds)} />
      </View>
      <Text accessibilityRole="header" style={styles.section}>Pedidos por estado</Text>
      <View style={styles.statusSummary}>
        {ORDER_STATUSES.map(item => <Text key={item} style={styles.statusCount}>{STATUS_LABELS[item]}: {report.countsByStatus[item]}</Text>)}
      </View>
      <ReportSection title="Ventas" orders={report.sales} />
      <ReportSection title="Cancelaciones" orders={report.cancellations} />
      <ReportSection title="Otros pedidos" orders={report.orders.filter(order => order.status !== 'cancelled' && !report.sales.some(sale => sale.id === order.id))} />
    </>}
  </ScrollView>;
}

function FilterChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ selected }} onPress={onPress} style={[styles.chip, selected && styles.selected]}>
    <Text style={[styles.chipText, selected && styles.selectedText]}>{label}</Text>
  </Pressable>;
}

function Summary({ label, value }: { label: string; value: string }) {
  return <View style={styles.summaryItem}><Text style={styles.summaryLabel}>{label}</Text><Text style={styles.summaryValue}>{value}</Text></View>;
}

function ReportSection({ title, orders }: { title: string; orders: Order[] }) {
  return <View style={styles.sectionBlock}>
    <Text accessibilityRole="header" style={styles.section}>{title} ({orders.length})</Text>
    {!orders.length && <Text style={styles.muted}>Sin pedidos en este grupo.</Text>}
    {orders.map(order => <View key={order.id} style={styles.orderRow}>
      <Text style={styles.orderTitle}>#{order.id} · {order.restaurantName ?? order.restaurantId}</Text>
      <Text style={styles.muted}>{STATUS_LABELS[order.status]} · {new Date(order.createdAt).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</Text>
      <Text style={styles.amount}>{money(order.total)}{order.refund ? ` · Reembolso ${money(order.refund.amount)}` : ''}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 820, alignSelf: 'center', padding: 20, paddingBottom: 48, gap: 14 },
  title: { color: colors.ink, fontSize: 26, fontWeight: '700' },
  filters: { gap: 10, paddingVertical: 8 },
  label: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  dateRow: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.border, borderRadius: 8, minHeight: 46, paddingHorizontal: 10, color: colors.ink, backgroundColor: colors.surface },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 18, backgroundColor: colors.surface },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.ink, fontSize: 13 },
  selectedText: { color: colors.surface, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  primaryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 8, backgroundColor: colors.primary },
  primaryText: { color: colors.surface, fontWeight: '700' },
  secondaryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderColor: colors.primary },
  secondaryText: { color: colors.primary, fontWeight: '700' },
  error: { color: colors.primary, fontSize: 14 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 10, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border },
  summaryItem: { flexGrow: 1, minWidth: 150, gap: 5 },
  summaryLabel: { color: colors.muted, fontSize: 13 },
  summaryValue: { color: colors.ink, fontSize: 20, fontWeight: '700' },
  section: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  statusSummary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusCount: { color: colors.ink, fontSize: 13, paddingVertical: 4 },
  sectionBlock: { gap: 8, paddingTop: 8 },
  orderRow: { paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border, gap: 3 },
  orderTitle: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  muted: { color: colors.muted, fontSize: 13 },
  amount: { color: colors.ink, fontSize: 14, fontWeight: '600' },
});