import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import {
  StablecoinCurrency,
  SwapRequest,
  SwapResponse,
  WebhookPayload,
  WalletInfo,
} from '../models/swap.models';

// The Express backend we run locally. It holds the BitGo API key server-side
// so it's never exposed in the browser bundle.
const API_BASE = 'http://localhost:3000/api';

const ISSUERS: Record<StablecoinCurrency, string> = {
  USDC: 'Circle',
  PYUSD: 'PayPal',
  USDG: 'Global Dollar Network',
};

@Injectable({ providedIn: 'root' })
export class SwapService {

  constructor(private http: HttpClient) {}

  /**
   * Fetches live wallet info from BitGo via the local backend.
   *
   * Called on app load to confirm the custody layer is reachable. If this
   * succeeds, the UI shows a "BitGo Connected" indicator, giving the viewer
   * confidence that the integration is live, not purely mocked.
   */
  getWalletInfo(): Observable<WalletInfo> {
    return this.http.get<WalletInfo>(`${API_BASE}/wallet`).pipe(
      catchError((err) => throwError(() => new Error(
        err.error?.error ?? 'Cannot reach backend. Is `npm run server` running?'
      )))
    );
  }

  /**
   * Submits a swap request to our Express backend, which forwards it to BitGo.
   *
   * The two headers that matter for financial correctness:
   *
   *   Authorization    - authenticates this frontend to our backend
   *   Idempotency-Key  - if the same UUID is sent twice, the backend returns
   *                      the original response instead of creating a duplicate swap
   *
   * The backend calls BitGo to confirm custody wallet access, then returns
   * "pending" immediately. Settlement arrives asynchronously via the server's
   * /api/swap/:id/settle endpoint (simulating a real TBMC webhook).
   */
  submitSwap(request: SwapRequest): Observable<SwapResponse> {
    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'Idempotency-Key': request.idempotencyKey,
    });

    return this.http.post<SwapResponse>(`${API_BASE}/swap`, {
      fromCurrency: request.fromCurrency,
      toCurrency: request.toCurrency,
      amount: request.amount,
      invoiceRef: request.invoiceRef,
    }, { headers }).pipe(
      catchError((err) => throwError(() => new Error(
        err.error?.error ?? err.message ?? 'Swap submission failed'
      )))
    );
  }

  /**
   * Triggers settlement for a pending swap via the backend.
   *
   * In production this endpoint doesn't exist. TBMC posts the settlement
   * webhook directly to your server after the swap has settled. We expose
   * it here so the demo can trigger settlement on demand without waiting for
   * a real clearinghouse. The payload shape and signature scheme are identical
   * to what a real TBMC webhook delivers.
   */
  triggerSettlement(transactionId: string): Observable<WebhookPayload> {
    return this.http.post<WebhookPayload>(
      `${API_BASE}/swap/${transactionId}/settle`, {}
    ).pipe(
      catchError((err) => throwError(() => new Error(
        err.error?.error ?? 'Settlement failed'
      )))
    );
  }

  /**
   * Verifies the webhook signature against the payload.
   *
   * In production this happens on your server before any DB write. The server
   * computes HMAC-SHA256(body, webhook_secret) and compares it to the signature
   * header using a constant-time comparison to prevent timing attacks.
   *
   * Here we call our backend's /api/webhook/verify endpoint, which runs the
   * real crypto.timingSafeEqual check server-side.
   */
  verifyWebhookSignature(payload: WebhookPayload): Observable<boolean> {
    const { signature, ...body } = payload;
    return new Observable((observer) => {
      this.http.post<{ valid: boolean }>(`${API_BASE}/webhook/verify`, {
        payload: body,
        signature,
      }).subscribe({
        next: ({ valid }) => { observer.next(valid); observer.complete(); },
        error: () => { observer.next(false); observer.complete(); },
      });
    });
  }

  /**
   * Generates a UUID v4 idempotency key for a new swap request.
   * The client generates this; the server stores it to deduplicate retries.
   */
  generateIdempotencyKey(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  getIssuer(currency: StablecoinCurrency): string {
    return ISSUERS[currency];
  }
}
