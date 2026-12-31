import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BookOpen,
  Edit3,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { Modal } from "../components/Modal";
import { CardGridSkeleton } from "../components/Skeleton";
import { PageHeader } from "../components/PageHeader";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { INDIAN_STATES, getStateLabel } from "../constants/indianStates";
import { getTaxLabels } from "../utils/format";

const EMPTY_FORM = {
  name: "",
  phone: "",
  email: "",
  gstin: "",
  state_code: "",
  billing_address: "",
};

export function CustomersPage() {
  const { company, canManageSales: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 280);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const loadCustomers = useCallback(async () => {
    const params = {
      search: debouncedSearch.trim() || undefined,
    };
    const cached = api.peekCache("/customers", params);
    if (Array.isArray(cached)) {
      setCustomers(cached);
    }
    if (cached === undefined) setLoading(true);
    try {
      const data = await api.listCustomers(params);
      setCustomers(Array.isArray(data) ? data : []);
    } catch (err) {
      if (cached === undefined) {
        showToast(err.message || "Failed to load customers", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, showToast]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    const onRetry = () => loadCustomers();
    window.addEventListener("zova:retry", onRetry);
    return () => window.removeEventListener("zova:retry", onRetry);
  }, [loadCustomers]);

  const openCreateModal = useCallback(() => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get("new") === "1" && isAdmin) {
      openCreateModal();
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, isAdmin, openCreateModal, setSearchParams]);

  const openEditModal = (customer) => {
    setEditing(customer);
    setForm({
      name: customer.name || "",
      phone: customer.phone || "",
      email: customer.email || "",
      gstin: customer.gstin || "",
      state_code: customer.state_code || "",
      billing_address: customer.billing_address || "",
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      showToast("Customer name is required", "error");
      return;
    }
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      gstin: form.gstin.trim().toUpperCase() || null,
      state_code: form.state_code.trim().toUpperCase() || null,
      billing_address: form.billing_address.trim() || null,
    };

    try {
      if (editing) {
        await api.updateCustomer(editing.id, payload);
        showToast("Customer updated", "success");
      } else {
        await api.createCustomer(payload);
        showToast("Customer added", "success");
      }
      setModalOpen(false);
      loadCustomers();
    } catch (err) {
      showToast(err.message || "Failed to save customer", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        module="Customers"
        title="Customers"
        subtitle="Client directory with tax IDs and state codes for automated billing."
        actions={
          isAdmin && (
            <button
              type="button"
              id="add-customer-btn"
              onClick={openCreateModal}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" strokeWidth={1.6} />
              <span>Add Customer</span>
            </button>
          )
        }
      />

      {/* Search */}
      <div className="surface-panel p-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
          <input
            type="search"
            id="customer-search-input"
            placeholder="Search by name, phone, email, or GSTIN..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field pl-9"
          />
        </div>
      </div>

      {/* List */}
      {loading ? (
        <CardGridSkeleton count={4} />
      ) : customers.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Users className="w-9 h-9 text-zinc-600 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-zinc-200">No customers found</p>
            <p className="text-xs text-zinc-500 mt-1">
              {search
                ? "Try a different search term."
                : "Add your first customer with state code for accurate CGST/SGST vs IGST billing."}
            </p>
          </div>
          {isAdmin && !search && (
            <button
              type="button"
              onClick={openCreateModal}
              className="btn-primary py-2 text-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Customer</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {customers.map((customer) => (
            <div
              key={customer.id}
              className="surface-panel p-4 flex flex-col justify-between gap-3.5 hover:border-zinc-700 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-zinc-100 truncate">
                    {customer.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    {customer.gstin ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono bg-sky-500/10 text-sky-400 border border-sky-500/20 tabular-nums">
                        {tax.taxIdLabel}: {customer.gstin}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] bg-[#18181b] text-zinc-400 border border-[#27272a]">
                        Unregistered
                      </span>
                    )}
                    {customer.state_code && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono bg-[#27272a] text-zinc-100 border border-zinc-700 tabular-nums">
                        State {customer.state_code}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Link
                    to={`/ledger?type=customer&id=${customer.id}`}
                    className="btn-secondary py-2 px-2.5 text-xs min-h-[38px]"
                    title={`View ledger for ${customer.name}`}
                    aria-label={`View ledger for ${customer.name}`}
                  >
                    <BookOpen className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span className="hidden sm:inline">View Ledger</span>
                  </Link>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => openEditModal(customer)}
                      className="btn-secondary py-2 px-2.5 text-xs min-h-[38px]"
                      aria-label={`Edit ${customer.name}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span className="hidden sm:inline">Edit</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-zinc-300 pt-2 border-t border-[#27272a]/80">
                {customer.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    <span className="font-mono tabular-nums">{customer.phone}</span>
                  </div>
                )}
                {customer.email && (
                  <div className="flex items-center gap-2 truncate">
                    <Mail className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    <span className="truncate">{customer.email}</span>
                  </div>
                )}
                {(customer.billing_address || customer.state_code) && (
                  <div className="flex items-start gap-2">
                    <MapPin className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                    <span className="text-zinc-400">
                      {customer.billing_address || getStateLabel(customer.state_code)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Customer" : "Add New Customer"}
        subtitle="Include GSTIN and state code for automatic IGST vs CGST/SGST detection."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="cust-name" className="label-text">
              Customer / Business Name *
            </label>
            <input
              id="cust-name"
              type="text"
              required
              placeholder="e.g. Sharma Enterprises"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cust-phone" className="label-text">
                Phone
              </label>
              <input
                id="cust-phone"
                type="tel"
                placeholder="+91 98765 43210"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="cust-email" className="label-text">
                Email
              </label>
              <input
                id="cust-email"
                type="email"
                placeholder="billing@client.com"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cust-gstin" className="label-text">
                {tax.taxIdLabel}
              </label>
              <input
                id="cust-gstin"
                type="text"
                maxLength={20}
                placeholder="e.g. 09ABCDE1234F1Z5"
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                className="input-field font-mono uppercase tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="cust-state" className="label-text">
                State Code
              </label>
              <select
                id="cust-state"
                value={form.state_code}
                onChange={(e) => setForm({ ...form, state_code: e.target.value })}
                className="input-field"
              >
                <option value="">Select state...</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="cust-address" className="label-text">
              Billing Address
            </label>
            <textarea
              id="cust-address"
              rows={2}
              placeholder="Street, city, PIN code"
              value={form.billing_address}
              onChange={(e) => setForm({ ...form, billing_address: e.target.value })}
              className="input-field resize-none"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary min-h-[40px]"
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary min-h-[40px]">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? "Saving..." : editing ? "Save Changes" : "Add Customer"}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
