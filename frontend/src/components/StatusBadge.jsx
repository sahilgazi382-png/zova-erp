const INVOICE_STYLES = {
  draft: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  sent: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  issued: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  accepted: "bg-teal-500/15 text-teal-300 border-teal-500/30",
  received: "bg-teal-500/15 text-teal-300 border-teal-500/30",
  converted: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  paid: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  rejected: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  cancelled: "bg-rose-500/15 text-rose-300 border-rose-500/30",
};

const PLAN_STYLES = {
  free: "bg-slate-500/15 text-slate-200 border-slate-500/35",
  starter: "bg-sky-500/15 text-sky-200 border-sky-500/35",
  pro: "bg-emerald-500/15 text-emerald-200 border-emerald-500/35",
  enterprise: "bg-amber-500/15 text-amber-200 border-amber-500/35",
};

export function InvoiceStatusBadge({ status }) {
  const key = (status || "draft").toLowerCase();
  const classes = INVOICE_STYLES[key] || INVOICE_STYLES.draft;
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize border ${classes}`}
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
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold capitalize border ${classes}`}
    >
      <span>{key} Plan</span>
      {status && (
        <span className="text-[10px] font-medium uppercase tracking-wider opacity-75">
          • {status}
        </span>
      )}
    </span>
  );
}

export function GstBadge({ rate }) {
  const display = Number.isInteger(Number(rate)) ? Number(rate) : Number(rate).toFixed(2);
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-medium bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
      GST {display}%
    </span>
  );
}
