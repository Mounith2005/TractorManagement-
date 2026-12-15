import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { ClientSession, Collection, MongoClient } from "mongodb";
import { z } from "zod";
import {
  allocatePayment,
  dashboardTotals,
  jobBalance,
  jobIncomeTotal,
  jobPaidAmount,
  roundMoney
} from "./accounting";

type OwnerDocument = {
  _id: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
};
type CustomerDocument = {
  _id: string;
  ownerId: string;
  name: string;
  phone: string;
  address: string;
  isRegular: boolean;
  createdAt: Date;
  updatedAt: Date;
};
type JobLineDocument = {
  id: string;
  service: string;
  quantity: number;
  rate: number;
  unit: string;
  lineTotal: number;
  liters?: number;
  ratePerLiter?: number;
};
type JobDocument = {
  _id: string;
  ownerId: string;
  customerId: string;
  jobDate: string;
  tractorMeterHours?: number;
  totalAmount: number;
  isPaid: boolean;
  paidAmount?: number;
  paidAt: Date | null;
  notes: string;
  lines: JobLineDocument[];
  createdAt: Date;
};
type ExpenseDocument = {
  _id: string;
  ownerId: string;
  expenseDate: string;
  category: string;
  description: string;
  amount: number;
  liters?: number;
  ratePerLiter?: number;
  createdAt: Date;
};
type HistoryChange =
  | { collection: "customers"; documentId: string; before: CustomerDocument | null; after: CustomerDocument | null }
  | { collection: "jobs"; documentId: string; before: JobDocument | null; after: JobDocument | null }
  | { collection: "expenses"; documentId: string; before: ExpenseDocument | null; after: ExpenseDocument | null };
type HistoryDocument = {
  _id: string;
  ownerId: string;
  label: string;
  details: string;
  createdAt: Date;
  changes: HistoryChange[];
  undoOf?: string;
  undoneAt?: Date;
  undoEventId?: string;
};
type HistorySnapshot = CustomerDocument | JobDocument | ExpenseDocument;

const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) throw new Error("MONGODB_URI must be configured");
const mongoClient = new MongoClient(mongoUri);
const database = mongoClient.db(process.env.MONGODB_DB ?? "tractor_accounting");
const owners: Collection<OwnerDocument> = database.collection("owners");
const customers: Collection<CustomerDocument> = database.collection("customers");
const jobs: Collection<JobDocument> = database.collection("jobs");
const expenses: Collection<ExpenseDocument> = database.collection("expenses");
const history: Collection<HistoryDocument> = database.collection("history");
let localOwnerId: string | null = null;
let initialization: Promise<void> | null = null;

export const app = express();
const allowedOrigins = process.env.FRONTEND_ORIGIN?.split(",").map((origin) => origin.trim()).filter(Boolean)
  ?? ["http://localhost:5173", "http://127.0.0.1:5173"];
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "1mb" }));

const asyncRoute = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
const workspaceOwnerId = () => {
  if (!localOwnerId) throw new Error("Local workspace is not ready");
  return localOwnerId;
};
const customerInput = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(5).max(30),
  address: z.string().trim().max(500).default("")
});
const customerPaymentInput = z.object({
  amount: z.number().positive().max(100000000)
});
const lineInput = z.object({
  service: z.enum(["Rotavator", "5-arm kalapai", "9-arm kalapai", "Tipper"]),
  quantity: z.number().positive().max(100000),
  rate: z.number().nonnegative().max(100000000),
  unit: z.enum(["hours", "count", "liters", "amount"]),
  liters: z.number().positive().max(100000).optional(),
  ratePerLiter: z.number().nonnegative().max(100000000).optional()
});
const jobInput = z.object({
  customerId: z.string().uuid().optional(),
  newCustomer: customerInput.optional(),
  date: z.string().date(),
  tractorMeterHours: z.number().nonnegative().max(100000000).optional(),
  notes: z.string().max(1000).optional().default(""),
  amountReceived: z.number().nonnegative().max(100000000).default(0),
  lines: z.array(lineInput).min(1).max(30)
}).refine((data) => Boolean(data.customerId) !== Boolean(data.newCustomer), {
  message: "Choose an existing customer or enter a new customer"
});
const expenseInput = z.object({
  date: z.string().date(),
  category: z.enum(["Spare parts", "Fuel", "Maintenance", "Transport", "Other"]),
  description: z.string().trim().max(240).default(""),
  amount: z.number().positive().max(100000000),
  liters: z.number().positive().max(100000).optional(),
  ratePerLiter: z.number().nonnegative().max(100000000).optional()
});
const dateRange = (req: Request) => ({
  from: typeof req.query.from === "string" ? req.query.from : "2000-01-01",
  to: typeof req.query.to === "string" ? req.query.to : "2999-12-31"
});
const money = (amount: number) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0
}).format(amount);
const lineTotal = (quantity: number, rate: number) => roundMoney(quantity * rate);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const canonicalize = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
};
const snapshotHash = (value: HistorySnapshot | null) => value === null
  ? null
  : createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
const findHistorySnapshot = async (
  change: HistoryChange,
  ownerId: string,
  session?: ClientSession
): Promise<HistorySnapshot | null> => {
  const filter = { _id: change.documentId, ownerId };
  switch (change.collection) {
    case "customers": return customers.findOne(filter, { session });
    case "jobs": return jobs.findOne(filter, { session });
    case "expenses": return expenses.findOne(filter, { session });
  }
};
const undoBlockReason = async (event: HistoryDocument, session?: ClientSession) => {
  if (event.undoOf) return "Undo entries cannot be undone.";
  if (event.undoneAt) return "This operation has already been undone.";
  for (const change of event.changes) {
    const current = await findHistorySnapshot(change, event.ownerId, session);
    if (snapshotHash(current) !== snapshotHash(change.after)) {
      return "A later change has modified one of this operation's records.";
    }
  }
  const createdCustomers = event.changes.filter((change) =>
    change.collection === "customers" && change.before === null && change.after !== null
  );
  const operationJobIds = new Set(event.changes
    .filter((change) => change.collection === "jobs")
    .map((change) => change.documentId));
  for (const change of createdCustomers) {
    if (change.collection !== "customers" || !change.after) continue;
    const laterJobs = await jobs.find(
      { ownerId: event.ownerId, customerId: change.documentId },
      { session, projection: { _id: 1 } }
    ).toArray();
    if (laterJobs.some((job) => !operationJobIds.has(job._id))) {
      return "Service jobs still use this customer.";
    }
  }
  return null;
};
const recordHistory = async (
  ownerId: string,
  label: string,
  details: string,
  changes: HistoryChange[],
  session: ClientSession,
  undoOf?: string
) => {
  const event: HistoryDocument = {
    _id: randomUUID(),
    ownerId,
    label,
    details,
    createdAt: new Date(),
    changes,
    ...(undoOf ? { undoOf } : {})
  };
  await history.insertOne(event, { session });
  return event;
};
const restoreHistoryChange = async (change: HistoryChange, ownerId: string, session: ClientSession) => {
  const filter = { _id: change.documentId, ownerId };
  switch (change.collection) {
    case "customers":
      if (change.before) await customers.replaceOne(filter, change.before, { session, upsert: true });
      else await customers.deleteOne(filter, { session });
      break;
    case "jobs":
      if (change.before) await jobs.replaceOne(filter, change.before, { session, upsert: true });
      else await jobs.deleteOne(filter, { session });
      break;
    case "expenses":
      if (change.before) await expenses.replaceOne(filter, change.before, { session, upsert: true });
      else await expenses.deleteOne(filter, { session });
      break;
  }
};

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.get("/api/customers", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const filter = search
    ? {
        ownerId,
        $or: [
          { name: { $regex: escapeRegex(search), $options: "i" } },
          { phone: { $regex: escapeRegex(search), $options: "i" } }
        ]
      }
    : { ownerId };
  const result = await customers.find(filter)
    .sort({ name: 1 })
    .toArray();
  const allJobs = await jobs.find({ ownerId }).toArray();
  const totalsByCustomer = new Map<string, { totalBilled: number; totalPaid: number }>();
  for (const job of allJobs) {
    const totals = totalsByCustomer.get(job.customerId) ?? { totalBilled: 0, totalPaid: 0 };
    const accountJob = { isPaid: job.isPaid, paidAmount: job.paidAmount, lines: job.lines };
    totals.totalBilled = roundMoney(totals.totalBilled + jobIncomeTotal(job.lines));
    totals.totalPaid = roundMoney(totals.totalPaid + jobPaidAmount(accountJob));
    totalsByCustomer.set(job.customerId, totals);
  }
  res.json(result.map(({ _id, name, phone, address }) => {
    const totals = totalsByCustomer.get(_id) ?? { totalBilled: 0, totalPaid: 0 };
    return {
      id: _id, name, phone, address,
      ...totals,
      balance: roundMoney(totals.totalBilled - totals.totalPaid)
    };
  }));
}));
app.post("/api/customers", asyncRoute(async (req, res) => {
  const parsed = customerInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check the customer details and try again" });
  const now = new Date();
  const customer: CustomerDocument = {
    _id: randomUUID(),
    ownerId: workspaceOwnerId(),
    ...parsed.data,
    isRegular: true,
    createdAt: now,
    updatedAt: now
  };
  const session = mongoClient.startSession();
  try {
    await session.withTransaction(async () => {
      await customers.insertOne(customer, { session });
      await recordHistory(customer.ownerId, "Customer added", customer.name, [
        { collection: "customers", documentId: customer._id, before: null, after: customer }
      ], session);
    });
  } finally {
    await session.endSession();
  }
  res.status(201).json({
    id: customer._id,
    name: customer.name,
    phone: customer.phone,
    address: customer.address,
    isRegular: true
  });
}));
app.post("/api/customers/:id/payments", asyncRoute(async (req, res) => {
  const parsed = customerPaymentInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a payment amount greater than zero" });
  const ownerId = workspaceOwnerId();
  const session = mongoClient.startSession();
  let missingCustomer = false;
  let balance = 0;
  try {
    try {
      await session.withTransaction(async () => {
        missingCustomer = false;
        const customer = await customers.findOne({ _id: req.params.id, ownerId }, { session });
        if (!customer) {
          missingCustomer = true;
          return;
        }
        const customerJobs = await jobs.find(
          { ownerId, customerId: customer._id },
          { session }
        ).sort({ jobDate: 1, createdAt: 1 }).toArray();
        const allocations = allocatePayment(customerJobs.map((job) => ({
          id: job._id,
          total: jobIncomeTotal(job.lines),
          paidAmount: jobPaidAmount({ isPaid: job.isPaid, paidAmount: job.paidAmount, lines: job.lines })
        })), parsed.data.amount);
        const jobsById = new Map(customerJobs.map((job) => [job._id, job]));
        const changes: HistoryChange[] = [];
        for (const allocation of allocations) {
          const before = jobsById.get(allocation.id);
          if (!before) throw new Error(`Payment allocation references missing job ${allocation.id}`);
          const previousAmount = jobPaidAmount({ isPaid: before.isPaid, paidAmount: before.paidAmount, lines: before.lines });
          if (allocation.paidAmount === previousAmount) continue;
          const total = jobIncomeTotal(before.lines);
          const isPaid = allocation.paidAmount >= total;
          await jobs.updateOne(
            { _id: before._id, ownerId },
            { $set: { paidAmount: allocation.paidAmount, isPaid, paidAt: isPaid ? (before.paidAt ?? new Date()) : null } },
            { session }
          );
          const after = await jobs.findOne({ _id: before._id, ownerId }, { session });
          if (!after) throw new Error(`Job ${before._id} disappeared during payment allocation`);
          changes.push({ collection: "jobs", documentId: before._id, before, after });
        }
        await recordHistory(
          ownerId,
          "Customer payment received",
          `${customer.name} · ${money(parsed.data.amount)} received`,
          changes,
          session
        );
        balance = roundMoney(allocations.reduce((sum, allocation) => {
          const job = jobsById.get(allocation.id);
          return sum + (job ? Math.max(0, jobIncomeTotal(job.lines) - allocation.paidAmount) : 0);
        }, 0));
      });
    } catch (error) {
      if (error instanceof RangeError) {
        return res.status(400).json({ error: "Payment cannot exceed this customer's total outstanding balance" });
      }
      throw error;
    }
  } finally {
    await session.endSession();
  }
  if (missingCustomer) return res.status(404).json({ error: "Customer not found" });
  res.json({ customerId: req.params.id, amountReceived: parsed.data.amount, balance });
}));
app.put("/api/customers/:id", asyncRoute(async (req, res) => {
  const parsed = customerInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check the customer details and try again" });
  const ownerId = workspaceOwnerId();
  const session = mongoClient.startSession();
  let after: CustomerDocument | null = null;
  try {
    after = await session.withTransaction(async () => {
      const before = await customers.findOne({ _id: req.params.id, ownerId }, { session });
      if (!before) return null;
      await customers.updateOne(
        { _id: req.params.id, ownerId },
        { $set: { ...parsed.data, isRegular: true, updatedAt: new Date() } },
        { session }
      );
      const updatedCustomer = await customers.findOne({ _id: req.params.id, ownerId }, { session });
      if (!updatedCustomer) throw new Error(`Customer ${req.params.id} disappeared during update`);
      await recordHistory(ownerId, "Customer updated", updatedCustomer.name, [
        { collection: "customers", documentId: updatedCustomer._id, before, after: updatedCustomer }
      ], session);
      return updatedCustomer;
    });
  } finally {
    await session.endSession();
  }
  if (!after) return res.status(404).json({ error: "Customer not found" });
  res.json({
    id: after._id,
    name: after.name,
    phone: after.phone,
    address: after.address,
    isRegular: true
  });
}));
app.delete("/api/customers/:id", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const session = mongoClient.startSession();
  let deletedCustomer: CustomerDocument | null = null;
  try {
    await session.withTransaction(async () => {
      const customer = await customers.findOne(
        { _id: req.params.id, ownerId },
        { session }
      );
      if (!customer) return;
      const customerJobs = await jobs.find({ ownerId, customerId: customer._id }, { session }).toArray();
      await jobs.deleteMany({ ownerId, customerId: customer._id }, { session });
      const result = await customers.deleteOne({ _id: customer._id, ownerId }, { session });
      if (result.deletedCount !== 1) return;
      deletedCustomer = customer;
      await recordHistory(ownerId, "Customer deleted", `${customer.name} and ${customerJobs.length} service jobs`, [
        { collection: "customers", documentId: customer._id, before: customer, after: null },
        ...customerJobs.map((job): HistoryChange => ({
          collection: "jobs", documentId: job._id, before: job, after: null
        }))
      ], session);
    });
  } finally {
    await session.endSession();
  }
  if (!deletedCustomer) return res.status(404).json({ error: "Customer not found" });
  res.status(204).end();
}));

app.get("/api/jobs", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const { from, to } = dateRange(req);
  const records = await jobs.find({ ownerId, jobDate: { $gte: from, $lte: to } })
    .sort({ jobDate: -1, createdAt: -1 })
    .toArray();
  const customerIds = [...new Set(records.map((job) => job.customerId))];
  const customerRecords = customerIds.length
    ? await customers.find({ ownerId, _id: { $in: customerIds } }).toArray()
    : [];
  const customersById = new Map(customerRecords.map((customer) => [customer._id, customer]));
  res.json(records.map((job) => {
    const customer = customersById.get(job.customerId);
    if (!customer) throw new Error(`Customer ${job.customerId} for job ${job._id} was not found`);
    return {
      id: job._id,
      date: job.jobDate,
      tractorMeterHours: job.tractorMeterHours,
      total: jobIncomeTotal(job.lines),
      paidAmount: jobPaidAmount({ isPaid: job.isPaid, paidAmount: job.paidAmount, lines: job.lines }),
      balance: jobBalance({ isPaid: job.isPaid, paidAmount: job.paidAmount, lines: job.lines }),
      paid: jobBalance({ isPaid: job.isPaid, paidAmount: job.paidAmount, lines: job.lines }) === 0,
      notes: job.notes,
      customerId: customer._id,
      customerName: customer.name,
      customerPhone: customer.phone,
      lines: job.lines.map((line) => ({
        id: line.id,
        service: line.service,
        quantity: line.quantity,
        rate: line.rate,
        unit: line.unit,
        total: line.lineTotal,
        liters: line.liters,
        ratePerLiter: line.ratePerLiter
      }))
    };
  }));
}));
app.post("/api/jobs", asyncRoute(async (req, res) => {
  const parsed = jobInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check the job details and line items" });
  const ownerId = workspaceOwnerId();
  const existingCustomer = parsed.data.customerId
    ? await customers.findOne({ _id: parsed.data.customerId, ownerId }, { projection: { _id: 1 } })
    : null;
  if (parsed.data.customerId && !existingCustomer) return res.status(400).json({ error: "Select one of your customers" });

  const now = new Date();
  const newCustomer: CustomerDocument | null = parsed.data.newCustomer ? {
    _id: randomUUID(),
    ownerId,
    ...parsed.data.newCustomer,
    isRegular: true,
    createdAt: now,
    updatedAt: now
  } : null;
  const customerId = existingCustomer?._id ?? newCustomer?._id;
  if (!customerId) return res.status(400).json({ error: "Choose or add a customer before saving" });

  const lines: JobLineDocument[] = parsed.data.lines.map((line) => ({
    id: randomUUID(),
    ...line,
    lineTotal: lineTotal(line.quantity, line.rate)
  }));
  const total = jobIncomeTotal(lines);
  const job: JobDocument = {
    _id: randomUUID(),
    ownerId,
    customerId,
    jobDate: parsed.data.date,
    ...(parsed.data.tractorMeterHours !== undefined ? { tractorMeterHours: parsed.data.tractorMeterHours } : {}),
    totalAmount: total,
    isPaid: false,
    paidAmount: 0,
    paidAt: null,
    notes: parsed.data.notes,
    lines,
    createdAt: new Date()
  };
  let newJobPaidAmount = 0;
  let missingCustomer = false;
  const session = mongoClient.startSession();
  try {
    await session.withTransaction(async () => {
      newJobPaidAmount = 0;
      missingCustomer = false;
      const changes: HistoryChange[] = [];
      let customer: CustomerDocument | null = null;
      if (newCustomer) {
        await customers.insertOne(newCustomer, { session });
        customer = await customers.findOne({ _id: newCustomer._id, ownerId }, { session });
        if (!customer) throw new Error(`Customer ${newCustomer._id} was not saved`);
        changes.push({ collection: "customers", documentId: customer._id, before: null, after: customer });
      } else {
        customer = await customers.findOne({ _id: customerId, ownerId }, { session });
      }
      if (!customer) {
        missingCustomer = true;
        return;
      }
      await jobs.insertOne(job, { session });
      if (parsed.data.amountReceived > 0) {
        const customerJobs = await jobs.find(
          { ownerId, customerId },
          { session }
        ).sort({ jobDate: 1, createdAt: 1 }).toArray();
        const allocations = allocatePayment(customerJobs.map((record) => ({
          id: record._id,
          total: jobIncomeTotal(record.lines),
          paidAmount: jobPaidAmount({
            isPaid: record.isPaid,
            paidAmount: record.paidAmount,
            lines: record.lines
          })
        })), parsed.data.amountReceived);
        const recordsById = new Map(customerJobs.map((record) => [record._id, record]));
        for (const allocation of allocations) {
          const record = recordsById.get(allocation.id);
          if (!record) throw new Error(`Payment allocation references missing job ${allocation.id}`);
          const recordTotal = jobIncomeTotal(record.lines);
          const isPaid = allocation.paidAmount >= recordTotal;
          const paidAt = isPaid ? (record.paidAt ?? new Date()) : null;
          await jobs.updateOne(
            { _id: record._id, ownerId },
            { $set: { paidAmount: allocation.paidAmount, isPaid, paidAt } },
            { session }
          );
          const after = await jobs.findOne({ _id: record._id, ownerId }, { session });
          if (!after) throw new Error(`Job ${record._id} disappeared during payment allocation`);
          changes.push({
            collection: "jobs",
            documentId: record._id,
            before: record._id === job._id ? null : record,
            after
          });
          if (record._id === job._id) newJobPaidAmount = allocation.paidAmount;
        }
      } else {
        const after = await jobs.findOne({ _id: job._id, ownerId }, { session });
        if (!after) throw new Error(`Job ${job._id} was not saved`);
        changes.push({ collection: "jobs", documentId: job._id, before: null, after });
      }
      const meterDetails = job.tractorMeterHours === undefined ? "" : ` · Meter ${job.tractorMeterHours} hours`;
      await recordHistory(ownerId, "Service job added", `${customer.name} · ${job.jobDate}${meterDetails}`, changes, session);
    });
  } catch (error) {
    if (error instanceof RangeError) {
      return res.status(400).json({ error: "Amount received cannot exceed this customer's total outstanding balance" });
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (missingCustomer) return res.status(400).json({ error: "Select one of your customers" });
  const balance = roundMoney(total - newJobPaidAmount);
  res.status(201).json({
    id: job._id,
    total,
    paidAmount: newJobPaidAmount,
    balance,
    paid: balance === 0
  });
}));
app.patch("/api/jobs/:id/payment", asyncRoute(async (req, res) => {
  const paid = z.object({ paid: z.boolean() }).safeParse(req.body);
  if (!paid.success) return res.status(400).json({ error: "Payment status must be paid or unpaid" });
  const ownerId = workspaceOwnerId();
  const session = mongoClient.startSession();
  let after: JobDocument | null = null;
  try {
    after = await session.withTransaction(async () => {
      const before = await jobs.findOne({ _id: req.params.id, ownerId }, { session });
      if (!before) return null;
      const paidAmount = paid.data.paid ? jobIncomeTotal(before.lines) : 0;
      await jobs.updateOne(
        { _id: req.params.id, ownerId },
        { $set: {
          isPaid: paid.data.paid,
          paidAmount,
          paidAt: paid.data.paid ? new Date() : null
        } },
        { session }
      );
      const updatedJob = await jobs.findOne({ _id: req.params.id, ownerId }, { session });
      if (!updatedJob) throw new Error(`Job ${req.params.id} disappeared during payment update`);
      await recordHistory(ownerId, "Payment status changed", `${paid.data.paid ? "Marked paid" : "Marked unpaid"} · ${updatedJob.jobDate}`, [
        { collection: "jobs", documentId: updatedJob._id, before, after: updatedJob }
      ], session);
      return updatedJob;
    });
  } finally {
    await session.endSession();
  }
  if (!after) return res.status(404).json({ error: "Job not found" });
  const paidAmount = paid.data.paid ? jobIncomeTotal(after.lines) : 0;
  res.json({
    id: after._id,
    paid: paid.data.paid,
    paidAmount,
    balance: jobIncomeTotal(after.lines) - paidAmount
  });
}));

app.get("/api/expenses", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const { from, to } = dateRange(req);
  const [storedExpenses, jobRecords] = await Promise.all([
    expenses.find({ ownerId, expenseDate: { $gte: from, $lte: to } })
      .sort({ expenseDate: -1, createdAt: -1 })
      .toArray(),
    jobs.find({ ownerId, jobDate: { $gte: from, $lte: to }, "lines.service": "Diesel" }).toArray()
  ]);
  const results = storedExpenses.map((expense) => ({
    id: expense._id,
    date: expense.expenseDate,
    category: expense.category,
    description: expense.description,
    amount: expense.amount,
    liters: expense.liters,
    ratePerLiter: expense.ratePerLiter,
    deletable: true
  }));
  for (const job of jobRecords) {
    for (const line of job.lines) {
      if (line.service !== "Diesel") continue;
      results.push({
        id: line.id,
        date: job.jobDate,
        category: "Fuel",
        description: "Diesel used for service job",
        amount: line.lineTotal,
        liters: line.liters,
        ratePerLiter: line.ratePerLiter,
        deletable: false
      });
    }
  }
  res.json(results.sort((left, right) => right.date.localeCompare(left.date)));
}));
app.post("/api/expenses", asyncRoute(async (req, res) => {
  const parsed = expenseInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check the expense details and amount" });
  const expense: ExpenseDocument = {
    _id: randomUUID(),
    ownerId: workspaceOwnerId(),
    expenseDate: parsed.data.date,
    category: parsed.data.category,
    description: parsed.data.description,
    amount: parsed.data.amount,
    liters: parsed.data.liters,
    ratePerLiter: parsed.data.ratePerLiter,
    createdAt: new Date()
  };
  const session = mongoClient.startSession();
  let savedExpense: ExpenseDocument | null = null;
  try {
    savedExpense = await session.withTransaction(async () => {
      await expenses.insertOne(expense, { session });
      const insertedExpense = await expenses.findOne({ _id: expense._id, ownerId: expense.ownerId }, { session });
      if (!insertedExpense) throw new Error(`Expense ${expense._id} was not saved`);
      await recordHistory(expense.ownerId, "Expense added", `${insertedExpense.description || insertedExpense.category} · ${insertedExpense.amount}`, [
        { collection: "expenses", documentId: insertedExpense._id, before: null, after: insertedExpense }
      ], session);
      return insertedExpense;
    });
  } finally {
    await session.endSession();
  }
  if (!savedExpense) throw new Error(`Expense ${expense._id} was not saved`);
  res.status(201).json({
    id: savedExpense._id,
    date: savedExpense.expenseDate,
    category: savedExpense.category,
    description: savedExpense.description,
    amount: savedExpense.amount,
    liters: savedExpense.liters,
    ratePerLiter: savedExpense.ratePerLiter
  });
}));
app.delete("/api/expenses/:id", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const session = mongoClient.startSession();
  let deletedExpense: ExpenseDocument | null = null;
  try {
    await session.withTransaction(async () => {
      const expense = await expenses.findOne({ _id: req.params.id, ownerId }, { session });
      if (!expense) return;
      const result = await expenses.deleteOne({ _id: expense._id, ownerId }, { session });
      if (result.deletedCount !== 1) return;
      deletedExpense = expense;
      await recordHistory(ownerId, "Expense deleted", `${expense.description || expense.category} · ${expense.amount}`, [
        { collection: "expenses", documentId: expense._id, before: expense, after: null }
      ], session);
    });
  } finally {
    await session.endSession();
  }
  if (!deletedExpense) return res.status(404).json({ error: "Expense not found" });
  res.status(204).end();
}));

app.get("/api/history", asyncRoute(async (_req, res) => {
  const ownerId = workspaceOwnerId();
  const records = await history.find({ ownerId }).sort({ createdAt: -1 }).toArray();
  const entries = await Promise.all(records.map(async (event) => {
    const undoReason = await undoBlockReason(event);
    return {
      id: event._id,
      label: event.label,
      details: event.details,
      createdAt: event.createdAt,
      canUndo: undoReason === null,
      undoReason,
      isUndo: Boolean(event.undoOf),
      undone: Boolean(event.undoneAt)
    };
  }));
  res.json(entries);
}));
app.post("/api/history/:id/undo", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const session = mongoClient.startSession();
  let outcome: { failure: { status: number; message: string } | null; undoEventId: string | null };
  try {
    outcome = await session.withTransaction(async () => {
      const event = await history.findOne({ _id: req.params.id, ownerId }, { session });
      if (!event) {
        return { failure: { status: 404, message: "History operation not found" }, undoEventId: null };
      }
      const blockReason = await undoBlockReason(event, session);
      if (blockReason) {
        return { failure: { status: 409, message: blockReason }, undoEventId: null };
      }
      for (const change of event.changes) await restoreHistoryChange(change, ownerId, session);
      const undoEventId = randomUUID();
      const undoneAt = new Date();
      const undoChanges = event.changes.map((change): HistoryChange => {
        switch (change.collection) {
          case "customers":
            return { ...change, before: change.after, after: change.before };
          case "jobs":
            return { ...change, before: change.after, after: change.before };
          case "expenses":
            return { ...change, before: change.after, after: change.before };
        }
      });
      const undoEvent: HistoryDocument = {
        _id: undoEventId,
        ownerId,
        label: "Undo",
        details: `Reversed ${event.label}: ${event.details}`,
        createdAt: undoneAt,
        changes: undoChanges,
        undoOf: event._id
      };
      await history.insertOne(undoEvent, { session });
      await history.updateOne(
        { _id: event._id, ownerId },
        { $set: { undoneAt, undoEventId } },
        { session }
      );
      return { failure: null, undoEventId };
    });
  } finally {
    await session.endSession();
  }
  if (outcome.failure) return res.status(outcome.failure.status).json({ error: outcome.failure.message });
  res.json({ id: outcome.undoEventId });
}));

app.get("/api/dashboard", asyncRoute(async (req, res) => {
  const ownerId = workspaceOwnerId();
  const { from, to } = dateRange(req);
  const [jobRecords, expenseRecords] = await Promise.all([
    jobs.find({ ownerId, jobDate: { $gte: from, $lte: to } }).toArray(),
    expenses.find({ ownerId, expenseDate: { $gte: from, $lte: to } }).toArray()
  ]);
  res.json(dashboardTotals(
    jobRecords.map(({ isPaid, paidAmount, lines }) => ({ isPaid, paidAmount, lines })),
    expenseRecords.map((expense) => expense.amount)
  ));
}));

app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error(`${req.method} ${req.originalUrl} failed`, err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function initializeDatabase() {
  await mongoClient.connect();
  await database.command({ ping: 1 });
  await Promise.all([
    owners.createIndex({ email: 1 }, { unique: true }),
    customers.createIndex({ ownerId: 1, isRegular: -1, name: 1 }),
    jobs.createIndex({ ownerId: 1, jobDate: -1, createdAt: -1 }),
    jobs.createIndex({ customerId: 1 }),
    expenses.createIndex({ ownerId: 1, expenseDate: -1, createdAt: -1 }),
    history.createIndex({ ownerId: 1, createdAt: -1 })
  ]);
  const existingOwners = await owners.find({}, { projection: { _id: 1 } }).limit(2).toArray();
  if (existingOwners.length > 1) {
    throw new Error("Local-only mode supports one owner workspace; multiple owner accounts were found");
  }
  if (existingOwners[0]) {
    localOwnerId = existingOwners[0]._id;
  } else {
    const owner: OwnerDocument = {
      _id: randomUUID(),
      email: "local-workspace@tractor.local",
      passwordHash: "",
      createdAt: new Date()
    };
    try {
      await owners.insertOne(owner);
      localOwnerId = owner._id;
    } catch (error) {
      const existingOwner = await owners.findOne({ email: owner.email });
      if (!existingOwner) throw error;
      localOwnerId = existingOwner._id;
    }
  }
}

export function initialize() {
  if (!initialization) {
    initialization = initializeDatabase().catch((error: unknown) => {
      initialization = null;
      throw error;
    });
  }
  return initialization;
}

export async function closeDatabase() {
  await mongoClient.close();
}
