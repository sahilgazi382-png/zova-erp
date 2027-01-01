import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, Factory, Layers, Wrench } from "lucide-react";
import { api } from "../api";
import { PageHeader } from "../components/PageHeader";
import { ListSkeleton } from "../components/Skeleton";
import { MrpAnalyticsTab } from "../components/MrpAnalyticsTab";
import { MrpOrdersTab } from "../components/MrpOrdersTab";
import { MrpBomsTab } from "../components/MrpBomsTab";
import { MrpWorkOrdersTab } from "../components/MrpWorkOrdersTab";

const TABS = [
  { id: "analytics", label: "Overview", icon: BarChart3 },
  { id: "orders", label: "Manufacturing Orders", icon: Factory },
  { id: "boms", label: "Bills of Materials", icon: Layers },
  { id: "work-orders", label: "Work Orders & Centers", icon: Wrench },
];

export function MrpPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get("tab");
    return TABS.some((x) => x.id === t) ? t : "analytics";
  });

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t && TABS.some((x) => x.id === t)) {
      setActiveTab(t);
    }
  }, [searchParams]);

  const [boms, setBoms] = useState(() => {
    const c = api.peekCache("/mrp/boms");
    return Array.isArray(c) ? c : [];
  });
  const [orders, setOrders] = useState(() => {
    const c = api.peekCache("/mrp/orders");
    return Array.isArray(c) ? c : [];
  });
  const [workOrders, setWorkOrders] = useState(() => {
    const c = api.peekCache("/mrp/work-orders");
    return Array.isArray(c) ? c : [];
  });
  const [workCenters, setWorkCenters] = useState(() => {
    const c = api.peekCache("/mrp/work-centers");
    return Array.isArray(c) ? c : [];
  });
  const [products, setProducts] = useState(() => {
    const c = api.peekCache("/products");
    return Array.isArray(c) ? c : [];
  });
  const [loading, setLoading] = useState(
    () =>
      api.peekCache("/mrp/orders") === undefined &&
      api.peekCache("/mrp/boms") === undefined
  );

  const loadAll = useCallback(async () => {
    const [bRes, oRes, woRes, wcRes, pRes] = await Promise.allSettled([
      api.listMrpBoms(),
      api.listMrpOrders(),
      api.listMrpWorkOrders(),
      api.listMrpWorkCenters(),
      api.listProducts(),
    ]);
    if (bRes.status === "fulfilled") setBoms(Array.isArray(bRes.value) ? bRes.value : []);
    if (oRes.status === "fulfilled") setOrders(Array.isArray(oRes.value) ? oRes.value : []);
    if (woRes.status === "fulfilled") setWorkOrders(Array.isArray(woRes.value) ? woRes.value : []);
    if (wcRes.status === "fulfilled") setWorkCenters(Array.isArray(wcRes.value) ? wcRes.value : []);
    if (pRes.status === "fulfilled") setProducts(Array.isArray(pRes.value) ? pRes.value : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  return (
    <div className="space-y-5">
      <PageHeader
        module="Manufacturing (MRP)"
        title="Manufacturing & Production"
        subtitle="Bills of Materials, production runs, raw material consumption, shop-floor work orders, unbuild, and traveler sheets."
      />

      <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto no-scrollbar -mx-1 px-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setSearchParams(t.id === "analytics" ? {} : { tab: t.id }, { replace: true });
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md whitespace-nowrap min-h-[36px] transition-colors ${
                active
                  ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading && activeTab !== "analytics" ? (
        <ListSkeleton count={4} />
      ) : activeTab === "orders" ? (
        <MrpOrdersTab orders={orders} boms={boms} products={products} onRefresh={loadAll} />
      ) : activeTab === "boms" ? (
        <MrpBomsTab boms={boms} products={products} workCenters={workCenters} onRefresh={loadAll} />
      ) : activeTab === "work-orders" ? (
        <MrpWorkOrdersTab workOrders={workOrders} workCenters={workCenters} onRefresh={loadAll} />
      ) : (
        <MrpAnalyticsTab />
      )}
    </div>
  );
}
