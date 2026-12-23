import { useEffect, useState } from "react";
import {
  errorText,
  formatDate,
  formatDecimal,
  formatMoney,
} from "@financial-life/i18n";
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
import { useAppLanguage } from "./AppLanguage.tsx";
import { request, RequestError, write } from "./api.ts";
import { DateInput } from "./DateInput.tsx";
import { DataTable } from "./DataTable.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { reportRange } from "./report-data.ts";
import "./pensions.css";

type Data = {
  funds: PensionFund[];
  preferences: { overview: boolean; reports: boolean };
};
export function usePensions(revision: number) {
  const { t } = useAppLanguage();
  const [data, setData] = useState<Data>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request<Data>("/api/pensions", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setData(value);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [revision]);
  const toggle = (screen: keyof Data["preferences"]) =>
    data?.funds.length ? (
      <label className="checkbox">
        <input
          type="checkbox"
          checked={data.preferences[screen]}
          disabled={pending}
          onChange={async (event) => {
            const enabled = event.target.checked;
            setPending(true);
            setData({
              ...data,
              preferences: { ...data.preferences, [screen]: enabled },
            });
            try {
              await write(
                "/api/preferences/pensions",
                { screen, enabled },
                "PUT",
              );
              setData(
                (old) =>
                  old && {
                    ...old,
                    preferences: { ...old.preferences, [screen]: enabled },
                  },
              );
              setFailed(false);
            } catch {
              setData(data);
              setFailed(true);
            } finally {
              setPending(false);
            }
          }}
        />
        {t("pensionInclude")}
      </label>
    ) : null;
  return {
    funds: data?.funds ?? [],
    preferences: data?.preferences,
    toggle,
    error: failed ? <p role="alert">{t("requestFailed")}</p> : null,
  };
}

function useFigures() {
  const { language, t } = useAppLanguage();
  const money = (amount: string) => formatMoney(language, amount);
  const day = (date: string) => formatDate(language, date);
  const delta = (amounts: Amounts) => {
    const { difference, percentage } = pensionDifference(amounts);
    return (
      (Number(difference) > 0 ? "+" : "") +
      money(difference) +
      (percentage === null
        ? ""
        : " (" + formatDecimal(language, percentage) + "%)")
    );
  };
  return { money, day, delta, t, language };
}
export function PensionSummary({
  funds,
  date,
  included,
}: {
  funds: PensionFund[];
  date: string;
  included: boolean;
}) {
  const { money, day, delta, t } = useFigures();
  const total = pensionsAt(funds, date);
  return (
    <div className="pension-summary">
      <h2>
        {t("pensionFunds")} · {money(total.value)}
      </h2>
      {!included && <p className="field-help">{t("pensionExcluded")}</p>}
      {funds
        .filter((f) => !f.closedOn || f.closedOn > date)
        .map((f) => {
          const row = total.rows.find((r) => r.fund === f)?.snapshot;
          return (
            <div className="pension-row" key={f.id}>
              <strong>{f.name}</strong>
              {row ? (
                <>
                  <span>{day(row.date)}</span>
                  <span className="exact-value">{money(row.value)}</span>
                  <span>
                    {t("pensionDifference")} {delta(row)}
                  </span>
                </>
              ) : (
                t("pensionEmpty")
              )}
            </div>
          );
        })}
      {total.rows.length > 0 && (
        <p>
          {t("pensionCombined")} · {t("pensionDifference")} {delta(total)}
        </p>
      )}
    </div>
  );
}

function Chart({ rows }: { rows: PensionSnapshot[] }) {
  const { day, money, t } = useFigures();
  const plot = pensionPlot(rows);
  return (
    <figure className="pension-chart">
      <figcaption>
        <strong>{t("pensionHistory")}</strong>
        <span>{t("pensionValue")}</span>
        <span>{t("pensionContributions")}</span>
      </figcaption>
      <small>{money(String(plot.max))}</small>
      <svg
        role="img"
        aria-label={t("pensionHistory")}
        viewBox="0 0 600 145"
        preserveAspectRatio="none"
      >
        {[0, 50, 100].map((y) => (
          <path key={y} stroke="var(--border)" d={`M5 ${5 + y * 1.35}h590`} />
        ))}
        {(["value", "contributions"] as const).map((key) => (
          <g key={key} color={key === "value" ? "#0057b8" : "#007a46"}>
            <polyline
              stroke="currentColor"
              fill="none"
              strokeWidth="2.5"
              strokeDasharray={key === "value" ? undefined : "6 4"}
              points={plot[key]
                .map(([x, y]) => [5 + x * 5.9, 5 + y * 1.35].join(","))
                .join(" ")}
            />
            {plot[key].map(([x, y], i) => (
              <circle
                key={i}
                cx={5 + x * 5.9}
                cy={5 + y * 1.35}
                r="3"
                fill="currentColor"
              >
                <title>
                  {day(rows[i].date)} · {money(rows[i][key])}
                </title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="pension-axis">
        <small>{day(rows[0].date)}</small>
        {rows.length > 1 && <small>{day(rows.at(-1)!.date)}</small>}
      </div>
    </figure>
  );
}

type Props = {
  revision: number;
  onChanged: () => void;
  onPendingChange: (pending: boolean) => void;
  updateDate?: string;
  emptyUpdates?: boolean;
};
export function Pensions({
  revision,
  onChanged,
  onPendingChange,
  updateDate,
  emptyUpdates,
}: Props) {
  const { funds, error, preferences } = usePensions(revision);
  const { t, day, money, delta, language } = useFigures();
  const readOnly = useFinancialReadOnly();
  const [id, select] = useState<string>();
  const [editor, set] = useState<PensionEditor>();
  const [failure, fail] = useState("");
  const [saved, setSaved] = useState("");
  const fund = funds.find((f) => f.id === id);
  const date = updateDate ?? reportRange("month", new Date()).to;
  const list = updateDate ? funds.filter((f) => !f.closedOn) : funds;
  const current = fund?.snapshots.at(-1);
  function open(next?: PensionEditor) {
    set(next);
    fail("");
    setSaved("");
  }
  async function submit(command: PensionCommand) {
    onPendingChange(true);
    try {
      const result = await write<PensionFund>("/api/pensions", command);
      select(updateDate ? undefined : result.id);
      open();
      if (command.kind === "save") setSaved(result.name);
      onChanged();
    } catch (e) {
      const issue = e instanceof RequestError ? e.errors[0] : undefined;
      if (
        issue?.messageKey === "pensionDecrease" &&
        command.kind === "save" &&
        !command.confirmed
      ) {
        if (window.confirm(t("pensionDecrease")))
          return await submit({ ...command, confirmed: true });
      } else fail(issue ? errorText(language, t, issue) : t("requestFailed"));
    } finally {
      onPendingChange(false);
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
    return (
      error ??
      (preferences && emptyUpdates ? <p>{t("updateAllCurrent")}</p> : null)
    );
  return (
    <section className="pension-page">
      {updateDate ? (
        <h2>{t("pensionFunds")}</h2>
      ) : (
        <h1>{fund?.name ?? t("pensionFunds")}</h1>
      )}
      {error}
      {saved && (
        <p role="status">
          {saved} · {t("pensionSaved")}
        </p>
      )}
      {editor && row ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(pensionCommand(editor, fund));
          }}
        >
          <h2>
            {editor.mode === "fund"
              ? t(fund ? "pensionEdit" : "pensionNew")
              : t(
                  editor.mode === "close"
                    ? "pensionClose"
                    : editor.original
                      ? "pensionEditRow"
                      : "pensionAdd",
                )}
            {updateDate && " · " + fund?.name}
          </h2>
          <p className="field-help">
            {t(editor.mode === "close" ? "pensionCloseHelp" : "pensionHelp")}
          </p>
          <div className="pension-fields">
            {editor.mode === "fund" ? (
              <>
                <label className="field">
                  {t("name")}
                  <input
                    autoFocus
                    required
                    value={editor.name}
                    onChange={(e) => set({ ...editor, name: e.target.value })}
                  />
                </label>
                <label className="field">
                  {t("pensionProvider")}
                  <input
                    value={editor.provider}
                    onChange={(e) =>
                      set({ ...editor, provider: e.target.value })
                    }
                  />
                </label>
                <label className="field">
                  {t("pensionNotes")}
                  <textarea
                    value={editor.notes}
                    onChange={(e) => set({ ...editor, notes: e.target.value })}
                  />
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  {t("date")}
                  <DateInput
                    iso
                    label={t("date")}
                    value={row.date}
                    onChange={(text) => set(editDate(editor, fund!, text))}
                  />
                </label>
                {editor.mode === "close" ? (
                  <label className="field">
                    {t("pensionFinal")} · EUR
                    <input
                      required
                      inputMode="decimal"
                      value={editor.finalWithdrawal}
                      onChange={(e) =>
                        set({ ...editor, finalWithdrawal: e.target.value })
                      }
                    />
                  </label>
                ) : existing ? (
                  <div>
                    {t("pensionDuplicate")}{" "}
                    <button
                      type="button"
                      onClick={() =>
                        open(pensionEditor(fund, "save", chosen, existing))
                      }
                    >
                      {t("updateEditExisting")}
                    </button>
                  </div>
                ) : (
                  (
                    [
                      ["contributions", "pensionContributions"],
                      ["value", "pensionValue"],
                      ["withdrawals", "pensionOptional"],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="field">
                      {t(label)} · EUR
                      <input
                        required={field !== "withdrawals"}
                        inputMode="decimal"
                        value={row[field]}
                        onChange={(e) =>
                          set({
                            ...editor,
                            snapshot: { ...row, [field]: e.target.value },
                          })
                        }
                      />
                      {previous && (
                        <small>
                          {day(previous.date)} · {money(previous[field])}
                        </small>
                      )}
                    </label>
                  ))
                )}
              </>
            )}
          </div>
          {failure && <p role="alert">{failure}</p>}
          <div className="form-actions">
            <button
              className="primary"
              disabled={readOnly || !!(editor.mode === "save" && existing)}
            >
              {t(editor.mode === "close" ? "pensionClose" : "save")}
            </button>
            <button
              type="button"
              onClick={() => {
                open();
                if (updateDate) select(undefined);
              }}
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      ) : fund && !updateDate ? (
        <>
          <p>{[fund.provider, fund.notes].filter(Boolean).join(" · ")}</p>
          <div className="form-actions">
            <button
              onClick={() => {
                select(undefined);
                open();
              }}
            >
              {t("back")}
            </button>
            <button
              disabled={readOnly}
              onClick={() => open(pensionEditor(fund, "fund", date))}
            >
              {t("pensionEdit")}
            </button>
            {fund.closedOn ? (
              <button
                disabled={readOnly}
                onClick={() => void submit({ id: fund.id, kind: "reopen" })}
              >
                {t("pensionReopen")}
              </button>
            ) : (
              <>
                <button
                  className="primary"
                  disabled={readOnly}
                  onClick={() => open(pensionEditor(fund, "save", date))}
                >
                  {t("pensionAdd")}
                </button>
                {current && (
                  <button
                    disabled={readOnly}
                    onClick={() => open(pensionEditor(fund, "close", date))}
                  >
                    {t("pensionClose")}
                  </button>
                )}
              </>
            )}
          </div>
          {current ? (
            <>
              <h2>
                {money(current.value)} · {t("pensionDifference")}{" "}
                {delta(current)}
              </h2>
              <Chart rows={fund.snapshots} />
              <DataTable aria-label={t("pensionSnapshots")}>
                <thead>
                  <tr>
                    {(
                      [
                        "date",
                        "pensionContributions",
                        "pensionValue",
                        "pensionWithdrawals",
                        "pensionDifference",
                      ] as const
                    ).map((key) => (
                      <th
                        key={key}
                        scope="col"
                        className={key === "date" ? undefined : "numeric"}
                      >
                        {t(key)}
                      </th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {fund.snapshots
                    .slice()
                    .reverse()
                    .map((s) => (
                      <tr key={s.date}>
                        <th scope="row">{day(s.date)}</th>
                        <td className="numeric">{money(s.contributions)}</td>
                        <td className="numeric">{money(s.value)}</td>
                        <td className="numeric">{money(s.withdrawals)}</td>
                        <td className="numeric">{delta(s)}</td>
                        <td>
                          <button
                            disabled={readOnly}
                            onClick={() =>
                              open(pensionEditor(fund, "save", date, s))
                            }
                          >
                            {t("edit")}
                          </button>
                          {s.date !== fund.closedOn && (
                            <button
                              disabled={readOnly}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    t("pensionRemove") + " " + day(s.date),
                                  )
                                )
                                  void submit({
                                    id: fund.id,
                                    kind: "delete",
                                    date: s.date,
                                  });
                              }}
                            >
                              {t("delete")}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </DataTable>
            </>
          ) : (
            <p>{t("pensionEmpty")}</p>
          )}
        </>
      ) : (
        <>
          {!updateDate && (
            <>
              <p>{t("pensionHelp")}</p>
              <button
                className="primary"
                disabled={readOnly}
                onClick={() => open(pensionEditor(undefined, "fund", date))}
              >
                {t("pensionNew")}
              </button>
              {!!combined.rows.length && (
                <h2>
                  {t("pensionCombined")} · {money(combined.value)} ·{" "}
                  {t("pensionDifference")} {delta(combined)}
                </h2>
              )}
            </>
          )}
          {list.map((f) => {
            const last = f.snapshots.findLast((s) => s.date <= date);
            return (
              <div key={f.id} className="pension-row">
                <strong>{f.name}</strong>
                {f.provider && <span>{f.provider}</span>}
                {f.closedOn && <span>{t("pensionClosedLabel")}</span>}
                {last ? (
                  <>
                    <span>
                      {day(last.date)} · {money(last.value)}
                    </span>
                    <span>
                      {t("pensionDifference")} {delta(last)}
                    </span>
                  </>
                ) : (
                  t("pensionEmpty")
                )}
                <button
                  disabled={!!updateDate && readOnly}
                  onClick={() => {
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
                </button>
              </div>
            );
          })}
        </>
      )}
      {!editor && failure && <p role="alert">{failure}</p>}
      {!editor && !updateDate && !!funds.length && (
        <p className="field-help">{t("pensionFormula")}</p>
      )}
    </section>
  );
}
