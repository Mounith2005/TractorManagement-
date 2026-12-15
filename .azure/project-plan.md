# Tractor Accounting

Status: Approved

## Goal

Build a mobile-friendly, local-only website for a tractor-service business to manage customers, work, payments, expenses, and profit and loss.

## Confirmed preferences

- React with TypeScript frontend and Node.js/TypeScript Express API.
- MongoDB Atlas stores records.
- India locale and INR currency.
- No login or signup. The website and API bind only to `127.0.0.1`; do not deploy publicly.
- Record payments and provide a prefilled WhatsApp bill message after a job is fully paid; do not integrate automatic SMS.

## Core workflows

- Open on an **Enter details** page for a customer and service job; after saving, navigate to the dashboard.
- Create or select a regular customer with name, phone number, and address.
- Record a service job with date, notes, and line items:
  - Rotavator: duration entered as HH:MM × hourly rate (income).
  - 5-arm kalapai: duration entered as HH:MM × hourly rate (income).
  - 9-arm kalapai: duration entered as HH:MM × hourly rate (income).
  - Tipper: count × rate (income).
- Calculate each job total from income services. Show each customer's cumulative billed amount and balance due across jobs.
- Record any amount received during job entry; apply customer payments to the oldest unpaid jobs first and show partial payments.
- Record diesel separately as a Fuel expense, with amount and optional rate per liter and liters.
- Keep fuel costs out of customer bills.
- Record other categorized business expenses, including tractor spare parts.
- Show revenue, diesel and other expenses, unpaid amounts, and profit/loss for a selectable date range.
- Use touch-friendly mobile navigation and readable entry forms.

## Data and API

- Persist customers, service jobs with embedded service lines and paid amounts, and categorized expenses in MongoDB Atlas.
- Calculate customer balances across all jobs; allocate payments oldest-first and include only remaining balances in unpaid totals.
- Record new fuel expenses separately; exclude legacy Diesel job lines from service revenue and bills while retaining them as expenses.
- Calculate monetary totals on the backend; use INR for display.
- Use one local workspace. Reuse its existing owner record if exactly one exists; fail explicitly if multiple owner records exist.

## Runtime and safety

- Bind both the frontend and API to loopback (`127.0.0.1`).
- No authentication is provided, so the app must remain local-only.
- Keep Atlas connection details in the ignored `services/api/.env`, never in `.env.example` or source.

## Out of scope

- Public deployment, multi-user access, automatic SMS delivery, payment-gateway collection, and inventory management.
