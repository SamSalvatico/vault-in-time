import { DomainError } from "@financial-life/domain/contracts";
import {
  changePension,
  type PensionFund,
  type PensionCommand,
  type PensionSnapshot,
} from "@financial-life/domain/pensions";
import type { Database } from "../database.ts";
import { randomUUID } from "./crypto.ts";

export function listPensions(db: Database): PensionFund[] {
  const funds = db
    .prepare(
      "SELECT id,name,provider,notes,closed_on AS closedOn FROM pension_funds ORDER BY name,id",
    )
    .all() as PensionFund[];
  const byId = new Map(funds.map((f) => [f.id, f]));
  for (const f of funds) f.snapshots = [];
  for (const { fund_id, ...row } of db
    .prepare("SELECT * FROM pension_snapshots ORDER BY fund_id,date")
    .all() as (PensionSnapshot & { fund_id: string })[])
    byId.get(fund_id)!.snapshots.push(row);
  return funds;
}

function localDay() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

export function savePension(db: Database, command: PensionCommand) {
  return db
    .transaction(() => {
      const id = command.id ?? randomUUID();
      const current = listPensions(db).find((f) => f.id === id);
      if (command.id !== undefined && !current)
        throw new DomainError("Unknown pension fund");
      if (command.kind === "fund") {
        const name = command.name.trim();
        if (!name)
          throw new DomainError("Enter a name", 422, [
            { message: "Enter a name", messageKey: "pensionNameRequired" },
          ]);
        db.prepare(
          "INSERT INTO pension_funds(id,name,provider,notes) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,notes=excluded.notes",
        ).run(
          id,
          name,
          command.provider?.trim() ?? "",
          command.notes?.trim() ?? "",
        );
      } else {
        if (!current) throw new DomainError("Unknown pension fund");
        const next = changePension(current, command, localDay());
        if (current.closedOn !== next.closedOn)
          db.prepare("UPDATE pension_funds SET closed_on=? WHERE id=?").run(
            next.closedOn,
            id,
          );
        const removed =
          command.kind === "delete"
            ? command.date
            : command.kind === "save"
              ? command.original
              : undefined;
        if (removed && !next.snapshots.some((s) => s.date === removed))
          db.prepare(
            "DELETE FROM pension_snapshots WHERE fund_id=? AND date=?",
          ).run(id, removed);
        for (const row of next.snapshots) {
          if (current.snapshots.includes(row)) continue;
          db.prepare(
            "INSERT INTO pension_snapshots VALUES(?,?,?,?,?) ON CONFLICT(fund_id,date) DO UPDATE SET contributions=excluded.contributions,value=excluded.value,withdrawals=excluded.withdrawals",
          ).run(id, row.date, row.contributions, row.value, row.withdrawals);
        }
      }
      return listPensions(db).find((f) => f.id === id)!;
    })
    .immediate();
}
export function pensionPreferences(db: Database) {
  const screens = db
    .prepare("SELECT screen FROM pension_preferences WHERE enabled=1")
    .all() as { screen: string }[];
  return {
    overview: screens.some((r) => r.screen === "overview"),
    reports: screens.some((r) => r.screen === "reports"),
  };
}
export function setPensionPreference(
  db: Database,
  screen: "overview" | "reports",
  enabled: boolean,
) {
  db.prepare(
    "INSERT INTO pension_preferences VALUES (?,?) ON CONFLICT(screen) DO UPDATE SET enabled=excluded.enabled",
  ).run(screen, Number(enabled));
}
