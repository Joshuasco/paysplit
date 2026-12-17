"""CSV and PDF statement and transaction receipt generators (FR-23)."""

import csv
import io

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from app.db.models import LedgerTransaction, User


def generate_statement_csv(transactions: list[LedgerTransaction]) -> bytes:
    """Export reconciled transaction records as UTF-8 CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Reference",
            "Type",
            "Status",
            "Currency",
            "Amount (Minor Units)",
            "Amount (Formatted)",
            "Fee (Minor Units)",
            "Source",
            "Destination",
            "Category",
            "Provider Reference",
            "Created At (UTC)",
        ]
    )
    for tx in transactions:
        writer.writerow(
            [
                tx.reference,
                tx.tx_type.value,
                tx.status.value,
                tx.currency,
                tx.amount_minor,
                f"{tx.amount_minor / 100:.2f}",
                tx.fee_minor,
                tx.source_label,
                tx.destination_label,
                tx.category_label,
                tx.provider_reference or "",
                tx.created_at.isoformat(),
            ]
        )
    return buf.getvalue().encode("utf-8")


def generate_statement_pdf(user: User, transactions: list[LedgerTransaction]) -> bytes:
    """Generate a PDF account statement reconciled from ledger transactions."""
    buf = io.BytesIO()
    pdf = canvas.Canvas(buf, pagesize=A4)
    width, height = A4
    y = height - 50

    pdf.setFont("Helvetica-Bold", 16)
    pdf.drawString(40, y, "PaySplit Account Statement")
    y -= 22
    pdf.setFont("Helvetica", 10)
    pdf.drawString(40, y, f"Account Holder: {user.first_name} {user.last_name} ({user.email})")
    y -= 16
    pdf.drawString(40, y, f"Currency: {user.default_currency}  |  Transactions: {len(transactions)}")
    y -= 24

    pdf.setFont("Helvetica-Bold", 9)
    pdf.drawString(40, y, "Date")
    pdf.drawString(135, y, "Reference")
    pdf.drawString(260, y, "Destination")
    pdf.drawString(405, y, "Status")
    pdf.drawRightString(width - 40, y, "Amount")
    y -= 12
    pdf.line(40, y, width - 40, y)
    y -= 16

    pdf.setFont("Helvetica", 8.5)
    for tx in transactions:
        if y < 60:
            pdf.showPage()
            y = height - 50
            pdf.setFont("Helvetica", 8.5)
        pdf.drawString(40, y, tx.created_at.strftime("%Y-%m-%d %H:%M"))
        pdf.drawString(135, y, tx.reference[:22])
        pdf.drawString(260, y, tx.destination_label[:24])
        pdf.drawString(405, y, tx.status.value)
        pdf.drawRightString(width - 40, y, f"{tx.currency} {tx.amount_minor / 100:,.2f}")
        y -= 15

    pdf.save()
    return buf.getvalue()


def generate_receipt_pdf(user: User, tx: LedgerTransaction) -> bytes:
    """Generate a downloadable PDF receipt for a single completed transaction (FR-23)."""
    buf = io.BytesIO()
    pdf = canvas.Canvas(buf, pagesize=A4)
    _, height = A4
    y = height - 60

    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawString(50, y, "PaySplit Transaction Receipt")
    y -= 28
    pdf.setFont("Helvetica", 11)
    rows = [
        ("Account Holder", f"{user.first_name} {user.last_name}"),
        ("Transaction Reference", tx.reference),
        ("Provider Reference", tx.provider_reference or "Internal Ledger"),
        ("Transaction Type", tx.tx_type.value.replace("_", " ").title()),
        ("Status", tx.status.value.title()),
        ("Amount", f"{tx.currency} {tx.amount_minor / 100:,.2f}"),
        ("Fee", f"{tx.currency} {tx.fee_minor / 100:,.2f}"),
        ("Source", tx.source_label),
        ("Destination", tx.destination_label),
        ("Category", tx.category_label),
        ("Timestamp (UTC)", tx.created_at.isoformat()),
    ]
    for label, value in rows:
        pdf.setFont("Helvetica-Bold", 10)
        pdf.drawString(50, y, f"{label}:")
        pdf.setFont("Helvetica", 10)
        pdf.drawString(210, y, value)
        y -= 22

    pdf.save()
    return buf.getvalue()
