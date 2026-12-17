"""Deterministic salary split allocation engine and pay-date utilities (PRD FR-08, FR-15, FR-19)."""

import calendar
from dataclasses import dataclass
from datetime import date, datetime

from app.core.enums import AllocationMethod, DestinationType, SplitItemStatus


@dataclass(frozen=True)
class RuleInput:
    """Immutable rule input snapshot passed to the allocation engine."""

    rule_id: str
    rule_name: str
    destination_type: DestinationType
    destination_id: str
    destination_label: str
    allocation_method: AllocationMethod
    # Minor units for FIXED; basis points (1..10000 => 0.01%..100.00%) for PERCENTAGE
    allocation_value: int
    priority: int
    created_at: datetime


@dataclass(frozen=True)
class PlannedAllocation:
    """Deterministic allocation plan item produced for one rule."""

    rule: RuleInput
    requested_amount_minor: int
    allocated_amount_minor: int
    available_before_minor: int
    status: SplitItemStatus
    skip_reason: str | None = None


@dataclass(frozen=True)
class AllocationPlan:
    """Complete deterministic plan for a salary split execution."""

    original_salary_minor: int
    available_starting_minor: int
    items: list[PlannedAllocation]
    total_allocated_wallets_minor: int
    total_allocated_beneficiaries_minor: int
    remaining_salary_minor: int


def compute_requested_minor(original_salary_minor: int, method: AllocationMethod, value: int) -> int:
    """Compute integer minor-unit requested allocation without floating-point arithmetic.

    For PERCENTAGE, `value` is in basis points (100 bps = 1%, 10000 bps = 100%) and uses
    consistent floor rounding (`// 10_000`) so allocations never exceed available funds.
    """
    if original_salary_minor < 0:
        raise ValueError("Salary amount cannot be negative")
    if value <= 0:
        raise ValueError("Allocation value must be positive")
    if method == AllocationMethod.FIXED:
        return value
    if value > 10_000:
        raise ValueError("Percentage basis points cannot exceed 10000 (100%)")
    return (original_salary_minor * value) // 10_000


def plan_salary_split(
    *,
    original_salary_minor: int,
    available_funds_minor: int,
    rules: list[RuleInput],
) -> AllocationPlan:
    """Evaluate active split rules deterministically against available funds.

    Rules (PRD FR-15 & FR-19):
    1. Sorted by ascending priority (1 = highest, 10 = lowest), then earliest `created_at`.
    2. Percentage rules calculate from `original_salary_minor` (not remaining balance).
    3. Full-or-skip rule: if `remaining < requested`, skip with `SKIPPED_INSUFFICIENT_FUNDS`.
    4. Any unallocated remainder stays in the salary collection account.
    """
    if original_salary_minor <= 0:
        raise ValueError("Original salary amount must be positive")
    if available_funds_minor < 0:
        raise ValueError("Available funds cannot be negative")

    ordered_rules = sorted(rules, key=lambda r: (r.priority, r.created_at, r.rule_id))
    remaining = available_funds_minor
    planned_items: list[PlannedAllocation] = []
    wallet_total = 0
    beneficiary_total = 0

    for rule in ordered_rules:
        requested = compute_requested_minor(
            original_salary_minor=original_salary_minor,
            method=rule.allocation_method,
            value=rule.allocation_value,
        )
        if requested <= 0:
            planned_items.append(
                PlannedAllocation(
                    rule=rule,
                    requested_amount_minor=0,
                    allocated_amount_minor=0,
                    available_before_minor=remaining,
                    status=SplitItemStatus.SKIPPED_INSUFFICIENT_FUNDS,
                    skip_reason="Calculated amount rounded to 0 minor units",
                )
            )
            continue

        if remaining >= requested:
            planned_items.append(
                PlannedAllocation(
                    rule=rule,
                    requested_amount_minor=requested,
                    allocated_amount_minor=requested,
                    available_before_minor=remaining,
                    status=SplitItemStatus.PENDING,
                    skip_reason=None,
                )
            )
            remaining -= requested
            if rule.destination_type == DestinationType.WALLET:
                wallet_total += requested
            else:
                beneficiary_total += requested
        else:
            planned_items.append(
                PlannedAllocation(
                    rule=rule,
                    requested_amount_minor=requested,
                    allocated_amount_minor=0,
                    available_before_minor=remaining,
                    status=SplitItemStatus.SKIPPED_INSUFFICIENT_FUNDS,
                    skip_reason=f"Insufficient funds: requested {requested}, available {remaining}",
                )
            )

    return AllocationPlan(
        original_salary_minor=original_salary_minor,
        available_starting_minor=available_funds_minor,
        items=planned_items,
        total_allocated_wallets_minor=wallet_total,
        total_allocated_beneficiaries_minor=beneficiary_total,
        remaining_salary_minor=remaining,
    )


def compute_next_expected_salary_date(day_of_month: int, reference_date: date | None = None) -> date:
    """Return next expected salary date, clamping days 29-31 to the month's last day (FR-08)."""
    if not 1 <= day_of_month <= 31:
        raise ValueError("Expected salary day must be between 1 and 31")
    today = reference_date or date.today()
    last_day_curr = calendar.monthrange(today.year, today.month)[1]
    candidate_curr = date(today.year, today.month, min(day_of_month, last_day_curr))
    if candidate_curr >= today:
        return candidate_curr

    next_year = today.year + (1 if today.month == 12 else 0)
    next_month = 1 if today.month == 12 else today.month + 1
    last_day_next = calendar.monthrange(next_year, next_month)[1]
    return date(next_year, next_month, min(day_of_month, last_day_next))
