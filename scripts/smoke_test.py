#!/usr/bin/env python3
"""
ZOVA ERP — Zero-dependency automated end-to-end smoke-test suite.
Uses only Python stdlib (urllib, json, re, time, argparse, os, sys).

Checks:
  1. Backend health (/health/db), OpenAPI contract (version + >=160 paths + all 8 modules), and /billing/plans
  2. Auth guard verification (protected routes fail closed with 401/403 when unauthenticated)
  3. Authenticated read-only GET checks across all 8 modules (runs when --token or ZOVA_TEST_TOKEN is set)
  4. Frontend routes (HTTP 200), entry JS + modulepreload health, lazy-only PDF guard, and key lazy route chunks
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Optional

REQUIRED_OPENAPI_PATHS = {
    "POS": ["/pos/recent", "/pos/sessions", "/pos/checkout", "/pos/registers"],
    "Purchases": ["/procurement/orders", "/purchases", "/suppliers"],
    "Sales & CRM": ["/invoices", "/leads", "/customers"],
    "Inventory & Products": ["/products", "/inventory/warehouses", "/stock/movements"],
    "Accounting & Finance": [
        "/accounting/accounts",
        "/accounting/entries",
        "/accounting/reports/trial-balance",
        "/accounting/reports/profit-loss",
        "/accounting/reports/balance-sheet",
        "/accounting/reports/tax-summary",
    ],
    "HR & Payroll": [
        "/hr/departments",
        "/hr/employees",
        "/hr/attendance",
        "/hr/leaves",
        "/hr/payroll-runs",
        "/hr/payslips",
        "/hr/analytics",
    ],
    "SaaS Billing": [
        "/billing/plans",
        "/billing/subscription",
        "/billing/entitlements",
        "/billing/invoices",
    ],
    "Manufacturing (MRP)": [
        "/mrp/work-centers",
        "/mrp/boms",
        "/mrp/orders",
        "/mrp/work-orders",
        "/mrp/unbuild",
        "/mrp/analytics",
    ],
}

AUTH_GUARD_PATHS = [
    "/accounting/accounts",
    "/hr/employees",
    "/mrp/boms",
    "/mrp/orders",
    "/billing/subscription",
    "/products",
    "/invoices",
    "/leads",
]

AUTHENTICATED_READ_PATHS = [
    "/pos/recent",
    "/pos/sessions",
    "/purchases",
    "/procurement/orders",
    "/suppliers",
    "/invoices",
    "/leads",
    "/customers",
    "/products",
    "/inventory/warehouses",
    "/accounting/accounts",
    "/accounting/entries",
    "/accounting/reports/trial-balance",
    "/hr/departments",
    "/hr/employees",
    "/hr/analytics",
    "/billing/subscription",
    "/billing/entitlements",
    "/billing/invoices",
    "/mrp/work-centers",
    "/mrp/boms",
    "/mrp/orders",
    "/mrp/work-orders",
    "/mrp/unbuild",
    "/mrp/analytics",
]

FRONTEND_ROUTES = [
    "/",
    "/apps",
    "/dashboard",
    "/invoices",
    "/leads",
    "/pos",
    "/purchases",
    "/products",
    "/ledger",
    "/hr",
    "/mrp",
    "/billing",
    "/settings",
]

REQUIRED_LAZY_CHUNKS = [
    "DashboardPage",
    "PosPage",
    "InvoicesPage",
    "PurchasesPage",
    "ProductsPage",
    "LedgerPage",
    "HrPage",
    "MrpPage",
    "BillingPage",
    "SettingsPage",
]


@dataclass
class CheckResult:
    group: str
    name: str
    status: str  # PASS | FAIL | SKIP
    http_status: str
    latency_ms: int
    detail: str = ""


def http_get(url: str, *, headers: Optional[dict] = None, timeout: int = 30) -> tuple[int, str, int]:
    req_headers = {"User-Agent": "ZOVA-ERP-SmokeTest/1.0", "Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            elapsed = int((time.perf_counter() - t0) * 1000)
            return resp.status, body, elapsed
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        elapsed = int((time.perf_counter() - t0) * 1000)
        return exc.code, body, elapsed
    except Exception as exc:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return 0, str(exc), elapsed


def run_suite(api_base: str, web_base: str, token: str, timeout: int, strict_version: str) -> list[CheckResult]:
    results: list[CheckResult] = []
    api_base = api_base.rstrip("/")
    web_base = web_base.rstrip("/")

    # ------------------------------------------------------------------
    # Check 1: Backend Health & OpenAPI Contract
    # ------------------------------------------------------------------
    code, body, ms = http_get(f"{api_base}/health/db", timeout=timeout)
    try:
        parsed = json.loads(body)
        ok = code == 200 and parsed.get("status") == "ok" and parsed.get("database") == "connected"
        detail = "" if ok else f"Unexpected body: {body[:120]}"
    except Exception:
        ok = False
        detail = f"Invalid JSON: {body[:120]}"
    results.append(CheckResult("Health", "GET /health/db", "PASS" if ok else "FAIL", str(code), ms, detail))

    code, body, ms = http_get(f"{api_base}/openapi.json", timeout=timeout)
    spec_paths: set[str] = set()
    if code == 200:
        try:
            spec = json.loads(body)
            version = str((spec.get("info") or {}).get("version") or "")
            spec_paths = set((spec.get("paths") or {}).keys())
            ver_ok = version == strict_version
            count_ok = len(spec_paths) >= 160
            detail_parts = []
            if not ver_ok:
                detail_parts.append(f"version={version} != {strict_version}")
            if not count_ok:
                detail_parts.append(f"paths={len(spec_paths)} < 160")
            results.append(
                CheckResult(
                    "OpenAPI",
                    f"Contract v{strict_version} (>=160 paths)",
                    "PASS" if (ver_ok and count_ok) else "FAIL",
                    str(code),
                    ms,
                    f"{len(spec_paths)} paths" if not detail_parts else "; ".join(detail_parts),
                )
            )
        except Exception as exc:
            results.append(CheckResult("OpenAPI", "GET /openapi.json", "FAIL", str(code), ms, str(exc)))
    else:
        results.append(CheckResult("OpenAPI", "GET /openapi.json", "FAIL", str(code), ms, body[:120]))

    for module_name, req_paths in REQUIRED_OPENAPI_PATHS.items():
        missing = [p for p in req_paths if p not in spec_paths]
        results.append(
            CheckResult(
                "OpenAPI",
                f"{module_name} routes ({len(req_paths)})",
                "PASS" if not missing else "FAIL",
                "—",
                0,
                "All present" if not missing else f"Missing: {', '.join(missing)}",
            )
        )

    code, body, ms = http_get(f"{api_base}/billing/plans", timeout=timeout)
    try:
        data = json.loads(body)
        plan_ids = {p.get("id") for p in (data.get("plans") or [])}
        expected_plans = {"free", "pro", "business"}
        ok = code == 200 and expected_plans.issubset(plan_ids)
        detail = f"plans={sorted(plan_ids)}" if ok else f"Expected {sorted(expected_plans)}, got {sorted(plan_ids)}"
    except Exception:
        ok = False
        detail = f"Invalid JSON: {body[:100]}"
    results.append(CheckResult("Public API", "GET /billing/plans", "PASS" if ok else "FAIL", str(code), ms, detail))

    # ------------------------------------------------------------------
    # Check 2: Auth Guard Verification (No Token -> 401/403)
    # ------------------------------------------------------------------
    for path in AUTH_GUARD_PATHS:
        code, body, ms = http_get(f"{api_base}{path}", timeout=timeout)
        ok = code in (401, 403)
        detail = "Fail-closed" if ok else f"Expected 401/403, got {code}"
        results.append(CheckResult("Auth Guard", f"GET {path}", "PASS" if ok else "FAIL", str(code), ms, detail))

    # ------------------------------------------------------------------
    # Check 3: Authenticated Read Checks (Optional)
    # ------------------------------------------------------------------
    if not token:
        results.append(
            CheckResult(
                "Auth Read",
                f"{len(AUTHENTICATED_READ_PATHS)} protected read checks",
                "SKIP",
                "—",
                0,
                "Set --token or ZOVA_TEST_TOKEN to run",
            )
        )
    else:
        auth_headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        for path in AUTHENTICATED_READ_PATHS:
            code, body, ms = http_get(f"{api_base}{path}", headers=auth_headers, timeout=timeout)
            try:
                parsed = json.loads(body)
                is_valid_json = isinstance(parsed, (dict, list))
            except Exception:
                is_valid_json = False
            ok = code == 200 and is_valid_json
            detail = "Valid JSON" if ok else (body[:100] if code != 200 else "Invalid JSON shape")
            results.append(CheckResult("Auth Read", f"GET {path}", "PASS" if ok else "FAIL", str(code), ms, detail))

    # ------------------------------------------------------------------
    # Check 4: Frontend Routes & Performance Preload Guard
    # ------------------------------------------------------------------
    home_html = ""
    for rt in FRONTEND_ROUTES:
        code, body, ms = http_get(f"{web_base}{rt}", timeout=timeout)
        ok = code == 200
        if rt == "/" and ok:
            home_html = body
        results.append(CheckResult("Frontend", f"GET {rt}", "PASS" if ok else "FAIL", str(code), ms))

    entry_match = re.search(r'src="(/assets/index-[^"]+\.js)"', home_html)
    entry_js = ""
    if not entry_match:
        results.append(CheckResult("Bundle", "Entry JS script tag", "FAIL", "—", 0, "index-*.js not found in / HTML"))
    else:
        entry_path = entry_match.group(1)
        code, entry_js, ms = http_get(f"{web_base}{entry_path}", timeout=timeout)
        results.append(
            CheckResult(
                "Bundle",
                f"Entry {entry_path}",
                "PASS" if code == 200 else "FAIL",
                str(code),
                ms,
                f"{len(entry_js) // 1024} kB",
            )
        )

    preloads = re.findall(r'rel="modulepreload"[^>]*href="(/assets/[^"]+\.js)"', home_html)
    if not preloads:
        results.append(CheckResult("Bundle", "Modulepreload chunks", "FAIL", "—", 0, "No modulepreload links found"))
    else:
        pdf_preloaded = [p for p in preloads if "pdf" in p.lower() or "html2canvas" in p.lower()]
        results.append(
            CheckResult(
                "Perf Guard",
                "PDF chunks excluded from preload",
                "PASS" if not pdf_preloaded else "FAIL",
                "—",
                0,
                f"Preloaded: {', '.join(p.split('/')[-1] for p in preloads)}"
                if not pdf_preloaded
                else f"Eagerly preloaded PDF chunk(s): {', '.join(pdf_preloaded)}",
            )
        )
        for p in preloads:
            code, _, ms = http_get(f"{web_base}{p}", timeout=timeout)
            results.append(CheckResult("Preload", p.split("/")[-1], "PASS" if code == 200 else "FAIL", str(code), ms))

    if entry_js:
        referenced_chunks = sorted(set(re.findall(r"assets/([A-Za-z0-9_.-]+\.js)", entry_js)))
        for prefix in REQUIRED_LAZY_CHUNKS:
            matches = [c for c in referenced_chunks if c.startswith(f"{prefix}-")]
            if not matches:
                results.append(CheckResult("Lazy Chunk", prefix, "FAIL", "—", 0, "Not referenced in entry bundle"))
                continue
            chunk_file = matches[0]
            code, c_body, ms = http_get(f"{web_base}/assets/{chunk_file}", timeout=timeout)
            results.append(
                CheckResult(
                    "Lazy Chunk",
                    chunk_file,
                    "PASS" if code == 200 else "FAIL",
                    str(code),
                    ms,
                    f"{len(c_body) // 1024} kB",
                )
            )

    return results


def print_summary(results: list[CheckResult]) -> int:
    passed = sum(1 for r in results if r.status == "PASS")
    failed = sum(1 for r in results if r.status == "FAIL")
    skipped = sum(1 for r in results if r.status == "SKIP")

    print("\n" + "=" * 96)
    print("ZOVA ERP — Automated End-to-End Smoke Test Results")
    print("=" * 96)
    print(f"{'STATUS':<6} {'GROUP':<12} {'CHECK':<42} {'HTTP':<5} {'MS':>6}  DETAIL")
    print("-" * 96)
    for r in results:
        ms_str = f"{r.latency_ms}ms" if r.latency_ms > 0 else "—"
        print(f"{r.status:<6} {r.group:<12} {r.name[:42]:<42} {r.http_status:<5} {ms_str:>6}  {r.detail}")
    print("-" * 96)
    print(f"SUMMARY: {passed} PASS | {failed} FAIL | {skipped} SKIP | {len(results)} TOTAL")
    print("=" * 96 + "\n")
    return 1 if failed > 0 else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="ZOVA ERP Automated Smoke-Test Suite")
    parser.add_argument("--api-base", default="https://zova-erp-api.onrender.com", help="Backend API base URL")
    parser.add_argument("--web-base", default="https://zova-erp.vercel.app", help="Frontend web base URL")
    parser.add_argument("--token", default=os.environ.get("ZOVA_TEST_TOKEN", ""), help="Optional Bearer JWT")
    parser.add_argument("--timeout", type=int, default=30, help="HTTP timeout in seconds")
    parser.add_argument("--strict-version", default="2.1.0", help="Expected OpenAPI info.version")
    args = parser.parse_args()

    results = run_suite(
        api_base=args.api_base,
        web_base=args.web_base,
        token=args.token.strip(),
        timeout=args.timeout,
        strict_version=args.strict_version,
    )
    return print_summary(results)


if __name__ == "__main__":
    sys.exit(main())
