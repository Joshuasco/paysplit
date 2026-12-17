import type { AllocationMethod } from "./types";

/**
 * Compute requested allocation in minor units from original salary baseline.
 * Mirrors backend `app.services.allocation.compute_requested_minor` using integer floor rounding.
 */
export function computeRequestedMinor(
  originalSalaryMinor: number,
  method: AllocationMethod,
  allocationValue: number,
): number {
  if (originalSalaryMinor <= 0 || allocationValue <= 0) return 0;
  if (method === "fixed") return allocationValue;
  return Math.floor((originalSalaryMinor * allocationValue) / 10_000);
}
