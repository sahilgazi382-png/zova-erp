from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

VALID_GST_RATES = (Decimal("0"), Decimal("5"), Decimal("12"), Decimal("18"), Decimal("28"))


class UserProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    email: str
    full_name: Optional[str] = None
    role: str
    is_active: bool = True


class CompanyInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    slug: str
    is_active: bool = True


class SubscriptionInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    plan: str
    status: str
    max_users: int
    current_period_start: Optional[str] = None
    current_period_end: Optional[str] = None


class SignupRequest(BaseModel):
    company_name: str = Field(..., min_length=2, max_length=120)
    full_name: str = Field(..., min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)

    @field_validator("company_name", "full_name")
    @classmethod
    def strip_and_require_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class AuthResponse(BaseModel):
    access_token: str
    refresh_token: Optional[str] = None
    token_type: str = "bearer"
    expires_in: Optional[int] = None
    user: UserProfile
    company: CompanyInfo
    subscription: Optional[SubscriptionInfo] = None


class MeResponse(BaseModel):
    user: UserProfile
    company: CompanyInfo
    subscription: Optional[SubscriptionInfo] = None


class ProductCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    sku: Optional[str] = Field(default=None, max_length=80)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    unit: str = Field(default="pcs", min_length=1, max_length=32)
    sale_price: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    purchase_price: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    gst_rate: Decimal = Field(default=Decimal("18.00"))
    stock_qty: Decimal = Field(default=Decimal("0.00"), max_digits=12, decimal_places=2)
    low_stock_threshold: Decimal = Field(default=Decimal("5.00"), ge=0, max_digits=12, decimal_places=2)

    @field_validator("name", "unit")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("sku", "hsn_code")
    @classmethod
    def normalize_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("gst_rate")
    @classmethod
    def validate_gst_rate(cls, value: Decimal) -> Decimal:
        if value not in VALID_GST_RATES:
            raise ValueError("gst_rate must be one of 0, 5, 12, 18, 28")
        return value.quantize(Decimal("0.01"))


class ProductUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    sku: Optional[str] = Field(default=None, max_length=80)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    unit: Optional[str] = Field(default=None, min_length=1, max_length=32)
    sale_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    purchase_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    gst_rate: Optional[Decimal] = Field(default=None)
    stock_qty: Optional[Decimal] = Field(default=None, max_digits=12, decimal_places=2)
    low_stock_threshold: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    is_active: Optional[bool] = None

    @field_validator("name", "unit")
    @classmethod
    def strip_optional_non_blank(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("sku", "hsn_code")
    @classmethod
    def normalize_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("gst_rate")
    @classmethod
    def validate_gst_rate(cls, value: Optional[Decimal]) -> Optional[Decimal]:
        if value is None:
            return None
        if value not in VALID_GST_RATES:
            raise ValueError("gst_rate must be one of 0, 5, 12, 18, 28")
        return value.quantize(Decimal("0.01"))


class ProductResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    sku: Optional[str] = None
    hsn_code: Optional[str] = None
    unit: str
    sale_price: float
    purchase_price: float
    gst_rate: float
    stock_qty: float
    low_stock_threshold: float
    is_active: bool
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
