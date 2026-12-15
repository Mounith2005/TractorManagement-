export type AccountLine = { service: string; lineTotal: number };
export type AccountJob = { isPaid: boolean; paidAmount?: number; lines: AccountLine[] };

export function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function jobIncomeTotal(lines: AccountLine[]) {
  return roundMoney(lines.reduce((sum, line) => sum + (line.service === "Diesel" ? 0 : line.lineTotal), 0));
}

export function dieselExpenseTotal(lines: AccountLine[]) {
  return roundMoney(lines.reduce((sum, line) => sum + (line.service === "Diesel" ? line.lineTotal : 0), 0));
}

export function jobPaidAmount(job: AccountJob) {
  const total = jobIncomeTotal(job.lines);
  return roundMoney(Math.min(total, Math.max(0, job.paidAmount ?? (job.isPaid ? total : 0))));
}

export function jobBalance(job: AccountJob) {
  return roundMoney(Math.max(0, jobIncomeTotal(job.lines) - jobPaidAmount(job)));
}

export function allocatePayment(jobs: { id: string; total: number; paidAmount: number }[], amount: number) {
  const totalBalance = roundMoney(jobs.reduce((sum, job) => sum + Math.max(0, job.total - job.paidAmount), 0));
  const payment = roundMoney(amount);
  if (payment > totalBalance) throw new RangeError("Payment exceeds the customer's outstanding balance");

  let remaining = payment;
  return jobs.map((job) => {
    const balance = roundMoney(Math.max(0, job.total - job.paidAmount));
    const applied = Math.min(balance, remaining);
    remaining = roundMoney(remaining - applied);
    return { id: job.id, paidAmount: roundMoney(job.paidAmount + applied) };
  });
}

export function dashboardTotals(jobs: AccountJob[], expenseAmounts: number[]) {
  const revenue = roundMoney(jobs.reduce((sum, job) => sum + jobIncomeTotal(job.lines), 0));
  const unpaid = roundMoney(jobs.reduce((sum, job) => sum + jobBalance(job), 0));
  const dieselExpenses = roundMoney(jobs.reduce((sum, job) => sum + dieselExpenseTotal(job.lines), 0));
  const expenses = roundMoney(expenseAmounts.reduce((sum, amount) => sum + amount, dieselExpenses));
  return {
    revenue,
    unpaid,
    expenses,
    profit: roundMoney(revenue - expenses),
    jobCount: jobs.length
  };
}
