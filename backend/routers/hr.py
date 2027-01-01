import calendar
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
import secrets
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_roles
from routers.accounting import _create_je_internal, _fetch_acc_events
from schemas import (
    AttendanceCheckInRequest,
    AttendanceCheckOutRequest,
    AttendanceManualRequest,
    DepartmentResponse,
    DepartmentUpsertRequest,
    EmployeeCreate,
    EmployeeResponse,
    EmployeeUpdate,
    HrChatterPostRequest,
    HrExpenseActionRequest,
    HrExpenseClaimCreate,
    LeaveActionRequest,
    LeaveRequestCreate,
    LeaveTypeUpsertRequest,
    PayrollRunCreateRequest,
    PayrollRunStateRequest,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/hr", tags=["hr"])

HR_ACTIONS = [
    "hr_dept_upsert",
    "hr_emp_create",
    "hr_emp_update",
    "hr_att_checkin",
    "hr_att_checkout",
    "hr_att_manual",
    "hr_leave_type_upsert",
    "hr_leave_create",
    "hr_leave_action",
    "hr_payroll_run_create",
    "hr_payroll_run_state",
    "hr_expense_create",
    "hr_expense_action",
    "hr_chatter",
]

HR_ROLES = ("hr", "manager", "accountant", "staff")

DEFAULT_DEPARTMENTS = [
    {"id": "dept_general", "name": "General", "code": "GEN", "manager_id": None, "monthly_budget": 0.0, "active": True},
    {"id": "dept_sales", "name": "Sales", "code": "SLS", "manager_id": None, "monthly_budget": 0.0, "active": True},
    {"id": "dept_ops", "name": "Operations", "code": "OPS", "manager_id": None, "monthly_budget": 0.0, "active": True},
    {"id": "dept_fin", "name": "Finance", "code": "FIN", "manager_id": None, "monthly_budget": 0.0, "active": True},
]

DEFAULT_LEAVE_TYPES = [
    {"id": "lt_casual", "name": "Casual Leave", "code": "CL", "annual_quota": 12.0, "is_paid": True, "active": True},
    {"id": "lt_sick", "name": "Sick Leave", "code": "SL", "annual_quota": 10.0, "is_paid": True, "active": True},
    {"id": "lt_earned", "name": "Earned Leave", "code": "EL", "annual_quota": 15.0, "is_paid": True, "active": True},
    {"id": "lt_lwp", "name": "Unpaid Leave (LWP)", "code": "LWP", "annual_quota": 365.0, "is_paid": False, "active": True},
]


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(val) -> Decimal:
    try:
        return Decimal(str(val or 0))
    except Exception:
        return Decimal("0.00")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_date(val: Optional[str]) -> Optional[date]:
    if not val:
        return None
    try:
        return date.fromisoformat(str(val)[:10])
    except ValueError:
        return None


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
            detail=f"Failed to persist HR event ({action}): {exc}",
        ) from exc


def _fetch_hr_events(admin_client, company_id: str, limit: int = 4000) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, user_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", HR_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _load_departments(events_desc: list[dict]) -> dict[str, dict]:
    depts = {d["id"]: dict(d) for d in DEFAULT_DEPARTMENTS}
    for ev in reversed(events_desc):
        if ev["action"] == "hr_dept_upsert":
            m = ev.get("metadata") or {}
            did = str(m.get("id") or "")
            if did:
                depts[did] = {**m, "id": did}
    return depts


def _reconstruct_employees(events_desc: list[dict]) -> dict[str, dict]:
    emps: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        eid = str(ev.get("entity_id") or m.get("id") or "")
        if not eid:
            continue
        if act == "hr_emp_create":
            emps[eid] = {**m, "id": eid, "created_at": str(ev.get("created_at") or "")}
        elif act == "hr_emp_update" and eid in emps:
            updates = {k: v for k, v in m.items() if k != "id"}
            emps[eid] = {**emps[eid], **updates}
    return emps


def _load_leave_types(events_desc: list[dict]) -> dict[str, dict]:
    types = {t["id"]: dict(t) for t in DEFAULT_LEAVE_TYPES}
    for ev in reversed(events_desc):
        if ev["action"] == "hr_leave_type_upsert":
            m = ev.get("metadata") or {}
            tid = str(m.get("id") or "")
            if tid:
                types[tid] = {**m, "id": tid}
    return types


def _reconstruct_leaves(events_desc: list[dict]) -> dict[str, dict]:
    leaves: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        lid = str(ev.get("entity_id") or m.get("id") or "")
        if not lid:
            continue
        if act == "hr_leave_create":
            leaves[lid] = {
                **m,
                "id": lid,
                "status": "pending",
                "comment": None,
                "actioned_by": None,
                "created_at": str(ev.get("created_at") or ""),
            }
        elif act == "hr_leave_action" and lid in leaves:
            leaves[lid]["status"] = m.get("action") or leaves[lid]["status"]
            leaves[lid]["comment"] = m.get("comment")
            leaves[lid]["actioned_by"] = m.get("actioned_by")
    return leaves


def _reconstruct_attendance(events_desc: list[dict]) -> dict[tuple[str, str], dict]:
    """Keyed by (employee_id, work_date)."""
    att: dict[tuple[str, str], dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        eid = str(ev.get("entity_id") or m.get("employee_id") or "")
        wd = str(m.get("work_date") or "")[:10]
        if not eid or not wd:
            continue
        key = (eid, wd)
        if act == "hr_att_checkin":
            att[key] = {
                "employee_id": eid,
                "work_date": wd,
                "check_in": m.get("check_in"),
                "check_out": None,
                "worked_hours": 0.0,
                "overtime_hours": 0.0,
                "status": "present",
                "note": m.get("note"),
            }
        elif act == "hr_att_checkout":
            prev = att.get(key, {"employee_id": eid, "work_date": wd, "check_in": None})
            att[key] = {
                **prev,
                "check_out": m.get("check_out"),
                "worked_hours": float(_d(m.get("worked_hours"))),
                "overtime_hours": float(_d(m.get("overtime_hours"))),
                "status": m.get("status") or "present",
                "note": m.get("note") or prev.get("note"),
            }
        elif act == "hr_att_manual":
            att[key] = {
                "employee_id": eid,
                "work_date": wd,
                "check_in": m.get("check_in"),
                "check_out": m.get("check_out"),
                "worked_hours": float(_d(m.get("worked_hours"))),
                "overtime_hours": float(_d(m.get("overtime_hours"))),
                "status": m.get("status") or "present",
                "note": m.get("note"),
            }
    return att


def _reconstruct_expenses(events_desc: list[dict]) -> dict[str, dict]:
    claims: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        cid = str(ev.get("entity_id") or m.get("id") or "")
        if not cid:
            continue
        if act == "hr_expense_create":
            claims[cid] = {
                **m,
                "id": cid,
                "status": "pending",
                "reimburse_via": None,
                "comment": None,
                "created_at": str(ev.get("created_at") or ""),
            }
        elif act == "hr_expense_action" and cid in claims:
            claims[cid]["status"] = m.get("action") or claims[cid]["status"]
            if m.get("reimburse_via"):
                claims[cid]["reimburse_via"] = m["reimburse_via"]
            if m.get("comment") is not None:
                claims[cid]["comment"] = m["comment"]
    return claims


def _reconstruct_payroll_runs(events_desc: list[dict]) -> dict[str, dict]:
    runs: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        rid = str(ev.get("entity_id") or m.get("id") or "")
        if not rid:
            continue
        if act == "hr_payroll_run_create":
            runs[rid] = {
                **m,
                "id": rid,
                "status": "draft",
                "je_number": None,
                "created_at": str(ev.get("created_at") or ""),
            }
        elif act == "hr_payroll_run_state" and rid in runs:
            runs[rid]["status"] = m.get("status") or runs[rid]["status"]
            if m.get("je_number"):
                runs[rid]["je_number"] = m["je_number"]
    return runs


def _salary_dict(sal) -> dict:
    raw = sal.model_dump() if hasattr(sal, "model_dump") else (sal or {})
    return {k: float(_q2(_d(v))) for k, v in raw.items()}


# =========================================================
# Departments & Employees
# =========================================================


@router.get("/departments", response_model=list[DepartmentResponse])
def list_departments(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    depts = _load_departments(events_desc)
    emps = _reconstruct_employees(events_desc)
    counts: dict[str, int] = {}
    for e in emps.values():
        if e.get("status") != "terminated":
            did = e.get("department_id") or "dept_general"
            counts[did] = counts.get(did, 0) + 1
    return [DepartmentResponse(**d, headcount=counts.get(did, 0)) for did, d in depts.items()]


@router.post("/departments", response_model=DepartmentResponse)
def upsert_department(
    payload: DepartmentUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    did = payload.id or f"dept_{secrets.token_hex(4)}"
    meta = {
        "id": did,
        "name": payload.name.strip(),
        "code": payload.code.upper(),
        "manager_id": payload.manager_id,
        "monthly_budget": float(_q2(payload.monthly_budget)),
        "active": payload.active,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_dept_upsert",
        entity_type="hr_department",
        entity_id=None,
        summary=f"Saved department {meta['code']} — {meta['name']}",
        metadata=meta,
    )
    return DepartmentResponse(**meta, headcount=0)


@router.get("/employees", response_model=list[EmployeeResponse])
def list_employees(
    department_id: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    depts = _load_departments(events_desc)
    emps = list(_reconstruct_employees(events_desc).values())
    out = []
    for e in emps:
        if department_id and e.get("department_id") != department_id:
            continue
        if status_filter and e.get("status") != status_filter:
            continue
        out.append(
            EmployeeResponse(
                **e,
                department_name=depts.get(e.get("department_id") or "dept_general", {}).get("name") or "General",
            )
        )
    out.sort(key=lambda x: x.emp_code)
    return out


@router.post("/employees", response_model=EmployeeResponse, status_code=status.HTTP_201_CREATED)
def create_employee(
    payload: EmployeeCreate,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_hr_events(admin_client, company_id)
    depts = _load_departments(events_desc)
    emps = _reconstruct_employees(events_desc)
    eid = str(uuid4())
    emp_code = (payload.emp_code or "").strip().upper() or f"EMP-{len(emps) + 1:04d}"
    meta = {
        "id": eid,
        "emp_code": emp_code,
        "full_name": payload.full_name.strip(),
        "email": payload.email,
        "phone": payload.phone,
        "department_id": payload.department_id,
        "job_title": payload.job_title,
        "manager_id": payload.manager_id,
        "employment_type": payload.employment_type,
        "joining_date": payload.joining_date or date.today().isoformat(),
        "status": payload.status,
        "work_shift_hours": float(_q2(payload.work_shift_hours)),
        "bank_name": payload.bank_name,
        "account_number_last4": payload.account_number_last4,
        "ifsc_or_swift": payload.ifsc_or_swift,
        "tax_id_pan": payload.tax_id_pan,
        "uan_pf": payload.uan_pf,
        "esi_number": payload.esi_number,
        "emergency_contact": payload.emergency_contact,
        "salary_structure": _salary_dict(payload.salary_structure),
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="hr_emp_create",
        entity_type="hr_employee",
        entity_id=eid,
        summary=f"Added employee {emp_code} — {meta['full_name']}",
        metadata=meta,
    )
    return EmployeeResponse(
        **meta,
        department_name=depts.get(payload.department_id, {}).get("name") or "General",
        created_at=str(ev.get("created_at") or _now_iso()),
    )


@router.patch("/employees/{employee_id}", response_model=EmployeeResponse)
def update_employee(
    employee_id: UUID,
    payload: EmployeeUpdate,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_hr_events(admin_client, company_id)
    depts = _load_departments(events_desc)
    emps = _reconstruct_employees(events_desc)
    eid = str(employee_id)
    if eid not in emps:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee not found")
    updates = payload.model_dump(exclude_unset=True)
    if "work_shift_hours" in updates and updates["work_shift_hours"] is not None:
        updates["work_shift_hours"] = float(_q2(updates["work_shift_hours"]))
    if "salary_structure" in updates and updates["salary_structure"] is not None:
        updates["salary_structure"] = _salary_dict(updates["salary_structure"])
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="hr_emp_update",
        entity_type="hr_employee",
        entity_id=eid,
        summary=f"Updated employee {emps[eid]['emp_code']}",
        metadata={"id": eid, **updates},
    )
    merged = {**emps[eid], **updates}
    return EmployeeResponse(
        **merged,
        department_name=depts.get(merged.get("department_id") or "dept_general", {}).get("name") or "General",
    )


# =========================================================
# Attendance & Shifts
# =========================================================


@router.get("/attendance")
def list_attendance(
    month: Optional[str] = Query(default=None),
    employee_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    emps = _reconstruct_employees(events_desc)
    att = _reconstruct_attendance(events_desc)
    ym = month or date.today().strftime("%Y-%m")

    records = []
    present = absent = half = late = 0
    total_hrs = ot_hrs = Decimal("0.00")

    for (eid, wd), rec in att.items():
        if not wd.startswith(ym):
            continue
        if employee_id and eid != str(employee_id):
            continue
        emp = emps.get(eid, {})
        st = rec.get("status") or "present"
        if st == "present":
            present += 1
        elif st == "absent":
            absent += 1
        elif st == "half_day":
            half += 1
        elif st == "late":
            late += 1
        total_hrs += _d(rec.get("worked_hours"))
        ot_hrs += _d(rec.get("overtime_hours"))
        records.append({**rec, "employee_name": emp.get("full_name") or "Employee", "emp_code": emp.get("emp_code")})

    records.sort(key=lambda r: (r["work_date"], r["employee_name"]), reverse=True)
    return {
        "month": ym,
        "summary": {
            "present_days": present,
            "absent_days": absent,
            "half_days": half,
            "late_days": late,
            "total_hours": float(_q2(total_hrs)),
            "overtime_hours": float(_q2(ot_hrs)),
        },
        "records": records,
    }


@router.post("/attendance/check-in")
def attendance_check_in(
    payload: AttendanceCheckInRequest,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    eid = str(payload.employee_id)
    wd = payload.work_date or date.today().isoformat()
    ts = _now_iso()
    meta = {"employee_id": eid, "work_date": wd, "check_in": ts, "shift_start": payload.shift_start, "note": payload.note}
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_att_checkin",
        entity_type="hr_attendance",
        entity_id=eid,
        summary=f"Check-in on {wd}",
        metadata=meta,
    )
    return {**meta, "status": "present"}


@router.post("/attendance/check-out")
def attendance_check_out(
    payload: AttendanceCheckOutRequest,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    eid = str(payload.employee_id)
    wd = payload.work_date or date.today().isoformat()
    events_desc = _fetch_hr_events(admin_client, company_id)
    emps = _reconstruct_employees(events_desc)
    att = _reconstruct_attendance(events_desc)
    prev = att.get((eid, wd))
    now_dt = datetime.now(timezone.utc)
    shift = _d((emps.get(eid) or {}).get("work_shift_hours") or 8)

    worked = Decimal("8.00")
    if prev and prev.get("check_in"):
        try:
            ci = datetime.fromisoformat(str(prev["check_in"]).replace("Z", "+00:00"))
            worked = _q2(max(Decimal("0.10"), Decimal(str((now_dt - ci).total_seconds() / 3600))))
        except Exception:
            pass
    ot = _q2(max(Decimal("0.00"), worked - shift))
    st = "half_day" if worked < (shift / Decimal("2")) else "present"
    meta = {
        "employee_id": eid,
        "work_date": wd,
        "check_out": now_dt.isoformat(),
        "worked_hours": float(worked),
        "overtime_hours": float(ot),
        "status": st,
        "note": payload.note,
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="hr_att_checkout",
        entity_type="hr_attendance",
        entity_id=eid,
        summary=f"Check-out on {wd} ({worked}h)",
        metadata=meta,
    )
    return meta


@router.post("/attendance/manual")
def attendance_manual(
    payload: AttendanceManualRequest,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    eid = str(payload.employee_id)
    meta = {
        "employee_id": eid,
        "work_date": payload.work_date,
        "status": payload.status,
        "worked_hours": float(_q2(payload.worked_hours)),
        "overtime_hours": float(_q2(payload.overtime_hours)),
        "note": payload.note,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_att_manual",
        entity_type="hr_attendance",
        entity_id=eid,
        summary=f"Manual attendance {payload.work_date}: {payload.status}",
        metadata=meta,
    )
    return meta


# =========================================================
# Time Off / Leaves Management
# =========================================================


@router.get("/leave-types")
def list_leave_types(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    return list(_load_leave_types(events_desc).values())


@router.post("/leave-types")
def upsert_leave_type(
    payload: LeaveTypeUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    tid = payload.id or f"lt_{secrets.token_hex(4)}"
    meta = {
        "id": tid,
        "name": payload.name.strip(),
        "code": payload.code.strip().upper(),
        "annual_quota": float(_q2(payload.annual_quota)),
        "is_paid": payload.is_paid,
        "active": payload.active,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_leave_type_upsert",
        entity_type="hr_leave_type",
        entity_id=None,
        summary=f"Saved leave type {meta['code']} ({meta['name']})",
        metadata=meta,
    )
    return meta


@router.get("/leaves")
def list_leaves(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    employee_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    emps = _reconstruct_employees(events_desc)
    types = _load_leave_types(events_desc)
    leaves = list(_reconstruct_leaves(events_desc).values())
    out = []
    for l in leaves:
        if status_filter and l.get("status") != status_filter:
            continue
        if employee_id and l.get("employee_id") != str(employee_id):
            continue
        emp = emps.get(l.get("employee_id") or "", {})
        lt = types.get(l.get("leave_type_id") or "", {})
        out.append(
            {
                **l,
                "employee_name": emp.get("full_name") or "Employee",
                "leave_type_name": lt.get("name") or "Leave",
                "is_paid": bool(lt.get("is_paid", True)),
            }
        )
    out.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return out


@router.post("/leaves", status_code=status.HTTP_201_CREATED)
def apply_leave(
    payload: LeaveRequestCreate,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    fd = _parse_date(payload.from_date)
    td = _parse_date(payload.to_date)
    if not fd or not td or td < fd:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid leave date range")
    days = Decimal("0.50") if payload.half_day else Decimal((td - fd).days + 1)
    lid = str(uuid4())
    meta = {
        "id": lid,
        "employee_id": str(payload.employee_id),
        "leave_type_id": payload.leave_type_id,
        "from_date": payload.from_date,
        "to_date": payload.to_date,
        "half_day": payload.half_day,
        "days": float(_q2(days)),
        "reason": payload.reason,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_leave_create",
        entity_type="hr_leave",
        entity_id=lid,
        summary=f"Leave request {payload.from_date} to {payload.to_date} ({days}d)",
        metadata=meta,
    )
    return {**meta, "status": "pending", "created_at": str(ev.get("created_at") or _now_iso())}


@router.patch("/leaves/{leave_id}/action")
def action_leave(
    leave_id: UUID,
    payload: LeaveActionRequest,
    current_user: UserProfile = Depends(require_roles("hr", "manager")),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    leaves = _reconstruct_leaves(events_desc)
    lid = str(leave_id)
    if lid not in leaves:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave request not found")
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_leave_action",
        entity_type="hr_leave",
        entity_id=lid,
        summary=f"Leave {lid[:8]} {payload.action}",
        metadata={
            "id": lid,
            "action": payload.action,
            "comment": payload.comment,
            "actioned_by": current_user.full_name or current_user.email,
        },
    )
    leaves[lid]["status"] = payload.action
    leaves[lid]["comment"] = payload.comment
    return leaves[lid]


@router.get("/leaves/balances/{employee_id}")
def get_leave_balances(
    employee_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    types = _load_leave_types(events_desc)
    leaves = _reconstruct_leaves(events_desc)
    eid = str(employee_id)
    year = date.today().strftime("%Y")
    used: dict[str, Decimal] = {}
    for l in leaves.values():
        if l.get("employee_id") == eid and l.get("status") == "approved" and str(l.get("from_date") or "").startswith(year):
            tid = l.get("leave_type_id")
            used[tid] = used.get(tid, Decimal("0.00")) + _d(l.get("days"))
    return [
        {
            "leave_type_id": tid,
            "name": t["name"],
            "code": t["code"],
            "is_paid": bool(t.get("is_paid", True)),
            "annual_quota": float(_d(t.get("annual_quota"))),
            "used": float(_q2(used.get(tid, Decimal("0.00")))),
            "remaining": float(_q2(max(Decimal("0.00"), _d(t.get("annual_quota")) - used.get(tid, Decimal("0.00"))))),
        }
        for tid, t in types.items()
    ]


# =========================================================
# Payroll Runs & Payslips
# =========================================================


@router.get("/payroll-runs")
def list_payroll_runs(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    runs = list(_reconstruct_payroll_runs(events_desc).values())
    runs.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return runs


@router.get("/payslips")
def list_payslips(
    month: Optional[str] = Query(default=None),
    employee_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    runs = list(_reconstruct_payroll_runs(events_desc).values())
    slips = []
    for r in runs:
        if month and r.get("month") != month:
            continue
        for p in r.get("payslips") or []:
            if employee_id and p.get("employee_id") != str(employee_id):
                continue
            slips.append({**p, "run_status": r.get("status"), "run_id": r["id"]})
    return slips


@router.post("/payroll-runs", status_code=status.HTTP_201_CREATED)
def create_payroll_run(
    payload: PayrollRunCreateRequest,
    current_user: UserProfile = Depends(require_roles("hr", "accountant", "manager")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_hr_events(admin_client, company_id)
    depts = _load_departments(events_desc)
    emps = _reconstruct_employees(events_desc)
    att = _reconstruct_attendance(events_desc)
    leaves = _reconstruct_leaves(events_desc)
    types = _load_leave_types(events_desc)
    claims = _reconstruct_expenses(events_desc)

    ym = payload.month
    try:
        yr, mo = int(ym[:4]), int(ym[5:7])
        days_in_month = calendar.monthrange(yr, mo)[1]
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Month must be YYYY-MM") from exc

    target_emps = [
        e for e in emps.values()
        if e.get("status") != "terminated" and (not payload.employee_ids or e["id"] in payload.employee_ids)
    ]
    if not target_emps:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active employees found for payroll run")

    payslips = []
    tot_gross = tot_ded = tot_net = Decimal("0.00")
    ym_tag = ym.replace("-", "")

    for idx, emp in enumerate(target_emps, start=1):
        eid = emp["id"]
        sal = emp.get("salary_structure") or {}
        basic = _q2(_d(sal.get("basic")))
        hra = _q2(_d(sal.get("hra")))
        allowances = _q2(_d(sal.get("allowances")))
        ot_rate = _q2(_d(sal.get("overtime_hourly_rate")))
        bonus = _q2(_d(payload.bonus_map.get(eid, 0)))

        # Attendance overtime & absent/LWP
        ot_hours = Decimal("0.00")
        absent_days = Decimal("0.00")
        for (aeid, wd), rec in att.items():
            if aeid == eid and wd.startswith(ym):
                ot_hours += _d(rec.get("overtime_hours"))
                if rec.get("status") == "absent":
                    absent_days += Decimal("1.00")
                elif rec.get("status") == "half_day":
                    absent_days += Decimal("0.50")

        lwp_days = absent_days
        for l in leaves.values():
            if l.get("employee_id") == eid and l.get("status") == "approved" and str(l.get("from_date") or "").startswith(ym):
                lt = types.get(l.get("leave_type_id") or "", {})
                if not lt.get("is_paid", True):
                    lwp_days += _d(l.get("days"))

        paid_days = max(Decimal("0.00"), Decimal(days_in_month) - lwp_days)
        overtime_pay = _q2(ot_hours * ot_rate)

        reimb = sum(
            (
                _d(c.get("amount"))
                for c in claims.values()
                if c.get("employee_id") == eid and c.get("status") == "approved"
            ),
            Decimal("0.00"),
        )
        reimb = _q2(reimb)

        fixed_gross = basic + hra + allowances
        lwp_ded = _q2(fixed_gross * lwp_days / Decimal(days_in_month)) if lwp_days > 0 else Decimal("0.00")
        gross = _q2(fixed_gross + overtime_pay + bonus + reimb)

        pf = _q2(_d(sal.get("pf_employee")))
        esi = _q2(_d(sal.get("esi_employee")))
        pt = _q2(_d(sal.get("professional_tax")))
        tds = _q2(_d(sal.get("tds_tax")))
        other_ded = _q2(_d(sal.get("other_deductions")))
        total_ded = _q2(lwp_ded + pf + esi + pt + tds + other_ded)
        net = _q2(max(Decimal("0.00"), gross - total_ded))

        tot_gross += gross
        tot_ded += total_ded
        tot_net += net

        payslips.append(
            {
                "id": str(uuid4()),
                "payslip_number": f"PS-{ym_tag}-{idx:04d}",
                "month": ym,
                "employee_id": eid,
                "emp_code": emp.get("emp_code"),
                "employee_name": emp.get("full_name"),
                "department_name": depts.get(emp.get("department_id") or "dept_general", {}).get("name") or "General",
                "job_title": emp.get("job_title"),
                "joining_date": emp.get("joining_date"),
                "bank_name": emp.get("bank_name"),
                "account_number_last4": emp.get("account_number_last4"),
                "tax_id_pan": emp.get("tax_id_pan"),
                "uan_pf": emp.get("uan_pf"),
                "days_in_month": days_in_month,
                "paid_days": float(_q2(paid_days)),
                "lwp_days": float(_q2(lwp_days)),
                "basic": float(basic),
                "hra": float(hra),
                "allowances": float(allowances),
                "overtime_pay": float(overtime_pay),
                "bonus": float(bonus),
                "reimbursements": float(reimb),
                "lwp_deduction": float(lwp_ded),
                "pf_employee": float(pf),
                "esi_employee": float(esi),
                "professional_tax": float(pt),
                "tds_tax": float(tds),
                "other_deductions": float(other_ded),
                "gross_earnings": float(gross),
                "total_deductions": float(total_ded),
                "net_pay": float(net),
            }
        )

    rid = str(uuid4())
    meta = {
        "id": rid,
        "month": ym,
        "employee_count": len(payslips),
        "total_gross": float(_q2(tot_gross)),
        "total_deductions": float(_q2(tot_ded)),
        "total_net": float(_q2(tot_net)),
        "notes": payload.notes,
        "payslips": payslips,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="hr_payroll_run_create",
        entity_type="hr_payroll_run",
        entity_id=rid,
        summary=f"Payroll run {ym}: {len(payslips)} employee(s), net {tot_net}",
        metadata=meta,
    )
    return {**meta, "status": "draft", "je_number": None, "created_at": str(ev.get("created_at") or _now_iso())}


@router.patch("/payroll-runs/{run_id}/state")
def update_payroll_run_state(
    run_id: UUID,
    payload: PayrollRunStateRequest,
    current_user: UserProfile = Depends(require_roles("hr", "accountant")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_hr_events(admin_client, company_id)
    runs = _reconstruct_payroll_runs(events_desc)
    rid = str(run_id)
    if rid not in runs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll run not found")
    run = runs[rid]
    je_num = run.get("je_number")

    if payload.status == "paid" and run["status"] != "paid" and _d(run.get("total_net")) > 0:
        try:
            acc_events = _fetch_acc_events(admin_client, company_id)
            amt = _q2(_d(run["total_net"]))
            je = _create_je_internal(
                admin_client,
                company_id=company_id,
                user=current_user,
                journal_code="BNK",
                entry_date=date.today().isoformat(),
                reference=f"PAYROLL-{run['month']}",
                narration=f"Payroll payout for {run['month']} ({run['employee_count']} employees)",
                lines=[
                    {"account_code": "5300", "label": f"Salaries & Wages ({run['month']})", "debit": amt, "credit": Decimal("0.00")},
                    {"account_code": "1010", "label": f"Bank Payroll Payout ({run['month']})", "debit": Decimal("0.00"), "credit": amt},
                ],
                post_immediately=True,
                events_desc=acc_events,
            )
            je_num = je.entry_number
        except Exception as exc:
            logger.warning("Payroll JE auto-post skipped: %s", exc)

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="hr_payroll_run_state",
        entity_type="hr_payroll_run",
        entity_id=rid,
        summary=f"Payroll {run['month']} marked {payload.status}" + (f" ({je_num})" if je_num else ""),
        metadata={"id": rid, "status": payload.status, "je_number": je_num},
    )
    run["status"] = payload.status
    run["je_number"] = je_num
    return run


# =========================================================
# Employee Expense Reimbursements
# =========================================================


@router.get("/expenses")
def list_hr_expenses(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    emps = _reconstruct_employees(events_desc)
    claims = list(_reconstruct_expenses(events_desc).values())
    out = []
    for c in claims:
        if status_filter and c.get("status") != status_filter:
            continue
        out.append({**c, "employee_name": emps.get(c.get("employee_id") or "", {}).get("full_name") or "Employee"})
    out.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return out


@router.post("/expenses", status_code=status.HTTP_201_CREATED)
def submit_hr_expense(
    payload: HrExpenseClaimCreate,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    cid = str(uuid4())
    meta = {
        "id": cid,
        "employee_id": str(payload.employee_id),
        "category": payload.category.strip(),
        "expense_date": payload.expense_date,
        "amount": float(_q2(payload.amount)),
        "description": payload.description.strip(),
        "receipt_url": payload.receipt_url,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_expense_create",
        entity_type="hr_expense",
        entity_id=cid,
        summary=f"Expense claim: {meta['category']} ({meta['amount']})",
        metadata=meta,
    )
    return {**meta, "status": "pending", "created_at": str(ev.get("created_at") or _now_iso())}


@router.patch("/expenses/{claim_id}/action")
def action_hr_expense(
    claim_id: UUID,
    payload: HrExpenseActionRequest,
    current_user: UserProfile = Depends(require_roles("hr", "manager", "accountant")),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    claims = _reconstruct_expenses(events_desc)
    cid = str(claim_id)
    if cid not in claims:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense claim not found")
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="hr_expense_action",
        entity_type="hr_expense",
        entity_id=cid,
        summary=f"Expense claim {cid[:8]} {payload.action}",
        metadata={
            "id": cid,
            "action": payload.action,
            "reimburse_via": payload.reimburse_via,
            "comment": payload.comment,
        },
    )
    claims[cid]["status"] = payload.action
    claims[cid]["reimburse_via"] = payload.reimburse_via
    return claims[cid]


# =========================================================
# HR Chatter & Analytics
# =========================================================


@router.get("/chatter/{entity_id}")
def get_hr_chatter(entity_id: UUID, current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    res = (
        admin_client.table("audit_logs")
        .select("id, metadata, created_at")
        .eq("company_id", current_user.company_id)
        .eq("action", "hr_chatter")
        .eq("entity_id", str(entity_id))
        .order("created_at", desc=True)
        .limit(200)
        .execute()
    )
    return [
        {
            "id": str(ev["id"]),
            "entity_id": str(entity_id),
            "entry_type": (ev.get("metadata") or {}).get("entry_type") or "note",
            "message": (ev.get("metadata") or {}).get("message") or "",
            "author_name": (ev.get("metadata") or {}).get("author_name"),
            "attachment": (ev.get("metadata") or {}).get("attachment"),
            "created_at": str(ev.get("created_at") or ""),
        }
        for ev in (res.data or [])
    ]


@router.post("/chatter/{entity_id}", status_code=status.HTTP_201_CREATED)
def post_hr_chatter(
    entity_id: UUID,
    payload: HrChatterPostRequest,
    current_user: UserProfile = Depends(require_roles(*HR_ROLES)),
):
    admin_client = _get_client_or_503()
    author = current_user.full_name or current_user.email
    meta = {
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
        action="hr_chatter",
        entity_type="hr_item",
        entity_id=str(entity_id),
        summary=f"[{payload.entry_type}] {payload.message.strip()[:80]}",
        metadata=meta,
    )
    return {"id": str(ev["id"]), **meta, "created_at": str(ev.get("created_at") or _now_iso())}


@router.get("/analytics")
def get_hr_analytics(
    month: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_hr_events(admin_client, current_user.company_id)
    depts = _load_departments(events_desc)
    emps = list(_reconstruct_employees(events_desc).values())
    att = _reconstruct_attendance(events_desc)
    leaves = list(_reconstruct_leaves(events_desc).values())
    claims = list(_reconstruct_expenses(events_desc).values())
    runs = list(_reconstruct_payroll_runs(events_desc).values())

    ym = month or date.today().strftime("%Y-%m")
    today_iso = date.today().isoformat()

    active_emps = [e for e in emps if e.get("status") != "terminated"]
    present_today = sum(
        1 for (eid, wd), rec in att.items()
        if wd == today_iso and rec.get("status") in ("present", "late", "half_day")
    )
    on_leave_today = sum(
        1 for l in leaves
        if l.get("status") == "approved" and str(l.get("from_date") or "") <= today_iso <= str(l.get("to_date") or "")
    )
    pending_leaves = sum(1 for l in leaves if l.get("status") == "pending")
    pending_expenses = sum(1 for c in claims if c.get("status") == "pending")

    month_runs = [r for r in runs if r.get("month") == ym]
    payroll_gross = sum((_d(r.get("total_gross")) for r in month_runs), Decimal("0.00"))
    payroll_net = sum((_d(r.get("total_net")) for r in month_runs), Decimal("0.00"))

    dept_breakdown: dict[str, dict] = {}
    for e in active_emps:
        did = e.get("department_id") or "dept_general"
        dname = depts.get(did, {}).get("name") or "General"
        row = dept_breakdown.setdefault(did, {"department_id": did, "name": dname, "headcount": 0, "est_monthly_payroll": Decimal("0.00")})
        row["headcount"] += 1
        sal = e.get("salary_structure") or {}
        row["est_monthly_payroll"] += _d(sal.get("basic")) + _d(sal.get("hra")) + _d(sal.get("allowances"))

    return {
        "month": ym,
        "total_headcount": len(emps),
        "active_employees": len(active_emps),
        "present_today": present_today,
        "on_leave_today": on_leave_today,
        "pending_leaves": pending_leaves,
        "pending_expenses": pending_expenses,
        "monthly_payroll_gross": float(_q2(payroll_gross)),
        "monthly_payroll_net": float(_q2(payroll_net)),
        "departments": [
            {
                "department_id": v["department_id"],
                "name": v["name"],
                "headcount": v["headcount"],
                "est_monthly_payroll": float(_q2(v["est_monthly_payroll"])),
            }
            for v in dept_breakdown.values()
        ],
    }
