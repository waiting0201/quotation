import {
  Component,
  inject,
  signal,
  computed,
  OnInit,
  DestroyRef,
  ElementRef,
  HostListener,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  ReactiveFormsModule,
  FormBuilder,
  FormGroup,
  FormArray,
  AbstractControl,
  Validators,
} from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { InvoiceApiService } from '../../services/invoice-api.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { QuotationLookup, CustomerLookup } from '../../models/invoice.model';
import {
  taxTypeLabel,
  taxTypeKey,
  SETTLEMENT_TOLERANCE,
} from '../../../../core/models/enums';

// 取得今天的 YYYY-MM-DD（Asia/Taipei）
function getTodayString(): string {
  const now = new Date(
    new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' })
  );
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

@Component({
  selector: 'app-invoice-form',
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: './invoice-form.component.html',
  styleUrl: './invoice-form.component.scss',
})
export class InvoiceFormComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly invoiceApi = inject(InvoiceApiService);
  private readonly notify = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  // ─── State ────────────────────────────────────────────────────────────────
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly invoiceId = signal<string | null>(null);
  readonly customers = signal<CustomerLookup[]>([]);
  readonly quotations = signal<QuotationLookup[]>([]);

  /** itemId → 報價單，避免每次變更偵測都對 quotations() 做 O(n) find */
  readonly quotationMap = computed(
    () => new Map(this.quotations().map((q) => [q.itemId, q]))
  );
  readonly quotationsLoading = signal(false);

  readonly isEditMode = computed(() => this.invoiceId() !== null);
  readonly pageTitle = computed(() => this.isEditMode() ? '編輯請款' : '新增請款');

  // ─── Customer searchable dropdown ───────────────────────────────────────
  private readonly elRef = inject(ElementRef);
  readonly customerSearch = signal('');
  readonly customerDropdownOpen = signal(false);
  readonly filteredCustomers = computed(() => {
    const keyword = this.customerSearch().trim().toLowerCase();
    const all = this.customers();
    if (!keyword) return all;
    return all.filter(
      (c) =>
        c.name.toLowerCase().includes(keyword) ||
        c.code.toLowerCase().includes(keyword)
    );
  });
  readonly selectedCustomerName = signal('');

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const dropdown = this.elRef.nativeElement.querySelector('.customer-dropdown');
    if (dropdown && !dropdown.contains(event.target as Node)) {
      this.customerDropdownOpen.set(false);
    }
  }

  // ─── Form ─────────────────────────────────────────────────────────────────
  form!: FormGroup;

  ngOnInit(): void {
    const today = getTodayString();

    this.form = this.fb.group({
      customerId: [null as number | null, Validators.required],
      requestDate: [today, Validators.required],
      status: [0],
      remark: [''],
      details: this.fb.array([]),
    });

    // 先載入客戶下拉，完成後再載入發票資料（編輯模式）
    this.loading.set(true);
    this._loadCustomers(() => {
      const idParam = this.route.snapshot.paramMap.get('id');
      if (idParam) {
        this.invoiceId.set(idParam);
        this._loadInvoice(idParam);
        return;
      }
      this.loading.set(false);
    });
  }

  // ─── Details FormArray ────────────────────────────────────────────────────
  get details(): FormArray {
    return this.form.get('details') as FormArray;
  }

  addDetail(): void {
    this.details.push(
      this._createDetailGroup({
        invoiceDetailId: null,
        itemId: null,
        itemTaxType: null,
        invoiceType: 0,
        invoiceDate: getTodayString(),
        invoiceNumber: '',
        price: null,
        remark: '',
      })
    );
  }

  // 建立一筆明細 FormGroup，並監聽報價單變更以同步該列稅別（供即時算稅）
  private _createDetailGroup(data: {
    invoiceDetailId: string | null;
    itemId: string | null;
    itemTaxType: number | null;
    invoiceType: number | null;
    invoiceDate: string | null;
    invoiceNumber: string;
    price: number | null;
    remark: string;
  }): FormGroup {
    const group = this.fb.group({
      invoiceDetailId: [data.invoiceDetailId],
      itemId: [data.itemId],
      // 隱藏欄位：僅供前端即時算稅，不送後端（後端依關聯報價單重算）
      itemTaxType: [data.itemTaxType],
      // 隱藏欄位：記錄最近一次「自動帶入」的金額，用來判斷使用者是否已手動改過。
      // 同樣不送後端 —— onSave() 是逐欄位 map，不要改成展開整個 group。
      autoFilledPrice: [null as number | null],
      invoiceType: [data.invoiceType ?? 0],
      invoiceDate: [data.invoiceDate ?? getTodayString()],
      invoiceNumber: [data.invoiceNumber ?? ''],
      price: [data.price as number | null, Validators.required],
      remark: [data.remark ?? ''],
    });

    // 注意：訂閱刻意註冊在 group 建立「之後」，所以初始值不會觸發 valueChanges。
    // 編輯模式的 _populateDetails() 因此不會誤觸發自動帶入、覆蓋掉已存檔的金額。
    // 若日後要把訂閱搬到前面，必須另外處理這個情境。
    group
      .get('itemId')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((itemId) => {
        const quot = this.quotationMap().get(itemId as string) ?? null;
        group
          .get('itemTaxType')!
          .setValue(quot?.taxType ?? null, { emitEvent: false });
        this._autoFillPrice(group, quot);
      });

    return group;
  }

  /**
   * 選到報價單時自動把「未稅金額」帶進金額欄。
   *
   * 報價單的品項金額在稅內含時是含稅的，而請款明細的 price 一律是未稅，
   * 直接照抄報價單金額會多請 5%。這裡先把正確的未稅值填好，使用者要分期再自行改。
   *
   * 不覆蓋使用者手動輸入的值：以 autoFilledPrice 記住上次自動帶入的數字，
   * 只有「金額為空」或「金額仍等於上次自動帶入值」才會動它。
   */
  private _autoFillPrice(group: FormGroup, quot: QuotationLookup | null): void {
    const priceCtrl = group.get('price')!;
    const autoCtrl = group.get('autoFilledPrice')!;
    const current = priceCtrl.value;

    const isEmpty = current === null || current === '' || Number(current) === 0;
    const stillAuto =
      autoCtrl.value !== null && Number(current) === Number(autoCtrl.value);

    // 使用者自己打過金額（分期請款等）→ 不覆蓋，改由資訊列的「帶入未稅價」按鈕手動觸發
    if (!isEmpty && !stillAuto) return;

    const pretax = quot?.pretaxTotal ?? null;

    // 取消選取報價單（含換客戶時 patch itemId: null）：只清掉先前自動帶入的殘值
    if (pretax === null) {
      if (stillAuto) priceCtrl.setValue(null);
      autoCtrl.setValue(null, { emitEvent: false });
      return;
    }

    priceCtrl.setValue(pretax);
    autoCtrl.setValue(pretax, { emitEvent: false });
  }

  /** 資訊列的「帶入未稅價」按鈕：使用者明確要求，無條件覆蓋 */
  fillPretax(index: number): void {
    const group = this.details.at(index) as FormGroup;
    const quot = this.selectedQuotation(group);
    if (!quot || quot.pretaxTotal === null) return;

    group.get('price')!.setValue(quot.pretaxTotal);
    group.get('autoFilledPrice')!.setValue(quot.pretaxTotal, { emitEvent: false });
  }

  /** 該明細目前選到的報價單 */
  selectedQuotation(ctrl: AbstractControl): QuotationLookup | null {
    const id = ctrl.get('itemId')?.value;
    return id ? this.quotationMap().get(id) ?? null : null;
  }

  taxLabel(taxType: number | null): string {
    return taxTypeLabel(taxType);
  }

  taxKey(taxType: number | null): string {
    return taxTypeKey(taxType);
  }

  removeDetail(index: number): void {
    this.details.removeAt(index);
  }

  // ─── Customer searchable dropdown handlers ──────────────────────────────
  onCustomerSearchInput(value: string): void {
    this.customerSearch.set(value);
    this.customerDropdownOpen.set(true);
  }

  onCustomerSearchFocus(): void {
    this.customerDropdownOpen.set(true);
  }

  selectCustomer(customer: CustomerLookup): void {
    this.form.get('customerId')!.setValue(customer.customerId);
    this.selectedCustomerName.set(customer.name);
    this.customerSearch.set('');
    this.customerDropdownOpen.set(false);
    this._onCustomerChanged(customer.customerId);
  }

  clearCustomer(): void {
    this.form.get('customerId')!.setValue(null);
    this.selectedCustomerName.set('');
    this.customerSearch.set('');
    this._onCustomerChanged(null);
  }

  private _onCustomerChanged(customerId: number | null): void {
    // 清除現有明細的報價單選擇
    for (let i = 0; i < this.details.length; i++) {
      this.details.at(i).patchValue({ itemId: null });
    }
    this.quotations.set([]);

    if (customerId) {
      this.quotationsLoading.set(true);
      this.invoiceApi
        .getCustomerQuotations(customerId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => {
            this.quotations.set(res.data);
            this.quotationsLoading.set(false);
          },
          error: () => {
            this.notify.error('載入報價單失敗');
            this.quotationsLoading.set(false);
          },
        });
    }
  }

  // ─── Load data ────────────────────────────────────────────────────────────
  private _loadCustomers(onComplete: () => void): void {
    this.invoiceApi
      .getCustomers()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.customers.set(res.data);
          onComplete();
        },
        error: () => {
          this.notify.error('載入客戶資料失敗');
          this.loading.set(false);
        },
      });
  }

  private _loadInvoice(id: string): void {
    this.invoiceApi
      .getById(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          const inv = res.data;

          this.form.patchValue({
            customerId: inv.customerId,
            requestDate: inv.requestDate
              ? inv.requestDate.substring(0, 10)
              : getTodayString(),
            status: inv.status,
            remark: inv.remark ?? '',
          });
          this.selectedCustomerName.set(inv.customerName ?? '');

          // 載入客戶的報價單後再填入明細
          if (inv.customerId) {
            this.invoiceApi
              .getCustomerQuotations(inv.customerId)
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe({
                next: (quotRes) => {
                  this.quotations.set(quotRes.data);
                  this._populateDetails(inv.details);
                  this.loading.set(false);
                },
                error: () => {
                  // 即使報價單載入失敗，仍填入明細
                  this._populateDetails(inv.details);
                  this.loading.set(false);
                },
              });
          } else {
            this._populateDetails(inv.details);
            this.loading.set(false);
          }
        },
        error: () => {
          this.notify.error('載入請款資料失敗');
          this.loading.set(false);
          this.router.navigate(['/invoice']);
        },
      });
  }

  private _populateDetails(
    details: {
      invoiceDetailId: string | null;
      itemId: string | null;
      itemTaxType?: number;
      invoiceType: number | null;
      invoiceDate: string | null;
      invoiceNumber: string;
      price: number | null;
      remark: string;
    }[]
  ): void {
    this.details.clear();
    for (const d of details) {
      this.details.push(
        this._createDetailGroup({
          invoiceDetailId: d.invoiceDetailId,
          itemId: d.itemId,
          itemTaxType: d.itemTaxType ?? null,
          invoiceType: d.invoiceType ?? 0,
          invoiceDate: d.invoiceDate
            ? d.invoiceDate.substring(0, 10)
            : getTodayString(),
          invoiceNumber: d.invoiceNumber ?? '',
          price: d.price,
          remark: d.remark ?? '',
        })
      );
    }
  }

  // ─── Tax calculation（與後端 InvoiceService.CalculateTax 一致）──────────────
  // .NET Math.Round 使用 banker's rounding（四捨六入五成雙），此處比照避免預覽與存檔不一致
  private _roundHalfToEven(value: number): number {
    const floor = Math.floor(value);
    const diff = value - floor;
    if (diff > 0.5) return floor + 1;
    if (diff < 0.5) return floor;
    return floor % 2 === 0 ? floor : floor + 1;
  }

  // 單筆明細稅額：依關聯報價單稅別 0=稅外加 1=稅內含 2/無=免稅
  // 0 與 1 算法相同 —— 明細輸入的 price 是「未稅金額」，稅額一律外加 5%；
  // 稅別只影響報價單標頭如何由總價反推未稅，不影響請款明細。
  // 需與後端 InvoiceService.CalculateTax 保持一致。
  rowTax(ctrl: AbstractControl): number {
    const price = Number(ctrl.get('price')?.value) || 0;
    if (price <= 0) return 0;
    switch (ctrl.get('itemTaxType')?.value) {
      case 0:
      case 1:
        return this._roundHalfToEven(price * 0.05);
      default:
        return 0;
    }
  }

  /** 本列含稅小計 = 未稅金額 + 稅額。開三聯式發票的「總計」欄。 */
  rowGrandTotal(ctrl: AbstractControl): number {
    return (Number(ctrl.get('price')?.value) || 0) + this.rowTax(ctrl);
  }

  /**
   * 本列含稅小計與報價單含稅總額的捨入殘差；沒有殘差或差距過大時回 null。
   *
   * 稅內含的未稅 = round(total / 1.05)，再乘 5% 是二次捨入，不一定湊回 total，
   * 1 萬~100 萬區間約 4.76% 的金額會差 ±1 元。後端 SettlementTolerance 會吸收，
   * 這裡只是告訴使用者這 1 元是正常的、不用回頭改報價單。
   * 差距超過容差通常代表是分期請款，就不是捨入問題，不顯示。
   */
  rowRoundingDiff(ctrl: AbstractControl, quot: QuotationLookup): number | null {
    if (quot.total === null) return null;
    const diff = this.rowGrandTotal(ctrl) - quot.total;
    return diff !== 0 && Math.abs(diff) <= SETTLEMENT_TOLERANCE ? diff : null;
  }

  /**
   * 防呆：輸入的金額疑似填成「含稅總額」。
   *
   * 這是稅內含最容易踩的坑 —— 報價單上看到的品項金額就是含稅金額，
   * 直接照抄到請款單會被再加一次 5%，等於多請了一次稅。
   * 只是提示，不是 validator，不阻擋存檔（金額真的等於含稅值也可能是合理的）。
   */
  looksLikeTaxIncluded(ctrl: AbstractControl, quot: QuotationLookup): boolean {
    const price = Number(ctrl.get('price')?.value) || 0;
    if (!quot.total || !quot.tax || quot.tax <= 0) return false;
    return Math.abs(price - quot.total) <= 2 && price !== quot.pretaxTotal;
  }

  // ─── Computed totals ──────────────────────────────────────────────────────
  // 合計金額（未稅之和）
  get subtotal(): number {
    return this.details.controls.reduce((sum, ctrl) => {
      const price = ctrl.get('price')?.value;
      return sum + (Number(price) || 0);
    }, 0);
  }

  // 合計稅額
  get totalTax(): number {
    return this.details.controls.reduce(
      (sum, ctrl) => sum + this.rowTax(ctrl),
      0
    );
  }

  // 總額（含稅）= 合計金額 + 合計稅額
  get grandTotal(): number {
    return this.subtotal + this.totalTax;
  }

  // ─── Save ─────────────────────────────────────────────────────────────────
  onSave(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const v = this.form.value;
    const dto = {
      customerId: v.customerId ? Number(v.customerId) : null,
      requestDate: v.requestDate || null,
      remark: v.remark?.trim() || '',
      status: Number(v.status ?? 0),
      details: (v.details ?? []).map((d: any) => ({
        invoiceDetailId: d.invoiceDetailId || null,
        itemId: d.itemId || null,
        invoiceType: d.invoiceType !== null ? Number(d.invoiceType) : null,
        invoiceDate: d.invoiceDate || null,
        invoiceNumber: d.invoiceNumber?.trim() || '',
        price: d.price !== null && d.price !== '' ? Number(d.price) : null,
        remark: d.remark?.trim() || '',
      })),
    };

    this.saving.set(true);
    const id = this.invoiceId();
    const request$ = id
      ? this.invoiceApi.update(id, dto)
      : this.invoiceApi.create(dto);

    request$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notify.success(id ? '請款更新成功' : '請款新增成功');
          this.saving.set(false);
          this.router.navigate(['/invoice']);
        },
        error: () => {
          this.notify.error(id ? '更新請款失敗' : '新增請款失敗');
          this.saving.set(false);
        },
      });
  }

  onCancel(): void {
    this.router.navigate(['/invoice']);
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────
  get requestDateControl() {
    return this.form.get('requestDate')!;
  }

  get customerIdInvalid(): boolean {
    const ctrl = this.form.get('customerId')!;
    return ctrl.invalid && ctrl.touched;
  }

  get requestDateInvalid(): boolean {
    return this.requestDateControl.invalid && this.requestDateControl.touched;
  }

  isDetailPriceInvalid(index: number): boolean {
    const ctrl = this.details.at(index).get('price')!;
    return ctrl.invalid && ctrl.touched;
  }

  formatCurrency(value: number): string {
    return new Intl.NumberFormat('zh-TW').format(value);
  }
}
