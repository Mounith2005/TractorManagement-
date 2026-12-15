# FieldLedger — Tractor Accounting

Responsive React + TypeScript frontend and Express + TypeScript API for managing tractor-service customers, jobs, payments, expenses, and profit and loss.

## Access and privacy

The app opens on the **Enter details** screen. After saving a job, it navigates to the dashboard. The app itself has no login or signup. Locally, anyone on the same Wi-Fi who can reach the app can view and change its records. For cloud deployment, follow the Vercel steps below and enable Vercel Authentication for **All Deployments**. Never leave Deployment Protection disabled: anyone who can reach an unprotected URL could view or change your records.

MongoDB Atlas stores records remotely. Keep its connection URI out of source control.

## Run locally

1. Create a MongoDB Atlas cluster and database user. Allow your development computer's IP in Atlas Network Access.
2. Copy `services/api/.env.example` to `services/api/.env`. Set `MONGODB_URI` and replace `<computer-lan-ip>` in `FRONTEND_ORIGIN` with the computer's Wi-Fi IPv4 address (find it with `ipconfig`). Keep all three comma-separated origins so the app works both on the computer and phone. `MONGODB_DB` defaults to `tractor_accounting`.
3. From the project root, install the workspaces:

   ```sh
   npm install
   ```

4. In one terminal, start the API:

   ```sh
   npm run dev --workspace=tractor-accounting-api
   ```

5. In another terminal, start the frontend:

   ```sh
   npm run dev --workspace=tractor-accounting-web
   ```

6. On the computer, open <http://localhost:5173>. On your phone, while connected to the same Wi-Fi, open `http://<computer-lan-ip>:5173`.

The API connects to Atlas and creates its indexes on startup. It reuses the existing owner workspace if there is exactly one; otherwise it creates a local workspace. It stops with an explicit error if multiple owner workspaces are found.

Choose Rotavator and kalapai durations from the hour and minute lists; their amounts are calculated from the hourly rate. You can also enter the optional tractor meter reading for your records; it does not affect the bill. Record diesel from **Expenses** under Fuel, with the amount and optional liters/rate per liter; it is not a service line or customer income. Customer totals combine all of their jobs. Record payments when creating a job or later from **Customers → Record payment**; each installment is applied to the customer's oldest unpaid jobs first and updates the combined balance. Job records retain paid amounts and balances. After every new job is saved, the app opens a prefilled text in the phone's Messages app with the date, total hours, total amount, amount paid, and pending balance. Review it and tap **Send**. This does not use Twilio, but your mobile carrier may charge for sending SMS. The **Share bill** link remains available for fully paid jobs.

The **History** page records customer, job, payment, and expense changes made after this feature is installed. It can undo an individual operation when its records have not changed since; undo actions are also recorded. The service-duration picker scrolls through hours and minutes up to 23:59.

## Deploy to Vercel

The root project is configured to deploy the frontend and API together. A MongoDB Atlas database is required. Vercel's authentication is the access gate; the app itself does not have a separate login.

1. Sign in to [Vercel](https://vercel.com/) using the GitHub account that can access `Mounith2005/TractorManagement-`.
2. Select **Add New → Project**, import `Mounith2005/TractorManagement-`, and leave **Root Directory** as `.`.
3. Keep the detected Vite framework settings. The build command should be `npm run build`, and the output directory should be `services/web/dist`.
4. Before deploying, open the Vercel project **Settings → Environment Variables** and add:
   - `MONGODB_URI`: the MongoDB Atlas connection string. Store it here as a secret; do not put it in GitHub or in frontend variables.
   - `MONGODB_DB`: `tractor_accounting` (optional; this is the default).

   Apply these variables to **Production** and **Preview**.
5. In MongoDB Atlas, create a database user with a strong, unique password. Under **Network Access**, allow connections from Vercel. Vercel does not provide a fixed outbound IP on all plans, so a common setup is `0.0.0.0/0`; this allows network connections from anywhere, so use a strong database password and do not reuse it. If your Vercel plan supports fixed outbound IPs, restrict Atlas to those instead.
6. In Vercel project **Settings → Deployment Protection**, set protection to **All Deployments** and choose **Vercel Authentication**. This makes you sign in with your Vercel account in the browser; it is not a new FieldLedger account. Keep this enabled for production and preview deployments.
7. Return to **Deployments** and deploy. Open the production URL, sign in when prompted, then check that the dashboard loads and can save a test record. Open the same protected URL on your phone and sign in there too.

If you already use an Atlas database for local records, set the same `MONGODB_URI` and `MONGODB_DB` so the deployed app uses that data. Keep the Vercel URL private as an additional precaution. Free-plan limits and availability can change; check the current Vercel and Atlas plan terms before deploying.

## Checks

- Build API and frontend: `npm run build`
- API accounting tests: `npm test`
