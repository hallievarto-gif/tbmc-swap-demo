// The three stablecoins TBMC supports in its clearinghouse network
export type StablecoinCurrency = 'USDC' | 'PYUSD' | 'USDG';

// What we send to the TBMC API when initiating a swap
export interface SwapRequest {
  amount: number;
  fromCurrency: StablecoinCurrency;
  toCurrency: StablecoinCurrency;
  invoiceRef: string;
  // Client-generated UUID that TBMC uses to deduplicate retried requests
  idempotencyKey: string;
}

// Real-time BitGo wallet data returned alongside the swap acknowledgement.
// Surfaces the custody layer so the UI can prove the BitGo connection is live.
export interface CustodyInfo {
  provider: string;       // Always 'BitGo'
  wallet_id: string;      // BitGo wallet ID
  wallet_label: string;   // Human-readable label set in the BitGo dashboard
  coin: string;           // e.g. 'tarcusdc'
}

// Immediate API response. TBMC acknowledges the request and returns pending status.
// Actual settlement is async and arrives via webhook.
export interface SwapResponse {
  transaction_id: string;
  status: 'pending' | 'settled' | 'failed';
  created_at: string;
  // Real BitGo wallet data proving the custody layer is live
  custody?: CustodyInfo;
}

// Live wallet info fetched from BitGo on app load to confirm the connection works
export interface WalletInfo {
  id: string;
  label: string;
  coin: string;
  balance: string;           // BitGo returns as string to avoid float precision loss
  confirmedBalance: string;
}

// The webhook payload TBMC posts to your registered endpoint after settlement.
// This is the reconciliation record, structured to import into accounting software.
export interface WebhookPayload {
  transaction_id: string;
  from: {
    currency: StablecoinCurrency;
    issuer: string;  // Circle, PayPal, or Global Dollar Network
  };
  to: {
    currency: StablecoinCurrency;
    issuer: string;
  };
  amount: number;
  // Always exactly 1.0000. No spread, no slippage. This is TBMC's core guarantee.
  rate: number;
  settled_at: string;
  invoice_ref: string;
  // All swaps are held in BitGo's qualified custody wallets during settlement
  custody_provider: string;
  custody_wallet_id?: string;  // Real BitGo wallet ID from the server
  status: 'settled';
  // HMAC-SHA256 of the payload body, verified before any record is written
  signature: string;
}
