import { Component, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { SwapService } from '../../services/swap.service';
import {
  StablecoinCurrency,
  SwapRequest,
  SwapResponse,
  WebhookPayload,
  WalletInfo,
} from '../../models/swap.models';

type SwapState = 'idle' | 'submitting' | 'pending' | 'settling' | 'settled' | 'error';

@Component({
  selector: 'app-swap-form',
  templateUrl: './swap-form.component.html',
  styleUrls: ['./swap-form.component.css'],
})
export class SwapFormComponent implements OnInit {
  swapForm!: FormGroup;
  state: SwapState = 'idle';
  swapResponse: SwapResponse | null = null;
  webhookPayload: WebhookPayload | null = null;
  webhookVerified = false;
  errorMessage = '';

  // Live BitGo wallet info fetched on load, proves the custody layer is real
  walletInfo: WalletInfo | null = null;
  walletError = false;
  lastIdempotencyKey = '';

  readonly currencies: StablecoinCurrency[] = ['USDC', 'PYUSD', 'USDG'];
  // The funding source is always USDC. That's the wallet we hold on BitGo.
  // TBMC's clearinghouse handles delivery of the destination stablecoin.
  readonly fromCurrency: StablecoinCurrency = 'USDC';

  constructor(
    private fb: FormBuilder,
    private swapService: SwapService,
  ) {}

  ngOnInit(): void {
    this.swapForm = this.fb.group({
      amount: [null, [Validators.required, Validators.min(0.01)]],
      fromCurrency: [this.fromCurrency],  // locked, always USDC
      toCurrency: ['PYUSD', Validators.required],
      invoiceRef: ['', [
        Validators.required,
        Validators.pattern(/^[A-Z0-9\-]+$/i),
        Validators.maxLength(64),
      ]],
    });

    // Ping BitGo on load to confirm the custody connection is live.
    // This call goes: Angular → Express server → BitGo API → back.
    this.swapService.getWalletInfo().subscribe({
      next: (info) => { this.walletInfo = info; },
      error: () => { this.walletError = true; },
    });
  }

  get toCurrencies(): StablecoinCurrency[] {
    return this.currencies.filter((c) => c !== this.fromCurrency);
  }

  get requestPreview(): string {
    const v = this.swapForm.value;
    return JSON.stringify({
      from_currency: v.fromCurrency,
      to_currency: v.toCurrency,
      amount: v.amount,
      invoice_ref: v.invoiceRef,
    }, null, 2);
  }

  submitSwap(): void {
    if (this.swapForm.invalid) {
      this.swapForm.markAllAsTouched();
      return;
    }

    this.state = 'submitting';
    this.swapResponse = null;
    this.webhookPayload = null;
    this.errorMessage = '';

    this.lastIdempotencyKey = this.swapService.generateIdempotencyKey();
    const request: SwapRequest = {
      ...this.swapForm.value,
      idempotencyKey: this.lastIdempotencyKey,
    };

    this.swapService.submitSwap(request).subscribe({
      next: (response) => {
        this.swapResponse = response;
        this.state = 'pending';
        // After a short delay simulating TBMC routing the swap through BitGo,
        // call the settle endpoint, which calls BitGo, signs the payload,
        // and returns the reconciliation record
        setTimeout(() => this.settle(response.transaction_id), 2500);
      },
      error: (err: Error) => {
        this.state = 'error';
        this.errorMessage = err.message;
      },
    });
  }

  private settle(transactionId: string): void {
    this.state = 'settling';
    this.swapService.triggerSettlement(transactionId).subscribe({
      next: (payload) => {
        // Verify the HMAC-SHA256 signature server-side before accepting the payload.
        // This is the step that prevents forged webhooks from injecting fake
        // "settled" records into your reconciliation system.
        this.swapService.verifyWebhookSignature(payload).subscribe((valid) => {
          this.webhookVerified = valid;
          if (valid) {
            this.webhookPayload = payload;
            this.state = 'settled';
          } else {
            this.state = 'error';
            this.errorMessage = 'Webhook signature verification failed. Payload rejected.';
          }
        });
      },
      error: (err: Error) => {
        this.state = 'error';
        this.errorMessage = err.message;
      },
    });
  }

  resetForm(): void {
    this.state = 'idle';
    this.swapResponse = null;
    this.webhookPayload = null;
    this.webhookVerified = false;
    this.errorMessage = '';
    this.lastIdempotencyKey = '';
    this.swapForm.reset({ fromCurrency: 'USDC', toCurrency: 'PYUSD' });
  }

  get webhookJson(): string {
    return JSON.stringify(this.webhookPayload, null, 2);
  }

  get isLoading(): boolean {
    return this.state === 'submitting' || this.state === 'pending' || this.state === 'settling';
  }
}
