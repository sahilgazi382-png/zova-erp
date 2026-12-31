export function KpiGridSkeleton({ count = 4 }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="surface-panel p-4 space-y-3 animate-pulse">
          <div className="flex items-center justify-between">
            <div className="h-3 w-24 rounded bg-zinc-800" />
            <div className="w-4 h-4 rounded bg-zinc-800/80" />
          </div>
          <div className="space-y-1.5">
            <div className="h-6 w-28 rounded bg-zinc-800" />
            <div className="h-3 w-36 rounded bg-zinc-800/60" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CardGridSkeleton({ count = 4 }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="surface-panel p-4 space-y-3 animate-pulse">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="h-4 w-2/3 rounded bg-zinc-800" />
              <div className="h-3 w-1/2 rounded bg-zinc-800/60" />
            </div>
            <div className="h-5 w-16 rounded-md bg-zinc-800" />
          </div>
          <div className="h-12 rounded-md bg-[#18181b] border border-[#27272a]" />
          <div className="flex justify-end gap-2">
            <div className="h-7 w-16 rounded-md bg-zinc-800/80" />
            <div className="h-7 w-16 rounded-md bg-zinc-800/80" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ListSkeleton({ count = 4 }) {
  return (
    <div className="surface-panel divide-y divide-[#27272a]">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="p-4 flex items-center justify-between gap-4 animate-pulse">
          <div className="space-y-2 flex-1">
            <div className="h-4 w-44 rounded bg-zinc-800" />
            <div className="h-3 w-60 max-w-full rounded bg-zinc-800/60" />
          </div>
          <div className="h-5 w-24 rounded bg-zinc-800" />
        </div>
      ))}
    </div>
  );
}

export function ChartSkeleton() {
  return (
    <div className="surface-panel p-4 sm:p-5 space-y-4 animate-pulse">
      <div className="flex items-center justify-between">
        <div className="h-4 w-44 rounded bg-zinc-800" />
        <div className="h-3 w-36 rounded bg-zinc-800/60" />
      </div>
      <div className="h-44 flex items-end gap-3 pt-4 px-2">
        {[40, 70, 55, 85, 60, 95].map((h, i) => (
          <div key={i} className="flex-1 flex items-end gap-1 h-full">
            <div className="flex-1 rounded-t-sm bg-zinc-800" style={{ height: `${h}%` }} />
            <div
              className="flex-1 rounded-t-sm bg-zinc-800/60"
              style={{ height: `${Math.max(15, h - 20)}%` }}
            />
            <div
              className="flex-1 rounded-t-sm bg-zinc-800/40"
              style={{ height: `${Math.max(10, h - 40)}%` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
