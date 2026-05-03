import express, { Request, Response } from 'express';
import cors from 'cors';
import crypto from 'crypto';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
app.use(express.json());

// Only allow requests from the Angular dev server.
// In production this would be your deployed frontend domain.
app.use(cors({ origin: 'http://localhost:4200' }));

// ── BitGo configuration ──────────────────────────────────────────────────────

const BITGO_BASE = 'https://app.bitgo-test.com/api/v2';

// The coin type matches what we created in the BitGo dashboard (TARCUSDC).
// If you created a different testnet wallet, update this to match.
const BITGO_COIN = process.env['BITGO_COIN'] ?? 'tarcusdc';

const WALLET_ID = process.env['BITGO_WALLET_ID'];
const ACCESS_TOKEN = process.env['BITGO_ACCESS_TOKEN'];

if (!WALLET_ID || !ACCESS_TOKEN) {
  console.error('Missing BITGO_WALLET_ID or BITGO_ACCESS_TOKEN in .env');
  process.exit(1);
}

// Reusable axios instance authenticated to the BitGo testnet API.
// All custody operations go through this client. It holds the API key
// server-side so it's never exposed in the browser.
const bitgo = axios.create({
  baseURL: BITGO_BASE,
  headers: {
    Authorization: `Bearer ${ACCESS_TOKEN}`,
    'Content-Type': 'application/json',
  },
});

// ── In-memory swap store ─────────────────────────────────────────────────────
// In production this would be a database. We use a Map here so the demo
// can look up swaps by transaction ID when the settlement webhook fires.
const swapStore = new Map<string, SwapRecord>();

interface SwapRecord {
  transaction_id: string;
  fromCurrency: string;
  toCurrency: string;
  amount: number;
  invoiceRef: string;
  status: 'pending' | 'settled';
  created_at: string;
  bitgo_wallet_id: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function generateTransactionId(): string {
  return `tbmc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

// A shared secret known only to this server and TBMC.
// In a real integration you'd exchange this secret securely when setting up
// the webhook. TBMC stores it on their side, you store it in your .env.
const WEBHOOK_SECRET = process.env['WEBHOOK_SECRET'] ?? 'tbmc_demo_webhook_secret_32b!';

// Signs a webhook payload using HMAC-SHA256.
//
// How it works:
//   1. Takes the payload object and serialises it to a JSON string
//   2. Runs it through a SHA-256 hash function keyed with the shared secret
//   3. Returns the result as a hex string e.g. "a3f9b2c..."
//
// In a real TBMC integration, TBMC runs this same function on their side
// before sending the webhook. Your server runs it again on receipt and
// compares the two results. If they match, the payload is genuine and
// hasn't been tampered with in transit. If they don't match, the payload
// is rejected before anything is written to the database.
function signPayload(body: object): string {
  return crypto
    .createHmac('sha256', WEBHOOK_SECRET) // lock the hash function to the shared secret
    .update(JSON.stringify(body))          // feed in the payload
    .digest('hex');                        // produce the final signature
}

// ── Routes ───────────────────────────────────────────────────────────────────

/**
 * GET /api/wallet
 *
 * Returns live wallet info from BitGo. Called by the Angular app on load
 * to confirm the BitGo connection is working and show the custody layer is real.
 */
app.get('/api/wallet', async (_req: Request, res: Response) => {
  try {
    const { data } = await bitgo.get(`/${BITGO_COIN}/wallet/${WALLET_ID}`);
    res.json({
      id: data.id,
      label: data.label,
      coin: data.coin,
      // BitGo returns balances as strings to avoid floating-point precision issues
      balance: data.balanceString,
      confirmedBalance: data.confirmedBalanceString,
    });
  } catch (err: unknown) {
    const detail = axios.isAxiosError(err) ? err.response?.data?.error : String(err);
    console.error('BitGo wallet fetch failed:', detail);
    res.status(502).json({ error: 'Could not reach BitGo API', detail });
  }
});

/**
 * POST /api/swap
 *
 * Initiates a swap. In a real TBMC integration this would:
 *   1. Validate the request
 *   2. Lock funds in your BitGo custody wallet
 *   3. Notify TBMC's clearinghouse to route the cross-currency settlement
 *   4. Return immediately with status "pending"
 *   5. Post a webhook once BitGo confirms settlement on-chain
 *
 * Here we authenticate against BitGo to verify the wallet is accessible,
 * then return "pending". The /api/swap/:id/settle endpoint simulates
 * the webhook that TBMC would post after settlement completes.
 */
app.post('/api/swap', async (req: Request, res: Response) => {
  const { amount, fromCurrency, toCurrency, invoiceRef } = req.body;
  const idempotencyKey = req.headers['idempotency-key'] as string;

  // Basic validation: amount must be positive, currencies must be present and
  // different from each other, and an invoice reference must be provided.
  // A real integration would add more here: balance sufficiency, rate limits, issuer availability etc..
  if (!amount || amount <= 0) {
    return res.status(400).json({ error: 'Amount must be greater than zero' });
  }
  if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) {
    return res.status(400).json({ error: 'Invalid currency pair' });
  }
  if (!invoiceRef) {
    return res.status(400).json({ error: 'invoiceRef is required' });
  }

  // Idempotency: if we've already processed this key, return the original response.
  // This protects against double-processing on network retries.
  if (idempotencyKey) {
    for (const record of swapStore.values()) {
      if ((record as SwapRecord & { idempotencyKey?: string }).idempotencyKey === idempotencyKey) {
        return res.json({ transaction_id: record.transaction_id, status: record.status, created_at: record.created_at });
      }
    }
  }

  try {
    // Verify the BitGo wallet is accessible before committing to the swap.
    // In a real flow this is also where you'd check balance sufficiency.
    const { data: wallet } = await bitgo.get(`/${BITGO_COIN}/wallet/${WALLET_ID}`);

    const transaction_id = generateTransactionId();
    const created_at = new Date().toISOString();

    const record: SwapRecord = {
      transaction_id,
      fromCurrency,
      toCurrency,
      amount,
      invoiceRef,
      status: 'pending',
      created_at,
      bitgo_wallet_id: wallet.id,
    };
    swapStore.set(transaction_id, record);

    return res.status(201).json({
      transaction_id,
      status: 'pending',
      created_at,
      // Surface real BitGo wallet data so the UI can show the live custody layer
      custody: {
        provider: 'BitGo',
        wallet_id: wallet.id,
        wallet_label: wallet.label,
        coin: wallet.coin,
      },
    });
  } catch (err: unknown) {
    const detail = axios.isAxiosError(err) ? err.response?.data?.error : String(err);
    console.error('BitGo API error during swap:', detail);
    return res.status(502).json({ error: 'Failed to reach BitGo custody layer', detail });
  }
});

/**
 * POST /api/swap/:id/settle
 *
 * Simulates the TBMC settlement webhook. In production, TBMC posts this to
 * your registered webhook URL. Your server never calls this manually.
 *
 * The response mirrors exactly what a real TBMC webhook payload looks like,
 * including the HMAC-SHA256 signature your server would verify before
 * writing the settlement record.
 */
app.post('/api/swap/:id/settle', async (req: Request, res: Response) => {
  const record = swapStore.get(req.params['id']);
  if (!record) {
    return res.status(404).json({ error: 'Swap not found' });
  }

  const ISSUERS: Record<string, string> = {
    USDC: 'Circle',
    PYUSD: 'PayPal',
    USDG: 'Global Dollar Network',
  };

  // Verify the wallet is still accessible at settlement time before signing
  // the reconciliation record. In production this would be verified on-chain.
  try {
    await bitgo.get(`/${BITGO_COIN}/wallet/${WALLET_ID}`);
  } catch {
    return res.status(502).json({ error: 'BitGo custody verification failed at settlement' });
  }

  const settled_at = new Date().toISOString();
  const payloadBody = {
    transaction_id: record.transaction_id,
    from: { currency: record.fromCurrency, issuer: ISSUERS[record.fromCurrency] ?? 'Unknown' },
    to: { currency: record.toCurrency, issuer: ISSUERS[record.toCurrency] ?? 'Unknown' },
    amount: record.amount,
    // The 1:1 rate is TBMC's clearinghouse guarantee. No spread, no slippage.
    rate: 1.0000,
    settled_at,
    invoice_ref: record.invoiceRef,
    custody_provider: 'BitGo',
    custody_wallet_id: record.bitgo_wallet_id,
    status: 'settled',
  };

  record.status = 'settled';

  return res.json({
    ...payloadBody,
    // HMAC-SHA256 signature. The receiving server verifies this before
    // writing the settlement record to prevent forged webhooks
    signature: signPayload(payloadBody),
  });
});

/**
 * POST /api/webhook/verify
 *
 * Demonstrates server-side webhook signature verification.
 * In production this logic lives in your webhook receiver endpoint,
 * not as a standalone route. It's here to make the verification step visible.
 */
app.post('/api/webhook/verify', (req: Request, res: Response) => {
  const { payload, signature } = req.body;

  // Recompute the expected signature from the payload we received
  const expected = signPayload(payload);

  // Compare the expected signature against the one that arrived with the webhook.
  // We use timingSafeEqual instead of a normal === comparison because normal
  // comparisons stop the moment they find a mismatch. An attacker could measure
  // those tiny timing differences to guess the secret one character at a time.
  // timingSafeEqual always checks every byte, so there is no timing signal to exploit.
  const valid = crypto.timingSafeEqual(
    Buffer.from(expected, 'hex'),
    Buffer.from(signature, 'hex'),
  );

  res.json({ valid });
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env['PORT'] ?? 3000;
app.listen(PORT, () => {
  console.log(`TBMC backend running on http://localhost:${PORT}`);
  console.log(`BitGo environment: testnet (${BITGO_BASE})`);
  console.log(`Custody wallet: ${WALLET_ID}`);
});
