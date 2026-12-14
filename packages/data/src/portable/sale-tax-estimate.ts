import { DomainError, type AssetType, type Instrument, type Transaction } from "@financial-life/domain/contracts";
import { advanceHolding, Decimal, disposalAmounts, openingHolding, settlementTotal, type HoldingState } from "@financial-life/domain/finance";
import { estimateSaleTaxForGain, italianDisposalTaxRules, type InstrumentTaxSetting, type SaleTaxEstimate } from "@financial-life/domain/sale-tax";
import type { Database } from "../database.ts";
import { listRecords, transactionHistoryThroughSale } from "./records.ts";
import { instrumentTaxSettingAt, taxResidence } from "./sale-tax.ts";

type InstrumentTaxIdentity = Pick<Instrument, "id" | "assetType" | "quotation">;
type ResolvedRule = {
  rate: string;
  rateSource: "asset-type" | "instrument";
  feeTreatment: "deduct" | "exclude";
};

type DisposalRule = ResolvedRule | { missingInput: string };

function resolveRule(assetType: AssetType, date: string, setting?: InstrumentTaxSetting): DisposalRule {
  if (setting?.mode === "manual") {
    if (setting.manualRate === null) return { missingInput: "Enter a manual rate for the disposal date." };
    return { rate: setting.manualRate, rateSource: "instrument", feeTreatment: "deduct" } as const;
  }
  const rule = italianDisposalTaxRules.findLast(entry => entry.effectiveDate <= date);
  if (!rule) return { missingInput: "Default tax rules are unavailable for the disposal date. Enter a manual rate." };
  const standard = { rate: rule.standardRate, rateSource: "asset-type", feeTreatment: "deduct" } as const;
  switch (assetType) {
    case "stock":
      return standard;
    case "bond":
      if (!setting?.bondEligibility) return { missingInput: "Enter the bond tax eligibility for the disposal date." };
      return { ...standard, rate: setting.bondEligibility === "qualifying" ? rule.publicDebtRate : rule.standardRate };
    case "etf":
    case "fund": {
      const share = setting?.qualifyingPublicDebtShare;
      if (share == null) return { missingInput: "Enter the qualifying public-debt share for the disposal date if this fund is eligible. For other funds, use a manual rate." };
      const publicDebtFraction = new Decimal(share).div(100);
      const rate = new Decimal(1).minus(publicDebtFraction)
        .plus(publicDebtFraction.times(rule.fundPublicDebtTaxableFraction)).times(rule.standardRate);
      return { ...standard, rate: rate.toString(), feeTreatment: "exclude" } as const;
    }
    default:
      return { missingInput: "Choose manual tax and enter a rate for the disposal date." };
  }
}

export function disposalTaxEstimates(
  db: Database,
  instrument: InstrumentTaxIdentity,
  history: Transaction[],
  selected: ReadonlySet<string>,
): Map<string, SaleTaxEstimate> {
  const estimates = new Map<string, SaleTaxEstimate>();
  if (!selected.size) return estimates;

  const { quotation, assetType } = instrument;
  const declared = taxResidence(db).country === "IT";
  const { hasLegacyRate, hasTaxHistory } = db.prepare(`SELECT
    (EXISTS(SELECT 1 FROM sale_tax_instrument_overrides WHERE instrument_id=?)
      OR EXISTS(SELECT 1 FROM sale_tax_default_rates WHERE asset_type=?)) AS hasLegacyRate,
    EXISTS(SELECT 1 FROM instrument_tax_settings WHERE instrument_id=?) AS hasTaxHistory`)
    .get(instrument.id, assetType, instrument.id) as { hasLegacyRate: number; hasTaxHistory: number };
  const brokers = new Set((db.prepare("SELECT id FROM accounts WHERE kind='broker'").all() as { id: string }[]).map(row => row.id));
  const combined = new Set((db.prepare("SELECT source_id AS id FROM bond_actual_links WHERE source_kind='redemption' AND combined=1")
    .all() as { id: string }[]).map(row => row.id));

  function ruleForTrade(trade: Transaction): DisposalRule {
    if (!declared) return { missingInput: "Declare the dataset tax residence in Settings." };
    if (!brokers.has(trade.accountId)) return { missingInput: "An ordinary taxable brokerage account is required." };
    const setting = hasTaxHistory ? instrumentTaxSettingAt(db, instrument.id, trade.date) : undefined;
    if (!setting && hasLegacyRate) return { missingInput: "Migrate the legacy tax settings for this instrument." };
    if (!setting && hasTaxHistory) return { missingInput: "Enter instrument tax treatment for the disposal date." };
    return resolveRule(assetType, trade.date, setting);
  }

  type Basis = { tracked: HoldingState; feeExcluded: HoldingState };
  const empty = openingHolding();
  const byAccount = new Map<string, Basis>(listRecords(db, "openingPositions")
    .filter(position => position.instrumentId === instrument.id)
    .map(position => {
      const state = openingHolding(position);
      return [position.accountId, { tracked: state, feeExcluded: state }];
    }));
  const usesFundBasis = declared && (assetType === "etf" || assetType === "fund");
  // History is in transaction order. Replay each account once for all selected disposals.
  for (const trade of history) {
    const before = byAccount.get(trade.accountId) ?? {
      tracked: empty, feeExcluded: empty,
    };
    const tracked = advanceHolding(before.tracked, trade, quotation);
    const feeExcluded = usesFundBasis ? advanceHolding(before.feeExcluded, {
      ...trade,
      fee: "0",
      actualTotal: trade.action === "buy" && trade.actualTotal !== null
        ? Decimal.max(0, new Decimal(trade.actualTotal).minus(trade.fee)).toString() : trade.actualTotal,
    }, quotation) : tracked;
    byAccount.set(trade.accountId, { tracked, feeExcluded });

    if (trade.action === "buy" || !selected.has(trade.id)) continue;
    const amounts = disposalAmounts(before.tracked, tracked, trade, quotation);
    const entered = trade.grossDisposalProceeds;
    const isCombined = combined.has(trade.id);
    const grossProceeds = entered ?? (trade.actualTotal === null && !isCombined
      ? settlementTotal({ ...trade, fee: "0" }, quotation) : null);
    const estimate: SaleTaxEstimate = {
      transactionId: trade.id,
      ...amounts,
      grossProceeds,
      actualSettlement: trade.actualTotal,
      proceedsSource: entered != null ? "entered" : grossProceeds === null ? null : "quote",
      taxableGain: null,
      feeTreatment: null,
      rate: null,
      rateSource: null,
      estimatedTax: null,
      missingInput: null,
    };
    const rule = ruleForTrade(trade);
    if ("missingInput" in rule) estimate.missingInput = rule.missingInput;
    else {
      Object.assign(estimate, rule);
      if (grossProceeds === null) {
        estimate.missingInput = isCombined ? "Enter the principal proceeds before withholding and fees."
          : "Enter disposal proceeds before withholding and fees.";
      } else {
        const taxableGain = rule.feeTreatment === "exclude"
          ? new Decimal(grossProceeds).minus(new Decimal(before.feeExcluded.remainingCost).minus(feeExcluded.remainingCost))
          : new Decimal(grossProceeds).minus(amounts.allocatedCost).minus(trade.fee);
        estimate.taxableGain = taxableGain.toString();
        estimate.estimatedTax = estimateSaleTaxForGain(estimate.taxableGain, rule.rate);
      }
    }
    estimates.set(trade.id, estimate);
    if (estimates.size === selected.size) break;
  }
  return estimates;
}

export function saleTaxEstimate(db: Database, id: string): SaleTaxEstimate {
  return db.transaction((): SaleTaxEstimate => {
    const history = transactionHistoryThroughSale(db, id);
    const sale = history.at(-1);
    if (!sale) throw new DomainError("Saved sale or redemption not found.", 404);
    const instrument = db.prepare("SELECT id, asset_type AS assetType, quotation FROM instruments WHERE id=?")
      .get(sale.instrumentId) as InstrumentTaxIdentity;
    return disposalTaxEstimates(db, instrument, history, new Set([id])).get(id)!;
  })();
}
