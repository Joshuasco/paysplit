"""Unit tests for deterministic salary split allocation and pay-date rules (FR-08, FR-15, FR-19)."""

from datetime import UTC, date, datetime, timedelta

import pytest

from app.core.enums import AllocationMethod, DestinationType, SplitItemStatus
from app.services.allocation import (
    RuleInput,
    compute_next_expected_salary_date,
    compute_requested_minor,
    plan_salary_split,
)


def _rule(
    rule_id: str,
    *,
    method: AllocationMethod,
    value: int,
    priority: int,
    dest_type: DestinationType = DestinationType.WALLET,
    offset_seconds: int = 0,
) -> RuleInput:
    return RuleInput(
        rule_id=rule_id,
        rule_name=f"Rule {rule_id}",
        destination_type=dest_type,
        destination_id=f"dest-{rule_id}",
        destination_label=f"Dest {rule_id}",
        allocation_method=method,
        allocation_value=value,
        priority=priority,
        created_at=datetime(2026, 1, 1, tzinfo=UTC) + timedelta(seconds=offset_seconds),
    )


def test_prd_example_allocation_priority_and_remainder() -> None:
    """Scope/PRD example: 600,000 NGN -> 10% tithe, 100k mother, 50k brother, 200k savings = 190k remainder."""
    salary = 60_000_000  # 600,000.00 NGN in kobo
    rules = [
        _rule("save", method=AllocationMethod.FIXED, value=20_000_000, priority=4),
        _rule("tithe", method=AllocationMethod.PERCENTAGE, value=1000, priority=1, dest_type=DestinationType.BENEFICIARY),
        _rule("brother", method=AllocationMethod.FIXED, value=5_000_000, priority=3, dest_type=DestinationType.BENEFICIARY),
        _rule("mother", method=AllocationMethod.FIXED, value=10_000_000, priority=2, dest_type=DestinationType.BENEFICIARY),
    ]
    plan = plan_salary_split(original_salary_minor=salary, available_funds_minor=salary, rules=rules)

    assert [item.rule.rule_id for item in plan.items] == ["tithe", "mother", "brother", "save"]
    assert plan.total_allocated_beneficiaries_minor == 6_000_000 + 10_000_000 + 5_000_000
    assert plan.total_allocated_wallets_minor == 20_000_000
    assert plan.remaining_salary_minor == 19_000_000
    assert (
        plan.total_allocated_beneficiaries_minor
        + plan.total_allocated_wallets_minor
        + plan.remaining_salary_minor
        == salary
    )


def test_percentage_uses_original_salary_not_remaining_and_skips_insufficient() -> None:
    """FR-15 & FR-19: percentage uses original salary; un-fundable rule is skipped, lower rule still runs."""
    salary = 100_000  # 1,000.00 NGN
    rules = [
        _rule("r1", method=AllocationMethod.FIXED, value=60_000, priority=1),
        _rule("r2", method=AllocationMethod.PERCENTAGE, value=5000, priority=2),  # 50% of 100,000 = 50,000 > 40,000 left -> SKIP
        _rule("r3", method=AllocationMethod.FIXED, value=30_000, priority=3, dest_type=DestinationType.BENEFICIARY),
    ]
    plan = plan_salary_split(original_salary_minor=salary, available_funds_minor=salary, rules=rules)

    assert plan.items[0].status == SplitItemStatus.PENDING
    assert plan.items[0].allocated_amount_minor == 60_000

    assert plan.items[1].status == SplitItemStatus.SKIPPED_INSUFFICIENT_FUNDS
    assert plan.items[1].requested_amount_minor == 50_000
    assert plan.items[1].allocated_amount_minor == 0
    assert plan.items[1].available_before_minor == 40_000

    assert plan.items[2].status == SplitItemStatus.PENDING
    assert plan.items[2].allocated_amount_minor == 30_000
    assert plan.remaining_salary_minor == 10_000


def test_equal_priority_tie_breaker_uses_earliest_created_at() -> None:
    """FR-15: equal priority breaks ties by earlier created_at."""
    rules = [
        _rule("later", method=AllocationMethod.FIXED, value=600, priority=1, offset_seconds=10),
        _rule("earlier", method=AllocationMethod.FIXED, value=600, priority=1, offset_seconds=0),
    ]
    plan = plan_salary_split(original_salary_minor=1000, available_funds_minor=1000, rules=rules)
    assert plan.items[0].rule.rule_id == "earlier"
    assert plan.items[0].status == SplitItemStatus.PENDING
    assert plan.items[1].rule.rule_id == "later"
    assert plan.items[1].status == SplitItemStatus.SKIPPED_INSUFFICIENT_FUNDS


def test_rounding_floor_never_overallocates() -> None:
    """FR-19: three 33.33% rules on 100 minor units floor safely without exceeding available."""
    assert compute_requested_minor(100, AllocationMethod.PERCENTAGE, 3333) == 33
    rules = [
        _rule("a", method=AllocationMethod.PERCENTAGE, value=3334, priority=1),
        _rule("b", method=AllocationMethod.PERCENTAGE, value=3334, priority=2),
        _rule("c", method=AllocationMethod.PERCENTAGE, value=3334, priority=3),
    ]
    plan = plan_salary_split(original_salary_minor=100, available_funds_minor=100, rules=rules)
    total = plan.total_allocated_wallets_minor + plan.total_allocated_beneficiaries_minor
    assert total <= 100
    assert plan.items[2].status == SplitItemStatus.PENDING


@pytest.mark.parametrize(
    ("day", "ref", "expected"),
    [
        (31, date(2026, 2, 1), date(2026, 2, 28)),
        (31, date(2024, 2, 1), date(2024, 2, 29)),
        (28, date(2026, 12, 29), date(2027, 1, 28)),
        (15, date(2026, 6, 15), date(2026, 6, 15)),
    ],
)
def test_expected_salary_date_clamping(day: int, ref: date, expected: date) -> None:
    """FR-08: day 29-31 clamps to month end and rolls cleanly across year boundary."""
    assert compute_next_expected_salary_date(day, ref) == expected
