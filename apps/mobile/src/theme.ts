import { MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import tokens from '../../../packages/design/tokens.json';

const { colors, radius } = tokens;
const headingFont = 'Bricolage Grotesque';
const bodyFont = 'Commissioner';

const androidText = {
  displayLarge: { fontFamily: headingFont, fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -0.3 },
  displayMedium: { fontFamily: headingFont, fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.25 },
  displaySmall: { fontFamily: headingFont, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.2 },
  headlineLarge: { fontFamily: headingFont, fontSize: 24, lineHeight: 30, fontWeight: '600', letterSpacing: -0.2 },
  headlineMedium: { fontFamily: headingFont, fontSize: 22, lineHeight: 28, fontWeight: '600', letterSpacing: -0.15 },
  headlineSmall: { fontFamily: headingFont, fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.1 },
  titleLarge: { fontFamily: headingFont, fontSize: 18, lineHeight: 24, fontWeight: '600', letterSpacing: 0 },
  titleMedium: { fontFamily: bodyFont, fontSize: 16, lineHeight: 22, fontWeight: '600', letterSpacing: 0 },
  titleSmall: { fontFamily: bodyFont, fontSize: 14, lineHeight: 20, fontWeight: '500', letterSpacing: 0 },
  bodyLarge: { fontFamily: bodyFont, fontSize: 15, lineHeight: 22, fontWeight: '400', letterSpacing: 0 },
  bodyMedium: { fontFamily: bodyFont, fontSize: 14, lineHeight: 20, fontWeight: '400', letterSpacing: 0 },
  bodySmall: { fontFamily: bodyFont, fontSize: 12, lineHeight: 16, fontWeight: '400', letterSpacing: 0.1 },
  labelLarge: { fontFamily: bodyFont, fontSize: 14, lineHeight: 20, fontWeight: '600', letterSpacing: 0.1 },
  labelMedium: { fontFamily: bodyFont, fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.2 },
  labelSmall: { fontFamily: bodyFont, fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.2 },
  default: { fontFamily: bodyFont, fontWeight: '400', letterSpacing: 0 },
} as const satisfies typeof MD3LightTheme.fonts;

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
  figureFont: 'Spline Sans Mono',
};

export function ledgerTheme(dark: boolean) {
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const background = dark ? colors['dark-canvas'] : colors.canvas;
  const surface = dark ? colors['dark-surface'] : colors.surface;
  const surfaceVariant = dark ? colors['dark-surface-variant'] : colors.active;
  const onSurface = dark ? colors['dark-ink'] : colors.ink;
  const onSurfaceVariant = dark ? colors['dark-muted'] : colors.muted;
  const elevated = dark ? colors['dark-elevated'] : colors.hover;
  return {
    ...base,
    roundness: signal.controlRadius / 5,
    fonts: androidText,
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
