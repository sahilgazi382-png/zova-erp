import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { api } from "../api";
import { Modal } from "./Modal";
import { useToast } from "./Toast";
import { formatCurrency } from "../utils/format";

const TABS = [
  { id: "registers", label: "Registers" },
  { id: "pricelists", label: "Pricelists" },
  { id: "promotions", label: "Promos & GC" },
  { id: "variants", label: "Variants" },
  { id: "tables", label: "Tables" },
];

export function PosConfigModal({
  open,
  onClose,
  currencyCode,
  registers,
  pricelists,
  promotions,
  products,
  catalogMeta,
  tables,
  onSaved,
}) {
  const { showToast } = useToast();
  const money = (v) => formatCurrency(v, currencyCode);

  const [tab, setTab] = useState("registers");
  const [saving, setSaving] = useState(false);

  // Register form
  const [regName, setRegName] = useState("");
  const [regLoc, setRegLoc] = useState("");
  const [regMode, setRegMode] = useState("retail");

  // Pricelist form
  const [plName, setPlName] = useState("");
  const [plDisc, setPlDisc] = useState("10");
  const [plTier, setPlTier] = useState("wholesale");

  // Promotion / Gift Card form
  const [promoKind, setPromoKind] = useState("coupon");
  const [promoCode, setPromoCode] = useState("");
  const [promoType, setPromoType] = useState("percent");
  const [promoVal, setPromoVal] = useState("10");
  const [promoMin, setPromoMin] = useState("0");
  const [promoExpiry, setPromoExpiry] = useState("");
  const [promoIssuedTo, setPromoIssuedTo] = useState("");

  // Variant form
  const [varProductId, setVarProductId] = useState("");
  const [varSpec, setVarSpec] = useState("Small:0, Medium:20, Large:40");

  // Table form
  const [tblName, setTblName] = useState("");
  const [tblFloor, setTblFloor] = useState("Main Floor");
  const [tblSeats, setTblSeats] = useState("4");

  const handleSaveRegister = async (e) => {
    e.preventDefault();
    if (!regName.trim()) return;
    setSaving(true);
    try {
      await api.savePosRegister({
        name: regName.trim(),
        location: regLoc.trim() || null,
        mode: regMode,
      });
      setRegName("");
      setRegLoc("");
      showToast("Register saved", "success");
      onSaved?.();
    } catch (err) {
      showToast(err.message || "Failed to save register", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSavePricelist = async (e) => {
    e.preventDefault();
    if (!plName.trim()) return;
    setSaving(true);
    try {
      await api.savePosPricelist({
        name: plName.trim(),
        discount_pct: Math.max(0, Math.min(100, Number(plDisc) || 0)),
        customer_tier: plTier,
      });
      setPlName("");
      showToast("Pricelist saved", "success");
      onSaved?.();
    } catch (err) {
      showToast(err.message || "Failed to save pricelist", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSavePromotion = async (e) => {
    e.preventDefault();
    if (!promoCode.trim()) return;
    setSaving(true);
    try {
      await api.savePosPromotion({
        kind: promoKind,
        code: promoCode.trim().toUpperCase(),
        type: promoKind === "gift_card" ? "fixed" : promoType,
        value: Number(promoVal) || 0,
        min_order: promoKind === "coupon" ? Number(promoMin) || 0 : 0,
        expiry: promoExpiry || null,
        issued_to: promoKind === "gift_card" ? promoIssuedTo.trim() || null : null,
      });
      setPromoCode("");
      setPromoIssuedTo("");
      showToast(`${promoKind === "gift_card" ? "Gift card" : "Coupon"} saved`, "success");
      onSaved?.();
    } catch (err) {
      showToast(err.message || "Failed to save promotion", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVariants = async (e) => {
    e.preventDefault();
    if (!varProductId) {
      showToast("Select a product first", "error");
      return;
    }
    const variants = varSpec
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [label, delta] = part.split(":");
        return {
          label: (label || "").trim(),
          price_delta: Number(delta) || 0,
        };
      })
      .filter((v) => v.label);
    setSaving(true);
    try {
      await api.savePosCatalogMeta({ product_id: varProductId, variants });
      showToast("Product variants saved", "success");
      onSaved?.();
    } catch (err) {
      showToast(err.message || "Failed to save variants", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTable = async (e) => {
    e.preventDefault();
    if (!tblName.trim()) return;
    setSaving(true);
    try {
      await api.savePosTable({
        name: tblName.trim(),
        floor: tblFloor.trim() || "Main Floor",
        seats: Math.max(1, Number(tblSeats) || 4),
      });
      setTblName("");
      showToast("Table saved", "success");
      onSaved?.();
    } catch (err) {
      showToast(err.message || "Failed to save table", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="POS Configuration"
      subtitle="Manage registers, pricelists, promo coupons, gift cards, variants, and tables."
    >
      <div className="space-y-4">
        <div className="flex items-center gap-1 overflow-x-auto p-1 rounded-md bg-[#09090b] border border-[#27272a]">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
                tab === t.id
                  ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "registers" && (
          <div className="space-y-3">
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md max-h-40 overflow-y-auto">
              {(registers || []).map((r) => (
                <div key={r.id} className="px-3 py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-zinc-100">{r.name}</div>
                    <div className="text-[11px] text-zinc-500">
                      {r.location || "Counter"} • <span className="capitalize">{r.mode}</span>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded border ${
                      r.has_open_session
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                        : "bg-[#18181b] text-zinc-400 border-[#27272a]"
                    }`}
                  >
                    {r.has_open_session ? "Open" : "Closed"}
                  </span>
                </div>
              ))}
            </div>
            <form onSubmit={handleSaveRegister} className="space-y-2.5 pt-2 border-t border-[#27272a]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Register name (e.g. Floor 2)"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="input-field text-xs"
                />
                <input
                  type="text"
                  placeholder="Location note"
                  value={regLoc}
                  onChange={(e) => setRegLoc(e.target.value)}
                  className="input-field text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={regMode}
                  onChange={(e) => setRegMode(e.target.value)}
                  className="input-field text-xs flex-1"
                >
                  <option value="retail">Retail Mode</option>
                  <option value="restaurant">Restaurant / Table Mode</option>
                </select>
                <button type="submit" disabled={saving} className="btn-primary text-xs min-h-[38px]">
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Add Register</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === "pricelists" && (
          <div className="space-y-3">
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md max-h-40 overflow-y-auto">
              {(pricelists || []).map((pl) => (
                <div key={pl.id} className="px-3 py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-zinc-100">{pl.name}</div>
                    <div className="text-[11px] text-zinc-500 capitalize">Tier: {pl.customer_tier}</div>
                  </div>
                  <span className="font-mono text-emerald-400">-{pl.discount_pct}%</span>
                </div>
              ))}
            </div>
            <form onSubmit={handleSavePricelist} className="space-y-2.5 pt-2 border-t border-[#27272a]">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Name (e.g. VIP)"
                  value={plName}
                  onChange={(e) => setPlName(e.target.value)}
                  className="input-field text-xs"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  placeholder="Discount %"
                  value={plDisc}
                  onChange={(e) => setPlDisc(e.target.value)}
                  className="input-field text-xs font-mono"
                />
                <select
                  value={plTier}
                  onChange={(e) => setPlTier(e.target.value)}
                  className="input-field text-xs"
                >
                  <option value="retail">Retail</option>
                  <option value="wholesale">Wholesale</option>
                  <option value="vip">VIP</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <button type="submit" disabled={saving} className="btn-primary text-xs w-full min-h-[38px]">
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Pricelist</span>
              </button>
            </form>
          </div>
        )}

        {tab === "promotions" && (
          <div className="space-y-3">
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md max-h-36 overflow-y-auto">
              {(promotions || []).length === 0 ? (
                <div className="p-3 text-xs text-zinc-500 text-center">No coupons or gift cards yet.</div>
              ) : (
                promotions.map((p) => (
                  <div key={p.code} className="px-3 py-2 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-mono font-semibold text-zinc-100">{p.code}</div>
                      <div className="text-[11px] text-zinc-500 capitalize">
                        {p.kind.replace("_", " ")}
                        {p.min_order > 0 ? ` • Min ${money(p.min_order)}` : ""}
                        {p.expiry ? ` • Exp ${p.expiry}` : ""}
                      </div>
                    </div>
                    <span className="font-mono text-emerald-400">
                      {p.kind === "gift_card"
                        ? `Bal ${money(p.balance ?? p.value)}`
                        : p.type === "percent"
                          ? `${p.value}% OFF`
                          : `${money(p.value)} OFF`}
                    </span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSavePromotion} className="space-y-2 pt-2 border-t border-[#27272a]">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={promoKind}
                  onChange={(e) => setPromoKind(e.target.value)}
                  className="input-field text-xs"
                >
                  <option value="coupon">Promo Coupon</option>
                  <option value="gift_card">Gift Card</option>
                </select>
                <input
                  type="text"
                  required
                  placeholder={promoKind === "gift_card" ? "GIFT-1000" : "SAVE10"}
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  className="input-field text-xs font-mono"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {promoKind === "coupon" && (
                  <select
                    value={promoType}
                    onChange={(e) => setPromoType(e.target.value)}
                    className="input-field text-xs"
                  >
                    <option value="percent">Percent (%)</option>
                    <option value="fixed">Fixed Amount</option>
                  </select>
                )}
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  placeholder={promoKind === "gift_card" ? "Balance" : "Value"}
                  value={promoVal}
                  onChange={(e) => setPromoVal(e.target.value)}
                  className="input-field text-xs font-mono"
                />
                {promoKind === "coupon" ? (
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Min Order"
                    value={promoMin}
                    onChange={(e) => setPromoMin(e.target.value)}
                    className="input-field text-xs font-mono"
                  />
                ) : (
                  <input
                    type="text"
                    placeholder="Issued To"
                    value={promoIssuedTo}
                    onChange={(e) => setPromoIssuedTo(e.target.value)}
                    className="input-field text-xs"
                  />
                )}
              </div>
              <input
                type="date"
                value={promoExpiry}
                onChange={(e) => setPromoExpiry(e.target.value)}
                className="input-field text-xs font-mono"
              />
              <button type="submit" disabled={saving} className="btn-primary text-xs w-full min-h-[38px]">
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save {promoKind === "gift_card" ? "Gift Card" : "Coupon"}</span>
              </button>
            </form>
          </div>
        )}

        {tab === "variants" && (
          <form onSubmit={handleSaveVariants} className="space-y-3">
            <div>
              <label className="label-text">Product</label>
              <select
                value={varProductId}
                onChange={(e) => setVarProductId(e.target.value)}
                className="input-field text-xs"
              >
                <option value="">Select product...</option>
                {(products || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({money(p.sale_price)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Variant Options (Label:PriceDelta, comma-separated)</label>
              <input
                type="text"
                value={varSpec}
                onChange={(e) => setVarSpec(e.target.value)}
                placeholder="Small:0, Medium:20, Large:40"
                className="input-field text-xs font-mono"
              />
            </div>
            <button type="submit" disabled={saving} className="btn-primary text-xs w-full min-h-[38px]">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save Variants</span>
            </button>
            {(catalogMeta || []).length > 0 && (
              <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md max-h-36 overflow-y-auto">
                {catalogMeta.map((m) => {
                  const prod = products.find((p) => p.id === m.product_id);
                  return (
                    <div key={m.product_id} className="px-3 py-2 text-xs">
                      <div className="font-medium text-zinc-100">{prod?.name || m.product_id}</div>
                      <div className="text-[11px] font-mono text-zinc-500">
                        {(m.variants || []).map((v) => `${v.label} (+${v.price_delta})`).join(" • ")}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </form>
        )}

        {tab === "tables" && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-36 overflow-y-auto">
              {(tables || []).map((t) => (
                <div key={t.id} className="rounded border border-[#27272a] bg-[#09090b] p-2 text-center text-xs">
                  <div className="font-mono font-bold text-zinc-100">{t.name}</div>
                  <div className="text-[10px] text-zinc-500">{t.seats} seats</div>
                </div>
              ))}
            </div>
            <form onSubmit={handleSaveTable} className="grid grid-cols-3 gap-2 pt-2 border-t border-[#27272a]">
              <input
                type="text"
                required
                placeholder="Name (T9)"
                value={tblName}
                onChange={(e) => setTblName(e.target.value)}
                className="input-field text-xs"
              />
              <input
                type="text"
                placeholder="Floor"
                value={tblFloor}
                onChange={(e) => setTblFloor(e.target.value)}
                className="input-field text-xs"
              />
              <input
                type="number"
                min="1"
                max="50"
                placeholder="Seats"
                value={tblSeats}
                onChange={(e) => setTblSeats(e.target.value)}
                className="input-field text-xs font-mono"
              />
              <button type="submit" disabled={saving} className="btn-primary text-xs col-span-3 min-h-[38px]">
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Add / Update Table</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </Modal>
  );
}
