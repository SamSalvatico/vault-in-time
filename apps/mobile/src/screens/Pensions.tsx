import { useEffect, useState } from "react";
import { View, BackHandler } from "react-native";
import { Text, Switch, useTheme } from "react-native-paper";
import Svg, { Polyline, Circle, Line } from "react-native-svg";
import {
  errorText,
  formatDate,
  formatMoney,
  formatDecimal,
} from "@financial-life/i18n";
import type { Database } from "@financial-life/data/database";
import {
  listPensions,
  savePension,
} from "@financial-life/data/portable/pensions";
import { datasetGeneration } from "@financial-life/data/portable/backups";
import { assertFinancialWrite } from "@financial-life/sync/access";
import { DomainError } from "@financial-life/domain/contracts";
import {
  pensionsAt,
  pensionDifference,
  type PensionFund,
  type PensionSnapshot,
  type PensionCommand,
  type Amounts,
} from "@financial-life/domain/pensions";
import {
  editDate,
  editorDay,
  pensionEditor,
  pensionCommand,
  pensionPlot,
  type PensionEditor,
} from "@financial-life/domain/pension-editor";
import { useAppLanguage } from "../AppLanguage";
import {
  EmptyState,
  Notice,
  Field,
  Action,
  PrimaryAction,
  Section,
  Row,
  styles,
  confirm,
} from "../components";
import { today } from "../storage";
import { space } from "../theme";
import { exposureColor } from "../OverviewCharts";

function useFigures() {
  const { language, t } = useAppLanguage();
  const money = (amount: string) => formatMoney(language, amount);
  const day = (date: string) => formatDate(language, date);
  const delta = (amounts: Amounts) => {
    const { difference, percentage } = pensionDifference(amounts);
    return (
      t("pensionDifference") +
      " " +
      (Number(difference) > 0 ? "+" : "") +
      money(difference) +
      (percentage === null
        ? ""
        : " (" + formatDecimal(language, percentage) + "%)")
    );
  };
  return { money, day, delta, t, language };
}

export function PensionSwitch({
  included,
  toggle,
}: {
  included: boolean;
  toggle: (value: boolean) => void;
}) {
  const { t } = useAppLanguage();
  return (
    <View style={styles.row}>
      <Text style={styles.grow}>{t("pensionInclude")}</Text>
      <Switch
        accessibilityLabel={t("pensionInclude")}
        value={included}
        onValueChange={toggle}
      />
    </View>
  );
}

export function PensionSummary({
  funds,
  date,
  included,
  toggle,
}: {
  funds: PensionFund[];
  date: string;
  included: boolean;
  toggle: (value: boolean) => void;
}) {
  const { money, day, delta, t } = useFigures();
  const total = pensionsAt(funds, date);
  return (
    <Section title={t("pensionFunds")}>
      <Text style={styles.amountLarge}>{money(total.value)}</Text>
      {!included && <Notice>{t("pensionExcluded")}</Notice>}
      <PensionSwitch included={included} toggle={toggle} />
      {funds
        .filter((f) => !f.closedOn || f.closedOn > date)
        .map((f) => {
          const row = total.rows.find((r) => r.fund === f)?.snapshot;
          return (
            <Row
              key={f.id}
              title={f.name}
              detail={
                row
                  ? day(row.date) + " · " + money(row.value)
                  : t("pensionEmpty")
              }
            >
              {row && <Text>{delta(row)}</Text>}
            </Row>
          );
        })}
      {total.rows.length > 0 && (
        <Text>
          {t("pensionCombined")} · {delta(total)}
        </Text>
      )}
    </Section>
  );
}
function Chart({ rows }: { rows: PensionSnapshot[] }) {
  const theme = useTheme();
  const { day, money, t } = useFigures();
  const plot = pensionPlot(rows);
  const colors = {
    value: exposureColor("equity", theme.dark),
    contributions: exposureColor("government-bonds", theme.dark),
  };
  return (
    <Section title={t("pensionHistory")}>
      <View style={styles.row}>
        <Text style={{ color: colors.value }}>━ {t("pensionValue")}</Text>
        <Text style={{ color: colors.contributions }}>
          ┄ {t("pensionContributions")}
        </Text>
      </View>
      <Text variant="bodySmall">{money(String(plot.max))}</Text>
      <Svg
        width="100%"
        height={154}
        viewBox="0 0 310 154"
        preserveAspectRatio="none"
      >
        {[5, 77, 149].map((y) => (
          <Line
            key={y}
            x1={5}
            x2={305}
            y1={y}
            y2={y}
            stroke={theme.colors.outlineVariant}
          />
        ))}
        {(["value", "contributions"] as const).map((key) => (
          <Polyline
            key={key}
            stroke={colors[key]}
            fill="none"
            strokeWidth={2.5}
            strokeDasharray={key === "value" ? undefined : "6 4"}
            points={plot[key]
              .map(([x, y]) => [5 + x * 3, 5 + y * 1.44].join(","))
              .join(" ")}
          />
        ))}
        {(["value", "contributions"] as const).flatMap((key) =>
          plot[key].map(([x, y], i) => (
            <Circle
              key={key + i}
              cx={5 + x * 3}
              cy={5 + y * 1.44}
              r={3}
              fill={colors[key]}
            />
          )),
        )}
      </Svg>
      <View style={[styles.row, { justifyContent: "space-between" }]}>
        <Text variant="bodySmall">{day(rows[0].date)}</Text>
        {rows.length > 1 && (
          <Text variant="bodySmall">{day(rows.at(-1)!.date)}</Text>
        )}
      </View>
    </Section>
  );
}

export function Pensions({
  db,
  readOnly,
  onChanged,
  updateDate,
  onNavigate,
  emptyUpdates,
  onEditing,
}: {
  db: Database;
  readOnly: boolean;
  onChanged: () => void;
  updateDate?: string;
  onNavigate?: () => void;
  emptyUpdates?: boolean;
  onEditing?: (editing: boolean) => void;
}) {
  const { t, language, day, money, delta } = useFigures();
  const [generation, setGeneration] = useState(() => datasetGeneration(db));
  const [id, select] = useState<string>();
  const [editor, set] = useState<PensionEditor>();
  const [failure, fail] = useState("");
  const [saved, setSaved] = useState("");
  useEffect(() => {
    onEditing?.(!!editor);
    return () => onEditing?.(false);
  }, [!!editor, onEditing]);
  const funds = listPensions(db);
  const fund = funds.find((f) => f.id === id);
  const date = updateDate ?? today();
  const list = updateDate ? funds.filter((f) => !f.closedOn) : funds;
  const current = fund?.snapshots.at(-1);
  function open(next?: PensionEditor) {
    if (next) setGeneration(datasetGeneration(db));
    set(next);
    fail("");
    setSaved("");
    onNavigate?.();
  }
  function back() {
    if (!editor || updateDate) select(undefined);
    open();
  }
  useEffect(() => {
    if (!editor && !id) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [editor, id]);
  function submit(command: PensionCommand) {
    try {
      assertFinancialWrite(db);
      if (generation !== datasetGeneration(db)) {
        fail(t("updateObservationChanged"));
        return;
      }
      const result = savePension(db, command);
      select(updateDate ? undefined : result.id);
      open();
      if (command.kind === "save") setSaved(result.name);
      onChanged();
    } catch (e) {
      const issue = e instanceof DomainError ? e.errors[0] : undefined;
      if (
        issue?.messageKey === "pensionDecrease" &&
        command.kind === "save" &&
        !command.confirmed
      ) {
        confirm(t, t("pensionEditRow"), t("pensionDecrease"), () =>
          submit({ ...command, confirmed: true }),
        );
      } else fail(issue ? errorText(language, t, issue) : t("requestFailed"));
    }
  }
  const row = editor?.snapshot;
  const chosen = editorDay(row?.date ?? "");
  const existing = fund?.snapshots.find(
    (s) => s.date === chosen && s.date !== editor?.original,
  );
  const previous = fund?.snapshots.findLast(
    (s) => s.date < chosen && s.date !== editor?.original,
  );
  const combined = pensionsAt(funds, date);
  if (updateDate && !list.length)
    return emptyUpdates ? <Notice>{t("updateAllCurrent")}</Notice> : null;
  if (!updateDate && !funds.length && !editor)
    return (
      <EmptyState title={t("pensionFunds")} description={t("pensionHelp")}>
        <PrimaryAction
          disabled={readOnly}
          onPress={() => open(pensionEditor(undefined, "fund", date))}
        >
          {t("pensionNew")}
        </PrimaryAction>
      </EmptyState>
    );
  if (editor && row)
    return (
      <Section
        title={t(
          editor.mode === "fund"
            ? fund
              ? "pensionEdit"
              : "pensionNew"
            : editor.mode === "close"
              ? "pensionClose"
              : editor.original
                ? "pensionEditRow"
                : "pensionAdd",
        )}
      >
        {fund && <Text variant="titleMedium">{fund.name}</Text>}
        <Notice>
          {t(editor.mode === "close" ? "pensionCloseHelp" : "pensionHelp")}
        </Notice>
        {editor.mode === "fund" ? (
          <>
            <Field
              label={t("name")}
              value={editor.name}
              onChange={(name) => set({ ...editor, name })}
            />
            <Field
              label={t("pensionProvider")}
              value={editor.provider}
              onChange={(provider) => set({ ...editor, provider })}
            />
            <Field
              multiline
              label={t("pensionNotes")}
              value={editor.notes}
              onChange={(notes) => set({ ...editor, notes })}
            />
          </>
        ) : (
          <>
            <Field
              date="required"
              label={t("date")}
              value={row.date}
              onChange={(text) => set(editDate(editor, fund!, text))}
            />
            {editor.mode === "close" ? (
              <Field
                decimal
                label={t("pensionFinal") + " · EUR"}
                value={editor.finalWithdrawal}
                onChange={(finalWithdrawal) =>
                  set({ ...editor, finalWithdrawal })
                }
              />
            ) : existing ? (
              <>
                <Notice>{t("pensionDuplicate")}</Notice>
                <Action
                  onPress={() =>
                    open(pensionEditor(fund, "save", chosen, existing))
                  }
                >
                  {t("updateEditExisting")}
                </Action>
              </>
            ) : (
              (
                [
                  ["contributions", "pensionContributions"],
                  ["value", "pensionValue"],
                  ["withdrawals", "pensionOptional"],
                ] as const
              ).map(([field, label]) => (
                <View key={field} style={{ gap: space("1") }}>
                  <Field
                    decimal
                    label={t(label)}
                    value={row[field]}
                    onChange={(value) =>
                      set({ ...editor, snapshot: { ...row, [field]: value } })
                    }
                  />
                  {previous && (
                    <Text variant="bodySmall">
                      {day(previous.date)} · {money(previous[field])}
                    </Text>
                  )}
                </View>
              ))
            )}
          </>
        )}
        {!!failure && <Notice error>{failure}</Notice>}
        <PrimaryAction
          disabled={readOnly || !!(editor.mode === "save" && existing)}
          onPress={() => submit(pensionCommand(editor, fund))}
        >
          {t(editor.mode === "close" ? "pensionClose" : "save")}
        </PrimaryAction>
        <Action onPress={back}>{t("cancel")}</Action>
      </Section>
    );
  return (
    <Section title={fund?.name ?? t("pensionFunds")}>
      {!!failure && <Notice error>{failure}</Notice>}
      {!!saved && (
        <Notice live>
          {saved} · {t("pensionSaved")}
        </Notice>
      )}
      {fund && !updateDate ? (
        <>
          <Action onPress={back}>{t("back")}</Action>
          {!!fund.provider && <Text>{fund.provider}</Text>}
          {!!fund.notes && <Text>{fund.notes}</Text>}
          {current && (
            <>
              <Text style={styles.amountLarge}>{money(current.value)}</Text>
              <Text>{delta(current)}</Text>
            </>
          )}
          <View style={styles.row}>
            {!fund.closedOn && (
              <PrimaryAction
                disabled={readOnly}
                onPress={() => open(pensionEditor(fund, "save", date))}
              >
                {t("pensionAdd")}
              </PrimaryAction>
            )}
            <Action
              disabled={readOnly}
              onPress={() => open(pensionEditor(fund, "fund", date))}
            >
              {t("pensionEdit")}
            </Action>
            {fund.closedOn ? (
              <Action
                disabled={readOnly}
                onPress={() => submit({ id: fund.id, kind: "reopen" })}
              >
                {t("pensionReopen")}
              </Action>
            ) : (
              current && (
                <Action
                  disabled={readOnly}
                  onPress={() => open(pensionEditor(fund, "close", date))}
                >
                  {t("pensionClose")}
                </Action>
              )
            )}
          </View>
          {current ? (
            <>
              <Chart rows={fund.snapshots} />
              {fund.snapshots
                .slice()
                .reverse()
                .map((s) => (
                  <Row key={s.date} title={day(s.date)}>
                    <Text>
                      {t("pensionContributions")} · {money(s.contributions)}
                    </Text>
                    <Text>
                      {t("pensionValue")} · {money(s.value)}
                    </Text>
                    <Text>
                      {t("pensionWithdrawals")} · {money(s.withdrawals)}
                    </Text>
                    <Text>{delta(s)}</Text>
                    <View style={styles.row}>
                      <Action
                        disabled={readOnly}
                        onPress={() =>
                          open(pensionEditor(fund, "save", date, s))
                        }
                      >
                        {t("edit")}
                      </Action>
                      {s.date !== fund.closedOn && (
                        <Action
                          disabled={readOnly}
                          onPress={() =>
                            confirm(
                              t,
                              t("pensionRemove"),
                              day(s.date),
                              () =>
                                submit({
                                  kind: "delete",
                                  id: fund.id,
                                  date: s.date,
                                }),
                              true,
                            )
                          }
                        >
                          {t("delete")}
                        </Action>
                      )}
                    </View>
                  </Row>
                ))}
            </>
          ) : (
            <Notice>{t("pensionEmpty")}</Notice>
          )}
        </>
      ) : (
        <>
          {!updateDate && (
            <>
              <Notice>{t("pensionHelp")}</Notice>
              <PrimaryAction
                disabled={readOnly}
                onPress={() => open(pensionEditor(undefined, "fund", date))}
              >
                {t("pensionNew")}
              </PrimaryAction>
              {!!combined.rows.length && (
                <>
                  <Text variant="titleMedium">{t("pensionCombined")}</Text>
                  <Text style={styles.amountLarge}>
                    {money(combined.value)}
                  </Text>
                  <Text>{delta(combined)}</Text>
                </>
              )}
            </>
          )}
          {list.map((f) => {
            const last = f.snapshots.findLast((s) => s.date <= date);
            return (
              <Row
                key={f.id}
                title={f.name}
                detail={[f.provider, f.closedOn && t("pensionClosedLabel")]
                  .filter(Boolean)
                  .join(" · ")}
              >
                <Text>
                  {last
                    ? day(last.date) + " · " + money(last.value)
                    : t("pensionEmpty")}
                </Text>
                {last && <Text>{delta(last)}</Text>}
                <Action
                  disabled={!!updateDate && readOnly}
                  onPress={() => {
                    select(f.id);
                    open(
                      updateDate
                        ? pensionEditor(
                            f,
                            "save",
                            date,
                            last?.date === date ? last : undefined,
                          )
                        : undefined,
                    );
                  }}
                >
                  {updateDate
                    ? t(
                        last?.date === date
                          ? "updateEditExisting"
                          : "pensionAdd",
                      )
                    : t("viewAndEdit")}
                </Action>
              </Row>
            );
          })}
        </>
      )}
      {!updateDate && !!funds.length && <Notice>{t("pensionFormula")}</Notice>}
    </Section>
  );
}
