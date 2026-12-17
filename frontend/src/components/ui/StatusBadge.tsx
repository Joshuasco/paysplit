export function StatusBadge({
  status,
  labelOverride,
}: {
  status: string;
  labelOverride?: string;
}) {
  const normalized = (status || "").toLowerCase();
  let classes = "bg-[#f2f4f7] text-[#344054] border-[#e4e7ec]";
  let label = labelOverride || status.replaceAll("_", " ");

  if (
    ["success", "successful", "completed", "approved", "verified", "active"].includes(
      normalized,
    )
  ) {
    classes = "bg-[#eafaf0] text-[#0f9523] border-[#bbf0cc]";
    if (!labelOverride) {
      label = normalized === "approved" ? "Verified" : normalized === "success" ? "Success" : label;
    }
  } else if (
    ["pending", "retrying", "in_progress", "pending_review", "paused", "partially_completed"].includes(
      normalized,
    )
  ) {
    classes = "bg-[#fff6ed] text-[#c25900] border-[#fed7aa]";
  } else if (
    ["failed", "rejected", "reversed", "unverified", "not_started", "action_required"].includes(
      normalized,
    )
  ) {
    classes = "bg-[#fef3f2] text-[#d92d20] border-[#fecdca]";
    if (!labelOverride && normalized === "not_started") {
      label = "Unverified";
    }
  }

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${classes}`}
    >
      {label}
    </span>
  );
}
