import assert from "node:assert/strict";
import test from "node:test";
import { allocatePayment, dashboardTotals } from "../src/accounting";

test("diesel is counted as an expense, not service income", () => {
  const totals = dashboardTotals([
    {
      isPaid: false,
      lines: [
        { service: "Rotavator", lineTotal: 1500 },
        { service: "Tipper", lineTotal: 500 },
        { service: "Diesel", lineTotal: 300 }
      ]
    }
  ], [200]);

  assert.deepEqual(totals, {
    revenue: 2000,
    unpaid: 2000,
    expenses: 500,
    profit: 1500,
    jobCount: 1
  });
});

test("paid service jobs are excluded from unpaid totals", () => {
  const totals = dashboardTotals([
    { isPaid: true, lines: [{ service: "5-arm kalapai", lineTotal: 900 }] },
    { isPaid: false, lines: [{ service: "Diesel", lineTotal: 250 }] }
  ], []);

  assert.deepEqual(totals, {
    revenue: 900,
    unpaid: 0,
    expenses: 250,
    profit: 650,
    jobCount: 2
  });
});

test("partial payment reduces the customer's combined outstanding balance", () => {
  const totals = dashboardTotals([
    { isPaid: false, paidAmount: 600, lines: [{ service: "Rotavator", lineTotal: 1000 }] },
    { isPaid: false, paidAmount: 0, lines: [{ service: "Tipper", lineTotal: 500 }] }
  ], []);

  assert.equal(totals.unpaid, 900);
});

test("customer payments pay oldest jobs first and continue into newer jobs", () => {
  assert.deepEqual(allocatePayment([
    { id: "older", total: 1000, paidAmount: 200 },
    { id: "newer", total: 500, paidAmount: 0 }
  ], 1000), [
    { id: "older", paidAmount: 1000 },
    { id: "newer", paidAmount: 200 }
  ]);
});

test("separate installments accumulate across multiple jobs for one customer", () => {
  const jobs = [
    { id: "first-job", total: 500, paidAmount: 0 },
    { id: "second-job", total: 700, paidAmount: 0 },
    { id: "third-job", total: 800, paidAmount: 0 }
  ];

  let paidJobs = jobs;
  for (const payment of [1000, 500]) {
    const allocations = new Map(allocatePayment(paidJobs, payment).map((job) => [job.id, job.paidAmount]));
    paidJobs = paidJobs.map((job) => ({ ...job, paidAmount: allocations.get(job.id) ?? job.paidAmount }));
  }

  assert.deepEqual(paidJobs, [
    { id: "first-job", total: 500, paidAmount: 500 },
    { id: "second-job", total: 700, paidAmount: 700 },
    { id: "third-job", total: 800, paidAmount: 300 }
  ]);
  assert.equal(paidJobs.reduce((sum, job) => sum + job.paidAmount, 0), 1500);
  assert.equal(paidJobs.reduce((sum, job) => sum + job.total - job.paidAmount, 0), 500);
});

test("customer payments cannot exceed the combined outstanding balance", () => {
  assert.throws(() => allocatePayment([
    { id: "job", total: 500, paidAmount: 100 }
  ], 401), RangeError);
});
