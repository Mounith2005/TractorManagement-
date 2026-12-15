# FieldLedger — Tractor Accounting

Responsive React + TypeScript frontend and Express + TypeScript API for managing tractor-service customers, jobs, payments, expenses, and profit and loss.

## Local network access

The app opens on the **Enter details** screen. After saving a job, it navigates to the dashboard. There is no login or signup. For phone access, the frontend and API can be opened to devices on the same Wi-Fi network. This version has no authentication: anyone on that network who can reach the app can view and change its records. Do not use it on a shared or public network, and do not deploy it publicly.

MongoDB Atlas stores the records remotely. Restrict Atlas network access to your computer's IP and keep the connection URI out of source control.

## Run locally

1. Create a MongoDB Atlas cluster and database user. Allow your development computer's IP in Atlas Network Access.
2. Copy `services/api/.env.example` to `services/api/.env`. Set `MONGODB_URI` and replace `<computer-lan-ip>` in `FRONTEND_ORIGIN` with the computer's Wi-Fi IPv4 address (find it with `ipconfig`). Keep all three comma-separated origins so the app works both on the computer and phone. `MONGODB_DB` defaults to `tractor_accounting`.
3. In one terminal, install and start the API:

   ```sh
   npm --prefix services/api install
   npm --prefix services/api run dev
   ```

4. In another terminal, install and start the frontend:

   ```sh
   npm --prefix services/web install
   npm --prefix services/web run dev
   ```

5. On the computer, open <http://localhost:5173>. On your phone, while connected to the same Wi-Fi, open `http://<computer-lan-ip>:5173`.

The API connects to Atlas and creates its indexes on startup. It reuses the existing owner workspace if there is exactly one; otherwise it creates a local workspace. It stops with an explicit error if multiple owner workspaces are found.

Choose Rotavator and kalapai durations from the hour and minute lists; their amounts are calculated from the hourly rate. You can also enter the optional tractor meter reading for your records; it does not affect the bill. Record diesel from **Expenses** under Fuel, with the amount and optional liters/rate per liter; it is not a service line or customer income. Customer totals combine all of their jobs. Record payments when creating a job or later from **Customers → Record payment**; each installment is applied to the customer's oldest unpaid jobs first and updates the combined balance. Job records retain paid amounts and balances. After every new job is saved, the app opens a prefilled text in the phone's Messages app with the date, total hours, total amount, amount paid, and pending balance. Review it and tap **Send**. This does not use Twilio, but your mobile carrier may charge for sending SMS. The **Share bill** link remains available for fully paid jobs.

The **History** page records customer, job, payment, and expense changes made after this feature is installed. It can undo an individual operation when its records have not changed since; undo actions are also recorded. The service-duration picker scrolls through hours and minutes up to 23:59.

## Checks

- API build: `npm --prefix services/api run build`
- API accounting tests: `npm --prefix services/api test`
- Frontend build: `npm --prefix services/web run build`
