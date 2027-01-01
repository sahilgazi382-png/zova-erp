from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
from typing import Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client
from routers.stock import log_stock_movement
from schemas import (
    MrpBomCreateRequest,
    MrpBomUpdateRequest,
    MrpChatterPostRequest,
    MrpOrderCreateRequest,
    MrpOrderProduceRequest,
    MrpOrderStateRequest,
    MrpUnbuildCreateRequest,
    MrpWorkCenterRequest,
    MrpWorkOrderActionRequest,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/mrp", tags=["mrp"])

MRP_ACTIONS = [
    "mrp_work_center_upsert",
    "mrp_bom_upsert",
    "mrp_order_upsert",
    "mrp_order_produce",
    "mrp_work_order_upsert",
    "mrp_unbuild_created",
    "mrp_chatter",
]

WRITE_ROLES = {"owner", "admin", "inventory_manager", "inventory", "manager"}


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(val) -> Decimal:
    try:
        return Decimal(str(val or 0))
    except Exception:
        return Decimal("0.00")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _valid_uuid_or_none(val: Optional[str]) -> Optional[str]:
    if not val:
        return None
    try:
        return str(UUID(str(val)))
    except Exception:
        return None


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _require_mrp_write(current_user: UserProfile = Depends(get_current_user)) -> UserProfile:
    role = (current_user.role or "staff").lower()
    if role == "viewer" or role not in WRITE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to modify manufacturing records",
        )
    return current_user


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
                    "entity_id": _valid_uuid_or_none(entity_id),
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
            detail=f"Failed to persist MRP record ({action}): {exc}",
        ) from exc


def _fetch_mrp_events(admin_client, company_id: str, limit: int = 2000) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, user_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", MRP_ACTIONS)
        .order("created_at", desc=False)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _fetch_products_map(admin_client, company_id: str) -> dict[str, dict]:
    res = (
        admin_client.table("products")
        .select("id, name, sku, unit, sale_price, purchase_price, stock_qty, is_active")
        .eq("company_id", company_id)
        .execute()
    )
    return {str(row["id"]): row for row in (res.data or [])}


def _reconstruct_state(events_asc: list[dict]) -> dict:
    work_centers: dict[str, dict] = {}
    boms: dict[str, dict] = {}
    orders: dict[str, dict] = {}
    work_orders: dict[str, dict] = {}
    unbuilds: list[dict] = []

    for ev in events_asc:
        act = ev["action"]
        m = ev.get("metadata") or {}
        eid = str(m.get("id") or "")
        if act == "mrp_work_center_upsert" and eid:
            work_centers[eid] = m
        elif act == "mrp_bom_upsert" and eid:
            boms[eid] = m
        elif act == "mrp_order_upsert" and eid:
            orders[eid] = m
        elif act == "mrp_work_order_upsert" and eid:
            work_orders[eid] = m
        elif act == "mrp_unbuild_created":
            unbuilds.append(m)

    return {
        "work_centers": work_centers,
        "boms": boms,
        "orders": orders,
        "work_orders": work_orders,
        "unbuilds": unbuilds,
    }


def _ensure_default_work_centers(
    admin_client,
    company_id: str,
    user_id: Optional[str],
    existing: dict[str, dict],
) -> dict[str, dict]:
    if existing:
        return existing
    defaults = [
        {
            "id": str(uuid4()),
            "code": "WC-ASSY",
            "name": "Assembly Line",
            "capacity_per_hour": 10.0,
            "cost_per_hour": 250.0,
            "efficiency_pct": 100.0,
            "active": True,
            "notes": "Default primary assembly station",
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
        },
        {
            "id": str(uuid4()),
            "code": "WC-PACK",
            "name": "Packaging Station",
            "capacity_per_hour": 25.0,
            "cost_per_hour": 120.0,
            "efficiency_pct": 100.0,
            "active": True,
            "notes": "Final QC & packaging line",
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
        },
    ]
    out = {}
    for wc in defaults:
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=user_id,
            action="mrp_work_center_upsert",
            entity_type="mrp_work_center",
            entity_id=wc["id"],
            summary=f"Seeded work center {wc['code']} - {wc['name']}",
            metadata=wc,
        )
        out[wc["id"]] = wc
    return out


def _next_seq_number(existing_values: list[str], prefix: str, width: int = 4) -> str:
    max_seq = 0
    for val in existing_values:
        s = str(val or "")
        if s.startswith(prefix):
            tail = s[len(prefix) :]
            if tail.isdigit():
                max_seq = max(max_seq, int(tail))
    return f"{prefix}{max_seq + 1:0{width}d}"


def _compute_bom_costs(
    components: list[dict],
    operations: list[dict],
    quantity: Decimal,
    products_map: dict[str, dict],
    work_centers_map: dict[str, dict],
) -> tuple[list[dict], list[dict], Decimal, Decimal, Decimal]:
    enriched_comps = []
    mat_total = Decimal("0.00")

    for c in components:
        pid = str(c["product_id"])
        prod = products_map.get(pid)
        if not prod:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Component product not found in this company: {pid}",
            )
        qty = _q2(_d(c.get("qty")))
        scrap_pct = _q2(_d(c.get("scrap_pct")))
        eff_qty = _q2(qty * (Decimal("1") + scrap_pct / Decimal("100")))
        raw_cost = c.get("unit_cost")
        unit_cost = _q2(_d(raw_cost) if raw_cost is not None else _d(prod.get("purchase_price")))
        line_cost = _q2(eff_qty * unit_cost)
        mat_total = _q2(mat_total + line_cost)
        enriched_comps.append(
            {
                "product_id": pid,
                "product_name": prod.get("name") or "Unknown",
                "sku": prod.get("sku") or "",
                "unit": prod.get("unit") or "pcs",
                "qty": float(qty),
                "scrap_pct": float(scrap_pct),
                "effective_qty": float(eff_qty),
                "unit_cost": float(unit_cost),
                "line_cost": float(line_cost),
            }
        )

    enriched_ops = []
    labor_total = Decimal("0.00")
    for idx, op in enumerate(operations):
        wc_id = str(op.get("work_center_id") or "")
        wc = work_centers_map.get(wc_id) if wc_id else None
        dur_mins = _q2(_d(op.get("duration_mins") or 30))
        cost_hr = _q2(_d(wc.get("cost_per_hour") if wc else 0))
        op_cost = _q2((dur_mins / Decimal("60")) * cost_hr)
        labor_total = _q2(labor_total + op_cost)
        enriched_ops.append(
            {
                "seq": int(op.get("seq") or ((idx + 1) * 10)),
                "name": str(op.get("name") or f"Operation {idx + 1}").strip(),
                "work_center_id": wc_id or None,
                "work_center_name": wc.get("name") if wc else "Unassigned",
                "work_center_code": wc.get("code") if wc else "",
                "duration_mins": float(dur_mins),
                "cost_per_hour": float(cost_hr),
                "estimated_cost": float(op_cost),
            }
        )

    enriched_ops.sort(key=lambda x: x["seq"])
    total_cost = _q2(mat_total + labor_total)
    unit_cost_out = _q2(total_cost / quantity) if quantity > 0 else Decimal("0.00")
    return enriched_comps, enriched_ops, mat_total, labor_total, unit_cost_out


def _check_component_availability(components: list[dict], products_map: dict[str, dict]) -> tuple[list[dict], str, int]:
    checked = []
    shortages = 0
    for c in components:
        pid = str(c["product_id"])
        prod = products_map.get(pid, {})
        required = _q2(_d(c.get("required_qty") if c.get("required_qty") is not None else c.get("effective_qty") or c.get("qty")))
        consumed = _q2(_d(c.get("consumed_qty") or 0))
        remaining = _q2(max(Decimal("0.00"), required - consumed))
        avail = _q2(_d(prod.get("stock_qty") or 0))
        is_short = avail < remaining
        if is_short:
            shortages += 1
        checked.append(
            {
                **c,
                "product_name": prod.get("name") or c.get("product_name") or "Unknown",
                "sku": prod.get("sku") or c.get("sku") or "",
                "unit": prod.get("unit") or c.get("unit") or "pcs",
                "available_qty": float(avail),
                "shortage_qty": float(_q2(max(Decimal("0.00"), remaining - avail))),
                "status": "shortage" if is_short else "ready",
            }
        )
    overall = "shortage" if shortages > 0 else "ready"
    return checked, overall, shortages


def _enrich_order(order: dict, products_map: dict[str, dict], work_orders_map: dict[str, dict]) -> dict:
    prod = products_map.get(str(order.get("product_id") or ""), {})
    comps, avail_status, shortage_count = _check_component_availability(
        order.get("components") or [], products_map
    )
    if order.get("state") in ("done", "cancelled"):
        avail_status = "completed" if order["state"] == "done" else "cancelled"
        shortage_count = 0

    linked_wos = [
        wo for wo in work_orders_map.values() if str(wo.get("mo_id")) == str(order.get("id"))
    ]
    linked_wos.sort(key=lambda x: x.get("seq", 10))
    return {
        **order,
        "product_name": prod.get("name") or order.get("product_name") or "Unknown",
        "product_sku": prod.get("sku") or order.get("product_sku") or "",
        "product_unit": prod.get("unit") or order.get("product_unit") or "pcs",
        "components": comps,
        "availability_status": avail_status,
        "shortage_count": shortage_count,
        "work_orders": linked_wos,
    }


def _update_product_stock(admin_client, company_id: str, product_id: str, new_qty: Decimal):
    admin_client.table("products").update({"stock_qty": float(_q2(new_qty))}).eq(
        "id", product_id
    ).eq("company_id", company_id).execute()


# =========================================================
# Work Centers
# =========================================================


@router.get("/work-centers")
def list_work_centers(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events = _fetch_mrp_events(admin_client, current_user.company_id)
    state = _reconstruct_state(events)
    wcs = _ensure_default_work_centers(
        admin_client, current_user.company_id, current_user.id, state["work_centers"]
    )
    items = sorted(wcs.values(), key=lambda x: str(x.get("code") or ""))
    return items


@router.post("/work-centers")
def upsert_work_center(
    payload: MrpWorkCenterRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    state = _reconstruct_state(events)
    wcs = state["work_centers"]

    wc_id = payload.id if payload.id and payload.id in wcs else str(uuid4())
    existing = wcs.get(wc_id, {})
    code_clean = payload.code.strip().upper()
    record = {
        "id": wc_id,
        "code": code_clean,
        "name": payload.name.strip(),
        "capacity_per_hour": float(_q2(payload.capacity_per_hour)),
        "cost_per_hour": float(_q2(payload.cost_per_hour)),
        "efficiency_pct": float(_q2(payload.efficiency_pct)),
        "active": payload.active,
        "notes": (payload.notes or "").strip() or None,
        "created_at": existing.get("created_at") or _now_iso(),
        "updated_at": _now_iso(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_work_center_upsert",
        entity_type="mrp_work_center",
        entity_id=wc_id,
        summary=f"Saved work center {code_clean} ({record['name']})",
        metadata=record,
    )
    return record


# =========================================================
# Bills of Materials (BOM)
# =========================================================


@router.get("/boms")
def list_boms(
    active_only: bool = Query(default=False),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    state = _reconstruct_state(events)
    products_map = _fetch_products_map(admin_client, company_id)

    items = []
    for bom in state["boms"].values():
        if active_only and not bom.get("active", True):
            continue
        prod = products_map.get(str(bom.get("product_id") or ""), {})
        items.append(
            {
                **bom,
                "product_name": prod.get("name") or bom.get("product_name") or "Unknown",
                "product_sku": prod.get("sku") or bom.get("product_sku") or "",
                "product_unit": prod.get("unit") or bom.get("product_unit") or "pcs",
                "product_stock_qty": float(_q2(_d(prod.get("stock_qty")))),
            }
        )
    items.sort(key=lambda x: str(x.get("bom_code") or ""), reverse=True)
    return items


@router.post("/boms", status_code=status.HTTP_201_CREATED)
def create_bom(
    payload: MrpBomCreateRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    state = _reconstruct_state(events)
    wcs = _ensure_default_work_centers(admin_client, company_id, current_user.id, state["work_centers"])
    products_map = _fetch_products_map(admin_client, company_id)

    finished_prod = products_map.get(str(payload.product_id))
    if not finished_prod:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Finished product not found in this company",
        )
    if not payload.components:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="BOM must include at least one component raw material",
        )

    bom_qty = _q2(payload.quantity)
    comps, ops, mat_cost, labor_cost, unit_cost = _compute_bom_costs(
        [c.model_dump() for c in payload.components],
        [o.model_dump() for o in payload.operations],
        bom_qty,
        products_map,
        wcs,
    )

    bom_id = str(uuid4())
    existing_codes = [b.get("bom_code") for b in state["boms"].values()]
    bom_code = (payload.bom_code or "").strip().upper() or _next_seq_number(existing_codes, "BOM-")
    record = {
        "id": bom_id,
        "bom_code": bom_code,
        "product_id": str(payload.product_id),
        "product_name": finished_prod.get("name") or "Unknown",
        "product_sku": finished_prod.get("sku") or "",
        "product_unit": finished_prod.get("unit") or "pcs",
        "quantity": float(bom_qty),
        "bom_type": payload.bom_type,
        "components": comps,
        "operations": ops,
        "estimated_material_cost": float(mat_cost),
        "estimated_labor_cost": float(labor_cost),
        "estimated_total_cost": float(_q2(mat_cost + labor_cost)),
        "unit_cost": float(unit_cost),
        "active": payload.active,
        "notes": (payload.notes or "").strip() or None,
        "created_by": current_user.id,
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_bom_upsert",
        entity_type="mrp_bom",
        entity_id=bom_id,
        summary=f"Created BOM {bom_code} for {record['product_name']}",
        metadata=record,
    )
    return record


@router.patch("/boms/{bom_id}")
def update_bom(
    bom_id: str,
    payload: MrpBomUpdateRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    state = _reconstruct_state(events)
    existing = state["boms"].get(bom_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="BOM not found")

    wcs = _ensure_default_work_centers(admin_client, company_id, current_user.id, state["work_centers"])
    products_map = _fetch_products_map(admin_client, company_id)

    product_id = payload.product_id or existing["product_id"]
    finished_prod = products_map.get(str(product_id))
    if not finished_prod:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Finished product not found in this company",
        )

    bom_qty = _q2(payload.quantity if payload.quantity is not None else _d(existing.get("quantity") or 1))
    raw_comps = (
        [c.model_dump() for c in payload.components]
        if payload.components is not None
        else existing.get("components") or []
    )
    raw_ops = (
        [o.model_dump() for o in payload.operations]
        if payload.operations is not None
        else existing.get("operations") or []
    )
    if not raw_comps:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="BOM must include at least one component",
        )

    comps, ops, mat_cost, labor_cost, unit_cost = _compute_bom_costs(
        raw_comps, raw_ops, bom_qty, products_map, wcs
    )

    updated = {
        **existing,
        "bom_code": (payload.bom_code or existing.get("bom_code") or "").strip().upper(),
        "product_id": str(product_id),
        "product_name": finished_prod.get("name") or existing.get("product_name"),
        "product_sku": finished_prod.get("sku") or "",
        "product_unit": finished_prod.get("unit") or "pcs",
        "quantity": float(bom_qty),
        "bom_type": payload.bom_type or existing.get("bom_type") or "manufacture",
        "components": comps,
        "operations": ops,
        "estimated_material_cost": float(mat_cost),
        "estimated_labor_cost": float(labor_cost),
        "estimated_total_cost": float(_q2(mat_cost + labor_cost)),
        "unit_cost": float(unit_cost),
        "active": payload.active if payload.active is not None else existing.get("active", True),
        "notes": payload.notes.strip() if payload.notes is not None else existing.get("notes"),
        "updated_at": _now_iso(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_bom_upsert",
        entity_type="mrp_bom",
        entity_id=bom_id,
        summary=f"Updated BOM {updated['bom_code']}",
        metadata=updated,
    )
    return updated


# =========================================================
# Manufacturing Orders (MO) & Production Runs
# =========================================================


@router.get("/orders")
def list_orders(
    state_filter: Optional[str] = Query(default=None, alias="state"),
    product_id: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    products_map = _fetch_products_map(admin_client, company_id)

    items = []
    for order in data["orders"].values():
        if state_filter and order.get("state") != state_filter:
            continue
        if product_id and str(order.get("product_id")) != str(product_id):
            continue
        items.append(_enrich_order(order, products_map, data["work_orders"]))
    items.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return items


@router.post("/orders", status_code=status.HTTP_201_CREATED)
def create_order(
    payload: MrpOrderCreateRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    wcs = _ensure_default_work_centers(admin_client, company_id, current_user.id, data["work_centers"])
    products_map = _fetch_products_map(admin_client, company_id)

    bom = data["boms"].get(str(payload.bom_id)) if payload.bom_id else None
    if payload.bom_id and not bom:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected BOM not found")

    target_product_id = payload.product_id or (bom["product_id"] if bom else None)
    if not target_product_id or str(target_product_id) not in products_map:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A valid finished product belonging to this company is required",
        )
    finished_prod = products_map[str(target_product_id)]
    qty_to_produce = _q2(payload.qty_to_produce)

    scaled_comps = []
    scaled_ops = []
    est_mat = Decimal("0.00")
    est_labor = Decimal("0.00")

    if bom and payload.components is None:
        bom_qty = max(Decimal("0.01"), _d(bom.get("quantity") or 1))
        factor = qty_to_produce / bom_qty
        for c in bom.get("components") or []:
            eff = _q2(_d(c.get("effective_qty") or c.get("qty")) * factor)
            u_cost = _q2(_d(c.get("unit_cost")))
            l_cost = _q2(eff * u_cost)
            est_mat = _q2(est_mat + l_cost)
            scaled_comps.append(
                {
                    "product_id": str(c["product_id"]),
                    "product_name": c.get("product_name") or "Unknown",
                    "sku": c.get("sku") or "",
                    "unit": c.get("unit") or "pcs",
                    "required_qty": float(eff),
                    "consumed_qty": 0.0,
                    "unit_cost": float(u_cost),
                    "line_cost": float(l_cost),
                }
            )
    else:
        raw_comps = [c.model_dump() for c in (payload.components or [])]
        if not raw_comps:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Provide a BOM or at least one component material",
            )
        en_c, _, est_mat, _, _ = _compute_bom_costs(raw_comps, [], qty_to_produce, products_map, wcs)
        for c in en_c:
            scaled_comps.append(
                {
                    **c,
                    "required_qty": float(_q2(_d(c["effective_qty"]))),
                    "consumed_qty": 0.0,
                }
            )

    raw_ops_src = (
        [o.model_dump() for o in payload.operations]
        if payload.operations is not None
        else (bom.get("operations") if bom else [])
    )
    factor_ops = (
        qty_to_produce / max(Decimal("0.01"), _d(bom.get("quantity") or 1))
        if (bom and payload.operations is None)
        else Decimal("1")
    )
    for idx, op in enumerate(raw_ops_src or []):
        wc_id = str(op.get("work_center_id") or "")
        wc = wcs.get(wc_id) if wc_id else None
        base_mins = _d(op.get("duration_mins") or 30)
        est_mins = _q2(base_mins * factor_ops)
        c_hr = _q2(_d(wc.get("cost_per_hour") if wc else 0))
        op_cost = _q2((est_mins / Decimal("60")) * c_hr)
        est_labor = _q2(est_labor + op_cost)
        scaled_ops.append(
            {
                "seq": int(op.get("seq") or ((idx + 1) * 10)),
                "name": str(op.get("name") or f"Operation {idx + 1}"),
                "work_center_id": wc_id or None,
                "work_center_name": wc.get("name") if wc else "Unassigned",
                "work_center_code": wc.get("code") if wc else "",
                "estimated_duration_mins": float(est_mins),
                "estimated_cost": float(op_cost),
            }
        )

    today_str = date.today().strftime("%Y%m%d")
    existing_mos = [o.get("mo_number") for o in data["orders"].values()]
    mo_number = _next_seq_number(existing_mos, f"MO-{today_str}-")
    mo_id = str(uuid4())
    est_total = _q2(est_mat + est_labor)

    order_rec = {
        "id": mo_id,
        "mo_number": mo_number,
        "bom_id": bom["id"] if bom else None,
        "bom_code": bom["bom_code"] if bom else None,
        "product_id": str(target_product_id),
        "product_name": finished_prod.get("name") or "Unknown",
        "product_sku": finished_prod.get("sku") or "",
        "product_unit": finished_prod.get("unit") or "pcs",
        "qty_to_produce": float(qty_to_produce),
        "qty_produced": 0.0,
        "state": "draft",
        "scheduled_date": payload.scheduled_date or date.today().isoformat(),
        "responsible": (payload.responsible or current_user.full_name or current_user.email or "").strip(),
        "source_reference": (payload.source_reference or "").strip() or None,
        "components": scaled_comps,
        "estimated_material_cost": float(est_mat),
        "estimated_labor_cost": float(est_labor),
        "estimated_cost": float(est_total),
        "actual_cost": 0.0,
        "variance_vs_estimated": 0.0,
        "notes": (payload.notes or "").strip() or None,
        "created_by": current_user.id,
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "completed_at": None,
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_order_upsert",
        entity_type="mrp_order",
        entity_id=mo_id,
        summary=f"Created MO {mo_number} for {qty_to_produce} {order_rec['product_unit']} of {order_rec['product_name']}",
        metadata=order_rec,
    )

    # Generate linked Work Orders from routing operations
    new_wos = {}
    for op in scaled_ops:
        wo_id = str(uuid4())
        wo_rec = {
            "id": wo_id,
            "mo_id": mo_id,
            "mo_number": mo_number,
            "product_name": order_rec["product_name"],
            "seq": op["seq"],
            "name": op["name"],
            "work_center_id": op["work_center_id"],
            "work_center_name": op["work_center_name"],
            "work_center_code": op["work_center_code"],
            "state": "pending",
            "estimated_duration_mins": op["estimated_duration_mins"],
            "actual_duration_mins": 0.0,
            "estimated_cost": op["estimated_cost"],
            "operator_name": None,
            "started_at": None,
            "paused_at": None,
            "completed_at": None,
            "notes": None,
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
        }
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="mrp_work_order_upsert",
            entity_type="mrp_work_order",
            entity_id=wo_id,
            summary=f"Generated WO '{wo_rec['name']}' for {mo_number}",
            metadata=wo_rec,
        )
        new_wos[wo_id] = wo_rec

    return _enrich_order(order_rec, products_map, new_wos)


@router.patch("/orders/{mo_id}/state")
def update_order_state(
    mo_id: str,
    payload: MrpOrderStateRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    existing = data["orders"].get(mo_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Manufacturing order not found")

    if existing.get("state") in ("done", "cancelled") and payload.state != existing.get("state"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot transition order from '{existing['state']}' to '{payload.state}'",
        )
    if payload.state == "done":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use POST /mrp/orders/{mo_id}/produce to complete production and update stock",
        )

    products_map = _fetch_products_map(admin_client, company_id)
    updated = {
        **existing,
        "state": payload.state,
        "updated_at": _now_iso(),
    }
    if payload.note:
        prev_notes = existing.get("notes") or ""
        updated["notes"] = f"{prev_notes}\n[{payload.state.upper()}] {payload.note.strip()}".strip()

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_order_upsert",
        entity_type="mrp_order",
        entity_id=mo_id,
        summary=f"MO {existing['mo_number']} moved to {payload.state}",
        metadata=updated,
    )
    return _enrich_order(updated, products_map, data["work_orders"])


@router.post("/orders/{mo_id}/produce")
def produce_order(
    mo_id: str,
    payload: MrpOrderProduceRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    existing = data["orders"].get(mo_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Manufacturing order not found")

    if existing.get("state") in ("done", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot produce against a '{existing['state']}' manufacturing order",
        )

    qty_target = _q2(_d(existing.get("qty_to_produce")))
    qty_done_so_far = _q2(_d(existing.get("qty_produced")))
    qty_remaining = _q2(qty_target - qty_done_so_far)
    if qty_remaining <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Order has already been fully produced",
        )

    run_qty = _q2(payload.qty_to_produce if payload.qty_to_produce is not None else qty_remaining)
    if run_qty > qty_remaining:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot produce {run_qty}: only {qty_remaining} remaining on {existing['mo_number']}",
        )

    ratio = run_qty / qty_target
    products_map = _fetch_products_map(admin_client, company_id)

    # Validate raw material stock strictly before deducting anything
    deductions = []
    batch_mat_cost = Decimal("0.00")
    updated_comps = []
    for c in existing.get("components") or []:
        pid = str(c["product_id"])
        prod = products_map.get(pid)
        if not prod:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Component product {pid} no longer exists",
            )
        req_total = _q2(_d(c.get("required_qty") or c.get("qty")))
        already_used = _q2(_d(c.get("consumed_qty") or 0))
        to_consume = _q2(req_total * ratio)
        # On final run, consume exact remaining so rounding never drifts
        if _q2(qty_done_so_far + run_qty) >= qty_target:
            to_consume = _q2(max(Decimal("0.00"), req_total - already_used))

        avail = _q2(_d(prod.get("stock_qty") or 0))
        if avail < to_consume:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient raw material '{prod.get('name')}': "
                    f"available {avail}, required {to_consume}"
                ),
            )
        u_cost = _q2(_d(c.get("unit_cost") or prod.get("purchase_price") or 0))
        batch_mat_cost = _q2(batch_mat_cost + _q2(to_consume * u_cost))
        deductions.append((pid, prod, to_consume, avail))
        updated_comps.append(
            {
                **c,
                "consumed_qty": float(_q2(already_used + to_consume)),
            }
        )

    finished_pid = str(existing["product_id"])
    finished_prod = products_map.get(finished_pid)
    if not finished_prod:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Finished product missing")

    # Apply component consumption
    for pid, prod, to_consume, avail in deductions:
        if to_consume <= 0:
            continue
        new_bal = _q2(avail - to_consume)
        _update_product_stock(admin_client, company_id, pid, new_bal)
        log_stock_movement(
            admin_client,
            company_id=company_id,
            product_id=pid,
            movement_type="adjustment_out",
            qty_change=-to_consume,
            balance_after=new_bal,
            reference_type="mrp_order",
            reference_id=_valid_uuid_or_none(mo_id),
            reason=f"Consumed by {existing['mo_number']} ({run_qty} produced)"
            + (f" [{payload.lot_note}]" if payload.lot_note else ""),
            created_by=current_user.id,
        )

    # Add finished goods stock
    fin_avail = _q2(_d(finished_prod.get("stock_qty") or 0))
    fin_new_bal = _q2(fin_avail + run_qty)
    _update_product_stock(admin_client, company_id, finished_pid, fin_new_bal)
    log_stock_movement(
        admin_client,
        company_id=company_id,
        product_id=finished_pid,
        movement_type="adjustment_in",
        qty_change=run_qty,
        balance_after=fin_new_bal,
        reference_type="mrp_order",
        reference_id=_valid_uuid_or_none(mo_id),
        reason=f"Produced by {existing['mo_number']}"
        + (f" [{payload.lot_note}]" if payload.lot_note else ""),
        created_by=current_user.id,
    )

    batch_labor_cost = _q2(
        payload.actual_labor_cost
        if payload.actual_labor_cost is not None
        else _d(existing.get("estimated_labor_cost")) * ratio
    )
    batch_total_cost = _q2(batch_mat_cost + batch_labor_cost)
    new_qty_produced = _q2(qty_done_so_far + run_qty)
    new_actual_cost = _q2(_d(existing.get("actual_cost")) + batch_total_cost)
    est_cost = _q2(_d(existing.get("estimated_cost")))
    is_done = new_qty_produced >= qty_target
    variance = _q2(new_actual_cost - (est_cost * (new_qty_produced / qty_target)))

    updated = {
        **existing,
        "components": updated_comps,
        "qty_produced": float(new_qty_produced),
        "actual_cost": float(new_actual_cost),
        "variance_vs_estimated": float(variance),
        "state": "done" if is_done else "in_progress",
        "updated_at": _now_iso(),
        "completed_at": _now_iso() if is_done else None,
    }
    if payload.note:
        prev_notes = existing.get("notes") or ""
        updated["notes"] = f"{prev_notes}\n[PRODUCED {run_qty}] {payload.note.strip()}".strip()

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_order_produce",
        entity_type="mrp_order",
        entity_id=mo_id,
        summary=f"Produced {run_qty} on {existing['mo_number']} (actual cost {batch_total_cost})",
        metadata={
            "mo_id": mo_id,
            "mo_number": existing["mo_number"],
            "qty_produced": float(run_qty),
            "material_cost": float(batch_mat_cost),
            "labor_cost": float(batch_labor_cost),
            "total_cost": float(batch_total_cost),
            "lot_note": payload.lot_note,
            "produced_at": _now_iso(),
        },
    )
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_order_upsert",
        entity_type="mrp_order",
        entity_id=mo_id,
        summary=f"MO {existing['mo_number']} updated ({new_qty_produced}/{qty_target} produced)",
        metadata=updated,
    )

    refreshed_products = _fetch_products_map(admin_client, company_id)
    return _enrich_order(updated, refreshed_products, data["work_orders"])


# =========================================================
# Work Orders (Shop Floor)
# =========================================================


@router.get("/work-orders")
def list_work_orders(
    mo_id: Optional[str] = Query(default=None),
    state_filter: Optional[str] = Query(default=None, alias="state"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events = _fetch_mrp_events(admin_client, current_user.company_id)
    data = _reconstruct_state(events)

    items = []
    for wo in data["work_orders"].values():
        if mo_id and str(wo.get("mo_id")) != str(mo_id):
            continue
        if state_filter and wo.get("state") != state_filter:
            continue
        items.append(wo)
    items.sort(key=lambda x: (str(x.get("mo_number") or ""), int(x.get("seq") or 10)))
    return items


@router.patch("/work-orders/{wo_id}/action")
def action_work_order(
    wo_id: str,
    payload: MrpWorkOrderActionRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    existing = data["work_orders"].get(wo_id)
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Work order not found")

    now = _now_iso()
    elapsed_add = Decimal("0.00")
    if existing.get("started_at") and existing.get("state") == "in_progress" and payload.action in ("pause", "done"):
        try:
            started_dt = datetime.fromisoformat(existing["started_at"].replace("Z", "+00:00"))
            delta_mins = (datetime.now(timezone.utc) - started_dt).total_seconds() / 60.0
            elapsed_add = _q2(Decimal(str(max(0.0, delta_mins))))
        except Exception:
            elapsed_add = Decimal("0.00")

    prev_dur = _q2(_d(existing.get("actual_duration_mins")))
    new_dur = (
        _q2(payload.actual_duration_mins)
        if payload.actual_duration_mins is not None
        else _q2(prev_dur + elapsed_add)
    )

    state_map = {"start": "in_progress", "pause": "paused", "done": "done"}
    updated = {
        **existing,
        "state": state_map[payload.action],
        "actual_duration_mins": float(new_dur),
        "operator_name": (
            payload.operator_name.strip()
            if payload.operator_name
            else existing.get("operator_name") or current_user.full_name or current_user.email
        ),
        "started_at": now if payload.action == "start" else existing.get("started_at"),
        "paused_at": now if payload.action == "pause" else existing.get("paused_at"),
        "completed_at": now if payload.action == "done" else existing.get("completed_at"),
        "notes": payload.notes.strip() if payload.notes else existing.get("notes"),
        "updated_at": now,
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_work_order_upsert",
        entity_type="mrp_work_order",
        entity_id=wo_id,
        summary=f"WO '{updated['name']}' on {updated['mo_number']} -> {updated['state']}",
        metadata=updated,
    )
    return updated


# =========================================================
# Unbuild Orders (Disassembly)
# =========================================================


@router.get("/unbuild")
def list_unbuild_orders(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events = _fetch_mrp_events(admin_client, current_user.company_id)
    data = _reconstruct_state(events)
    items = sorted(data["unbuilds"], key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return items


@router.post("/unbuild", status_code=status.HTTP_201_CREATED)
def create_unbuild_order(
    payload: MrpUnbuildCreateRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    products_map = _fetch_products_map(admin_client, company_id)

    mo = data["orders"].get(str(payload.mo_id)) if payload.mo_id else None
    bom = (
        data["boms"].get(str(payload.bom_id))
        if payload.bom_id
        else (data["boms"].get(str(mo.get("bom_id"))) if mo and mo.get("bom_id") else None)
    )
    if not mo and not bom:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide a completed MO or a BOM to unbuild",
        )

    target_pid = str(payload.product_id or (mo["product_id"] if mo else bom["product_id"]))
    fin_prod = products_map.get(target_pid)
    if not fin_prod:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Finished product not found")

    ub_qty = _q2(payload.qty)
    fin_avail = _q2(_d(fin_prod.get("stock_qty") or 0))
    if fin_avail < ub_qty:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Insufficient finished stock for '{fin_prod.get('name')}': available {fin_avail}, cannot unbuild {ub_qty}",
        )

    # Calculate component quantities to restore
    restore_list = []
    if mo:
        denom = max(Decimal("0.01"), _d(mo.get("qty_produced") or mo.get("qty_to_produce") or 1))
        factor = ub_qty / denom
        src_comps = mo.get("components") or []
        for c in src_comps:
            qty_restore = _q2(_d(c.get("consumed_qty") or c.get("required_qty") or c.get("qty")) * factor)
            restore_list.append((str(c["product_id"]), c.get("product_name") or "Unknown", qty_restore))
    else:
        denom = max(Decimal("0.01"), _d(bom.get("quantity") or 1))
        factor = ub_qty / denom
        for c in bom.get("components") or []:
            qty_restore = _q2(_d(c.get("effective_qty") or c.get("qty")) * factor)
            restore_list.append((str(c["product_id"]), c.get("product_name") or "Unknown", qty_restore))

    today_str = date.today().strftime("%Y%m%d")
    ub_number = _next_seq_number([u.get("ub_number") for u in data["unbuilds"]], f"UB-{today_str}-")
    ub_id = str(uuid4())

    # Deduct finished goods
    new_fin_bal = _q2(fin_avail - ub_qty)
    _update_product_stock(admin_client, company_id, target_pid, new_fin_bal)
    log_stock_movement(
        admin_client,
        company_id=company_id,
        product_id=target_pid,
        movement_type="adjustment_out",
        qty_change=-ub_qty,
        balance_after=new_fin_bal,
        reference_type="mrp_unbuild",
        reference_id=_valid_uuid_or_none(ub_id),
        reason=f"Unbuild {ub_number}" + (f" ({mo['mo_number']})" if mo else ""),
        created_by=current_user.id,
    )

    # Restore components
    restored_summary = []
    for cid, cname, qty_restore in restore_list:
        if qty_restore <= 0 or cid not in products_map:
            continue
        cprod = products_map[cid]
        c_avail = _q2(_d(cprod.get("stock_qty") or 0))
        c_new = _q2(c_avail + qty_restore)
        _update_product_stock(admin_client, company_id, cid, c_new)
        log_stock_movement(
            admin_client,
            company_id=company_id,
            product_id=cid,
            movement_type="adjustment_in",
            qty_change=qty_restore,
            balance_after=c_new,
            reference_type="mrp_unbuild",
            reference_id=_valid_uuid_or_none(ub_id),
            reason=f"Restored by unbuild {ub_number}",
            created_by=current_user.id,
        )
        restored_summary.append({"product_id": cid, "product_name": cname, "qty_restored": float(qty_restore)})

    record = {
        "id": ub_id,
        "ub_number": ub_number,
        "mo_id": mo["id"] if mo else None,
        "mo_number": mo["mo_number"] if mo else None,
        "bom_id": bom["id"] if bom else None,
        "product_id": target_pid,
        "product_name": fin_prod.get("name") or "Unknown",
        "qty": float(ub_qty),
        "components_restored": restored_summary,
        "reason": (payload.reason or "").strip() or None,
        "created_by": current_user.id,
        "created_at": _now_iso(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="mrp_unbuild_created",
        entity_type="mrp_unbuild",
        entity_id=ub_id,
        summary=f"Unbuilt {ub_qty} of {record['product_name']} ({ub_number})",
        metadata=record,
    )
    return record


# =========================================================
# Chatter & Analytics
# =========================================================


@router.get("/chatter/{entity_id}")
def get_mrp_chatter(
    entity_id: str,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events = _fetch_mrp_events(admin_client, current_user.company_id)
    out = []
    for ev in events:
        if ev["action"] == "mrp_chatter":
            m = ev.get("metadata") or {}
            if str(m.get("target_entity_id")) == str(entity_id):
                out.append(m)
    out.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return out


@router.post("/chatter/{entity_id}", status_code=status.HTTP_201_CREATED)
def post_mrp_chatter(
    entity_id: str,
    payload: MrpChatterPostRequest,
    current_user: UserProfile = Depends(_require_mrp_write),
):
    admin_client = _get_client_or_503()
    entry = {
        "id": str(uuid4()),
        "target_entity_id": str(entity_id),
        "entry_type": payload.entry_type,
        "message": payload.message.strip(),
        "attachment": payload.attachment.model_dump() if payload.attachment else None,
        "author_name": current_user.full_name or current_user.email or "User",
        "author_id": current_user.id,
        "created_at": _now_iso(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="mrp_chatter",
        entity_type="mrp_chatter",
        entity_id=_valid_uuid_or_none(entity_id),
        summary=f"MRP note on {entity_id[:8]}",
        metadata=entry,
    )
    return entry


@router.get("/analytics")
def get_mrp_analytics(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_mrp_events(admin_client, company_id)
    data = _reconstruct_state(events)
    wcs = _ensure_default_work_centers(admin_client, company_id, current_user.id, data["work_centers"])
    products_map = _fetch_products_map(admin_client, company_id)

    active_boms = sum(1 for b in data["boms"].values() if b.get("active", True))
    open_mos = 0
    in_progress_mos = 0
    completed_mos = 0
    total_units_produced = Decimal("0.00")
    total_production_cost = Decimal("0.00")
    component_shortages_count = 0
    variance_pcts = []
    prod_tally: dict[str, dict] = {}

    for order in data["orders"].values():
        st = order.get("state")
        if st in ("draft", "confirmed", "in_progress"):
            open_mos += 1
        if st == "in_progress":
            in_progress_mos += 1
        if st == "done":
            completed_mos += 1

        q_prod = _q2(_d(order.get("qty_produced")))
        a_cost = _q2(_d(order.get("actual_cost")))
        e_cost = _q2(_d(order.get("estimated_cost")))
        total_units_produced = _q2(total_units_produced + q_prod)
        total_production_cost = _q2(total_production_cost + a_cost)

        if st == "done" and e_cost > 0:
            variance_pcts.append(float(_q2(((a_cost - e_cost) / e_cost) * Decimal("100"))))

        if st in ("draft", "confirmed", "in_progress"):
            _, _, s_cnt = _check_component_availability(order.get("components") or [], products_map)
            component_shortages_count += s_cnt

        if q_prod > 0:
            pid = str(order.get("product_id"))
            pname = products_map.get(pid, {}).get("name") or order.get("product_name") or "Unknown"
            entry = prod_tally.setdefault(pid, {"product_id": pid, "product_name": pname, "units": 0.0, "cost": 0.0, "orders": 0})
            entry["units"] = float(_q2(_d(entry["units"]) + q_prod))
            entry["cost"] = float(_q2(_d(entry["cost"]) + a_cost))
            entry["orders"] += 1

    avg_variance = round(sum(variance_pcts) / len(variance_pcts), 2) if variance_pcts else 0.0

    # Work-center utilization summary
    wc_load: dict[str, dict] = {}
    for wc_id, wc in wcs.items():
        wc_load[wc_id] = {
            "id": wc_id,
            "code": wc["code"],
            "name": wc["name"],
            "active": wc.get("active", True),
            "pending_ops": 0,
            "in_progress_ops": 0,
            "completed_ops": 0,
            "estimated_mins": 0.0,
            "actual_mins": 0.0,
        }
    for wo in data["work_orders"].values():
        wid = str(wo.get("work_center_id") or "")
        if wid in wc_load:
            st = wo.get("state")
            if st in ("pending", "paused"):
                wc_load[wid]["pending_ops"] += 1
            elif st == "in_progress":
                wc_load[wid]["in_progress_ops"] += 1
            elif st == "done":
                wc_load[wid]["completed_ops"] += 1
            wc_load[wid]["estimated_mins"] = float(_q2(_d(wc_load[wid]["estimated_mins"]) + _d(wo.get("estimated_duration_mins"))))
            wc_load[wid]["actual_mins"] = float(_q2(_d(wc_load[wid]["actual_mins"]) + _d(wo.get("actual_duration_mins"))))

    top_products = sorted(prod_tally.values(), key=lambda x: x["units"], reverse=True)[:6]

    return {
        "active_boms": active_boms,
        "total_boms": len(data["boms"]),
        "open_mos": open_mos,
        "in_progress_mos": in_progress_mos,
        "completed_mos": completed_mos,
        "total_units_produced": float(total_units_produced),
        "total_production_cost": float(total_production_cost),
        "avg_cost_variance_pct": avg_variance,
        "component_shortages_count": component_shortages_count,
        "total_unbuilds": len(data["unbuilds"]),
        "work_center_load": list(wc_load.values()),
        "top_produced_products": top_products,
    }
