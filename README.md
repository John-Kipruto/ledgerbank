# LedgerBank | NestJS financial transaction sandbox

Next.js operations console, Expo mobile client, NestJS REST API, PostgreSQL, Kafka and Redis. Monetary values are **integer cents** (100 = KES 1). This is a simulated ledger, not a bank or payment gateway.

## Start

Copy `.env.example` to `.env`, then `docker compose up --build -d`. Web: http://localhost:3200. API: http://localhost:3201/api. Use the web to create a workspace administrator. Mobile: `cd mobile && npm install && npx expo start`.

## Demo

1. Register a workspace. Create accounts Alice and Bob. Open Accounts to copy their IDs.
2. Fund Alice with `to=<Alice UUID>`, `amount=2000000`, `key=demo-fund-001` (KES 20,000). Demo funding creates an offset in a system clearing account, not real money.
3. Transfer `500000` cents from Alice to Bob with `key=demo-transfer-001`. Repeat the identical request and observe the replay. Change the amount with the same key and observe HTTP 409.
4. Inspect Transfers, Account ledger, Reconciliation and Events. The latter is asynchronous and can lag.
5. Run `node ../scripts/smoke.mjs ledgerbank` from this directory after startup to exercise cross-tenant isolation and concurrent spending.

## Design

Workspace-scoped accounts, bigint balances, database checks, deterministic row locks, advisory transaction lock on idempotency key, double-entry signed postings, atomic outbox creation, at-least-once Kafka relay and deduplicating consumer. Redis enforces 60 transfer/funding requests per tenant per minute. Kafka has a single local broker, not a high-availability cluster. Relay failures are logged and retried; integration behavior is unverified. All accounts in a workspace are administered by its administrator; no customer-level account ownership or regulatory compliance.

API: POST register/login/accounts/funding/transfers; GET health/accounts/transfers/accounts/:id/ledger/reconciliation/events. Tests: `cd api && npm install && npm test && npm run build`.
