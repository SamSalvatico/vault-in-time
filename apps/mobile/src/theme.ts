import { MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import tokens from '../../../packages/design/tokens.json';

const { colors, radius, typography } = tokens;

export function space(size: keyof typeof tokens.spacing) {
  return Number.parseFloat(tokens.spacing[size]) * 16;
}

export const signal = {
  yellow: colors.primary,
  graphite: colors.graphite,
  navigationText: colors['navigation-note'],
  onGraphite: colors.surface,
  warningOnGraphite: colors['dark-warning'],
  inputRadius: Number.parseFloat(radius.input),
  controlRadius: Number.parseFloat(radius.control),
  panelRadius: Number.parseFloat(radius.panel),
  navigationRadius: Number.parseFloat(radius.navigation),
};

export function ledgerTheme(dark: boolean) {
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const background = dark ? colors['dark-canvas'] : colors.canvas;
  const surface = dark ? colors['dark-surface'] : colors.surface;
  const surfaceVariant = dark ? colors['dark-surface-variant'] : colors.active;
  const onSurface = dark ? colors['dark-ink'] : colors.ink;
  const onSurfaceVariant = dark ? colors['dark-muted'] : colors.muted;
  const elevated = dark ? colors['dark-elevated'] : colors.hover;
  const headlineWeight = typography.headline['font-weight'] >= 650 ? '700' : '600';
  const titleWeight = typography.title['font-weight'] >= 650 ? '700' : '600';
  return {
    ...base,
    roundness: signal.controlRadius / 5,
    fonts: {
      ...base.fonts,
      headlineLarge: { ...base.fonts.headlineLarge, fontWeight: headlineWeight },
      headlineMedium: { ...base.fonts.headlineMedium, fontWeight: headlineWeight },
      headlineSmall: { ...base.fonts.headlineSmall, fontWeight: headlineWeight },
      titleLarge: { ...base.fonts.titleLarge, fontWeight: titleWeight },
    } satisfies typeof base.fonts,
    colors: {
      ...base.colors,
      primary: dark ? onSurface : colors['action-ink'],
      onPrimary: dark ? signal.graphite : colors.surface,
      primaryContainer: signal.yellow, onPrimaryContainer: signal.graphite,
      selection: dark ? signal.yellow : colors['action-ink'],
      secondary: onSurfaceVariant, onSecondary: surface,
      secondaryContainer: signal.yellow, onSecondaryContainer: signal.graphite,
      background, onBackground: onSurface, surface, surfaceVariant, onSurface, onSurfaceVariant,
      outline: dark ? colors['dark-outline'] : colors['native-outline'],
      outlineVariant: dark ? surfaceVariant : colors.border,
      inverseSurface: dark ? colors.surface : colors['dark-surface'],
      inverseOnSurface: dark ? colors.ink : colors['dark-ink'],
      inversePrimary: dark ? colors['action-ink'] : signal.yellow,
      backdrop: colors.backdrop,
      error: dark ? colors['dark-error'] : colors.error,
      onError: dark ? colors['dark-error-background'] : colors.surface,
      errorContainer: dark ? colors['dark-error-background'] : colors['error-background'],
      onErrorContainer: dark ? colors['dark-error-ink'] : colors.error,
      warning: dark ? colors['dark-warning'] : colors.warning,
      warningContainer: dark ? colors['dark-warning-background'] : colors['warning-background'],
      success: dark ? colors['dark-success'] : colors.success,
      elevation: { ...base.colors.elevation, level1: surface, level2: elevated, level3: elevated, level4: elevated, level5: elevated },
    },
  };
}

export type SignalTheme = ReturnType<typeof ledgerTheme>;
