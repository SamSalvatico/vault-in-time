import { appLabel, formatDate, formatDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage";
import { Fragment, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { IconButton, Text, TouchableRipple, useTheme } from 'react-native-paper';
import Svg, { Line as SvgLine } from 'react-native-svg';
import { Circle, DashPathEffect, Line as SkiaLine, vec } from 'react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { ReduceMotion, runOnJS, useAnimatedReaction, useDerivedValue } from 'react-native-reanimated';
import { CartesianChart, Line, Pie, PolarChart, useChartPressState, type ChartPressState } from 'victory-native';
import type { WealthPoint } from '@financial-life/domain/contracts';
import type { AllocationGroup } from '@financial-life/domain/allocation';
import { Decimal } from '@financial-life/domain/finance';
import { allocationDonut, donutExposureAt, historyFields, historyPlot, type HistoryField } from './overview-data';
import { Notice, styles } from './components';

const exposureColors: Record<string, [string, string]> = {
  equity: ['#0057B8', '#7DA8FF'],
  'government-bonds': ['#007A46', '#4FD18B'],
  'corporate-bonds': ['#7B2CBF', '#C69BFF'],
  'money-market': ['#007F9A', '#41C9E2'],
  mixed: ['#B01367', '#FF86C2'],
  other: ['#20232B', '#F1F2F4'],
  unspecified: ['#5E6673', '#A9B2C2'],
  cash: ['#C45100', '#FFAA45'],
};
export const exposureColor = (id: string, dark: boolean) => (exposureColors[id] ?? exposureColors.unspecified)[dark ? 1 : 0];
const chartAnimation = { type: 'timing', duration: 180, reduceMotion: ReduceMotion.System } as const;

export function AllocationChart({ groups, complete, onSelect }: {
  groups: AllocationGroup[]; complete: boolean; onSelect: (exposure: string) => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value, appText("unknown"));
  const theme = useTheme();
  const drawable = groups.length > 0 && groups.every(group => group.percentage !== null);
  const slices = useMemo(() => groups.filter(group => group.percentage !== null && Number(group.percentage) > 0).map(group => ({
    id: group.id, label: appLabel(appText, group.label), value: Number(group.percentage), color: exposureColor(group.id, theme.dark),
  })), [groups, theme.dark, appText]);
  const tap = Gesture.Tap().maxDistance(8).runOnJS(true).onEnd((event, success) => {
    if (!success) return;
    const exposure = donutExposureAt(slices, event.x, event.y);
    if (exposure !== null) onSelect(exposure);
  });
  return <View style={{ gap: 12 }}>
    {drawable ? <View style={{ alignItems: 'center' }}>
      <GestureDetector gesture={tap}>
        <View style={{ width: allocationDonut.size, height: allocationDonut.size }} accessible={false} importantForAccessibility="no-hide-descendants" collapsable={false}>
          <PolarChart data={slices} labelKey="label" valueKey="value" colorKey="color">
            <Pie.Chart size={allocationDonut.radius * 2} innerRadius={allocationDonut.innerRadius} startAngle={-90}>
              {({ slice }) => {
                const gap = Math.min(2, slice.sweepAngle / 360 * 2 * Math.PI * allocationDonut.innerRadius / 4);
                return <>
                  <Pie.Slice animate={chartAnimation} />
                  {!slice.sliceIsEntireCircle && <Pie.SliceAngularInset angularInset={{ angularStrokeWidth: gap, angularStrokeColor: theme.colors.background }} />}
                </>;
              }}
            </Pie.Chart>
          </PolarChart>
        </View>
      </GestureDetector>
    </View> : <Notice>{!complete ? appText("allocationPercentagesAreUnavailableUntilEveryValueIs") : appText("aDonutRequiresAPositiveTotalAndNo")}</Notice>}
    <View>
      {groups.map(group => <TouchableRipple key={group.id} onPress={() => onSelect(group.id)} accessibilityRole="button" accessibilityLabel={appText("allocationAccessibleGroup", {
        label: appLabel(appText, group.label),
        amount: group.value === null ? appText("knownSubtotalValue1", { value1: money(group.knownSubtotal) }) : money(group.value),
        share: group.percentage === null ? appText("allocationPercentageUnavailable") : appText("allocationSpokenPercentage", { value: formatDecimal(appLanguage, group.percentage, 1) }),
      })}>
        <View style={{ minHeight: 52, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: exposureColor(group.id, theme.dark) }} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyLarge">{appLabel(appText, group.label)}</Text>
            {group.value === null && <Text variant="bodySmall">{appText("knownSubtotalValue1", { value1: money(group.knownSubtotal) })}</Text>}
          </View>
          <View style={{ alignItems: 'flex-end', flexShrink: 1, gap: 2 }}>
            <Text style={styles.amount}>{money(group.value)}</Text>
            {group.percentage !== null && <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{formatDecimal(appLanguage, group.percentage, 1)}%</Text>}
          </View>
        </View>
      </TouchableRipple>)}
    </View>
  </View>;
}

const labels: Record<HistoryField, string> = { total: 'Total', investmentValue: 'Investments', cashValue: 'Cash' };
const historyDashes: Record<HistoryField, number[] | undefined> = { total: undefined, investmentValue: [7, 4], cashValue: [2, 4] };
const historyYKeys: HistoryField[] = [...historyFields];
const historyAxis = [{ lineWidth: 0 }];
type HistoryPress = ChartPressState<{ x: number; y: Record<HistoryField, number> }>;

function HistoryCursor({ press, x, top, bottom, color }: { press: HistoryPress; x: number; top: number; bottom: number; color: string }) {
  const from = useDerivedValue(() => vec(press.isActive.value ? press.x.position.value : x, top));
  const to = useDerivedValue(() => vec(press.isActive.value ? press.x.position.value : x, bottom));
  return <SkiaLine p1={from} p2={to} color={color} strokeWidth={1}><DashPathEffect intervals={[3, 4]} /></SkiaLine>;
}

export function HistoryChart({ points }: { points: WealthPoint[] }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value, appText("unknown"));
  const theme = useTheme();
  const [selection, setSelection] = useState(points.length - 1);
  const plot = useMemo(() => historyPlot(points), [points]);
  const domain = useMemo<{ x: [number, number]; y: [number, number] }>(() => ({
    x: points.length === 1 ? [-0.5, 0.5] : [0, points.length - 1], y: [plot.min, plot.max],
  }), [points.length, plot.min, plot.max]);
  const indexAt = useRef<(x: number) => number>(() => 0);
  const { state: press } = useChartPressState({ x: 0, y: { total: 0, investmentValue: 0, cashValue: 0 } });
  useAnimatedReaction(() => press.isActive.value ? press.matchedIndex.value : -1, (next, previous) => {
    if (next >= 0 && next !== previous) runOnJS(setSelection)(next);
  });
  const index = Math.max(0, Math.min(selection, points.length - 1));
  const selected = points[index];
  const colors: Record<HistoryField, string> = { total: theme.colors.onSurface, investmentValue: exposureColor('equity', theme.dark), cashValue: exposureColor('cash', theme.dark) };
  const tap = Gesture.Tap().maxDistance(8).runOnJS(true).onEnd((event, success) => {
    if (success) setSelection(indexAt.current(event.x));
  });
  if (!selected) return <Notice>{appText("noRecordedHistoryOnOrBeforeThisValuation")}</Notice>;
  const available = historyFields.some(field => plot.series[field].length > 0);
  return <View style={{ gap: 12 }}>
    {available ? <>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ justifyContent: 'space-between', paddingVertical: 8, minWidth: 42 }}>
          {[plot.max, (plot.max + plot.min) / 2, plot.min].map((value, i) => <Text key={i} variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{new Intl.NumberFormat(appLanguage === "it" ? "it-IT" : "en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(value)}</Text>)}
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ height: 184 }} accessible={false} importantForAccessibility="no-hide-descendants">
            <CartesianChart data={plot.data} xKey="index" yKeys={historyYKeys} padding={8} domain={domain} yAxis={historyAxis}
              onScaleChange={xScale => { indexAt.current = x => Math.max(0, Math.min(points.length - 1, Math.round(xScale.invert(x)))); }}
              customGestures={Gesture.Race(tap)} chartPressState={press} chartPressConfig={{ pan: { activeOffsetX: [-8, 8], failOffsetY: [-8, 8] } }}
              renderOutside={({ chartBounds, xScale, yScale }) => <>
                {historyFields.map(field => <Fragment key={field}>
                  {plot.series[field].filter(segment => segment.length === 1).map(([point]) => <Circle key={point.index} cx={xScale(point.index)} cy={yScale(point.value)} r={3} color={colors[field]} />)}
                  {plot.data[index]?.[field] !== null && <Circle cx={xScale(index)} cy={yScale(plot.data[index][field]!)} r={4} color={colors[field]} />}
                </Fragment>)}
                <HistoryCursor press={press} x={xScale(index)} top={chartBounds.top} bottom={chartBounds.bottom} color={theme.colors.outline} />
              </>}>
              {({ points: chartPoints, chartBounds, yScale }) => <>
                {[plot.max, (plot.max + plot.min) / 2, plot.min].map((value, i) => <SkiaLine key={i} p1={vec(chartBounds.left, yScale(value))} p2={vec(chartBounds.right, yScale(value))} color={theme.colors.outlineVariant} strokeWidth={1} />)}
                {historyFields.map(field => <Line key={field} points={chartPoints[field]} curveType="stepAfter" connectMissingData={false} color={colors[field]} strokeWidth={field === 'total' ? 3 : 2} animate={points.every(point => point.complete) ? chartAnimation : undefined}>
                  {historyDashes[field] && <DashPathEffect intervals={historyDashes[field]} />}
                </Line>)}
              </>}
            </CartesianChart>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <Text variant="labelSmall">{formatDate(appLanguage, points[0].date)}</Text><Text variant="labelSmall">{formatDate(appLanguage, points[points.length - 1].date)}</Text>
          </View>
        </View>
      </View>
      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{appText("eurChangesIncludeDepositsAndWithdrawals")}</Text>
    </> : <Notice>{appText("noValuesCanBePlottedForThisPeriod")}</Notice>}
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <IconButton icon="chevron-left" accessibilityLabel={appText("inspectPreviousDay")} disabled={index === 0} onPress={() => setSelection(index - 1)} size={24} style={{ margin: 0, width: 48, height: 48 }} />
      <Text variant="labelLarge" accessibilityLiveRegion="polite">{formatDate(appLanguage, selected.date)}</Text>
      <IconButton icon="chevron-right" accessibilityLabel={appText("inspectNextDay")} disabled={index === points.length - 1} onPress={() => setSelection(index + 1)} size={24} style={{ margin: 0, width: 48, height: 48 }} />
    </View>
    {historyFields.map(field => <View key={field} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Svg width={22} height={10} accessible={false}><SvgLine x1={0} x2={22} y1={5} y2={5} stroke={colors[field]} strokeWidth={3} strokeDasharray={historyDashes[field]?.join(' ')} /></Svg>
        <Text>{appLabel(appText, labels[field])}</Text>
      </View>
      <Text selectable style={[styles.amount, { flexGrow: 1, textAlign: 'right' }]}>{money(selected[field])}</Text>
    </View>)}
    {points.some(point => !point.complete) && <Notice>{appText("gapsMarkUnknownValuesSavedObservationsCarryForward")}</Notice>}
  </View>;
}
