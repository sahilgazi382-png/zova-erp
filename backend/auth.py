import os
from functools import lru_cache
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client

from schemas import UserProfile

load_dotenv()

bearer_scheme = HTTPBearer(auto_error=False)


def _get_supabase_credentials() -> tuple[str, str]:
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")
    return url, key


@lru_cache(maxsize=1)
def get_supabase_client() -> Client:
    """Cached admin client for DB and auth.admin calls only.

    Never call user session methods like sign_in_with_password on this client,
    as doing so mutates its in-memory Authorization header and breaks service_role access.
    """
    url, key = _get_supabase_credentials()
    return create_client(url, key)


def create_auth_client() -> Client:
    """Return a fresh, uncached Supabase client for per-request user Auth flows."""
    url, key = _get_supabase_credentials()
    return create_client(url, key)


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> UserProfile:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization header",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials.strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        auth_client = create_auth_client()
        admin_client = get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    try:
        user_response = auth_client.auth.get_user(token)
        auth_user = getattr(user_response, "user", None)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if auth_user is None or not getattr(auth_user, "id", None):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        profile_res = (
            admin_client.table("users")
            .select("id, company_id, role, email, full_name, is_active")
            .eq("id", str(auth_user.id))
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load user profile: {exc}",
        ) from exc

    rows = profile_res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User profile not found",
            headers={"WWW-Authenticate": "Bearer"},
        )

    profile_row = rows[0]
    if not profile_row.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive",
        )

    return UserProfile(
        id=str(profile_row["id"]),
        company_id=str(profile_row["company_id"]),
        email=profile_row["email"],
        full_name=profile_row.get("full_name"),
        role=profile_row["role"],
        is_active=bool(profile_row.get("is_active", True)),
    )


ADMIN_ROLES = ("owner", "admin")


def require_admin(current_user: UserProfile = Depends(get_current_user)) -> UserProfile:
    if current_user.role not in ADMIN_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner or admin privileges required",
        )
    return current_user


def require_roles(*allowed_roles: str):
    """Return a FastAPI dependency restricting access to the specified RBAC roles."""
    allowed = set(allowed_roles) | set(ADMIN_ROLES)

    def _checker(current_user: UserProfile = Depends(get_current_user)) -> UserProfile:
        if current_user.role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient role permissions for this action",
            )
        return current_user

    return _checker

