export interface InvoiceListItem {
  invoiceId: string;
  invoiceCode: string;
  customerId: number;
  customerName: string;
  requestDate: string;
  tax: number;       // 稅額合計（所有明細稅額之和）
  total: number;     // 金額合計（所有明細 price 之和）
  status: number;    // 0=已開, 1=已寄出, 2=已入帳, 3=作廢
  createDate: string;
  hasIncomes: boolean;
}

export interface InvoiceDetail {
  invoiceDetailId: string | null;
  itemId: string | null;
  itemCode?: string;
  itemName?: string;
  itemTaxType?: number;
  invoiceType: number | null;  // 0=二聯, 1=三聯
  invoiceDate: string | null;
  invoiceNumber: string;
  price: number | null;
  tax?: number;
  remark: string;
  freq?: number;
}

export interface InvoiceDetailResponse {
  invoiceId: string;
  invoiceCode: string;
  customerId: number | null;
  customerName: string;
  requestDate: string | null;
  remark: string;
  tax: number;
  total: number;
  status: number;
  createDate: string;
  details: InvoiceDetail[];
}

export interface InvoiceCreateUpdateDto {
  customerId: number | null;
  requestDate: string | null;
  remark: string;
  status: number;
  details: {
    invoiceDetailId: string | null;
    itemId: string | null;
    invoiceType: number | null;
    invoiceDate: string | null;
    invoiceNumber: string;
    price: number | null;
    remark: string;
  }[];
}

export interface QuotationLookup {
  itemId: string;
  itemCode: string;
  name: string;
  /** 稅別：0=稅外加 1=稅內含 2=免稅 */
  taxType: number | null;
  /** 含稅總額（items.total） */
  total: number | null;
  /**
   * 報價單稅額（items.tax）。
   * 注意：**不等於**開立發票時的稅額 —— 發票稅額一律是 round(未稅 × 5%)，
   * 稅內含因二次捨入可能相差 1 元，三聯式發票應以請款單顯示的稅額為準。
   */
  tax: number | null;
  /** 未稅金額 = total - tax，開立發票的銷售額基準，也是請款金額欄的自動帶入值 */
  pretaxTotal: number | null;
}

export interface CustomerLookup {
  customerId: number;
  name: string;
  code: string;
}
