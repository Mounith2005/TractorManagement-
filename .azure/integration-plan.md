# Integration hand-off — Tractor Accounting

## Local services
- Frontend: `services/web`, React/Vite, `npm run dev`, bound to `127.0.0.1:5173`.
- API: `services/api`, Express/TypeScript, `npm run dev`, bound to `127.0.0.1:4000`.
- Database: MongoDB Atlas, configured with `MONGODB_URI` and optional `MONGODB_DB`.
- No login or signup routes. Keep this app local-only; do not deploy the unauthenticated API publicly.

## API routes
- `GET /health`
- `GET /api/customers`, `POST /api/customers`, `PUT /api/customers/:id`
- `GET /api/jobs`, `POST /api/jobs`, `PATCH /api/jobs/:id/payment`
- `GET /api/expenses`, `POST /api/expenses`
- `GET /api/dashboard`

New jobs contain service lines only; Rotavator and kalapai durations are entered as HH:MM and calculated against an hourly rate. Diesel is entered as a separate Fuel expense with optional liters and rate per liter. Legacy diesel job lines remain excluded from service revenue and WhatsApp bills and are still included in expenses. Customer balances aggregate all jobs, accept partial payments during job entry, and apply those payments to the oldest unpaid jobs first.
