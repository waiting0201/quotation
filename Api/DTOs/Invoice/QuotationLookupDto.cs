namespace QuotationApi.DTOs.Invoice;

/// <summary>
/// 報價單下拉選單 DTO
/// 用於 GET /api/invoices/quotations/{customerId}
/// 供建立/編輯發票時選擇對應的報價單
/// </summary>
public class QuotationLookupDto
{
    public Guid ItemId { get; set; }
    public string ItemCode { get; set; } = "";
    public string Name { get; set; } = "";

    /// <summary>稅別：0=稅外加, 1=稅內含, 2=免稅</summary>
    public short? TaxType { get; set; }

    /// <summary>含稅總額（items.total）。稅內含時即為使用者輸入的品項金額加總。</summary>
    public int? Total { get; set; }

    /// <summary>
    /// 稅額（items.tax）。稅外加為外加的 5%，稅內含為由總額反推的內含稅額。
    /// 注意：這不等於開立發票時的稅額 —— 發票稅額一律是 round(未稅金額 * 5%)，
    /// 逐筆捨入後可能與此值相差 1 元，三聯式發票應以請款單顯示的稅額為準。
    /// </summary>
    public int? Tax { get; set; }

    /// <summary>
    /// 未稅金額 = total - tax。開立發票時應填的銷售額基準，
    /// 也是請款單金額欄（invoicedetails.price，一律未稅）的自動帶入值。
    /// </summary>
    public int? PretaxTotal { get; set; }
}
