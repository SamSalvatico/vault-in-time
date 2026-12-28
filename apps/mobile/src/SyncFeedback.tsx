import { ActivityIndicator, View, StyleSheet } from "react-native";
import { Button, Icon, IconButton, Text, TouchableRipple, useTheme } from "react-native-paper";
import { useReducedMotion } from "react-native-reanimated";
import type { syncConfirmation, syncIssue } from "@financial-life/sync/presentation";
import { useAppLanguage } from "./AppLanguage";
import { signal, space, type SignalTheme } from "./theme";

export function SyncWarning({ issue, onOpen }: {
  issue: NonNullable<ReturnType<typeof syncIssue>>;
  onOpen: () => void;
}) {
  const { t } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  return <View style={[styles.warning, { backgroundColor: colors.warningContainer }]}>
    <Text accessibilityRole="alert" style={{ color: colors.warning }}>{t(issue)}</Text>
    <Button mode="outlined" style={{ alignSelf: "flex-start" }} contentStyle={{ minHeight: 48 }}
      onPress={onOpen}>{t("openSync")}</Button>
  </View>;
}

export function SyncFeedback({ syncing, confirmation, bottom, onOpen, onDismiss }: {
  syncing: boolean;
  confirmation: ReturnType<typeof syncConfirmation>;
  bottom: number;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const { t } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  const reduceMotion = useReducedMotion();
  const placement = [styles.overlay, { bottom: bottom + space("3") }];
  if (syncing) return <TouchableRipple style={[placement, styles.activity]} onPress={onOpen}
    accessibilityRole="button" accessibilityLabel={t("syncInProgress")}
    accessibilityHint={t("openSync")} accessibilityLiveRegion="polite">
    <View style={styles.row}>
      {reduceMotion ? <Icon source="sync" color={signal.onGraphite} size={20} />
        : <ActivityIndicator size={20} color={signal.onGraphite} />}
      <Text variant="labelLarge" style={{ color: signal.onGraphite, flexShrink: 1 }}>{t("syncInProgress")}</Text>
      <Icon source="chevron-right" size={20} color={signal.navigationText} />
    </View>
  </TouchableRipple>;
  if (!confirmation) return null;
  return <View style={[placement, styles.row, styles.confirmation, { backgroundColor: colors.surface }]}>
    <Icon source="check-circle-outline" color={colors.success} size={24} />
    <Text variant="labelLarge" accessibilityLiveRegion="polite" style={{ flex: 1 }}>{t(confirmation)}</Text>
    <IconButton icon="close" accessibilityLabel={t("dismissNotification")} onPress={onDismiss}
      style={{ width: 48, height: 48, margin: 0 }} />
  </View>;
}

const styles = StyleSheet.create({
  warning: { marginHorizontal: space("4"), marginTop: space("2"), padding: space("3"),
    gap: space("2"), borderRadius: signal.panelRadius },
  overlay: { position: "absolute", alignSelf: "center", borderRadius: signal.panelRadius,
    marginHorizontal: space("4"), maxWidth: "92%", elevation: 5 },
  row: { flexDirection: "row", alignItems: "center", gap: space("2") },
  activity: { backgroundColor: signal.graphite, minHeight: 48, justifyContent: "center",
    paddingVertical: space("2"), paddingHorizontal: space("4") },
  confirmation: { width: 400, paddingLeft: space("4"), padding: space("1") },
});
