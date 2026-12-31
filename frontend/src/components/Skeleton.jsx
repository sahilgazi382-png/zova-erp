export function KpiGridSkeleton({ count = 4 }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="glass-panel p-4 sm:p-5 space-y-4 animate-pulse">
          <div className="flex items-center justify-between">
            <div className="h-3 w-24 rounded bg-slate-800" />
            <div className="w-9 h-9 rounded-xl bg-slate-800/80" />
          </div>
          <div className="space-y-2">
            <div className="h-7 w-28 rounded bg-slate-800" />
            <div className="h-3 w-36 rounded bg-slate-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CardGridSkeleton({ count = 4 }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="glass-panel p-4 space-y-4 animate-pulse">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="h-4 w-2/3 rounded bg-slate-800" />
              <div className="h-3 w-1/2 rounded bg-slate-800/70" />
            </div>
            <div className="h-6 w-16 rounded-md bg-slate-800" />
          </div>
          <div className="h-14 rounded-xl bg-obsidian-950/60 border border-slate-800/60" />
          <div className="flex justify-end gap-2">
            <div className="h-8 w-16 rounded-xl bg-slate-800/80" />
            <div className="h-8 w-16 rounded-xl bg-slate-800/80" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ListSkeleton({ count = 4 }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="glass-panel p-4 space-y-3 animate-pulse">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="h-4 w-44 rounded bg-slate-800" />
              <div className="h-3 w-60 max-w-full rounded bg-slate-800/70" />
            </div>
            <div className="h-5 w-24 rounded bg-slate-800" />
          </div>
          <div className="pt-2 border-t border-slate-800/60 flex justify-between">
            <div className="h-7 w-24 rounded-xl bg-slate-800/80" />
            <div className="h-7 w-28 rounded-xl bg-slate-800/80" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChartSkeleton() {
  return (
    <div className="glass-panel p-4 sm:p-5 space-y-4 animate-pulse">
      <div className="flex items-center justify-between">
        <div className="h-4 w-48 rounded bg-slate-800" />
        <div className="h-4 w-36 rounded bg-slate-800/70" />
      </div>
      <div className="h-48 flex items-end gap-3 pt-4 px-2">
        {[40, 70, 55, 85, 60, 95].map((h, i) => (
          <div key={i} className="flex-1 flex items-end gap-1 h-full">
            <div className="flex-1 rounded-t bg-slate-800/90" style={{ height: `${h}%` }} />
            <div
              className="flex-1 rounded-t bg-slate-800/60"
              style={{ height: `${Math.max(15, h - 20)}%` }}
            />
            <div
              className="flex-1 rounded-t bg-slate-800/40"
              style={{ height: `${Math.max(10, h - 40)}%` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
