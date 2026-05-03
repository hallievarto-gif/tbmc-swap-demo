# TBMC Swap Demo

A working demo built for The Better Money Company (TBMC) that simulates a stablecoin swap integration and demonstrates what a reconciliation layer would look like in practice. Every settlement produces structured transaction data giving clients everything they need to reconcile against their accounting records.

---

## What This Demonstrates

TBMC is a stablecoin clearinghouse built on BitGo's Crypto-as-a-Service infrastructure. When a client like Brex or Rippling routes stablecoin payments through TBMC, they get guaranteed 1:1 settlement across any GENIUS-compliant stablecoin. But stablecoin transactions don't come with structured reporting built in the way traditional bank transfers do and therefore finance teams have to manually match blockchain transactions to their internal records.

This demo shows what a reconciliation layer at the clearinghouse level would look like: every swap automatically produces a structured transaction record with the fields needed for accounting, audit, and tax reporting. This gives clients everything they need to reconcile against their internal records without manually pulling blockchain data.

---

## TBMC's Technical Stack

TBMC's platform is built on BitGo's Crypto-as-a-Service (CaaS) infrastructure. BitGo, an OCC-regulated digital asset trust bank, handles two critical functions for TBMC:

- **Qualified custody wallets:** Every stablecoin that moves through TBMC is held in a BitGo custody wallet during settlement — a regulated, insured account managed by a qualified custodian. Funds can only move once BitGo confirms the transaction is authorized, which eliminates counterparty risk entirely.
- **Regulatory compliance layer:** BitGo's infrastructure is built for institutional and regulated financial use cases, providing the compliance foundation TBMC needs to onboard stablecoin issuers and enterprise clients into the network.

TBMC's API sits on top of this custody layer and handles the swap logic, routing, and settlement orchestration between issuers and clients.

---

## Architecture

```
Angular Frontend
      |
      | HTTP
      v
Express Backend (Node.js)
      |
      | BitGo API (Bearer token, server-side only)
      v
BitGo Testnet (app.bitgo-test.com)
```

The Express server is the security boundary. The BitGo API token never touches the browser. The Angular frontend talks only to the local Express server.

---

## The Swap Flow

### 1. App Load
On init, the app calls BitGo's testnet API to confirm the custody connection is live. A green "BitGo Connected" pill confirms the wallet is reachable. This is a real API call where the wallet name and ID in the UI come directly from BitGo.

### 2. Form Submission
The user enters an amount and an invoice reference. The source currency is locked to USDC because the BitGo testnet wallet used in this demo holds TARCUSDC — that's the funding source. The user selects the destination currency (PYUSD or USDG), which TBMC's clearinghouse routes and settles on the receiving end.

### 3. Swap Initiation
The frontend generates a UUID idempotency key and fires a POST to the Express server with the key in the `Idempotency-Key` header. The server validates the request, authenticates against BitGo to verify the wallet is accessible, and returns a pending swap with a transaction ID.

The idempotency key is critical in financial systems because if the same request is sent twice due to a network error, the server processes it only once. This prevents double-processing in production.

### 4. Settlement
After a simulated delay (representing BitGo's on-chain settlement time), the server builds the full reconciliation payload, authenticates against BitGo a second time to verify the wallet is still accessible, signs the payload with HMAC-SHA256, and returns the settled record.

In a real TBMC integration, the client never triggers their own settlement. Instead, TBMC monitors the transaction, and once it has confirmed the swap has settled, posts the webhook to the client's registered endpoint asynchronously. The client simply waits and receives the confirmation when TBMC is ready to send it.

### 5. Webhook Signature Verification
The frontend sends the payload and signature back to the server for verification. The server recomputes the expected HMAC and compares using `crypto.timingSafeEqual` — constant-time comparison that prevents timing attacks. This is how a real partner would verify that a webhook came from TBMC and not a bad actor.

### 6. Reconciliation Payload
The final output is a structured JSON record:

```json
{
  "event": "swap.settled",
  "transaction_id": "tx_...",
  "idempotency_key": "...",
  "from": {
    "currency": "USDC",
    "issuer": "Circle",
    "amount": 10000.00
  },
  "to": {
    "currency": "PYUSD",
    "issuer": "PayPal",
    "amount": 10000.00
  },
  "rate": "1.0000",
  "settled_at": "2026-05-01T...",
  "invoice_ref": "INV-2026-...",
  "custody_provider": "BitGo",
  "bitgo_wallet_id": "...",
  "status": "settled",
  "signature": "sha256=..."
}
```

The rate is always `1.0000` — no slippage, no spread. That's the core guarantee of TBMC's clearinghouse model.

---

## What's Real vs Simulated

**Real:**
- Live BitGo testnet API connection — wallet info on load is a real API call
- Every swap authenticates against BitGo twice to verify the wallet is accessible
- HMAC-SHA256 signing and `timingSafeEqual` verification use Node's native `crypto` module
- Idempotency key generation and server-side deduplication
- TypeScript types enforced end to end across frontend and backend

**Simulated:**
- Settlement is client-initiated after a 2.5s delay. In production, TBMC posts the webhook to the client's server asynchronously after BitGo confirms on-chain
- No funds move. The demo calls BitGo to verify custody but doesn't initiate a real transfer
- Swap records are stored in memory. Production would use a database

---

## Running Locally

You'll need a BitGo testnet account and API credentials.

```bash
# Install dependencies
npm install

# Create a .env file in the root with:
BITGO_ACCESS_TOKEN=your_token_here
BITGO_WALLET_ID=your_wallet_id
BITGO_WALLET_PASSPHRASE=your_passphrase
BITGO_COIN=tarcusdc
WEBHOOK_SECRET=any_secret_string

# Start the Express server
npm run server

# In a separate terminal, start the Angular app
npm start
```

The Angular app runs on `localhost:4200`. The Express server runs on `localhost:3000`.

---

## Tech Stack

- **Frontend:** Angular 16, TypeScript, Reactive Forms
- **Backend:** Node.js, Express, TypeScript
- **Crypto:** Node native `crypto` (HMAC-SHA256, timingSafeEqual)
- **External API:** BitGo Testnet (app.bitgo-test.com)