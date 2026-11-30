import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '../constants/theme';
import { Order } from '../types/domain';
import { Actor, Change, MAX_ESTIMATE, MIN_ESTIMATE, allowedActions, isValidEstimate, sameOrderNumber } from '../services/orders/changeOrder';
import type { OrderRepository } from '../services/orders/orderRepository';
import { serverOrderRepository } from '../services/orders/serverOrderRepository';
import { statusLabel } from '../services/orders/statusFlow';
import { TRASLADO_MAX, TRASLADO_MIN, validarTraslado } from '../domain/fulfillment';

const ESTIMATE_HINT = `Minutos enteros, de ${MIN_ESTIMATE} a ${MAX_ESTIMATE}`;
const TRANSIT_HINT = `Minutos enteros, de ${TRASLADO_MIN} a ${TRASLADO_MAX}`;
const parseMinutes = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

function advanceLabel(order: Order, next: Order['status']) {
  if (next === 'preparing') return 'Iniciar preparación';
  if (next === 'collected' || next === 'delivered') return 'Confirmar entrega';
  return `Marcar: ${statusLabel(next, order.mode)}`;
}

export function OrderActions({ order, actor, repository = serverOrderRepository, onChanged }: {
  order: Order; actor: Actor; repository?: OrderRepository; onChanged?: (order: Order) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [minutes, setMinutes] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState('');

  const a = allowedActions(order, actor);
  if (!a.canAdvance && !a.canCancel && !a.needsPayment && !a.canUpdateEstimate && !a.canReportIncident) return null;

    async function run(change: Change) {
    setBusy(true);
    try {
      const res = await repository.change(order.id, change, actor, order.version);
      if (!res.ok) {
        setMessage(res.message);
        if (res.current) onChanged?.(res.current);
        return;
      }
      setMessage(null); setCancelling(false); setReason(''); setCode(''); setMinutes(''); setReporting(false); setNote('');
      onChanged?.(res.order);
    } catch {
      setMessage('No pudimos completar la acción. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  function advance() {
    // RF-18 · Se entrega solo al estudiante que muestra este número; el servicio también lo comprueba.
    if (a.needsNumber) {
      if (!sameOrderNumber(code, order.id)) { setMessage('El número no coincide con el que muestra el estudiante.'); return; }
      run({ type: 'advance', orderNumber: code });
      return;
    }
    // RF-25 · Al salir hacia el salón se registra el traslado estimado.
    if (a.needsTransit) {
      const n = parseMinutes(minutes);
      if (!validarTraslado(n)) { setMessage(`Indica el tiempo estimado de traslado. ${TRANSIT_HINT}.`); return; }
      run({ type: 'advance', transitMinutes: n });
      return;
    }
    if (a.needsEstimate) {
      const n = parseMinutes(minutes);
      if (!isValidEstimate(n)) { setMessage(`Indica el tiempo estimado. ${ESTIMATE_HINT}.`); return; }
      run({ type: 'advance', estimateMinutes: n });
      return;
    }
    run({ type: 'advance' });
  }

  function updateEstimate() {
    const n = parseMinutes(minutes);
    if (!isValidEstimate(n)) { setMessage(`Indica el nuevo tiempo estimado. ${ESTIMATE_HINT}.`); return; }
    run({ type: 'updateEstimate', minutes: n });
  }

  return (
    <View style={styles.box}>
      {a.needsPayment && (
        <>
          <Text style={styles.warn}>{a.blockedMessage}</Text>
          <Btn label="Registrar pago" disabled={busy} onPress={() => run({ type: 'registerPayment' })} />
        </>
      )}

      {a.canUpdateEstimate && !cancelling && (
        <>
          <TextInput
            value={minutes} onChangeText={setMinutes} keyboardType="number-pad"
            placeholder="Nueva estimación en minutos"
            accessibilityLabel={`Nueva estimación de preparación en minutos. ${ESTIMATE_HINT}`}
            placeholderTextColor={colors.muted} style={styles.input}
          />
          <Btn label="Actualizar estimación" secondary disabled={busy} onPress={updateEstimate} />
        </>
      )}

      {a.canAdvance && a.nextStatus && !cancelling && (
        <>
          {a.needsNumber && (
            <TextInput
              value={code} onChangeText={setCode} autoCapitalize="characters"
              placeholder="Número de pedido que muestra el estudiante"
              accessibilityLabel="Número de pedido que muestra el estudiante"
              placeholderTextColor={colors.muted} style={styles.input}
            />
          )}
          {a.needsTransit && (
            <TextInput
              value={minutes} onChangeText={setMinutes} keyboardType="number-pad"
              placeholder="Tiempo estimado de traslado (minutos)"
              accessibilityLabel={`Tiempo estimado de traslado en minutos. ${TRANSIT_HINT}`}
              placeholderTextColor={colors.muted} style={styles.input}
            />
          )}
          {a.needsEstimate && (
            <TextInput
              value={minutes} onChangeText={setMinutes} keyboardType="number-pad"
              placeholder="Tiempo estimado de preparación (minutos)"
              accessibilityLabel={`Tiempo estimado de preparación en minutos. ${ESTIMATE_HINT}`}
              placeholderTextColor={colors.muted} style={styles.input}
            />
          )}
          <Btn label={advanceLabel(order, a.nextStatus)} disabled={busy} onPress={advance} />
        </>
      )}

      {/* RF-25 · Destinatario ausente o salón inaccesible: queda registrado y el pedido sigue en camino. */}
      {a.canReportIncident && !cancelling && (reporting ? (
        <>
          <TextInput
            value={note} onChangeText={setNote} multiline maxLength={300}
            placeholder="Destinatario ausente, salón cerrado…"
            accessibilityLabel="Describe el incidente: destinatario ausente o salón inaccesible"
            placeholderTextColor={colors.muted} style={[styles.input, { minHeight: 72 }]}
          />
          <Btn label="Guardar incidente" disabled={busy} onPress={() => {
            if (!note.trim()) { setMessage('Describe el incidente.'); return; }
            run({ type: 'incident', note: note.trim() });
          }} />
          <Btn label="Volver" secondary onPress={() => { setReporting(false); setMessage(null); }} />
        </>
      ) : <Btn label="Registrar incidente" secondary disabled={busy} onPress={() => { setReporting(true); setMessage(null); }} />)}

      {a.canCancel && !cancelling && (
        <Btn label="Cancelar pedido" secondary disabled={busy} onPress={() => { setCancelling(true); setMessage(null); }} />
      )}

      {cancelling && (
        <>
          <TextInput
            value={reason} onChangeText={setReason} multiline
            placeholder={a.cancelNeedsReason ? 'Motivo (obligatorio)' : 'Motivo (opcional)'}
            accessibilityLabel={a.cancelNeedsReason ? 'Motivo de cancelación, obligatorio' : 'Motivo de cancelación, opcional'}
            placeholderTextColor={colors.muted} style={[styles.input, { minHeight: 72 }]}
          />
          <Btn label="Confirmar cancelación" disabled={busy} onPress={() => run({ type: 'cancel', reason })} />
          <Btn label="Volver" secondary onPress={() => { setCancelling(false); setMessage(null); }} />
        </>
      )}

      {message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text> : null}
    </View>
  );
}

function Btn({ label, onPress, secondary, disabled }: { label: string; onPress: () => void; secondary?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[styles.btn, secondary && styles.btnSecondary, disabled && { opacity: 0.6 }]}>
      <Text style={[styles.btnText, secondary && styles.btnTextSecondary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { gap: 10 },
  btn: { minHeight: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  btnSecondary: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.primary },
  btnText: { color: colors.surface, fontWeight: '600', fontSize: 16 },
  btnTextSecondary: { color: colors.primary },
  input: { borderWidth: 1, borderColor: colors.muted, borderRadius: 12, padding: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.surface },
  warn: { fontSize: 15, color: colors.ink },
  error: { fontSize: 15, color: colors.ink, backgroundColor: colors.accent, borderRadius: 12, padding: 12 },
});