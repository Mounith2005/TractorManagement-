import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft, ArrowUpRight, CalendarDays, Check, CircleDollarSign,
  Clock3, CreditCard, FileText, Gauge, History as HistoryIcon, Leaf, Menu, Plus, Search, Settings2,
  Pencil, ShieldCheck, Tractor, Trash2, Users, Wallet, X
} from "lucide-react";
import { api, Customer, Dashboard, Expense, HistoryEntry, Job, JobLine } from "./api";

type Section = "Enter details" | "Overview" | "Jobs" | "Customers" | "Expenses" | "History";
type JobSubmission = {
  customerId?: string;
  newCustomer?: Pick<Customer, "name" | "phone" | "address">;
  date: string;
  tractorMeterHours?: number;
  notes: string;
  amountReceived: number;
  lines: Omit<JobLine, "id" | "total">[];
};
type JobLineDraft = Omit<JobLine, "id" | "total"> & { formId: number };
const money = (amount: number) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 0
}).format(Number(amount) || 0);
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
const firstOfMonth = `${today.slice(0, 8)}01`;
const initialSummary: Dashboard = { revenue: 0, unpaid: 0, expenses: 0, profit: 0, jobCount: 0 };
const navItems: { title: Section; icon: typeof Gauge }[] = [
  { title: "Enter details", icon: Plus }, { title: "Overview", icon: Gauge }, { title: "Jobs", icon: Tractor },
  { title: "Customers", icon: Users }, { title: "Expenses", icon: Wallet }, { title: "History", icon: HistoryIcon }
];

export default function App() {
  const [section, setSection] = useState<Section>("Enter details");
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [summary, setSummary] = useState(initialSummary);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ kind: "success" | "warning"; message: string; actionUrl?: string } | null>(null);
  const [modal, setModal] = useState<"job" | "expense" | "customer" | "payment" | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [paymentCustomer, setPaymentCustomer] = useState<Customer | null>(null);
  const [mobileNav, setMobileNav] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [customerRows, jobRows, expenseRows, totals] = await Promise.all([
        api.customers(), api.jobs(from, to), api.expenses(from, to), api.dashboard(from, to)
      ]);
      setCustomers(customerRows); setJobs(jobRows); setExpenses(expenseRows); setSummary(totals);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to load records";
      setError(message);
    } finally { setLoading(false); }
  }, [from, to]);

  useEffect(() => { void refresh(); }, [refresh]);
  const refreshHistory = useCallback(async () => {
    try {
      setHistoryEntries(await api.history());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load history");
    }
  }, []);
  useEffect(() => {
    if (section === "History") void refreshHistory();
  }, [section, refreshHistory]);
  const addJob = async (data: JobSubmission) => {
    setNotice(null);
    const customerData = data.newCustomer
      ? { newCustomer: data.newCustomer }
      : data.customerId ? { customerId: data.customerId } : null;
    if (!customerData) throw new Error("Choose or add a customer before saving");
    const customer = data.newCustomer ?? customers.find((item) => item.id === data.customerId);
    if (!customer) throw new Error("Could not find the selected customer's details");
    const phone = whatsappPhone(customer.phone);
    const smsWindow = phone ? window.open("about:blank", "_blank") : null;
    let result;
    try {
      result = await api.createJob({
        ...customerData,
        date: data.date,
        tractorMeterHours: data.tractorMeterHours,
        notes: data.notes,
        amountReceived: data.amountReceived, lines: data.lines
      });
    } catch (error) {
      smsWindow?.close();
      throw error;
    }
    setModal(null);
    await refresh();
    setSection("Overview");
    if (!phone) {
      setNotice({ kind: "warning", message: "Job saved, but this phone number cannot open a text message. Update the customer's mobile number." });
      return;
    }
    const totalHours = data.lines.reduce((sum, line) => sum + (line.unit === "hours" ? line.quantity : 0), 0);
    const message = [
      `Hello ${customer.name},`,
      `Tractor service summary — ${formatDate(data.date)}`,
      `Total hours: ${formatDuration(totalHours)}`,
      `Total amount: ${money(result.total)}`,
      `Amount paid: ${money(result.paidAmount)}`,
      `Amount pending: ${money(result.balance)}`,
      "Thank you — FieldLedger"
    ].join("\n");
    const smsUrl = `sms:${phone}?body=${encodeURIComponent(message)}`;
    if (smsWindow) smsWindow.location.href = smsUrl;
    setNotice({
      kind: "success",
      message: "Job saved. Review the text message and tap Send.",
      ...(!smsWindow ? { actionUrl: smsUrl } : {})
    });
  };
  const addExpense = async (data: Omit<Expense, "id">) => {
    await api.createExpense(data); setModal(null); await refresh();
  };
  const addCustomer = async (data: Omit<Customer, "id">) => {
    if (editingCustomer) await api.updateCustomer(editingCustomer.id, data);
    else await api.saveCustomer(data);
    setModal(null); setEditingCustomer(null); await refresh();
  };
  const recordCustomerPayment = async (amount: number) => {
    if (!paymentCustomer) throw new Error("Choose a customer before recording payment");
    await api.recordCustomerPayment(paymentCustomer.id, amount);
    setModal(null);
    setPaymentCustomer(null);
    await refresh();
  };
  const deleteCustomer = async (customer: Customer) => {
    if (!window.confirm(`Delete ${customer.name} and all of their service jobs? This cannot be undone.`)) return;
    try {
      await api.deleteCustomer(customer.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete customer");
    }
  };
  const deleteExpense = async (expense: Expense) => {
    if (!window.confirm(`Delete "${expense.description}" (${money(expense.amount)})? You can undo this from History.`)) return;
    try {
      await api.deleteExpense(expense.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete expense");
    }
  };
  const openPaymentForJob = (job: Job) => {
    const customer = customers.find((item) => item.id === job.customerId);
    if (!customer) {
      setError("Could not find this job's customer");
      return;
    }
    setPaymentCustomer(customer);
    setModal("payment");
  };
  const undoHistoryEntry = async (entry: HistoryEntry) => {
    if (!window.confirm(`Undo "${entry.label}" — ${entry.details}?`)) return;
    try {
      await api.undoHistory(entry.id);
      await Promise.all([refresh(), refreshHistory()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not undo this operation");
    }
  };

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <a className="brand" href="#" onClick={(event) => event.preventDefault()}>
        <span className="brand-mark"><Tractor size={21} aria-hidden="true" /><img src="/fieldledger-mark.svg" alt="FieldLedger tractor logo" onError={(event) => { event.currentTarget.style.display = "none"; }} /></span>
        <span>field<span className="brand-light">ledger</span><small>TRACTOR ACCOUNTS</small></span>
      </a>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="nav-list">{navItems.map(({ title, icon: Icon }) =>
        <button key={title} className={`nav-item ${section === title ? "active" : ""}`} onClick={() => { setSection(title); setMobileNav(false); }}>
          <span className="nav-icon"><Icon size={18} /></span><span className="nav-label">{title}</span>{title === "Jobs" && <span className="nav-count">{jobs.length}</span>}
        </button>
      )}</nav>
      <div className="sidebar-bottom">
        <div className="support-card"><div className="support-icon"><ShieldCheck size={17} /></div><strong>Local-only workspace</strong><p>Keep this app on your own device.</p></div>
        <div className="profile"><span className="avatar"><Tractor size={17} /></span><span className="profile-copy"><strong>Tractor accounts</strong><small>Local workspace</small></span></div>
      </div>
    </aside>
    {mobileNav && <button className="nav-scrim" aria-label="Close menu" onClick={() => setMobileNav(false)} />}
    <main className="main-area">
      <header className="topbar">
        <button className="icon-button mobile-menu" onClick={() => setMobileNav(!mobileNav)} aria-label="Open menu"><Menu size={20} /></button>
        <div className="breadcrumb">Workspace <span>/</span> <strong>{section}</strong></div>
        <div className="top-actions">
          <span className="workspace-status"><span className="live-dot" /><ShieldCheck size={16} /><span>Saved on this device</span></span>
        </div>
      </header>
      <div className="page-content">
        <div className="page-heading">
          <div><div className="eyebrow"><Leaf size={13} /> YOUR BUSINESS, IN GOOD ORDER</div>
            <h1>{section === "Overview" ? "Your dashboard" : section}</h1>
            <p>{section === "Enter details" ? "Add a customer and record today's tractor work." : section === "Overview" ? "Here's how your tractor service business is doing." : section === "History" ? "Review changes and undo an operation when needed." : `Keep track of your ${section.toLowerCase()} and stay on top of the details.`}</p>
          </div>
          {section !== "Enter details" && section !== "History" && <div className="heading-actions">
            <label className="date-filter"><CalendarDays size={16} /><input aria-label="Start date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span>—</span><input aria-label="End date" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button className="button button-primary" onClick={() => setModal(section === "Expenses" ? "expense" : section === "Customers" ? "customer" : "job")}><Plus size={17} /> {section === "Expenses" ? "Add expense" : section === "Customers" ? "Add customer" : "New job"}</button>
          </div>}
        </div>

        {error && <div className="error-banner"><span>{error}{error === "Failed to fetch" ? ". Check that the API and database are configured." : ""}</span><button onClick={() => { void refresh(); if (section === "History") void refreshHistory(); }}>Retry</button></div>}
        {notice && <div className={`notification-banner ${notice.kind}`} role="status"><span>{notice.message}{notice.actionUrl && <> <a href={notice.actionUrl} target="_blank" rel="noreferrer">Open Messages</a></>}</span><button onClick={() => setNotice(null)} aria-label="Dismiss notification"><X size={15} /></button></div>}
        {section === "Enter details" && <section className="panel entry-panel">
          <div className="panel-heading entry-heading"><span className="entry-heading-icon"><Tractor size={21} /></span><div><h2>Record tractor work</h2><p>Choose a customer or add a new one, then enter the work details.</p></div><span className="entry-heading-art" aria-hidden="true"><img src="/fieldledger-mark.svg" alt="" /></span></div>
          {loading ? <Loading /> : <JobForm customers={customers} onSave={addJob} onCancel={() => setSection("Overview")} showCancel={false} submitLabel="Save details and view dashboard" />}
        </section>}
        {section === "Overview" && <Overview summary={summary} jobs={jobs} expenses={expenses} customers={customers} openJob={() => setModal("job")} openExpense={() => setModal("expense")} onPayment={openPaymentForJob} loading={loading} />}
        {section === "Jobs" && <JobsPage jobs={jobs} onPayment={openPaymentForJob} openJob={() => setModal("job")} />}
        {section === "Customers" && <CustomersPage customers={customers} jobs={jobs} openCustomer={() => { setEditingCustomer(null); setModal("customer"); }} onEdit={(customer) => { setEditingCustomer(customer); setModal("customer"); }} onDelete={(customer) => void deleteCustomer(customer)} onRecordPayment={(customer) => { setPaymentCustomer(customer); setModal("payment"); }} />}
        {section === "Expenses" && <ExpensesPage expenses={expenses} openExpense={() => setModal("expense")} onDelete={(expense) => void deleteExpense(expense)} />}
        {section === "History" && <HistoryPage entries={historyEntries} onUndo={(entry) => void undoHistoryEntry(entry)} onNewEntry={() => setSection("Enter details")} />}
        <footer className="footer"><span><span className="footer-brand"><img src="/fieldledger-mark.svg" alt="" /> FieldLedger</span><span className="footer-dot">·</span> Tractor service accounts</span><span>Made for your day in the field <Leaf size={13} /></span></footer>
      </div>
    </main>
    <nav className="mobile-bottom-nav" aria-label="Main navigation">
      {navItems.map(({ title, icon: Icon }) => <button key={title} className={`nav-item ${section === title ? "active" : ""}`} onClick={() => setSection(title)} aria-current={section === title ? "page" : undefined}>
        <span className="nav-icon"><Icon size={18} /></span><span className="nav-label">{title === "Enter details" ? "Details" : title}</span>
      </button>)}
    </nav>
    {modal && <Modal title={modal === "job" ? "Record a service job" : modal === "expense" ? "Add a business expense" : modal === "payment" ? "Record a customer payment" : editingCustomer ? "Edit customer" : "Add a customer"} onClose={() => { setModal(null); setPaymentCustomer(null); }}>
      {modal === "job" ? <JobForm customers={customers} onSave={addJob} onCancel={() => setModal(null)} /> :
       modal === "expense" ? <ExpenseForm onSave={addExpense} onCancel={() => setModal(null)} /> :
       modal === "payment" && paymentCustomer ? <PaymentForm customer={paymentCustomer} onSave={recordCustomerPayment} onCancel={() => { setModal(null); setPaymentCustomer(null); }} /> :
       <CustomerForm initial={editingCustomer} onSave={addCustomer} onCancel={() => { setModal(null); setEditingCustomer(null); }} />}
    </Modal>}
  </div>;
}

function Overview({ summary, jobs, expenses, customers, openJob, openExpense, onPayment, loading }: {
  summary: Dashboard; jobs: Job[]; expenses: Expense[]; customers: Customer[];
  openJob: () => void; openExpense: () => void; onPayment: (job: Job) => void; loading: boolean
}) {
  const recentJobs = jobs.slice(0, 5);
  return <><section className="stat-grid">
    <StatCard label="Money earned" value={money(summary.revenue)} note={`${summary.jobCount} jobs this period`} icon={ArrowDownLeft} tint="green" />
    <StatCard label="Still to collect" value={money(summary.unpaid)} note={summary.unpaid ? "From unpaid service jobs" : "All caught up"} icon={Clock3} tint="amber" />
    <StatCard label="Money spent" value={money(summary.expenses)} note={`${expenses.length} expenses this period`} icon={ArrowUpRight} tint="rose" />
    <StatCard label="Money left" value={money(summary.profit)} note="Earned minus spent" icon={CircleDollarSign} tint="ink" />
  </section>
  <div className="overview-grid">
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Recent service jobs</h2><p>Your latest work and payment status</p></div><button className="text-button" onClick={openJob}>Add job <ArrowUpRight size={14} /></button></div>
      {loading ? <Loading /> : recentJobs.length ? <div className="table-scroll"><table><thead><tr><th>Customer</th><th>Service</th><th>Date</th><th>Amount</th><th>Balance</th><th>Status</th></tr></thead><tbody>{recentJobs.map((job) => <tr key={job.id}><td><div className="customer-cell"><span className="mini-avatar">{job.customerName.charAt(0).toUpperCase()}</span><strong>{job.customerName}</strong></div></td><td className="service-cell">{job.lines.map((line) => line.service === "Diesel" ? "Diesel expense" : line.service).join(", ")}</td><td className="muted">{formatDate(job.date)}</td><td className="amount-cell">{money(job.total)}</td><td className="amount-cell">{money(job.balance)}</td><td><PaymentPill paid={job.paid} partial={job.paidAmount > 0 && !job.paid} onClick={() => onPayment(job)} /></td></tr>)}</tbody></table></div> : <EmptyState icon={Tractor} title="No jobs for these dates" detail="Your service records will show up here." action="Record first job" onClick={openJob} />}
      <div className="panel-foot"><span>Showing latest {recentJobs.length} of {jobs.length} jobs</span><span className="period-chip"><CalendarDays size={13} /> Selected period</span></div>
    </section>
    <aside className="right-stack">
      <section className="panel quick-panel"><div className="panel-heading"><div><h2>Quick actions</h2><p>Keep your books up to date</p></div><Settings2 size={16} className="muted-icon" /></div>
        <button className="quick-action" onClick={openJob}><span className="quick-icon green-bg"><Tractor size={17} /></span><span><strong>Record a job</strong><small>Add service and payment details</small></span><Plus size={16} /></button>
        <button className="quick-action" onClick={openExpense}><span className="quick-icon gold-bg"><CreditCard size={17} /></span><span><strong>Add an expense</strong><small>Log a business purchase</small></span><Plus size={16} /></button>
        <div className="quick-divider" />
        <div className="quick-summary"><span><Users size={15} /> Customers</span><strong>{customers.length}</strong></div>
        <div className="quick-summary"><span><FileText size={15} /> Unpaid jobs</span><strong>{jobs.filter((j) => !j.paid).length}</strong></div>
      </section>
      <section className="tip-card"><div className="tip-icon"><Leaf size={17} /></div><div><span className="tip-label">A LITTLE REMINDER</span><p>Small, regular records make it easier to see how your business is growing.</p></div></section>
    </aside>
  </div>
  </>;
}
function StatCard({ label, value, note, icon: Icon, tint }: { label: string; value: string; note: string; icon: typeof Gauge; tint: string }) {
  return <article className="stat-card"><div className="stat-top"><span>{label}</span><span className={`stat-icon ${tint}`}><Icon size={17} /></span></div><strong className="stat-value">{value}</strong><span className="stat-note">{note}</span></article>;
}
function JobsPage({ jobs, onPayment, openJob }: { jobs: Job[]; onPayment: (job: Job) => void; openJob: () => void }) {
  return <section className="panel list-panel"><div className="panel-heading"><div><h2>Service jobs</h2><p>Every service recorded for this date range</p></div><span className="count-pill">{jobs.length} jobs</span></div>
    {jobs.length ? <div className="table-scroll"><table><thead><tr><th>Customer</th><th>Work details</th><th>Date</th><th>Meter hours</th><th>Job total</th><th>Paid</th><th>Balance</th><th>Payment</th><th>Bill</th></tr></thead><tbody>{jobs.map((job) => <tr key={job.id}><td><div className="customer-cell"><span className="mini-avatar">{job.customerName.charAt(0).toUpperCase()}</span><div><strong>{job.customerName}</strong><small className="sub-cell">{job.customerPhone}</small></div></div></td><td>{job.lines.map((line) => <div className="line-summary" key={line.id}>{line.service === "Diesel" ? "Diesel expense" : line.service} <span>{line.service === "Diesel" ? money(line.total ?? line.quantity * line.rate) : `${formatLineQuantity(line)} × ${money(line.rate)}`}</span></div>)}</td><td className="muted">{formatDate(job.date)}</td><td className="muted">{job.tractorMeterHours === undefined ? "—" : `${job.tractorMeterHours} hr`}</td><td className="amount-cell">{money(job.total)}</td><td className="amount-cell">{money(job.paidAmount)}</td><td className="amount-cell">{money(job.balance)}</td><td><PaymentPill paid={job.paid} partial={job.paidAmount > 0 && !job.paid} onClick={() => onPayment(job)} /></td><td>{job.paid ? <ShareBill job={job} /> : <span className="muted">—</span>}</td></tr>)}</tbody></table></div> : <EmptyState icon={Tractor} title="No jobs in this period" detail="Add your first service record to get started." action="Record a job" onClick={openJob} />}
  </section>;
}
function CustomersPage({ customers, jobs, openCustomer, onEdit, onDelete, onRecordPayment }: { customers: Customer[]; jobs: Job[]; openCustomer: () => void; onEdit: (customer: Customer) => void; onDelete: (customer: Customer) => void; onRecordPayment: (customer: Customer) => void }) {
  const [search, setSearch] = useState("");
  const filtered = customers.filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="panel list-panel"><div className="panel-heading"><div><h2>Your customers</h2><p>Balances combine all jobs; record payments in installments</p></div><div className="customer-tools"><label className="search-box"><Search size={16} /><input placeholder="Find a customer" value={search} onChange={(e) => setSearch(e.target.value)} /></label><span className="count-pill">{customers.length} customers</span></div></div>
    {filtered.length ? <div className="customer-grid">{filtered.map((customer) => <article className="customer-card" key={customer.id}><div className="customer-card-top"><span className="customer-avatar">{customer.name.charAt(0).toUpperCase()}</span><div className="customer-card-tags"><button className="edit-customer" onClick={() => onEdit(customer)} aria-label={`Edit ${customer.name}`}><Pencil size={13} /></button><button className="edit-customer delete-customer" onClick={() => onDelete(customer)} aria-label={`Delete ${customer.name}`} title="Delete customer and service jobs"><Trash2 size={13} /></button></div></div><h3>{customer.name}</h3><a href={`tel:${customer.phone}`} className="customer-phone">{customer.phone}</a><p className="customer-address">{customer.address || "No address added"}</p><div className="customer-totals"><span>Work amount<strong>{money(customer.totalBilled ?? 0)}</strong></span><span>Paid to date<strong>{money(customer.totalPaid ?? 0)}</strong></span><span>Still due<strong>{money(customer.balance ?? 0)}</strong></span></div><div className="customer-card-foot"><span><Tractor size={14} /> {jobs.filter((job) => job.customerId === customer.id).length} jobs in period</span>{(customer.balance ?? 0) > 0 && <button className="customer-payment-button" onClick={() => onRecordPayment(customer)}><CircleDollarSign size={14} /> Record payment</button>}</div></article>)}</div> : <EmptyState icon={Users} title="No customers found" detail="Add a customer or try another search." action="Add a customer" onClick={openCustomer} />}
  </section>;
}
function ExpensesPage({ expenses, openExpense, onDelete }: { expenses: Expense[]; openExpense: () => void; onDelete: (expense: Expense) => void }) {
  return <section className="panel list-panel"><div className="panel-heading"><div><h2>Business expenses</h2><p>Purchases and costs recorded for this period</p></div><span className="count-pill">{expenses.length} records</span></div>
    {expenses.length ? <div className="table-scroll"><table><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Fuel details</th><th>Amount</th><th>Action</th></tr></thead><tbody>{expenses.map((item) => <tr key={item.id}><td className="muted">{formatDate(item.date)}</td><td><span className="category-tag">{item.category}</span></td><td>{item.description || "—"}</td><td className="muted">{item.liters ? `${item.liters} L` : "—"}{item.ratePerLiter !== undefined ? ` · ${money(item.ratePerLiter)}/L` : ""}</td><td className="amount-cell">{money(item.amount)}</td><td>{item.deletable === false ? <span className="muted">—</span> : <button className="edit-customer delete-expense" onClick={() => onDelete(item)} aria-label={`Delete expense ${item.description || item.category}`} title="Delete expense"><Trash2 size={14} /></button>}</td></tr>)}</tbody></table></div> : <EmptyState icon={Wallet} title="No expenses recorded" detail="Keep your business costs in one place." action="Add an expense" onClick={openExpense} />}
  </section>;
}
function HistoryPage({ entries, onUndo, onNewEntry }: {
  entries: HistoryEntry[];
  onUndo: (entry: HistoryEntry) => void;
  onNewEntry: () => void;
}) {
  return <section className="panel list-panel history-panel">
    <div className="panel-heading"><div><h2>Operation history</h2><p>Every customer, job, payment, and expense change is recorded here.</p></div><span className="count-pill">{entries.length} operations</span></div>
    {entries.length ? <div className="history-list">{entries.map((entry) =>
      <article className="history-entry" key={entry.id}>
        <div className="history-entry-copy">
          <strong>{entry.label}</strong>
          <span>{entry.details}</span>
          <time>{new Date(entry.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</time>
        </div>
        {entry.canUndo
          ? <button className="button button-quiet" onClick={() => onUndo(entry)}>Undo</button>
          : <div className="history-entry-status">
            <span>{entry.undone ? "Undone" : entry.isUndo ? "Undo recorded" : "Cannot undo"}</span>
            {!entry.undone && !entry.isUndo && entry.undoReason && <small>{entry.undoReason}</small>}
          </div>}
      </article>
    )}</div> : <EmptyState icon={HistoryIcon} title="No operations yet" detail="New entries and changes will appear here." action="Enter details" onClick={onNewEntry} />}
  </section>;
}
function PaymentPill({ paid, partial = false, onClick }: { paid: boolean; partial?: boolean; onClick: () => void }) {
  const label = paid ? "Paid" : partial ? "Part paid" : "Unpaid";
  return paid
    ? <span className={`payment-pill ${paid ? "is-paid" : "is-unpaid"}`}><span />{label}</span>
    : <button className={`payment-pill ${partial ? "is-paid" : "is-unpaid"}`} onClick={onClick} title="Record a customer payment"><span />{label}</button>;
}
function ShareBill({ job }: { job: Job }) {
  const billableLines = job.lines.filter((line) => line.service !== "Diesel");
  const phone = whatsappPhone(job.customerPhone);
  const serviceDetails = billableLines.map((line) =>
    `${line.service}: ${formatLineQuantity(line)} × ${money(line.rate)} = ${money(line.total ?? line.quantity * line.rate)}`
  ).join("\n");
  const message = `Hello ${job.customerName},\n\nTractor service bill — ${formatDate(job.date)}\n${serviceDetails}\n\nTotal: ${money(job.total)}\nPayment received. Thank you.`;
  return phone
    ? <a className="share-link" target="_blank" rel="noreferrer" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`}><ArrowUpRight size={14} /> Share bill</a>
    : <span className="muted" title="Update this customer's phone number with a valid WhatsApp number">Check WhatsApp number</span>;
}
function whatsappPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : "";
}
function EmptyState({ icon: Icon, title, detail, action, onClick }: { icon: typeof Gauge; title: string; detail: string; action: string; onClick: () => void }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={22} /></span><strong>{title}</strong><p>{detail}</p><button className="button button-soft" onClick={onClick}><Plus size={15} />{action}</button></div>;
}
function Loading() { return <div className="loading-state"><span className="spinner" /> Loading your records…</div>; }
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><div><span className="eyebrow">FIELDLEDGER RECORD</span><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={19} /></button></div>{children}</section></div>;
}
function CustomerForm({ initial, onSave, onCancel }: { initial: Customer | null; onSave: (value: Omit<Customer, "id">) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [phone, setPhone] = useState(initial?.phone ?? ""); const [address, setAddress] = useState(initial?.address ?? ""); const [error, setError] = useState("");
  const submit = async (e: FormEvent) => { e.preventDefault(); try { await onSave({ name, phone, address }); } catch (err) { setError(err instanceof Error ? err.message : "Could not save customer"); } };
  return <form className="modal-form" onSubmit={submit}><label className="field-label">Customer name<input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ramesh Kumar" /></label><label className="field-label">Mobile number<input required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" /></label><label className="field-label">Village or address <span className="optional">Optional</span><textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Village, street or landmark" /></label>{error && <div className="form-error">{error}</div>}<FormActions onCancel={onCancel} submitLabel={initial ? "Save changes" : "Save customer"} /></form>;
}
function PaymentForm({ customer, onSave, onCancel }: { customer: Customer; onSave: (amount: number) => Promise<void>; onCancel: () => void }) {
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const currentBalance = customer.balance ?? 0;
  const paymentAmount = Number(amount) || 0;
  const remainingBalance = Math.max(0, currentBalance - paymentAmount);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      setError("Enter a payment greater than zero");
      return;
    }
    if (paymentAmount > currentBalance) {
      setError(`Payment cannot exceed the customer's outstanding balance of ${money(currentBalance)}`);
      return;
    }
    try {
      await onSave(paymentAmount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record this payment");
    }
  };
  return <form className="modal-form" onSubmit={submit}>
    <div className="payment-customer-summary"><strong>{customer.name}</strong><span>Current outstanding balance <b>{money(currentBalance)}</b></span></div>
    <label className="field-label">Payment received now (INR)<div className="amount-input"><span>₹</span><input required autoFocus type="number" min="0.01" max={currentBalance} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Enter amount received" /></div></label>
    <div className="payment-balance"><span>Balance after payment</span><strong>{money(remainingBalance)}</strong></div>
    <p className="payment-form-note">Applied to the customer's oldest unpaid jobs first.</p>
    {error && <div className="form-error">{error}</div>}
    <FormActions onCancel={onCancel} submitLabel="Record payment" />
  </form>;
}
function JobForm({ customers, onSave, onCancel, showCancel = true, submitLabel = "Save job" }: { customers: Customer[]; onSave: (value: JobSubmission) => Promise<void>; onCancel: () => void; showCancel?: boolean; submitLabel?: string }) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "__new__"); const [date, setDate] = useState(today); const [notes, setNotes] = useState(""); const [error, setError] = useState("");
  const [newName, setNewName] = useState(""); const [newPhone, setNewPhone] = useState(""); const [newAddress, setNewAddress] = useState(""); const [tractorMeterHours, setTractorMeterHours] = useState("");
  const [lines, setLines] = useState<JobLineDraft[]>([{ formId: 0, service: "Rotavator", quantity: 1, rate: 0, unit: "hours" }]);
  const [amountReceived, setAmountReceived] = useState("0");
  const total = useMemo(() => lines.reduce((sum, line) => sum + line.quantity * line.rate, 0), [lines]);
  const selectedCustomer = customers.find((customer) => customer.id === customerId);
  const previousBalance = selectedCustomer?.balance ?? 0;
  const totalCustomerBalance = previousBalance + total;
  const receivedNow = Number(amountReceived) || 0;
  const balanceAfterPayment = Math.max(0, totalCustomerBalance - receivedNow);
  const addLine = () => setLines((current) => [...current, {
    formId: Math.max(-1, ...current.map((line) => line.formId)) + 1,
    service: "5-arm kalapai",
    quantity: 1,
    rate: 0,
    unit: "hours"
  }]);
  const updateLine = (formId: number, patch: Partial<JobLine>) =>
    setLines((current) => current.map((line) => line.formId === formId ? { ...line, ...patch } : line));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!customerId) { setError("Choose a customer before saving"); return; }
    if (customerId === "__new__" && (!newName.trim() || !newPhone.trim())) { setError("Enter the new customer's name and phone number"); return; }
    if (lines.some((line) => line.unit === "hours" && line.quantity <= 0)) { setError("Enter a duration greater than 00:00"); return; }
    if (!Number.isFinite(receivedNow) || receivedNow < 0 || receivedNow > totalCustomerBalance) {
      setError(`Amount received must be between ₹0 and ${money(totalCustomerBalance)}`);
      return;
    }
    try {
      await onSave({
        ...(customerId === "__new__" ? { newCustomer: { name: newName, phone: newPhone, address: newAddress } } : { customerId }),
        date,
        ...(tractorMeterHours.trim() ? { tractorMeterHours: Number(tractorMeterHours) } : {}),
        notes,
        amountReceived: receivedNow,
        lines: lines.map(({ formId: _formId, ...line }) => line)
      });
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save job"); }
  };
  return <form className="modal-form job-form" onSubmit={submit}><div className="form-row"><label className="field-label">Customer<select required value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Select a customer</option><option value="__new__">Add a new customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.phone}</option>)}</select></label><label className="field-label">Work date<input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label></div>
    {customerId === "__new__" && <div className="entry-customer-fields">
      <label className="field-label">Customer name<input required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Ramesh Kumar" /></label>
      <label className="field-label">Mobile number<input required type="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="+91 98765 43210" /></label>
      <label className="field-label">Village or address <span className="optional">Optional</span><input value={newAddress} onChange={(e) => setNewAddress(e.target.value)} placeholder="Village, street or landmark" /></label>
    </div>}
    <label className="field-label">Tractor meter reading (hours) <span className="optional">Optional</span><input type="number" min="0" max="100000000" step="0.1" value={tractorMeterHours} onChange={(e) => setTractorMeterHours(e.target.value)} placeholder="For your records only" /><small className="field-hint">Does not change the bill.</small></label>
    <div className="line-items-title"><strong>Work done</strong><button type="button" className="text-button" onClick={addLine}><Plus size={14} /> Add a line</button></div>
    {lines.map((line) => <div className={`job-line-form ${line.unit === "count" ? "count-line" : ""}`} key={line.formId}><select aria-label="Service" value={line.service} onChange={(e) => { const service = e.target.value; updateLine(line.formId, { service, unit: service === "Tipper" ? "count" : "hours", liters: undefined, ratePerLiter: undefined }); }}><option value="Rotavator">Rotavator</option><option value="5-arm kalapai">5-arm kalapai</option><option value="9-arm kalapai">9-arm kalapai</option><option value="Tipper">Tipper</option></select>{line.unit === "count" ? <label className="compact-field"><span>Count</span><input type="number" min="0.01" step="0.01" required value={line.quantity} onChange={(e) => updateLine(line.formId, { quantity: Number(e.target.value) })} /></label> : <DurationInput quantity={line.quantity} onChange={(quantity) => updateLine(line.formId, { quantity })} />}<label className="compact-field"><span>{line.unit === "count" ? "Rate / count" : "Rate / hour"}</span><input type="number" min="0" step="0.01" required value={line.rate} onChange={(e) => updateLine(line.formId, { rate: Number(e.target.value) })} /></label><strong className="line-total">{money(line.quantity * line.rate)}</strong>{lines.length > 1 && <button type="button" className="remove-line" aria-label="Remove service line" onClick={() => setLines((current) => current.filter((item) => item.formId !== line.formId))}><X size={15} /></button>}</div>)}
    <label className="field-label">Notes <span className="optional">Optional</span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any details to remember about this job" /></label>
    <div className="job-total"><div><span>This job</span><strong>{money(total)}</strong></div><div><span>Previous balance</span><strong>{money(previousBalance)}</strong></div><div><span>Total due</span><strong>{money(totalCustomerBalance)}</strong></div></div>
    <div className="payment-entry">
      <label className="field-label">Money received now (₹)<input type="number" min="0" max={totalCustomerBalance} step="0.01" value={amountReceived} onChange={(e) => setAmountReceived(e.target.value)} /></label>
      <div className="payment-balance"><span>Still to collect</span><strong>{money(balanceAfterPayment)}</strong></div>
      {previousBalance > 0 && <p>Payment is applied to the oldest unpaid jobs first.</p>}
      <p>Record later installments from the customer's card in Customers.</p>
    </div>
    {error && <div className="form-error">{error}</div>}<FormActions onCancel={onCancel} submitLabel={submitLabel} showCancel={showCancel} /></form>;
}
function ExpenseForm({ onSave, onCancel }: { onSave: (value: Omit<Expense, "id">) => Promise<void>; onCancel: () => void }) {
  const [date, setDate] = useState(today); const [category, setCategory] = useState("Spare parts"); const [description, setDescription] = useState(""); const [amount, setAmount] = useState(""); const [liters, setLiters] = useState(""); const [ratePerLiter, setRatePerLiter] = useState(""); const [error, setError] = useState("");
  const submit = async (e: FormEvent) => { e.preventDefault(); try { await onSave({ date, category, description, amount: Number(amount), ...(category === "Fuel" && liters ? { liters: Number(liters) } : {}), ...(category === "Fuel" && ratePerLiter ? { ratePerLiter: Number(ratePerLiter) } : {}) }); } catch (err) { setError(err instanceof Error ? err.message : "Could not save expense"); } };
  return <form className="modal-form" onSubmit={submit}><div className="form-row"><label className="field-label">Date<input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label><label className="field-label">Category<select value={category} onChange={(e) => setCategory(e.target.value)}><option>Spare parts</option><option>Fuel</option><option>Maintenance</option><option>Transport</option><option>Other</option></select></label></div><label className="field-label">What was it for? <span className="optional">Optional</span><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Tractor belt replacement or diesel" /></label>{category === "Fuel" && <div className="form-row"><label className="field-label">Liters <span className="optional">Optional</span><input type="number" min="0.01" step="0.01" value={liters} onChange={(e) => setLiters(e.target.value)} placeholder="e.g. 25" /></label><label className="field-label">Rate per liter <span className="optional">Optional</span><input type="number" min="0" step="0.01" value={ratePerLiter} onChange={(e) => setRatePerLiter(e.target.value)} placeholder="₹ per liter" /></label></div>}<label className="field-label">Amount (INR)<div className="amount-input"><span>₹</span><input required type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></div></label>{error && <div className="form-error">{error}</div>}<FormActions onCancel={onCancel} submitLabel="Save expense" /></form>;
}
function FormActions({ onCancel, submitLabel = "Save customer", showCancel = true }: { onCancel: () => void; submitLabel?: string; showCancel?: boolean }) {
  return <div className="form-actions">{showCancel && <button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button>}<button type="submit" className="button button-primary"><Check size={16} />{submitLabel}</button></div>;
}
function formatDate(value: string) { return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); }
function formatDuration(quantity: number) {
  const totalMinutes = Math.max(0, Math.round(quantity * 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours} hr ${minutes} min`;
}
function formatLineQuantity(line: JobLine) {
  return line.unit === "hours" ? formatDuration(line.quantity) : `${line.quantity} ${line.unit}`;
}
function DurationInput({ quantity, onChange }: { quantity: number; onChange: (quantity: number) => void }) {
  const totalMinutes = Math.min(23 * 60 + 59, Math.max(0, Math.round(quantity * 60)));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const setMinutes = (nextMinutes: number) => {
    onChange(Math.max(0, Math.min(23 * 60 + 59, hours * 60 + nextMinutes)) / 60);
  };
  return <div className="duration-dropdowns" role="group" aria-label="Service duration">
    <label className="duration-dropdown-unit"><span>Hours</span><select aria-label="Duration hours" value={hours} onChange={(event) => onChange(Number(event.target.value) + minutes / 60)}>
      {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, "0")}</option>)}
    </select></label>
    <span className="duration-dropdown-colon" aria-hidden="true">:</span>
    <label className="duration-dropdown-unit"><span>Minutes</span><select aria-label="Duration minutes" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
      {Array.from({ length: 60 }, (_, minute) => <option key={minute} value={minute}>{String(minute).padStart(2, "0")}</option>)}
    </select></label>
  </div>;
}
