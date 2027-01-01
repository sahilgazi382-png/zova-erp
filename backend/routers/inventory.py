from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
import math
import secrets
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_roles
from routers.stock import log_stock_movement
from schemas import (
    InventoryAdjustmentCreate,
    InventoryAdjustmentResponse,
    InventoryAnalyticsResponse,
    InventoryChatterEntryResponse,
    InventoryChatterPostRequest,
    InventoryLotCreate,
    InventoryLotResponse,
    InventoryScrapCreate,
    InventoryScrapResponse,
    InventoryTransferCreate,
    InventoryTransferResponse,
    InventoryTransferValidateRequest,
    ProductMetaResponse,
    ProductMetaUpsertRequest,
    ReorderCheckRequest,
    ReorderCheckResponse,
    ReorderRuleResponse,
    ReorderRuleUpsertRequest,
    UserProfile,
    WarehouseResponse,
    WarehouseUpsertRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/inventory", tags=["inventory"])

INV_ACTIONS = [
    "inv_warehouse_upsert",
    "inv_product_meta_upsert",
    "inv_transfer_create",
    "inv_transfer_validate",
    "inv_adjustment_create",
    "inv_scrap_create",
    "inv_lot_upsert",
    "inv_reorder_rule_upsert",
    "inv_chatter",
]

INV_ROLES = ("inventory_manager", "staff")

DEFAULT_WAREHOUSE = {
    "id": "wh_main",
    "code": "WH",
    "name": "Main Warehouse",
    "address": None,
    "locations": ["WH/Stock", "WH/Input", "WH/QC", "WH/Output"],
    "is_default": True,
    "active": True,
    "updated_at": None,
}

TRANSFER_TRANSITIONS = {
    "draft": {"ready", "done", "cancelled"},
    "ready": {"done", "cancelled"},
    "done": set(),
    "cancelled": set(),
}


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(value) -> Decimal:
    return Decimal(str(value or 0))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _insert_audit_strict(
    admin_client,
    *,
    company_id: str,
    user_id: Optional[str],
    action: str,
    entity_type: str,
    entity_id: Optional[str],
    summary: str,
    metadata: dict,
) -> dict:
    try:
        res = (
            admin_client.table("audit_logs")
            .insert(
                {
                    "company_id": company_id,
                    "user_id": user_id,
                    "action": action,
                    "entity_type": entity_type,
                    "entity_id": entity_id,
                    "summary": summary,
                    "metadata": metadata,
                }
            )
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise RuntimeError("Audit insert returned no row")
        return rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to persist inventory event ({action}): {exc}",
        ) from exc


def _fetch_inv_events(admin_client, company_id: str, limit: int = 3000) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, user_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", INV_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _next_doc_number(prefix_tag: str, existing_numbers: set[str], doc_date: date) -> str:
    prefix = f"{prefix_tag}-{doc_date.strftime('%Y%m%d')}-"
    max_seq = 0
    for num in existing_numbers:
        if isinstance(num, str) and num.startswith(prefix):
            suffix = num[len(prefix) :]
            if suffix.isdigit():
                max_seq = max(max_seq, int(suffix))
    return f"{prefix}{max_seq + 1:04d}"


def _load_warehouses(events_desc: list[dict]) -> dict[str, dict]:
    result: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "inv_warehouse_upsert":
            meta = ev.get("metadata") or {}
            wid = str(meta.get("id") or "")
            if wid:
                result[wid] = {
                    **meta,
                    "id": wid,
                    "updated_at": str(ev.get("created_at") or ""),
                }
    if not result:
        result["wh_main"] = dict(DEFAULT_WAREHOUSE)
    return result


def _load_product_meta_map(events_desc: list[dict]) -> dict[str, dict]:
    result: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "inv_product_meta_upsert":
            pid = str(ev.get("entity_id") or (ev.get("metadata") or {}).get("product_id") or "")
            if pid:
                result[pid] = {
                    **(ev.get("metadata") or {}),
                    "product_id": pid,
                    "updated_at": str(ev.get("created_at") or ""),
                }
    return result


def _reconstruct_transfers(events_desc: list[dict]) -> dict[str, dict]:
    transfers: dict[str, dict] = {}
    for ev in reversed(events_desc):
        action = ev["action"]
        meta = ev.get("metadata") or {}
        tid = str(ev.get("entity_id") or meta.get("transfer_id") or "")
        if not tid:
            continue
        ts = str(ev.get("created_at") or "")
        if action == "inv_transfer_create":
            transfers[tid] = {
                **meta,
                "id": tid,
                "status": meta.get("status") or "draft",
                "validated_at": None,
                "created_at": ts,
            }
        elif action == "inv_transfer_validate" and tid in transfers:
            transfers[tid]["status"] = meta.get("status") or transfers[tid]["status"]
            if transfers[tid]["status"] == "done":
                transfers[tid]["validated_at"] = ts
    return transfers


def _compute_expiry_status(expiry_date_str: Optional[str]) -> str:
    if not expiry_date_str:
        return "none"
    try:
        exp = date.fromisoformat(str(expiry_date_str)[:10])
    except ValueError:
        return "none"
    today = date.today()
    if exp < today:
        return "expired"
    if exp <= today + timedelta(days=30):
        return "expiring_soon"
    return "ok"


def _load_lots(events_desc: list[dict]) -> dict[str, dict]:
    lots: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "inv_lot_upsert":
            meta = ev.get("metadata") or {}
            lid = str(meta.get("id") or "")
            if lid:
                lots[lid] = {
                    **meta,
                    "id": lid,
                    "created_at": str(ev.get("created_at") or ""),
                }
    return lots


def _load_reorder_rules(events_desc: list[dict]) -> dict[str, dict]:
    rules: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "inv_reorder_rule_upsert":
            meta = ev.get("metadata") or {}
            rid = str(meta.get("id") or "")
            if rid:
                rules[rid] = {**meta, "id": rid}
    return rules


def _fetch_products_map(admin_client, company_id: str) -> dict[str, dict]:
    res = (
        admin_client.table("products")
        .select("id, name, sku, hsn_code, unit, sale_price, purchase_price, gst_rate, stock_qty, low_stock_threshold, is_active")
        .eq("company_id", company_id)
        .eq("is_active", True)
        .execute()
    )
    return {str(p["id"]): p for p in (res.data or [])}


# =========================================================
# Multi-Warehouse & Locations
# =========================================================


@router.get("/warehouses", response_model=list[WarehouseResponse])
def list_warehouses(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_inv_events(admin_client, current_user.company_id)
    whs = _load_warehouses(events_desc)
    return [WarehouseResponse(**w) for w in whs.values()]


@router.post("/warehouses", response_model=WarehouseResponse)
def upsert_warehouse(
    payload: WarehouseUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    wid = payload.id or f"wh_{secrets.token_hex(4)}"
    code = payload.code.strip().upper()
    locs = [l.strip() for l in (payload.locations or []) if l and l.strip()]
    if not locs:
        locs = [f"{code}/Stock", f"{code}/Input", f"{code}/QC", f"{code}/Output"]
    meta = {
        "id": wid,
        "code": code,
        "name": payload.name.strip(),
        "address": payload.address.strip() if payload.address else None,
        "locations": locs,
        "is_default": payload.is_default,
        "active": payload.active,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="inv_warehouse_upsert",
        entity_type="warehouse",
        entity_id=None,
        summary=f"Saved warehouse {code} — {meta['name']}",
        metadata=meta,
    )
    return WarehouseResponse(**meta, updated_at=str(ev.get("created_at") or _now_iso()))


# =========================================================
# Product Master Enrichment (6-Tab Odoo Metadata)
# =========================================================


@router.get("/product-meta/{product_id}", response_model=ProductMetaResponse)
def get_product_meta(
    product_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    pid = str(product_id)
    prod_res = (
        admin_client.table("products")
        .select("id, unit, low_stock_threshold")
        .eq("id", pid)
        .eq("company_id", current_user.company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")

    events_desc = _fetch_inv_events(admin_client, current_user.company_id)
    meta_map = _load_product_meta_map(events_desc)
    m = meta_map.get(pid)
    if not m:
        return ProductMetaResponse(
            product_id=pid,
            uom=prod_res.data[0].get("unit") or "pcs",
            min_stock=float(_d(prod_res.data[0].get("low_stock_threshold"))),
        )
    return ProductMetaResponse(**m)


@router.post("/product-meta/{product_id}", response_model=ProductMetaResponse)
def upsert_product_meta(
    product_id: UUID,
    payload: ProductMetaUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    pid = str(product_id)
    prod_res = (
        admin_client.table("products")
        .select("id, name")
        .eq("id", pid)
        .eq("company_id", current_user.company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")

    meta = {
        "product_id": pid,
        "product_type": payload.product_type,
        "barcode": payload.barcode.strip() if payload.barcode else None,
        "uom": payload.uom.strip() if payload.uom else "pcs",
        "weight": float(payload.weight) if payload.weight is not None else None,
        "volume": float(payload.volume) if payload.volume is not None else None,
        "costing_method": payload.costing_method,
        "tracking": payload.tracking,
        "min_stock": float(payload.min_stock) if payload.min_stock is not None else None,
        "max_stock": float(payload.max_stock) if payload.max_stock is not None else None,
        "preferred_supplier_id": payload.preferred_supplier_id,
        "lead_time_days": payload.lead_time_days,
        "sale_notes": payload.sale_notes,
        "purchase_notes": payload.purchase_notes,
        "accounting_notes": payload.accounting_notes,
        "attributes": payload.attributes or [],
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="inv_product_meta_upsert",
        entity_type="product_meta",
        entity_id=pid,
        summary=f"Updated product metadata for '{prod_res.data[0]['name']}'",
        metadata=meta,
    )
    return ProductMetaResponse(**meta, updated_at=str(ev.get("created_at") or _now_iso()))


# =========================================================
# Internal Stock Transfers (TR-YYYYMMDD-XXXX)
# =========================================================


@router.get("/transfers", response_model=list[InventoryTransferResponse])
def list_transfers(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_inv_events(admin_client, current_user.company_id)
    whs = _load_warehouses(events_desc)
    transfers = _reconstruct_transfers(events_desc)

    out = []
    for t in transfers.values():
        if status_filter and t["status"] != status_filter:
            continue
        out.append(
            InventoryTransferResponse(
                **t,
                source_warehouse_name=whs.get(t["source_warehouse_id"], {}).get("name") or t["source_warehouse_id"],
                dest_warehouse_name=whs.get(t["dest_warehouse_id"], {}).get("name") or t["dest_warehouse_id"],
            )
        )
    out.sort(key=lambda x: x.created_at, reverse=True)
    return out


@router.post("/transfers", response_model=InventoryTransferResponse, status_code=status.HTTP_201_CREATED)
def create_transfer(
    payload: InventoryTransferCreate,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    prod_map = _fetch_products_map(admin_client, company_id)

    items_json = []
    for it in payload.items:
        pid = str(it.product_id)
        if pid not in prod_map:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Product {pid} not found")
        items_json.append(
            {
                "product_id": pid,
                "description": prod_map[pid]["name"],
                "sku": prod_map[pid].get("sku"),
                "qty": float(_q2(it.qty)),
                "lot_number": it.lot_number,
                "note": it.note,
            }
        )

    existing_transfers = _reconstruct_transfers(events_desc)
    existing_nums = {t["transfer_number"] for t in existing_transfers.values()}
    tr_number = _next_doc_number("TR", existing_nums, date.today())
    tid = str(uuid4())
    meta = {
        "transfer_id": tid,
        "transfer_number": tr_number,
        "status": "draft",
        "source_warehouse_id": payload.source_warehouse_id,
        "source_location": payload.source_location,
        "dest_warehouse_id": payload.dest_warehouse_id,
        "dest_location": payload.dest_location,
        "scheduled_date": payload.scheduled_date or date.today().isoformat(),
        "notes": payload.notes,
        "items": items_json,
        "created_by": current_user.full_name or current_user.email,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="inv_transfer_create",
        entity_type="inventory_transfer",
        entity_id=tid,
        summary=f"Created transfer {tr_number}: {payload.source_location} -> {payload.dest_location}",
        metadata=meta,
    )
    return InventoryTransferResponse(
        id=tid,
        **{k: v for k, v in meta.items() if k != "transfer_id"},
        source_warehouse_name=whs.get(payload.source_warehouse_id, {}).get("name") or payload.source_warehouse_id,
        dest_warehouse_name=whs.get(payload.dest_warehouse_id, {}).get("name") or payload.dest_warehouse_id,
        validated_at=None,
        created_at=str(ev.get("created_at") or _now_iso()),
    )


@router.patch("/transfers/{transfer_id}/validate", response_model=InventoryTransferResponse)
def validate_transfer(
    transfer_id: UUID,
    payload: InventoryTransferValidateRequest,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    transfers = _reconstruct_transfers(events_desc)
    tid = str(transfer_id)
    if tid not in transfers:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transfer not found")

    tr = transfers[tid]
    current_state = tr["status"]
    if payload.status not in TRANSFER_TRANSITIONS.get(current_state, set()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot move transfer from '{current_state}' to '{payload.status}'",
        )

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="inv_transfer_validate",
        entity_type="inventory_transfer",
        entity_id=tid,
        summary=f"Transfer {tr['transfer_number']} moved {current_state} -> {payload.status}",
        metadata={
            "transfer_id": tid,
            "previous_status": current_state,
            "status": payload.status,
            "validated_by": current_user.full_name or current_user.email,
        },
    )

    tr["status"] = payload.status
    if payload.status == "done":
        tr["validated_at"] = _now_iso()
    return InventoryTransferResponse(
        **tr,
        source_warehouse_name=whs.get(tr["source_warehouse_id"], {}).get("name") or tr["source_warehouse_id"],
        dest_warehouse_name=whs.get(tr["dest_warehouse_id"], {}).get("name") or tr["dest_warehouse_id"],
    )


# =========================================================
# Physical Inventory Adjustments (Cycle Count)
# =========================================================


@router.get("/adjustments", response_model=list[InventoryAdjustmentResponse])
def list_adjustments(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_inv_events(admin_client, current_user.company_id)
    whs = _load_warehouses(events_desc)
    out = []
    for ev in events_desc:
        if ev["action"] == "inv_adjustment_create":
            m = ev.get("metadata") or {}
            out.append(
                InventoryAdjustmentResponse(
                    id=str(ev["id"]),
                    product_id=m["product_id"],
                    product_name=m.get("product_name") or "Product",
                    warehouse_id=m.get("warehouse_id") or "wh_main",
                    warehouse_name=whs.get(m.get("warehouse_id") or "wh_main", {}).get("name") or "Main Warehouse",
                    theoretical_qty=float(_d(m.get("theoretical_qty"))),
                    counted_qty=float(_d(m.get("counted_qty"))),
                    diff_qty=float(_d(m.get("diff_qty"))),
                    variance_value=float(_d(m.get("variance_value"))),
                    reason=m.get("reason") or "cycle_count",
                    note=m.get("note"),
                    created_by=m.get("created_by"),
                    created_at=str(ev.get("created_at") or ""),
                )
            )
    return out


@router.post("/adjustments", response_model=InventoryAdjustmentResponse, status_code=status.HTTP_201_CREATED)
def create_adjustment(
    payload: InventoryAdjustmentCreate,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pid = str(payload.product_id)

    prod_res = (
        admin_client.table("products")
        .select("id, name, stock_qty, purchase_price")
        .eq("id", pid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")
    prod = prod_res.data[0]
    theoretical = _q2(_d(prod.get("stock_qty")))
    counted = _q2(payload.counted_qty)
    diff = _q2(counted - theoretical)
    unit_cost = _q2(_d(prod.get("purchase_price")))
    variance_val = _q2(diff * unit_cost)

    if diff != Decimal("0.00"):
        admin_client.table("products").update({"stock_qty": float(counted)}).eq("id", pid).eq(
            "company_id", company_id
        ).execute()
        log_stock_movement(
            admin_client,
            company_id=company_id,
            product_id=pid,
            movement_type="adjustment_in" if diff > 0 else "adjustment_out",
            qty_change=diff,
            balance_after=counted,
            reference_type="inventory_adjustment",
            reference_id=None,
            reason=f"Cycle count ({payload.reason}): {payload.note or 'Physical count'}",
            created_by=current_user.id,
        )

    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    author = current_user.full_name or current_user.email
    meta = {
        "product_id": pid,
        "product_name": prod["name"],
        "warehouse_id": payload.warehouse_id,
        "theoretical_qty": float(theoretical),
        "counted_qty": float(counted),
        "diff_qty": float(diff),
        "variance_value": float(variance_val),
        "reason": payload.reason,
        "note": payload.note,
        "created_by": author,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="inv_adjustment_create",
        entity_type="inventory_adjustment",
        entity_id=pid,
        summary=f"Adjusted '{prod['name']}' from {theoretical} to {counted} ({payload.reason})",
        metadata=meta,
    )
    return InventoryAdjustmentResponse(
        id=str(ev["id"]),
        **meta,
        warehouse_name=whs.get(payload.warehouse_id, {}).get("name") or payload.warehouse_id,
        created_at=str(ev.get("created_at") or _now_iso()),
    )


# =========================================================
# Scrap Orders (SC-YYYYMMDD-XXXX)
# =========================================================


@router.get("/scrap", response_model=list[InventoryScrapResponse])
def list_scrap_orders(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_inv_events(admin_client, current_user.company_id)
    whs = _load_warehouses(events_desc)
    out = []
    for ev in events_desc:
        if ev["action"] == "inv_scrap_create":
            m = ev.get("metadata") or {}
            out.append(
                InventoryScrapResponse(
                    id=str(ev["id"]),
                    scrap_number=m.get("scrap_number") or "SC",
                    product_id=m["product_id"],
                    product_name=m.get("product_name") or "Product",
                    qty=float(_d(m.get("qty"))),
                    unit_cost=float(_d(m.get("unit_cost"))),
                    loss_value=float(_d(m.get("loss_value"))),
                    warehouse_id=m.get("warehouse_id") or "wh_main",
                    warehouse_name=whs.get(m.get("warehouse_id") or "wh_main", {}).get("name") or "Main Warehouse",
                    lot_number=m.get("lot_number"),
                    reason=m.get("reason") or "",
                    created_by=m.get("created_by"),
                    created_at=str(ev.get("created_at") or ""),
                )
            )
    return out


@router.post("/scrap", response_model=InventoryScrapResponse, status_code=status.HTTP_201_CREATED)
def create_scrap_order(
    payload: InventoryScrapCreate,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pid = str(payload.product_id)

    prod_res = (
        admin_client.table("products")
        .select("id, name, stock_qty, purchase_price")
        .eq("id", pid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")
    prod = prod_res.data[0]
    current_stock = _q2(_d(prod.get("stock_qty")))
    qty = _q2(payload.qty)
    if current_stock < qty:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Insufficient stock to scrap '{prod['name']}': available {current_stock}, requested {qty}",
        )

    new_stock = _q2(current_stock - qty)
    unit_cost = _q2(_d(prod.get("purchase_price")))
    loss_value = _q2(qty * unit_cost)

    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    existing_nums = {
        (ev.get("metadata") or {}).get("scrap_number")
        for ev in events_desc
        if ev["action"] == "inv_scrap_create"
    }
    scrap_number = _next_doc_number("SC", existing_nums, date.today())

    admin_client.table("products").update({"stock_qty": float(new_stock)}).eq("id", pid).eq(
        "company_id", company_id
    ).execute()
    log_stock_movement(
        admin_client,
        company_id=company_id,
        product_id=pid,
        movement_type="adjustment_out",
        qty_change=-qty,
        balance_after=new_stock,
        reference_type="scrap",
        reference_id=None,
        reason=f"Scrap {scrap_number}: {payload.reason}",
        created_by=current_user.id,
    )

    author = current_user.full_name or current_user.email
    meta = {
        "scrap_number": scrap_number,
        "product_id": pid,
        "product_name": prod["name"],
        "qty": float(qty),
        "unit_cost": float(unit_cost),
        "loss_value": float(loss_value),
        "warehouse_id": payload.warehouse_id,
        "lot_number": payload.lot_number,
        "reason": payload.reason.strip(),
        "created_by": author,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="inv_scrap_create",
        entity_type="inventory_scrap",
        entity_id=pid,
        summary=f"Scrapped {qty} of '{prod['name']}' ({scrap_number}, loss {loss_value})",
        metadata=meta,
    )
    return InventoryScrapResponse(
        id=str(ev["id"]),
        **meta,
        warehouse_name=whs.get(payload.warehouse_id, {}).get("name") or payload.warehouse_id,
        created_at=str(ev.get("created_at") or _now_iso()),
    )


# =========================================================
# Lot / Batch & Serial Number Tracking
# =========================================================


@router.get("/lots", response_model=list[InventoryLotResponse])
def list_lots(
    product_id: Optional[UUID] = Query(default=None),
    expiry_filter: Optional[Literal["ok", "expiring_soon", "expired"]] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_inv_events(admin_client, current_user.company_id)
    whs = _load_warehouses(events_desc)
    lots = _load_lots(events_desc)
    out = []
    for l in lots.values():
        if product_id and l["product_id"] != str(product_id):
            continue
        exp_status = _compute_expiry_status(l.get("expiry_date"))
        if expiry_filter and exp_status != expiry_filter:
            continue
        out.append(
            InventoryLotResponse(
                **l,
                warehouse_name=whs.get(l.get("warehouse_id") or "wh_main", {}).get("name") or "Main Warehouse",
                expiry_status=exp_status,
            )
        )
    out.sort(key=lambda x: x.created_at, reverse=True)
    return out


@router.post("/lots", response_model=InventoryLotResponse, status_code=status.HTTP_201_CREATED)
def upsert_lot(
    payload: InventoryLotCreate,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pid = str(payload.product_id)

    prod_res = (
        admin_client.table("products")
        .select("id, name")
        .eq("id", pid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")

    lid = payload.id or f"lot_{secrets.token_hex(4)}"
    meta = {
        "id": lid,
        "product_id": pid,
        "product_name": prod_res.data[0]["name"],
        "lot_number": payload.lot_number.strip(),
        "type": payload.type,
        "qty": float(_q2(payload.qty)),
        "warehouse_id": payload.warehouse_id,
        "mfg_date": payload.mfg_date,
        "expiry_date": payload.expiry_date,
        "warranty_until": payload.warranty_until,
        "note": payload.note,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="inv_lot_upsert",
        entity_type="inventory_lot",
        entity_id=pid,
        summary=f"Saved {payload.type} {meta['lot_number']} for '{meta['product_name']}'",
        metadata=meta,
    )
    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    return InventoryLotResponse(
        **meta,
        warehouse_name=whs.get(payload.warehouse_id, {}).get("name") or payload.warehouse_id,
        expiry_status=_compute_expiry_status(payload.expiry_date),
        created_at=str(ev.get("created_at") or _now_iso()),
    )


# =========================================================
# Reordering Rules (Min / Max) & Auto-Check
# =========================================================


@router.get("/reorder-rules", response_model=list[ReorderRuleResponse])
def list_reorder_rules(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    rules = _load_reorder_rules(events_desc)
    prod_map = _fetch_products_map(admin_client, company_id)

    sup_res = (
        admin_client.table("suppliers")
        .select("id, name")
        .eq("company_id", company_id)
        .execute()
    )
    sup_map = {str(s["id"]): s["name"] for s in (sup_res.data or [])}

    out = []
    for r in rules.values():
        prod = prod_map.get(r["product_id"])
        curr = _d(prod.get("stock_qty")) if prod else Decimal("0.00")
        min_q = _d(r["min_qty"])
        max_q = _d(r["max_qty"])
        mult = _d(r.get("multiple_qty") or 1)
        breached = bool(r.get("active", True)) and curr <= min_q
        suggested = Decimal("0.00")
        if breached:
            deficit = max(Decimal("0.00"), max_q - curr)
            if mult > 0:
                units = math.ceil(float(deficit / mult))
                suggested = _q2(Decimal(units) * mult)
            else:
                suggested = _q2(deficit)
        sid = r.get("preferred_supplier_id")
        out.append(
            ReorderRuleResponse(
                id=r["id"],
                product_id=r["product_id"],
                product_name=prod["name"] if prod else r.get("product_name", "Product"),
                current_stock=float(curr),
                warehouse_id=r.get("warehouse_id") or "wh_main",
                warehouse_name=whs.get(r.get("warehouse_id") or "wh_main", {}).get("name") or "Main Warehouse",
                min_qty=float(min_q),
                max_qty=float(max_q),
                multiple_qty=float(mult),
                preferred_supplier_id=sid,
                preferred_supplier_name=sup_map.get(sid) if sid else None,
                auto_trigger=bool(r.get("auto_trigger")),
                active=bool(r.get("active", True)),
                is_breached=breached,
                suggested_order_qty=float(suggested),
            )
        )
    return out


@router.post("/reorder-rules", response_model=ReorderRuleResponse)
def upsert_reorder_rule(
    payload: ReorderRuleUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pid = str(payload.product_id)

    prod_res = (
        admin_client.table("products")
        .select("id, name, stock_qty")
        .eq("id", pid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")
    prod = prod_res.data[0]
    rid = payload.id or f"rr_{secrets.token_hex(4)}"
    meta = {
        "id": rid,
        "product_id": pid,
        "product_name": prod["name"],
        "warehouse_id": payload.warehouse_id,
        "min_qty": float(_q2(payload.min_qty)),
        "max_qty": float(_q2(payload.max_qty)),
        "multiple_qty": float(_q2(payload.multiple_qty)),
        "preferred_supplier_id": payload.preferred_supplier_id,
        "auto_trigger": payload.auto_trigger,
        "active": payload.active,
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="inv_reorder_rule_upsert",
        entity_type="reorder_rule",
        entity_id=None,
        summary=f"Saved reorder rule for '{prod['name']}' (min {meta['min_qty']} / max {meta['max_qty']})",
        metadata=meta,
    )
    curr = _d(prod.get("stock_qty"))
    breached = payload.active and curr <= payload.min_qty
    suggested = float(_q2(max(Decimal("0.00"), payload.max_qty - curr))) if breached else 0.0
    return ReorderRuleResponse(
        **meta,
        current_stock=float(curr),
        warehouse_name=payload.warehouse_id,
        is_breached=breached,
        suggested_order_qty=suggested,
    )


@router.post("/reorder-rules/run-check", response_model=ReorderCheckResponse)
def run_reorder_check(
    payload: ReorderCheckRequest,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    rules = list_reorder_rules(current_user)
    breached = [r for r in rules if r.is_breached and r.suggested_order_qty > 0]
    suggestions = [
        {
            "rule_id": r.id,
            "product_id": r.product_id,
            "product_name": r.product_name,
            "current_stock": r.current_stock,
            "min_qty": r.min_qty,
            "max_qty": r.max_qty,
            "suggested_order_qty": r.suggested_order_qty,
            "preferred_supplier_id": r.preferred_supplier_id,
            "preferred_supplier_name": r.preferred_supplier_name,
        }
        for r in breached
    ]
    created_rfqs: list[dict] = []
    if payload.create_rfqs and breached:
        from routers.procurement import _insert_audit_strict as proc_audit, _fetch_proc_events
        prod_map = _fetch_products_map(admin_client, company_id)
        for r in breached:
            if not r.preferred_supplier_id:
                continue
            prod = prod_map.get(r.product_id)
            if not prod:
                continue
            oid = str(uuid4())
            po_num = f"RFQ-{date.today().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
            unit_price = _q2(_d(prod.get("purchase_price")))
            qty = _q2(_d(r.suggested_order_qty))
            tax_rate = _q2(_d(prod.get("gst_rate") or 18))
            taxable = _q2(qty * unit_price)
            tax_amt = _q2(taxable * tax_rate / Decimal("100"))
            total = _q2(taxable + tax_amt)
            proc_audit(
                admin_client,
                company_id=company_id,
                user_id=current_user.id,
                action="proc_order_create",
                entity_type="procurement_order",
                entity_id=oid,
                summary=f"Auto-RFQ {po_num} for low-stock '{r.product_name}'",
                metadata={
                    "order_id": oid,
                    "po_number": po_num,
                    "status": "rfq",
                    "supplier_id": r.preferred_supplier_id,
                    "supplier_name": r.preferred_supplier_name or "Supplier",
                    "currency_code": "INR",
                    "subtotal": float(taxable),
                    "tax_total": float(tax_amt),
                    "grand_total": float(total),
                    "notes": f"Auto-created from reorder rule ({r.id}) on {date.today().isoformat()}",
                    "items": [
                        {
                            "product_id": r.product_id,
                            "description": r.product_name,
                            "ordered_qty": float(qty),
                            "received_qty": 0.0,
                            "billed_qty": 0.0,
                            "returned_qty": 0.0,
                            "unit_price": float(unit_price),
                            "tax_rate": float(tax_rate),
                            "discount_pct": 0.0,
                            "taxable_amount": float(taxable),
                            "line_total": float(total),
                        }
                    ],
                },
            )
            created_rfqs.append({"order_id": oid, "po_number": po_num, "product_name": r.product_name, "qty": float(qty)})

    return ReorderCheckResponse(
        breached_count=len(breached),
        suggestions=suggestions,
        created_rfqs=created_rfqs,
    )


# =========================================================
# Inventory Valuation, Ageing & Analytics
# =========================================================


@router.get("/analytics", response_model=InventoryAnalyticsResponse)
def get_inventory_analytics(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_inv_events(admin_client, company_id)
    whs = _load_warehouses(events_desc)
    meta_map = _load_product_meta_map(events_desc)
    lots = _load_lots(events_desc)
    prod_map = _fetch_products_map(admin_client, company_id)

    total_val = Decimal("0.00")
    total_retail = Decimal("0.00")
    low_stock = 0
    out_of_stock = 0
    by_type: dict[str, int] = {"storable": 0, "consumable": 0, "service": 0}

    for pid, p in prod_map.items():
        qty = _d(p.get("stock_qty"))
        cost = _d(p.get("purchase_price"))
        sale = _d(p.get("sale_price"))
        thresh = _d(p.get("low_stock_threshold"))
        ptype = (meta_map.get(pid) or {}).get("product_type") or "storable"
        by_type[ptype] = by_type.get(ptype, 0) + 1
        if qty > 0:
            total_val += qty * cost
            total_retail += qty * sale
        if qty <= 0:
            out_of_stock += 1
        elif qty <= thresh:
            low_stock += 1

    expiring_count = 0
    expired_count = 0
    for l in lots.values():
        st = _compute_expiry_status(l.get("expiry_date"))
        if st == "expiring_soon":
            expiring_count += 1
        elif st == "expired":
            expired_count += 1

    scrap_loss = Decimal("0.00")
    for ev in events_desc:
        if ev["action"] == "inv_scrap_create":
            scrap_loss += _d((ev.get("metadata") or {}).get("loss_value"))

    # Recent sales movement IDs to spot slow-moving / dead stock
    moves_res = (
        admin_client.table("stock_movements")
        .select("product_id, movement_type, created_at")
        .eq("company_id", company_id)
        .eq("movement_type", "sale")
        .order("created_at", desc=True)
        .limit(500)
        .execute()
    )
    recently_sold = {str(m["product_id"]) for m in (moves_res.data or [])}
    slow_moving = [
        {
            "product_id": pid,
            "name": p["name"],
            "stock_qty": float(_d(p.get("stock_qty"))),
            "valuation": float(_q2(_d(p.get("stock_qty")) * _d(p.get("purchase_price")))),
        }
        for pid, p in prod_map.items()
        if _d(p.get("stock_qty")) > 0 and pid not in recently_sold
    ]
    slow_moving.sort(key=lambda x: x["valuation"], reverse=True)

    wh_summary = []
    for wid, w in whs.items():
        wh_lots = [l for l in lots.values() if l.get("warehouse_id") == wid]
        wh_summary.append(
            {
                "warehouse_id": wid,
                "code": w.get("code") or "WH",
                "name": w.get("name") or "Warehouse",
                "locations_count": len(w.get("locations") or []),
                "tracked_lots": len(wh_lots),
                "is_default": bool(w.get("is_default")),
            }
        )

    margin = _q2(total_retail - total_val)
    return InventoryAnalyticsResponse(
        total_valuation=float(_q2(total_val)),
        total_retail_value=float(_q2(total_retail)),
        potential_margin=float(margin),
        total_skus=len(prod_map),
        low_stock_count=low_stock,
        out_of_stock_count=out_of_stock,
        expiring_lots_count=expiring_count,
        expired_lots_count=expired_count,
        total_scrap_loss=float(_q2(scrap_loss)),
        by_product_type=[{"type": k, "count": v} for k, v in by_type.items()],
        warehouse_summary=wh_summary,
        slow_moving_items=slow_moving[:10],
    )


# =========================================================
# Odoo-Style Product / Transfer Chatter
# =========================================================


@router.get("/chatter/{entity_type}/{entity_id}", response_model=list[InventoryChatterEntryResponse])
def get_inventory_chatter(
    entity_type: Literal["product", "transfer"],
    entity_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    res = (
        admin_client.table("audit_logs")
        .select("id, metadata, created_at")
        .eq("company_id", current_user.company_id)
        .eq("action", "inv_chatter")
        .eq("entity_id", str(entity_id))
        .order("created_at", desc=True)
        .limit(200)
        .execute()
    )
    out = []
    for ev in res.data or []:
        m = ev.get("metadata") or {}
        if m.get("entity_type") and m.get("entity_type") != entity_type:
            continue
        out.append(
            InventoryChatterEntryResponse(
                id=str(ev["id"]),
                entity_type=m.get("entity_type") or entity_type,
                entity_id=str(entity_id),
                entry_type=m.get("entry_type") or "note",
                message=m.get("message") or "",
                author_name=m.get("author_name"),
                attachment=m.get("attachment"),
                created_at=str(ev.get("created_at") or ""),
            )
        )
    return out


@router.post("/chatter/{entity_type}/{entity_id}", response_model=InventoryChatterEntryResponse, status_code=status.HTTP_201_CREATED)
def post_inventory_chatter(
    entity_type: Literal["product", "transfer"],
    entity_id: UUID,
    payload: InventoryChatterPostRequest,
    current_user: UserProfile = Depends(require_roles(*INV_ROLES)),
):
    admin_client = _get_client_or_503()
    author = current_user.full_name or current_user.email
    meta = {
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "entry_type": payload.entry_type,
        "message": payload.message.strip(),
        "author_name": author,
        "attachment": payload.attachment.model_dump() if payload.attachment else None,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="inv_chatter",
        entity_type=f"inv_{entity_type}",
        entity_id=str(entity_id),
        summary=f"[{payload.entry_type}] {payload.message.strip()[:80]}",
        metadata=meta,
    )
    return InventoryChatterEntryResponse(
        id=str(ev["id"]),
        entity_type=entity_type,
        entity_id=str(entity_id),
        entry_type=payload.entry_type,
        message=meta["message"],
        author_name=author,
        attachment=meta["attachment"],
        created_at=str(ev.get("created_at") or _now_iso()),
    )
