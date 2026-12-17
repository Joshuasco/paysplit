"""admin_payin_requests (FR-32: admin test pay-ins confirmed by provider webhook)

Revision ID: c3a1f0e2b7d4
Revises: 0d770b092250
Create Date: 2026-12-17 12:00:00
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c3a1f0e2b7d4"
down_revision: Union[str, Sequence[str], None] = "0d770b092250"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "admin_payin_requests",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("admin_id", sa.String(length=36), nullable=True),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("salary_account_id", sa.String(length=36), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("expected_amount_minor", sa.BigInteger(), nullable=False),
        sa.Column("received_amount_minor", sa.BigInteger(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("provider_payment_reference", sa.String(length=128), nullable=True),
        sa.Column("split_execution_id", sa.String(length=36), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("expected_amount_minor > 0", name="ck_admin_payin_positive_amount"),
        sa.ForeignKeyConstraint(["admin_id"], ["admin_users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["salary_account_id"], ["salary_accounts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["split_execution_id"], ["split_executions.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("provider_payment_reference"),
    )
    op.create_index("ix_admin_payin_requests_admin_id", "admin_payin_requests", ["admin_id"])
    op.create_index("ix_admin_payin_requests_user_id", "admin_payin_requests", ["user_id"])
    op.create_index("ix_admin_payin_requests_status", "admin_payin_requests", ["status"])


def downgrade() -> None:
    op.drop_index("ix_admin_payin_requests_status", table_name="admin_payin_requests")
    op.drop_index("ix_admin_payin_requests_user_id", table_name="admin_payin_requests")
    op.drop_index("ix_admin_payin_requests_admin_id", table_name="admin_payin_requests")
    op.drop_table("admin_payin_requests")
