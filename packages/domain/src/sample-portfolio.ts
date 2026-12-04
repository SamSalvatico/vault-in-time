// Fictional display data from the first-report guide.
export const samplePortfolio = {
  date: "2026-11-02",
  accountName: "Demo broker",
  total: "780",
  cash: { date: "2026-11-01", balance: "230" },
  investment: {
    name: "Demo World ETF",
    quantity: "5",
    priceDate: "2026-11-02",
    quote: "110",
    value: "550",
  },
} as const;
