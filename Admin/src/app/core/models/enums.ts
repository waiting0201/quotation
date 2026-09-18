export enum QuotationStatus {
  Quoted = 0,
  Contracted = 1,
  Closed = 2,
  Cancelled = 3,
}

export enum InvoiceStatus {
  Opened = 0,
  Sent = 1,
  Received = 2,
  Voided = 3,
}

export enum InvoiceType {
  TwoCopy = 0,
  ThreeCopy = 1,
}

export enum TaxType {
  Exclusive = 0,
  Inclusive = 1,
  Exempt = 2,
}

/**
 * 稅別顯示名稱與 CSS 語意 key。
 * 顏色由各 feature 的 scss 自行定義（tax-{{key}} / tax-chip--{{key}}），
 * core 不該知道展示層用的是 badge 還是 chip。
 */
export const TAX_TYPE_META: Record<number, { label: string; key: string }> = {
  [TaxType.Exclusive]: { label: '稅外加', key: 'extra' },
  [TaxType.Inclusive]: { label: '稅內含', key: 'included' },
  [TaxType.Exempt]:    { label: '免稅',   key: 'exempt' },
};

export function taxTypeLabel(taxType: number | null | undefined): string {
  return taxType == null ? '—' : (TAX_TYPE_META[taxType]?.label ?? '—');
}

export function taxTypeKey(taxType: number | null | undefined): string {
  return taxType == null ? '' : (TAX_TYPE_META[taxType]?.key ?? '');
}

/**
 * 「已收訖」判定容差（新台幣元）。
 *
 * 報價單整張捨入的 total，與逐筆請款明細捨入後的稅額加總，可能相差幾元。
 * 這只會發生在**稅內含**：未稅 = round(total / 1.05) 再乘 5% 是二次捨入，
 * 1 萬~100 萬區間約 4.76% 的金額會差 ±1 元。
 * 稅外加不會有殘差 —— 報價單與請款單兩端都是同一個 round(未稅 × 5%)。
 *
 * 後端 Api/Services/ItemSettlementService.cs 的 SettlementTolerance 用同一個值判斷
 * 自動結案；前端若不套用，會出現「已結案卻顯示未收餘額 NT$1」的矛盾。
 * **兩邊必須保持一致**，改動時請同步更新。
 */
export const SETTLEMENT_TOLERANCE = 5;

/** 是否已收訖（含容差）。完全未收款或總額無效時為 false。 */
export function isSettled(
  total: number | null | undefined,
  income: number | null | undefined
): boolean {
  const t = total ?? 0;
  const i = income ?? 0;
  if (t <= 0 || i <= 0) return false;
  return i + SETTLEMENT_TOLERANCE >= t;
}

/** 未收餘額；差額在容差內或溢收時回傳 0。 */
export function outstandingAmount(
  total: number | null | undefined,
  income: number | null | undefined
): number {
  const remaining = (total ?? 0) - (income ?? 0);
  return remaining > SETTLEMENT_TOLERANCE ? remaining : 0;
}
