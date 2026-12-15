const API_URL = import.meta.env.VITE_API_URL
  ?? (import.meta.env.DEV ? `${window.location.protocol}//${window.location.hostname}:4000` : "");
export type Customer = {
  id: string; name: string; phone: string; address: string;
  totalBilled?: number; totalPaid?: number; balance?: number;
};
export type JobLine = { id?: string; service: string; quantity: number; rate: number; unit: string; total?: number; liters?: number; ratePerLiter?: number };
export type Job = {
  id: string; date: string; tractorMeterHours?: number; total: number; paidAmount: number; balance: number; paid: boolean; notes: string;
  customerId: string; customerName: string; customerPhone: string; lines: JobLine[];
};
export type Expense = {
  id: string; date: string; category: string; description: string; amount: number;
  liters?: number; ratePerLiter?: number; deletable?: boolean;
};
export type Dashboard = { revenue: number; unpaid: number; expenses: number; profit: number; jobCount: number };
export type HistoryEntry = {
  id: string;
  label: string;
  details: string;
  createdAt: string;
  canUndo: boolean;
  undoReason: string | null;
  isUndo: boolean;
  undone: boolean;
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers
    }
  });
  const responseText = await response.text();
  let data: unknown = {};
  if (responseText) {
    try {
      data = JSON.parse(responseText) as unknown;
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    const error = data && typeof data === "object" && "error" in data ? data.error : undefined;
    if (typeof error === "string") throw new Error(error);
    throw new Error(response.status >= 500
      ? `Server error (HTTP ${response.status}). Check the Vercel function logs.`
      : `Request failed (HTTP ${response.status}).`);
  }
  return data as T;
}
const query = (from: string, to: string) => `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
export const api = {
  customers: () => request<Customer[]>("/api/customers"),
  saveCustomer: (customer: Omit<Customer, "id">) => request<Customer>("/api/customers", { method: "POST", body: JSON.stringify(customer) }),
  updateCustomer: (id: string, customer: Omit<Customer, "id">) => request<Customer>(`/api/customers/${id}`, { method: "PUT", body: JSON.stringify(customer) }),
  deleteCustomer: (id: string) => request<void>(`/api/customers/${id}`, { method: "DELETE" }),
  recordCustomerPayment: (id: string, amount: number) =>
    request<{ customerId: string; amountReceived: number; balance: number }>(`/api/customers/${id}/payments`, { method: "POST", body: JSON.stringify({ amount }) }),
  jobs: (from: string, to: string) => request<Job[]>(`/api/jobs${query(from, to)}`),
  createJob: (job: {
    customerId?: string;
    newCustomer?: Pick<Customer, "name" | "phone" | "address">;
    date: string;
    tractorMeterHours?: number;
    notes: string;
    amountReceived: number;
    lines: Omit<JobLine, "id" | "total">[];
  }) =>
    request<{ id: string; total: number; paidAmount: number; balance: number; paid: boolean }>("/api/jobs", { method: "POST", body: JSON.stringify(job) }),
  setPaid: (id: string, paid: boolean) => request<{ id: string; paid: boolean }>(`/api/jobs/${id}/payment`, { method: "PATCH", body: JSON.stringify({ paid }) }),
  expenses: (from: string, to: string) => request<Expense[]>(`/api/expenses${query(from, to)}`),
  createExpense: (expense: Omit<Expense, "id">) => request<Expense>("/api/expenses", { method: "POST", body: JSON.stringify(expense) }),
  deleteExpense: (id: string) => request<void>(`/api/expenses/${id}`, { method: "DELETE" }),
  dashboard: (from: string, to: string) => request<Dashboard>(`/api/dashboard${query(from, to)}`),
  history: () => request<HistoryEntry[]>("/api/history"),
  undoHistory: (id: string) => request<{ id: string }>(`/api/history/${id}/undo`, { method: "POST" })
};
