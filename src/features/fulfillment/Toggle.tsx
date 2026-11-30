import { Pressable, StyleSheet, View } from 'react-native';
import { colors } from '../../constants/theme';

// Interruptor accesible (rol «switch») que responde a un toque en todo su ancho.
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={() => onChange(!value)}
    hitSlop={8} style={[styles.track, value && styles.trackOn]}>
    <View style={[styles.thumb, value && styles.thumbOn]} />
  </Pressable>;
}

const styles = StyleSheet.create({
  track: { width: 52, height: 30, borderRadius: 15, padding: 3, backgroundColor: colors.border, justifyContent: 'center' },
  trackOn: { backgroundColor: colors.primary },
  thumb: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.surface },
  thumbOn: { alignSelf: 'flex-end' },
});
