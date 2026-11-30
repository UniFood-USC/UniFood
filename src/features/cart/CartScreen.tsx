import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { Feedback } from '../../components/Feedback';
import { colors } from '../../constants/theme';
import { cartTotals, emptyCart, formatCOP, fromMenuProduct, lineAmounts, resolveCart, setQuantity, storedCart, type Cart, type MenuProduct, type Product, type StoredCart } from '../../domain/cart';
import type { ServiceResponse } from '../../domain/response';
type Service = (action: 'cart/get' | 'cart/save' | 'menu/list', input: unknown) => Promise<ServiceResponse>;
type Stored = { cart: StoredCart; version: number; revision?: { productIds: string[] } };
const unsaved = 'No se guardó el último cambio del carrito. Revisa la conexión y reintenta.';
class MenuUnavailable extends Error {}
const changedElsewhere = 'Tu carrito cambió en otro dispositivo. Revisa los cambios antes de continuar.';

export default function CartScreen({ service, products }: { service: Service; products?: Product[] }) {
  const router = useRouter();
  const [cart, setCart] = useState<Cart>(emptyCart);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  // RF-24 · Productos cuya promoción cambió, venció o se retiró desde que el estudiante aceptó los precios: hay que revisarlos.
  const [revision, setRevision] = useState<string[]>([]);
  const mounted = useRef(true);
  const version = useRef(0);
  // Los cambios se envían en orden; si otro dispositivo ganó, los pendientes se descartan
  // (cambia la ronda) para que el estudiante revise el carrito vigente antes de seguir.
  const queue = useRef(Promise.resolve());
  const round = useRef(0);
  const pending = useRef(0);
  const show = useCallback(async (stored: Stored) => {
    version.current = stored.version;
    if (!stored.cart.restaurantId) { setCart(emptyCart); return; }
    if (products) { setCart(resolveCart(stored.cart, products)); return; }
    const menu = await service('menu/list', { restaurantId: stored.cart.restaurantId });
    if (!mounted.current) return;
    if (menu.codigo === 'OK') {
      const products = ((menu.datos as { products: MenuProduct[] }).products ?? [])
        .map(product => fromMenuProduct(stored.cart.restaurantId!, product));
      setCart(resolveCart(stored.cart, products));
    } else {
      setCart(emptyCart);
      setLoadError(menu.mensaje);
    }
  }, [service, products]);
  // Nombre, precio y promoción salen siempre del menú vigente del restaurante del carrito.
  // Si el menú no responde no se muestra un carrito vacío, que al editarse borraría el guardado.
  const show = useCallback(async (stored: Stored) => {
    let products: ReturnType<typeof toProduct>[] = [];
    if (stored.cart.restaurantId) {
      const menu = await service('menu/list', { restaurantId: stored.cart.restaurantId });
      if (menu.codigo !== 'OK') throw new MenuUnavailable(menu.mensaje);
      products = (menu.datos as { productos: MenuProduct[] }).productos.map(product => toProduct(stored.cart.restaurantId!, product));
    }
    if (!mounted.current) return;
    version.current = stored.version;
    setCart(resolveCart(stored.cart, products));
  }, [service]);
  // Se consulta al entrar y cada vez que se vuelve a la pestaña, salvo con cambios aún por guardar.
  const load = useCallback(() => service('cart/get', {}).then(async result => {
    if (!mounted.current || pending.current) return;
    if (result.codigo === 'OK') { await show(result.datos as Stored); if (mounted.current) setRevision((result.datos as Stored).revision?.productIds ?? []); }
    else setLoadError(result.mensaje);
  }).catch((error: Error) => {
    if (mounted.current) setLoadError(error instanceof MenuUnavailable ? error.message : 'No pudimos consultar tu carrito. Revisa la conexión y reintenta.');
  }).finally(() => { if (mounted.current) setLoading(false); }), [service, show]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  function save(next: Cart, revisado = false) {
    const sentIn = round.current;
    pending.current += 1;
    queue.current = queue.current.then(async () => {
      if (sentIn !== round.current) return;
      const result = await service('cart/save', { ...storedCart(next), version: version.current, ...(revisado ? { revisado: true } : {}) });
      if (!mounted.current) return;
      if (result.codigo === 'OK') { version.current = (result.datos as Stored).version; setSaveError(''); setNotice(''); if (revisado) setRevision([]); }
      else if (result.codigo === 'CONFLICTO_VERSION') { round.current += 1; await show(result.datos as Stored); setSaveError(''); setNotice(changedElsewhere); }
      else setSaveError(unsaved);
    }).catch(() => { if (mounted.current) setSaveError(unsaved); }).finally(() => { pending.current -= 1; });
  }
  function change(next: Cart) { setCart(next); save(next); }
  const totals = cartTotals(cart.lines);
  const changedNames = cart.lines.filter(line => revision.includes(line.productId)).map(line => line.name);
  const mustReview = revision.length > 0 && changedNames.length > 0;
  const canContinue = cart.lines.length > 0 && !saveError && !mustReview;
  if (loading || loadError) return <SafeAreaView edges={['top']} style={styles.screen}>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>Tu carrito</Text>
      {loading ? <Feedback state="loading" message="Consultando tu carrito…" />
        : <Feedback state="error" message={loadError} onRetry={() => { setLoading(true); setLoadError(''); void load(); }} />}
    </View>
  </SafeAreaView>;
  return <SafeAreaView edges={['top']} style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>Tu carrito</Text>
      {!!notice && <View style={styles.notice}><Text accessibilityRole="alert" style={styles.noticeText}>{notice}</Text></View>}
      {!!saveError && <Feedback state="error" message={saveError} onRetry={() => save(cart)} />}
      {mustReview && <View style={styles.notice}>
        <Text accessibilityRole="alert" style={styles.noticeText}>Cambió la promoción de {changedNames.join(', ')}. Revisa los precios actualizados de tu carrito antes de continuar.</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Revisé los cambios" onPress={() => save(cart, true)} style={styles.review}><Text style={styles.reviewText}>Revisé los cambios</Text></Pressable>
      </View>}
      {!cart.lines.length ? <Feedback state="empty" message="Tu carrito está vacío." /> : cart.lines.map(line => {
        const { discountCOP } = lineAmounts(line);
        const changeTo = (quantity: number) => change(setQuantity(cart, line.productId, quantity));
        return <View key={line.productId} style={styles.card}>
          <View style={styles.thumb}><Text style={styles.initial}>{line.name.charAt(0)}</Text></View>
          <View style={styles.info}>
            <Text style={styles.name}>{line.name}</Text>
            <Text style={styles.price}>{formatCOP(line.priceCOP)}</Text>
            {discountCOP > 0 && <Text style={styles.discount}>-{line.discountPercent} % en esta línea</Text>}
            <View style={styles.stepper}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Disminuir cantidad de ${line.name}`} onPress={() => changeTo(line.quantity - 1)} style={styles.step}>
                <Feather name="minus" size={16} color={colors.ink} accessible={false} />
              </Pressable>
              <Text accessibilityLabel={`Cantidad de ${line.name}: ${line.quantity}`} style={styles.quantity}>{line.quantity}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Aumentar cantidad de ${line.name}`} disabled={line.quantity >= 20}
                accessibilityState={{ disabled: line.quantity >= 20 }} onPress={() => changeTo(line.quantity + 1)} style={[styles.step, line.quantity >= 20 && styles.dimmed]}>
                <Feather name="plus" size={16} color={colors.ink} accessible={false} />
              </Pressable>
            </View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Eliminar ${line.name}`} onPress={() => changeTo(0)} style={styles.trash}>
            <Feather name="trash-2" size={20} color={colors.muted} accessible={false} />
          </Pressable>
        </View>;
      })}
      <View style={styles.summary}>
        <Row label="Subtotal" value={formatCOP(totals.grossCOP)} />
        {totals.discountCOP > 0 && <Row label="Descuentos" value={`-${formatCOP(totals.discountCOP)}`} />}
        <View style={styles.divider} />
        <Row label="Total" value={formatCOP(totals.totalCOP)} strong />
      </View>
      {/* Continuar exige un carrito con productos y guardado: lo que se cobra es lo guardado. */}
      <Pressable accessibilityRole="button" accessibilityLabel="Continuar" disabled={!canContinue} accessibilityState={{ disabled: !canContinue }}
        onPress={() => router.push('/checkout')} style={[styles.button, !canContinue && styles.dimmed]}>
        <Text style={styles.buttonText}>Continuar</Text>
      </Pressable>
      {!cart.lines.length && <Text style={styles.hint}>Agrega productos para continuar.</Text>}
    </ScrollView>
  </SafeAreaView>;
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return <View style={styles.row}>
    <Text style={strong ? styles.totalLabel : styles.rowLabel}>{label}</Text>
    <Text style={strong ? styles.totalValue : styles.rowValue}>{value}</Text>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' },
  title: { fontSize: 24, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  notice: { padding: 12, gap: 8, borderRadius: 12, backgroundColor: colors.accent },
  review: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.primary },
  reviewText: { color: colors.surface, fontWeight: '700', fontSize: 14 },
  noticeText: { fontSize: 14, lineHeight: 20, color: colors.ink },
  card: { flexDirection: 'row', gap: 14, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  thumb: { width: 72, height: 72, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  initial: { fontSize: 28, fontWeight: '700', color: colors.primary },
  info: { flex: 1, gap: 4 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  price: { fontSize: 16, fontWeight: '600', color: colors.ink },
  discount: { fontSize: 13, fontWeight: '600', color: colors.primary },
  stepper: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginTop: 4, padding: 2, borderRadius: 20, borderWidth: 1, borderColor: colors.border },
  step: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  quantity: { minWidth: 24, textAlign: 'center', fontSize: 16, fontWeight: '600', color: colors.ink },
  trash: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  summary: { gap: 10, padding: 16, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  rowLabel: { fontSize: 15, color: colors.muted }, rowValue: { fontSize: 15, color: colors.ink },
  divider: { height: 1, backgroundColor: colors.border },
  totalLabel: { fontSize: 18, fontWeight: '700', color: colors.ink }, totalValue: { fontSize: 20, fontWeight: '700', color: colors.ink },
  button: { minHeight: 54, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F56A25' },
  buttonText: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  dimmed: { opacity: 0.5 },
  hint: { textAlign: 'center', fontSize: 14, color: colors.muted },
});
