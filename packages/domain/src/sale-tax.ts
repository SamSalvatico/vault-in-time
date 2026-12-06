import { DomainError, type AssetType } from "./contracts.ts";
import { Decimal } from "./finance.ts";

// Italian Revenue Agency Circular 19/E, 27 June 2014.
export const italianDisposalTaxRules = [{
  effectiveDate: "2014-07-01",
  standardRate: "26",
  publicDebtRate: "12.5",
  fundPublicDebtTaxableFraction: "0.4808",
}] as const;

export const sharedTaxRules = {
  title: "Shared tax rules",
  scope: "Vault In Time uses these rules to estimate tax on sales and redemptions in ordinary taxable brokerage accounts for Italian tax residents.",
  periods: italianDisposalTaxRules.map(rule => {
    const taxableFraction = new Decimal(rule.fundPublicDebtTaxableFraction);
    const fundPublicDebtRate = taxableFraction.times(rule.standardRate).toFixed(2);
    return {
      effectiveDate: rule.effectiveDate,
      rates: { standard: rule.standardRate, publicDebt: rule.publicDebtRate, fundPublicDebt: fundPublicDebtRate, taxableShare: taxableFraction.times(100).toFixed() },
      entries: [
        { title: "Stocks", description: `${rule.standardRate}% of taxable gain for ordinary shares.` },
        {
          title: "Bonds",
          description: `${rule.publicDebtRate}% for qualifying public debt and ${rule.standardRate}% for standard bonds. Enter the bond’s tax eligibility to use these rates.`,
        },
        {
          title: "ETFs and funds",
          description: [
            `For eligible funds, the app applies ${rule.standardRate}% to the ordinary portion of the gain.`,
            `The qualifying public-debt portion is taxed at about ${fundPublicDebtRate}% (${rule.standardRate}% on ${taxableFraction.times(100)}% of that portion).`,
            "Enter the reported qualifying public-debt share. The estimate excludes trading fees from taxable gain.",
          ].join(" "),
        },
      ],
    };
  }),
  manual: {
    title: "Certificates, ETCs, and ETNs",
    description: "Enter a manual rate to estimate disposal tax for these asset types.",
  },
};

export type SaleTaxRates = Partial<Record<AssetType, string>>;
export type SaleTaxRateChanges = Partial<Record<AssetType, string | null>>;
export type InstrumentTaxSetting = {
  effectiveDate: string;
  mode: "default" | "manual";
  manualRate: string | null;
  bondEligibility: "qualifying" | "standard" | null;
  qualifyingPublicDebtShare: string | null;
};
export type TaxResidence = { country: "IT" | null };
export type SaleTaxEstimate = {
  transactionId: string;
  netProceeds: string;
  grossProceeds: string | null;
  actualSettlement: string | null;
  proceedsSource: "entered" | "quote" | null;
  allocatedCost: string;
  profitLoss: string;
  taxableGain: string | null;
  feeTreatment: "deduct" | "exclude" | null;
  missingInput: string | null;
  rate: string | null;
  rateSource: "instrument" | "asset-type" | null;
  estimatedTax: string | null;
};

export function estimateSaleTaxForGain(gain: string, rate: string): string {
  return Decimal.max(gain, 0).times(rate).div(100).toFixed(2);
}

export function normalizeSaleTaxRate(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 1000 || !/^\d+(?:\.\d+)?$/.test(value) || new Decimal(value).gt(100)) {
    const message = "Enter a sale tax rate from 0% through 100%.";
    throw new DomainError(message, 422, [{ field, message }]);
  }
  return new Decimal(value).toFixed();
}
