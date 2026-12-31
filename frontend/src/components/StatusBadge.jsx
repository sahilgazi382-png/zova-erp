const INVOICE_STYLES = {
  draft: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  sent: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  issued: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  accepted: "bg-teal-500/10 text-teal-400 border-teal-500/20",
  received: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  converted: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  paid: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  rejected: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  cancelled: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

const PLAN_STYLES = {
  free: "bg-zinc-500/10 text-zinc-300 border-zinc-500/20",
  starter: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  pro: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  enterprise: "bg-amber-500/10 text-amber-400 border-amber-500/20",
};

export function InvoiceStatusBadge({ status }) {
  const key = (status || "draft").toLowerCase();
  const classes = INVOICE_STYLES[key] || INVOICE_STYLES.draft;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border whitespace-nowrap ${classes}`}
    >
      {key}
    </span>
  );
}

export function PlanBadge({ plan, status }) {
  const key = (plan || "free").toLowerCase();
  const classes = PLAN_STYLES[key] || PLAN_STYLES.free;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border whitespace-nowrap ${classes}`}
    >
      <span>{key}</span>
      {status && (
        <span className="text-[10px] font-normal uppercase tracking-wider opacity-70">
          • {status}
        </span>
      )}
    </span>
  );
}

export function GstBadge({ rate, label = "GST" }) {
  const display = Number.isInteger(Number(rate)) ? Number(rate) : Number(rate).toFixed(2);
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums font-medium bg-zinc-500/10 text-zinc-300 border border-zinc-700/80 whitespace-nowrap">
      {label === "none" ? "No Tax" : `${display}% ${label}`}
    </span>
  );
}
