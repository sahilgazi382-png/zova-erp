from datetime import date
from decimal import Decimal
from typing import Literal, Optional
from uuid import UUID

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
    gstin: Optional[str] = None
    state_code: Optional[str] = None
    country_code: str = "IN"
    currency_code: str = "INR"
    tax_regime: Literal["gst", "vat", "sales_tax", "none"] = "gst"
    tax_id_label: str = "GSTIN"
    date_format: Literal["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] = "DD/MM/YYYY"
    timezone: str = "Asia/Kolkata"
    logo_url: Optional[str] = None
    invoice_footer: Optional[str] = None
    bank_name: Optional[str] = None
    bank_account_no: Optional[str] = None
    bank_ifsc_swift: Optional[str] = None
    bank_iban: Optional[str] = None
    is_active: bool = True


class CompanyUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    gstin: Optional[str] = Field(default=None, max_length=40)
    state_code: Optional[str] = Field(default=None, max_length=10)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=3)
    currency_code: Optional[str] = Field(default=None, min_length=3, max_length=3)
    tax_regime: Optional[Literal["gst", "vat", "sales_tax", "none"]] = None
    tax_id_label: Optional[str] = Field(default=None, min_length=1, max_length=40)
    date_format: Optional[Literal["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]] = None
    timezone: Optional[str] = Field(default=None, min_length=1, max_length=64)
    logo_url: Optional[str] = Field(default=None, max_length=500)
    invoice_footer: Optional[str] = Field(default=None, max_length=1000)
    bank_name: Optional[str] = Field(default=None, max_length=120)
    bank_account_no: Optional[str] = Field(default=None, max_length=80)
    bank_ifsc_swift: Optional[str] = Field(default=None, max_length=40)
    bank_iban: Optional[str] = Field(default=None, max_length=64)

    @field_validator("name")
    @classmethod
    def strip_optional_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Company name cannot be blank")
        return cleaned

    @field_validator("gstin", "state_code", "bank_ifsc_swift", "bank_iban")
    @classmethod
    def normalize_upper_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @field_validator("invoice_footer", "bank_name", "bank_account_no")
    @classmethod
    def strip_nullable_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("logo_url")
    @classmethod
    def validate_logo_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError("logo_url must start with https:// or http://")
        return cleaned

    @field_validator("country_code", "currency_code")
    @classmethod
    def normalize_iso_code(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        if not cleaned:
            raise ValueError("Code cannot be blank")
        return cleaned

    @field_validator("tax_id_label", "timezone")
    @classmethod
    def strip_non_empty_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned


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


class ForgotPasswordRequest(BaseModel):
    email: EmailStr
    redirect_to: Optional[str] = Field(default=None, max_length=500)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class ResetPasswordRequest(BaseModel):
    access_token: str = Field(..., min_length=10, max_length=4096)
    new_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("access_token")
    @classmethod
    def strip_token(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Reset token cannot be blank")
        return cleaned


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


class CustomerCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    gstin: Optional[str] = Field(default=None, max_length=20)
    state_code: Optional[str] = Field(default=None, max_length=10)
    billing_address: Optional[str] = Field(default=None, max_length=500)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("phone", "billing_address")
    @classmethod
    def strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, value: Optional[EmailStr]) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().lower()

    @field_validator("gstin", "state_code")
    @classmethod
    def normalize_upper_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class CustomerUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    gstin: Optional[str] = Field(default=None, max_length=20)
    state_code: Optional[str] = Field(default=None, max_length=10)
    billing_address: Optional[str] = Field(default=None, max_length=500)
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def strip_optional_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("phone", "billing_address")
    @classmethod
    def strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, value: Optional[EmailStr]) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().lower()

    @field_validator("gstin", "state_code")
    @classmethod
    def normalize_upper_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class CustomerResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    phone: Optional[str] = None
    email: Optional[str] = None
    gstin: Optional[str] = None
    state_code: Optional[str] = None
    billing_address: Optional[str] = None
    is_active: bool
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class InvoiceItemCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    description: Optional[str] = Field(default=None, max_length=250)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    gst_rate: Optional[Decimal] = None

    @field_validator("description", "hsn_code")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("gst_rate")
    @classmethod
    def validate_optional_gst(cls, value: Optional[Decimal]) -> Optional[Decimal]:
        if value is None:
            return None
        if value not in VALID_GST_RATES:
            raise ValueError("gst_rate must be one of 0, 5, 12, 18, 28")
        return value.quantize(Decimal("0.01"))


class InvoiceCreate(BaseModel):
    customer_id: UUID
    invoice_number: Optional[str] = Field(default=None, max_length=64)
    invoice_date: Optional[date] = None
    status: Literal["draft", "issued"] = "draft"
    place_of_supply: Optional[str] = Field(default=None, max_length=10)
    notes: Optional[str] = Field(default=None, max_length=1000)
    items: list[InvoiceItemCreate] = Field(..., min_length=1)

    @field_validator("invoice_number", "notes")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("place_of_supply")
    @classmethod
    def normalize_state_code(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class InvoiceStatusUpdate(BaseModel):
    status: Literal["draft", "issued", "paid", "cancelled"]


class InvoiceItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    invoice_id: str
    product_id: str
    description: str
    hsn_code: Optional[str] = None
    qty: float
    unit_price: float
    gst_rate: float
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    line_total: float


class InvoiceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    customer_id: str
    invoice_number: str
    invoice_date: str
    status: str
    place_of_supply: Optional[str] = None
    subtotal: float
    cgst_total: float
    sgst_total: float
    igst_total: float
    grand_total: float
    notes: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    items: Optional[list[InvoiceItemResponse]] = None


class SupplierCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    gstin: Optional[str] = Field(default=None, max_length=20)
    state_code: Optional[str] = Field(default=None, max_length=10)
    address: Optional[str] = Field(default=None, max_length=500)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("phone", "address")
    @classmethod
    def strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, value: Optional[EmailStr]) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().lower()

    @field_validator("gstin", "state_code")
    @classmethod
    def normalize_upper_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class SupplierUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    gstin: Optional[str] = Field(default=None, max_length=20)
    state_code: Optional[str] = Field(default=None, max_length=10)
    address: Optional[str] = Field(default=None, max_length=500)
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def strip_optional_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("phone", "address")
    @classmethod
    def strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, value: Optional[EmailStr]) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().lower()

    @field_validator("gstin", "state_code")
    @classmethod
    def normalize_upper_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class SupplierResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    phone: Optional[str] = None
    email: Optional[str] = None
    gstin: Optional[str] = None
    state_code: Optional[str] = None
    address: Optional[str] = None
    is_active: bool
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class PurchaseBillItemCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_cost: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    description: Optional[str] = Field(default=None, max_length=250)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    gst_rate: Optional[Decimal] = None

    @field_validator("description", "hsn_code")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("gst_rate")
    @classmethod
    def validate_optional_gst(cls, value: Optional[Decimal]) -> Optional[Decimal]:
        if value is None:
            return None
        if value not in VALID_GST_RATES:
            raise ValueError("gst_rate must be one of 0, 5, 12, 18, 28")
        return value.quantize(Decimal("0.01"))


class PurchaseBillCreate(BaseModel):
    supplier_id: UUID
    bill_number: Optional[str] = Field(default=None, max_length=64)
    bill_date: Optional[date] = None
    status: Literal["draft", "received"] = "draft"
    notes: Optional[str] = Field(default=None, max_length=1000)
    items: list[PurchaseBillItemCreate] = Field(..., min_length=1)

    @field_validator("bill_number", "notes")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PurchaseBillStatusUpdate(BaseModel):
    status: Literal["draft", "received", "paid", "cancelled"]


class PurchaseBillItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    bill_id: str
    product_id: str
    description: str
    hsn_code: Optional[str] = None
    qty: float
    unit_cost: float
    gst_rate: float
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    line_total: float


class PurchaseBillResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    supplier_id: str
    bill_number: str
    bill_date: str
    status: str
    subtotal: float
    cgst_total: float
    sgst_total: float
    igst_total: float
    grand_total: float
    notes: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    items: Optional[list[PurchaseBillItemResponse]] = None


class MonthlySummaryPoint(BaseModel):
    month: str
    sales: float
    purchases: float
    expenses: float = 0.0


class ReportsSummaryResponse(BaseModel):
    total_sales: float
    sales_taxable: float
    output_gst: float
    paid_sales: float
    total_purchases: float
    purchases_taxable: float
    input_gst: float
    total_expenses: float
    total_received: float
    total_receivables: float
    gross_profit_estimate: float
    net_profit: float
    net_gst_payable: float
    total_invoices: int
    total_purchase_bills: int
    total_products: int
    low_stock_count: int
    sales_by_status: dict[str, int]
    purchases_by_status: dict[str, int]
    monthly: list[MonthlySummaryPoint]


class QuotationItemCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    description: Optional[str] = Field(default=None, max_length=250)
    hsn_code: Optional[str] = Field(default=None, max_length=20)
    gst_rate: Optional[Decimal] = None

    @field_validator("description", "hsn_code")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("gst_rate")
    @classmethod
    def validate_optional_gst(cls, value: Optional[Decimal]) -> Optional[Decimal]:
        if value is None:
            return None
        if value not in VALID_GST_RATES:
            raise ValueError("gst_rate must be one of 0, 5, 12, 18, 28")
        return value.quantize(Decimal("0.01"))


class QuotationCreate(BaseModel):
    customer_id: UUID
    quote_number: Optional[str] = Field(default=None, max_length=64)
    quote_date: Optional[date] = None
    valid_until: Optional[date] = None
    place_of_supply: Optional[str] = Field(default=None, max_length=10)
    notes: Optional[str] = Field(default=None, max_length=1000)
    items: list[QuotationItemCreate] = Field(..., min_length=1)

    @field_validator("quote_number", "notes")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("place_of_supply")
    @classmethod
    def normalize_state_code(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class QuotationStatusUpdate(BaseModel):
    status: Literal["draft", "sent", "accepted", "rejected"]


class QuotationConvertRequest(BaseModel):
    status: Literal["draft", "issued"] = "draft"


class QuotationItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    quotation_id: str
    product_id: str
    description: str
    hsn_code: Optional[str] = None
    qty: float
    unit_price: float
    gst_rate: float
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    line_total: float


class QuotationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    customer_id: str
    quote_number: str
    quote_date: str
    valid_until: Optional[str] = None
    status: str
    place_of_supply: Optional[str] = None
    subtotal: float
    cgst_total: float
    sgst_total: float
    igst_total: float
    grand_total: float
    notes: Optional[str] = None
    converted_invoice_id: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    items: Optional[list[QuotationItemResponse]] = None


class PaymentCreate(BaseModel):
    invoice_id: UUID
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    payment_date: Optional[date] = None
    mode: Literal["cash", "upi", "bank_transfer", "card", "cheque"]
    reference: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)

    @field_validator("reference", "notes")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    invoice_id: str
    amount: float
    payment_date: str
    mode: str
    reference: Optional[str] = None
    notes: Optional[str] = None
    created_at: Optional[str] = None


class PaymentRecordResponse(BaseModel):
    payment: PaymentResponse
    invoice_id: str
    invoice_status: str
    invoice_grand_total: float
    total_paid: float
    remaining_balance: float


class PaymentsListResponse(BaseModel):
    payments: list[PaymentResponse]
    total_paid: float
    invoice_grand_total: Optional[float] = None
    remaining_balance: Optional[float] = None


class ExpenseCreate(BaseModel):
    category: str = Field(..., min_length=1, max_length=60)
    title: str = Field(..., min_length=1, max_length=200)
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    expense_date: Optional[date] = None
    payment_mode: str = Field(default="cash", min_length=1, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=500)

    @field_validator("category", "title", "payment_mode")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("notes")
    @classmethod
    def strip_optional_notes(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ExpenseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    category: str
    title: str
    amount: float
    expense_date: str
    payment_mode: str
    notes: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


RBAC_ROLE_LITERAL = Literal[
    "owner",
    "admin",
    "accountant",
    "sales",
    "inventory_manager",
    "viewer",
    "staff",
]


class TeamMemberCreate(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    role: RBAC_ROLE_LITERAL = "staff"

    @field_validator("full_name")
    @classmethod
    def strip_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Full name cannot be blank")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class TeamMemberUpdate(BaseModel):
    role: Optional[RBAC_ROLE_LITERAL] = None
    is_active: Optional[bool] = None


class TeamMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    email: str
    full_name: Optional[str] = None
    role: str
    is_active: bool
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class StockAdjustRequest(BaseModel):
    product_id: UUID
    movement_type: Literal["adjustment_in", "adjustment_out", "return"]
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    reason: Optional[str] = Field(default=None, max_length=300)

    @field_validator("reason")
    @classmethod
    def strip_reason(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class StockMovementResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    product_id: str
    product_name: Optional[str] = None
    product_sku: Optional[str] = None
    movement_type: str
    qty_change: float
    balance_after: float
    reference_type: Optional[str] = None
    reference_id: Optional[str] = None
    reason: Optional[str] = None
    created_by: Optional[str] = None
    created_by_name: Optional[str] = None
    created_at: Optional[str] = None


class LeadCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    contact_name: Optional[str] = Field(default=None, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    company_name: Optional[str] = Field(default=None, max_length=200)
    source: str = Field(default="walk_in", min_length=1, max_length=60)
    expected_value: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    stage: Literal["new", "contacted", "qualified", "won", "lost"] = "new"
    notes: Optional[str] = Field(default=None, max_length=1000)
    assigned_to: Optional[UUID] = None

    @field_validator("name", "source")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("contact_name", "phone", "company_name", "notes")
    @classmethod
    def strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, value: Optional[EmailStr]) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().lower()


class LeadUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    contact_name: Optional[str] = Field(default=None, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=32)
    email: Optional[EmailStr] = None
    company_name: Optional[str] = Field(default=None, max_length=200)
    source: Optional[str] = Field(default=None, min_length=1, max_length=60)
    expected_value: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    stage: Optional[Literal["new", "contacted", "qualified", "won", "lost"]] = None
    notes: Optional[str] = Field(default=None, max_length=1000)
    assigned_to: Optional[UUID] = None

    @field_validator("name", "source")
    @classmethod
    def strip_optional_non_blank(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("contact_name", "phone", "company_name", "notes")
    @classmethod
    def strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, value: Optional[EmailStr]) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().lower()


class LeadResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    contact_name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    company_name: Optional[str] = None
    source: str
    expected_value: float
    stage: str
    notes: Optional[str] = None
    converted_customer_id: Optional[str] = None
    assigned_to: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class LeadConvertResponse(BaseModel):
    lead: LeadResponse
    customer: CustomerResponse


class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    user_id: Optional[str] = None
    user_name: Optional[str] = None
    user_email: Optional[str] = None
    action: str
    entity_type: str
    entity_id: Optional[str] = None
    summary: str
    metadata: dict = Field(default_factory=dict)
    created_at: Optional[str] = None


class ApiKeyCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("API key name must be at least 2 characters")
        return cleaned


class ApiKeyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    key_prefix: str
    is_active: bool
    last_used_at: Optional[str] = None
    created_by: Optional[str] = None
    created_by_name: Optional[str] = None
    created_at: Optional[str] = None


class ApiKeyCreatedResponse(BaseModel):
    api_key: ApiKeyResponse
    secret_key: str


# =========================================================
# Stage 14: Point of Sale (POS) Counter Billing
# =========================================================

PosPaymentMethod = Literal[
    "cash", "card", "bank", "digital", "upi", "bank_transfer", "cheque"
]


class PosCartItemCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_price: Optional[Decimal] = Field(
        default=None, ge=0, max_digits=12, decimal_places=2
    )
    discount_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=100)
    variant_label: Optional[str] = Field(default=None, max_length=120)
    variant_price_delta: Decimal = Field(default=Decimal("0.00"), max_digits=12, decimal_places=2)

    @field_validator("variant_label")
    @classmethod
    def strip_variant_label(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PosPaymentSplitCreate(BaseModel):
    method: PosPaymentMethod
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    reference: Optional[str] = Field(default=None, max_length=120)

    @field_validator("reference")
    @classmethod
    def strip_ref(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PosCheckoutRequest(BaseModel):
    register_id: Optional[str] = Field(default="main", max_length=64)
    customer_id: Optional[UUID] = None
    customer_name: Optional[str] = Field(default="Walk-in Customer", max_length=200)
    pricelist_id: Optional[str] = Field(default=None, max_length=64)
    coupon_code: Optional[str] = Field(default=None, max_length=64)
    gift_card_code: Optional[str] = Field(default=None, max_length=64)
    gift_card_amount: Decimal = Field(default=Decimal("0.00"), ge=0)
    loyalty_points_redeem: int = Field(default=0, ge=0)
    table_id: Optional[str] = Field(default=None, max_length=64)
    table_name: Optional[str] = Field(default=None, max_length=64)
    guest_count: Optional[int] = Field(default=None, ge=1, le=100)
    kot_printed: bool = False
    items: list[PosCartItemCreate] = Field(..., min_length=1)
    payments: list[PosPaymentSplitCreate] = Field(default_factory=list)
    order_discount_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=100)
    order_discount_amount: Decimal = Field(default=Decimal("0.00"), ge=0)
    order_note: Optional[str] = Field(default=None, max_length=1000)
    notes: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("customer_name")
    @classmethod
    def normalize_customer_name(cls, value: Optional[str]) -> str:
        if value is None:
            return "Walk-in Customer"
        cleaned = value.strip()
        return cleaned or "Walk-in Customer"

    @field_validator("register_id")
    @classmethod
    def normalize_register_id(cls, value: Optional[str]) -> str:
        if value is None:
            return "main"
        cleaned = value.strip().lower()
        return cleaned or "main"

    @field_validator("coupon_code", "gift_card_code")
    @classmethod
    def normalize_upper_code(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @field_validator("notes", "order_note", "pricelist_id", "table_id", "table_name")
    @classmethod
    def strip_notes(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PosReceiptItem(BaseModel):
    product_id: str
    description: str
    sku: Optional[str] = None
    hsn_code: Optional[str] = None
    variant_label: Optional[str] = None
    qty: float
    refunded_qty: float = 0.0
    unit_price: float
    original_unit_price: float
    discount_pct: float = 0.0
    discount_amount: float = 0.0
    gst_rate: float
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    line_total: float


class PosReceiptPayment(BaseModel):
    method: str
    db_mode: str
    amount: float
    reference: Optional[str] = None


class PosReceiptResponse(BaseModel):
    id: str
    invoice_number: str
    invoice_date: str
    created_at: Optional[str] = None
    status: str = "paid"
    register_id: str = "main"
    register_name: Optional[str] = None
    session_id: Optional[str] = None
    customer_id: str
    customer_name: str
    cashier_name: Optional[str] = None
    pricelist_id: Optional[str] = None
    pricelist_name: Optional[str] = None
    coupon_code: Optional[str] = None
    coupon_discount: float = 0.0
    gift_card_code: Optional[str] = None
    gift_card_amount: float = 0.0
    loyalty_points_redeemed: int = 0
    loyalty_discount: float = 0.0
    loyalty_points_earned: int = 0
    table_id: Optional[str] = None
    table_name: Optional[str] = None
    guest_count: Optional[int] = None
    kot_printed: bool = False
    subtotal: float
    discount_total: float = 0.0
    order_discount_total: float = 0.0
    cgst_total: float = 0.0
    sgst_total: float = 0.0
    igst_total: float = 0.0
    tax_total: float = 0.0
    grand_total: float
    amount_tendered: float
    change_due: float = 0.0
    total_refunded: float = 0.0
    refund_count: int = 0
    order_note: Optional[str] = None
    notes: Optional[str] = None
    items: list[PosReceiptItem] = Field(default_factory=list)
    payments: list[PosReceiptPayment] = Field(default_factory=list)


class PosCheckoutResponse(BaseModel):
    invoice: InvoiceResponse
    receipt: PosReceiptResponse
    change_due: float = 0.0
    amount_tendered: float
    discount_total: float = 0.0
    order_discount_total: float = 0.0
    coupon_discount: float = 0.0
    gift_card_amount: float = 0.0
    loyalty_discount: float = 0.0
    loyalty_points_earned: int = 0


# --- Stage 14.1: POS Sessions, Cash Moves & Refunds ---


class PosSessionOpenRequest(BaseModel):
    register_id: Optional[str] = Field(default="main", max_length=64)
    opening_cash: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    note: Optional[str] = Field(default=None, max_length=500)

    @field_validator("register_id")
    @classmethod
    def normalize_register_id(cls, value: Optional[str]) -> str:
        if value is None:
            return "main"
        cleaned = value.strip().lower()
        return cleaned or "main"

    @field_validator("note")
    @classmethod
    def strip_note(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PosCashMoveRequest(BaseModel):
    register_id: Optional[str] = Field(default="main", max_length=64)
    type: Literal["in", "out"]
    amount: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    reason: str = Field(..., min_length=1, max_length=300)

    @field_validator("register_id")
    @classmethod
    def normalize_register_id(cls, value: Optional[str]) -> str:
        if value is None:
            return "main"
        cleaned = value.strip().lower()
        return cleaned or "main"

    @field_validator("reason")
    @classmethod
    def strip_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Reason cannot be blank")
        return cleaned


class PosCashMoveResponse(BaseModel):
    id: str
    session_id: str
    type: Literal["in", "out"]
    amount: float
    reason: str
    by_name: Optional[str] = None
    created_at: str


class PosSessionCloseRequest(BaseModel):
    register_id: Optional[str] = Field(default="main", max_length=64)
    counted_cash: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    closing_note: Optional[str] = Field(default=None, max_length=500)

    @field_validator("register_id")
    @classmethod
    def normalize_register_id(cls, value: Optional[str]) -> str:
        if value is None:
            return "main"
        cleaned = value.strip().lower()
        return cleaned or "main"

    @field_validator("closing_note")
    @classmethod
    def strip_closing_note(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PosSessionSummary(BaseModel):
    session_id: str
    register_id: str = "main"
    register_name: Optional[str] = None
    status: Literal["open", "closed"]
    opened_by_name: Optional[str] = None
    closed_by_name: Optional[str] = None
    opened_at: str
    closed_at: Optional[str] = None
    opening_cash: float
    opening_note: Optional[str] = None
    closing_note: Optional[str] = None
    order_count: int = 0
    refund_count: int = 0
    total_sales: float = 0.0
    total_tax: float = 0.0
    total_discount: float = 0.0
    total_refunds: float = 0.0
    net_sales: float = 0.0
    cash_sales: float = 0.0
    card_sales: float = 0.0
    bank_sales: float = 0.0
    digital_sales: float = 0.0
    cash_refunds: float = 0.0
    card_refunds: float = 0.0
    bank_refunds: float = 0.0
    digital_refunds: float = 0.0
    cash_in: float = 0.0
    cash_out: float = 0.0
    expected_cash: float = 0.0
    counted_cash: Optional[float] = None
    cash_difference: Optional[float] = None
    cash_moves: list[PosCashMoveResponse] = Field(default_factory=list)


class PosRefundItemCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)


class PosRefundRequest(BaseModel):
    invoice_id: UUID
    items: list[PosRefundItemCreate] = Field(..., min_length=1)
    refund_method: Literal["cash", "card", "bank", "digital"] = "cash"
    register_id: Optional[str] = Field(default=None, max_length=64)
    reason: Optional[str] = Field(default=None, max_length=500)

    @field_validator("reason", "register_id")
    @classmethod
    def strip_reason(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PosRefundItemReceipt(BaseModel):
    product_id: str
    description: str
    qty: float
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    refund_line_total: float


class PosRefundReceiptResponse(BaseModel):
    refund_number: str
    invoice_id: str
    invoice_number: str
    session_id: Optional[str] = None
    customer_name: str
    cashier_name: Optional[str] = None
    refund_method: str
    reason: Optional[str] = None
    created_at: str
    subtotal: float
    cgst_total: float = 0.0
    sgst_total: float = 0.0
    igst_total: float = 0.0
    tax_total: float = 0.0
    refund_total: float
    items: list[PosRefundItemReceipt] = Field(default_factory=list)


# --- Stage 14.2: Multi-Register, Pricelists, Promotions, Loyalty, Variants, Tables ---


class PosRegisterUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=1, max_length=100)
    location: Optional[str] = Field(default=None, max_length=150)
    mode: Literal["retail", "restaurant"] = "retail"
    active: bool = True

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Register name cannot be blank")
        return cleaned


class PosRegisterResponse(BaseModel):
    id: str
    name: str
    location: Optional[str] = None
    mode: Literal["retail", "restaurant"] = "retail"
    active: bool = True
    has_open_session: bool = False


class PosPricelistUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=1, max_length=100)
    discount_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=100)
    customer_tier: Optional[str] = Field(default="retail", max_length=40)
    overrides: dict[str, Decimal] = Field(default_factory=dict)
    active: bool = True


class PosPricelistResponse(BaseModel):
    id: str
    name: str
    discount_pct: float = 0.0
    customer_tier: str = "retail"
    overrides: dict[str, float] = Field(default_factory=dict)
    active: bool = True


class PosPromotionUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    kind: Literal["coupon", "gift_card"] = "coupon"
    code: str = Field(..., min_length=2, max_length=48)
    type: Literal["percent", "fixed"] = "percent"
    value: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    min_order: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)
    issued_to: Optional[str] = Field(default=None, max_length=150)
    expiry: Optional[str] = Field(default=None, max_length=32)
    active: bool = True

    @field_validator("code")
    @classmethod
    def upper_code(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if len(cleaned) < 2:
            raise ValueError("Code must be at least 2 characters")
        return cleaned


class PosPromotionResponse(BaseModel):
    id: str
    kind: Literal["coupon", "gift_card"]
    code: str
    type: Literal["percent", "fixed"] = "percent"
    value: float
    balance: Optional[float] = None
    min_order: float = 0.0
    issued_to: Optional[str] = None
    expiry: Optional[str] = None
    active: bool = True


class PosPromotionValidateRequest(BaseModel):
    code: str = Field(..., min_length=1, max_length=64)
    order_subtotal: Decimal = Field(default=Decimal("0.00"), ge=0)

    @field_validator("code")
    @classmethod
    def upper_code(cls, value: str) -> str:
        return value.strip().upper()


class PosPromotionValidateResponse(BaseModel):
    valid: bool
    kind: Optional[Literal["coupon", "gift_card"]] = None
    code: str
    discount_amount: float = 0.0
    balance: Optional[float] = None
    message: str


class PosLoyaltyResponse(BaseModel):
    customer_id: str
    customer_name: Optional[str] = None
    points_balance: int = 0
    total_earned: int = 0
    total_redeemed: int = 0
    earn_rate_per_100: int = 1
    redeem_value_per_point: float = 1.0


class PosVariantOption(BaseModel):
    label: str = Field(..., min_length=1, max_length=100)
    price_delta: Decimal = Field(default=Decimal("0.00"), max_digits=12, decimal_places=2)


class PosCatalogMetaUpsertRequest(BaseModel):
    product_id: UUID
    variants: list[PosVariantOption] = Field(default_factory=list)
    combo_items: list[str] = Field(default_factory=list)


class PosCatalogMetaEntry(BaseModel):
    product_id: str
    variants: list[dict] = Field(default_factory=list)
    combo_items: list[str] = Field(default_factory=list)


class PosTableUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=1, max_length=40)
    floor: Optional[str] = Field(default="Main Floor", max_length=80)
    seats: int = Field(default=4, ge=1, le=50)
    status: Literal["free", "occupied", "reserved"] = "free"


class PosTableResponse(BaseModel):
    id: str
    name: str
    floor: str = "Main Floor"
    seats: int = 4
    status: Literal["free", "occupied", "reserved"] = "free"


# =========================================================
# Stage 15: Full Odoo-Grade Purchases & Procurement Workflow
# =========================================================

ProcurementStatus = Literal[
    "rfq",
    "sent",
    "pending_approval",
    "confirmed",
    "partially_received",
    "received",
    "billed",
    "locked",
    "cancelled",
]


class ProcurementItemCreate(BaseModel):
    product_id: UUID
    description: Optional[str] = Field(default=None, max_length=250)
    ordered_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    tax_rate: Optional[Decimal] = Field(default=None, ge=0, le=100)
    discount_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=100)


class ProcurementOrderCreate(BaseModel):
    supplier_id: UUID
    currency_code: Optional[str] = Field(default=None, max_length=10)
    expected_delivery_date: Optional[str] = Field(default=None, max_length=32)
    payment_terms: Optional[str] = Field(default=None, max_length=120)
    landed_cost_estimate: Decimal = Field(default=Decimal("0.00"), ge=0)
    approval_limit: Optional[Decimal] = Field(default=None, ge=0)
    agreement_id: Optional[UUID] = None
    is_dropship: bool = False
    customer_id: Optional[UUID] = None
    dropship_address: Optional[str] = Field(default=None, max_length=500)
    linked_invoice_id: Optional[UUID] = None
    notes: Optional[str] = Field(default=None, max_length=1000)
    items: list[ProcurementItemCreate] = Field(..., min_length=1)

    @field_validator("notes", "payment_terms", "expected_delivery_date", "currency_code", "dropship_address")
    @classmethod
    def strip_opt(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ProcurementStateUpdate(BaseModel):
    status: ProcurementStatus
    note: Optional[str] = Field(default=None, max_length=500)


class ProcurementReceiveItem(BaseModel):
    product_id: UUID
    receive_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    lot_note: Optional[str] = Field(default=None, max_length=200)


class ProcurementReceiveRequest(BaseModel):
    items: list[ProcurementReceiveItem] = Field(..., min_length=1)
    note: Optional[str] = Field(default=None, max_length=500)


class ProcurementReturnItem(BaseModel):
    product_id: UUID
    return_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    reason: Optional[str] = Field(default=None, max_length=300)


class ProcurementReturnRequest(BaseModel):
    items: list[ProcurementReturnItem] = Field(..., min_length=1)
    note: Optional[str] = Field(default=None, max_length=500)


class ProcurementLandedCostRequest(BaseModel):
    freight: Decimal = Field(default=Decimal("0.00"), ge=0)
    customs: Decimal = Field(default=Decimal("0.00"), ge=0)
    handling: Decimal = Field(default=Decimal("0.00"), ge=0)
    allocation_method: Literal["by_value", "by_qty"] = "by_value"
    note: Optional[str] = Field(default=None, max_length=300)


class ProcurementCreateBillRequest(BaseModel):
    bill_number: Optional[str] = Field(default=None, max_length=64)
    bill_date: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=1000)


class ProcurementOrderItemResponse(BaseModel):
    product_id: str
    description: str
    sku: Optional[str] = None
    hsn_code: Optional[str] = None
    ordered_qty: float
    received_qty: float = 0.0
    returned_qty: float = 0.0
    billed_qty: float = 0.0
    unit_price: float
    tax_rate: float
    discount_pct: float = 0.0
    taxable_amount: float
    cgst_amount: float = 0.0
    sgst_amount: float = 0.0
    igst_amount: float = 0.0
    landed_cost_allocated: float = 0.0
    line_total: float
    match_status: Literal["matched", "qty_mismatch", "pending_receipt"] = "pending_receipt"


class ProcurementOrderResponse(BaseModel):
    id: str
    po_number: str
    status: ProcurementStatus
    supplier_id: str
    supplier_name: str
    supplier_email: Optional[str] = None
    supplier_phone: Optional[str] = None
    supplier_gstin: Optional[str] = None
    supplier_state_code: Optional[str] = None
    currency_code: str = "INR"
    expected_delivery_date: Optional[str] = None
    payment_terms: Optional[str] = None
    landed_cost_estimate: float = 0.0
    landed_cost_total: float = 0.0
    subtotal: float = 0.0
    cgst_total: float = 0.0
    sgst_total: float = 0.0
    igst_total: float = 0.0
    tax_total: float = 0.0
    grand_total: float = 0.0
    notes: Optional[str] = None
    created_by_name: Optional[str] = None
    approved_by_name: Optional[str] = None
    approved_at: Optional[str] = None
    agreement_id: Optional[str] = None
    agreement_number: Optional[str] = None
    is_dropship: bool = False
    customer_id: Optional[str] = None
    customer_name: Optional[str] = None
    dropship_address: Optional[str] = None
    linked_invoice_id: Optional[str] = None
    budget_status: Literal["within_budget", "warning", "exceeded"] = "within_budget"
    approval_steps: list[dict] = Field(default_factory=list)
    created_at: str
    updated_at: str
    match_status: Literal["matched", "qty_mismatch", "pending_receipt"] = "pending_receipt"
    grn_history: list[dict] = Field(default_factory=list)
    debit_notes: list[dict] = Field(default_factory=list)
    linked_bill_ids: list[str] = Field(default_factory=list)
    landed_cost_details: Optional[dict] = None
    items: list[ProcurementOrderItemResponse] = Field(default_factory=list)


class VendorPricelistUpsertRequest(BaseModel):
    supplier_id: UUID
    product_id: UUID
    unit_price: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    min_qty: Decimal = Field(default=Decimal("1.00"), gt=0, max_digits=12, decimal_places=2)
    lead_time_days: int = Field(default=7, ge=0, le=365)
    currency_code: Optional[str] = Field(default=None, max_length=10)


class VendorPricelistResponse(BaseModel):
    id: str
    supplier_id: str
    supplier_name: Optional[str] = None
    product_id: str
    product_name: Optional[str] = None
    product_sku: Optional[str] = None
    unit_price: float
    min_qty: float = 1.0
    lead_time_days: int = 7
    currency_code: str = "INR"


class ReorderSuggestionResponse(BaseModel):
    product_id: str
    product_name: str
    sku: Optional[str] = None
    stock_qty: float
    low_stock_threshold: float
    suggested_qty: float
    preferred_supplier_id: Optional[str] = None
    preferred_supplier_name: Optional[str] = None
    estimated_unit_price: float
    lead_time_days: Optional[int] = None


# =========================================================
# Stage 15.1: Enterprise Odoo Purchases Pack
# =========================================================


class PurchaseAgreementItemCreate(BaseModel):
    product_id: UUID
    target_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_price: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    tax_rate: Decimal = Field(default=Decimal("18.00"), ge=0, le=100)


class PurchaseAgreementCreate(BaseModel):
    agreement_type: Literal["blanket", "tender"] = "blanket"
    title: str = Field(..., min_length=2, max_length=180)
    supplier_id: Optional[UUID] = None
    valid_from: Optional[str] = Field(default=None, max_length=32)
    valid_until: Optional[str] = Field(default=None, max_length=32)
    payment_terms: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=1000)
    items: list[PurchaseAgreementItemCreate] = Field(..., min_length=1)


class PurchaseAgreementItemResponse(BaseModel):
    product_id: str
    description: str
    target_qty: float
    ordered_qty: float = 0.0
    remaining_qty: float = 0.0
    unit_price: float
    tax_rate: float


class PurchaseAgreementResponse(BaseModel):
    id: str
    agreement_number: str
    agreement_type: Literal["blanket", "tender"]
    title: str
    status: Literal["open", "awarded", "closed"] = "open"
    supplier_id: Optional[str] = None
    supplier_name: Optional[str] = None
    valid_from: Optional[str] = None
    valid_until: Optional[str] = None
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    winning_order_id: Optional[str] = None
    linked_order_ids: list[str] = Field(default_factory=list)
    created_at: str
    items: list[PurchaseAgreementItemResponse] = Field(default_factory=list)


class AgreementCompareResponse(BaseModel):
    agreement_id: str
    agreement_number: str
    title: str
    best_price_order_id: Optional[str] = None
    fastest_delivery_order_id: Optional[str] = None
    quotes: list[dict] = Field(default_factory=list)


class AgreementCreatePoRequest(BaseModel):
    winning_order_id: Optional[UUID] = None
    supplier_id: Optional[UUID] = None
    quantities: dict[str, Decimal] = Field(default_factory=dict)
    expected_delivery_date: Optional[str] = Field(default=None, max_length=32)
    notes: Optional[str] = Field(default=None, max_length=500)


class ApprovalTierRule(BaseModel):
    min_amount: Decimal = Field(..., ge=0)
    required_role: Literal["admin", "owner"]


class ApprovalRulesUpsertRequest(BaseModel):
    tiers: list[ApprovalTierRule] = Field(default_factory=list)
    monthly_budget_cap: Optional[Decimal] = Field(default=None, ge=0)
    warning_pct: int = Field(default=80, ge=10, le=100)


class ApprovalRulesResponse(BaseModel):
    tiers: list[dict] = Field(default_factory=list)
    monthly_budget_cap: Optional[float] = None
    warning_pct: int = 80
    this_month_spend: float = 0.0
    budget_used_pct: Optional[float] = None


class ChatterAttachment(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    url: Optional[str] = Field(default=None, max_length=250000)
    mime_type: Optional[str] = Field(default=None, max_length=100)


class ChatterPostRequest(BaseModel):
    entry_type: Literal["note", "activity", "attachment"] = "note"
    message: str = Field(..., min_length=1, max_length=2000)
    attachment: Optional[ChatterAttachment] = None


class ChatterEntryResponse(BaseModel):
    id: str
    entry_type: str
    message: str
    author_name: Optional[str] = None
    attachment: Optional[dict] = None
    created_at: str


class PurchaseAnalyticsResponse(BaseModel):
    total_spend: float = 0.0
    this_month_spend: float = 0.0
    monthly_budget_cap: Optional[float] = None
    budget_used_pct: Optional[float] = None
    total_orders: int = 0
    on_time_delivery_pct: Optional[float] = None
    avg_lead_time_days: Optional[float] = None
    monthly_spend: list[dict] = Field(default_factory=list)
    top_suppliers: list[dict] = Field(default_factory=list)
    top_products: list[dict] = Field(default_factory=list)
    category_spend: list[dict] = Field(default_factory=list)
    price_variances: list[dict] = Field(default_factory=list)


class RecurringPoCreateRequest(BaseModel):
    id: Optional[UUID] = None
    name: str = Field(..., min_length=2, max_length=150)
    supplier_id: UUID
    frequency: Literal["weekly", "monthly", "quarterly"] = "monthly"
    next_run_date: str = Field(..., min_length=10, max_length=10)
    payment_terms: Optional[str] = Field(default="Net 30", max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)
    active: bool = True
    items: list[ProcurementItemCreate] = Field(..., min_length=1)


class RecurringPoResponse(BaseModel):
    id: str
    name: str
    supplier_id: str
    supplier_name: Optional[str] = None
    frequency: Literal["weekly", "monthly", "quarterly"]
    next_run_date: str
    last_run_date: Optional[str] = None
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    active: bool = True
    created_count: int = 0
    items: list[dict] = Field(default_factory=list)


class RecurringRunDueResponse(BaseModel):
    generated_count: int = 0
    generated_orders: list[dict] = Field(default_factory=list)


# =========================================================
# Stage 16: Enterprise Odoo Sales & CRM Pack (v1.6.0)
# =========================================================

SalesOrderStatus = Literal[
    "draft",
    "sent",
    "pending_approval",
    "confirmed",
    "partially_delivered",
    "delivered",
    "invoiced",
    "locked",
    "cancelled",
]

SalesPaymentTerms = Literal["immediate", "net_15", "net_30", "net_60"]

CrmPipelineStage = Literal[
    "new",
    "contacted",
    "qualified",
    "proposal",
    "negotiation",
    "won",
    "lost",
]


class SalesOrderItemCreate(BaseModel):
    product_id: UUID
    description: Optional[str] = Field(default=None, max_length=250)
    ordered_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    unit_price: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    tax_rate: Optional[Decimal] = Field(default=None, ge=0, le=100)
    discount_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=100)


class SalesOrderCreate(BaseModel):
    customer_id: UUID
    currency_code: Optional[str] = Field(default=None, max_length=8)
    salesperson_id: Optional[UUID] = None
    salesperson_name: Optional[str] = Field(default=None, max_length=120)
    team_id: Optional[str] = Field(default=None, max_length=64)
    team_name: Optional[str] = Field(default=None, max_length=120)
    payment_terms: SalesPaymentTerms = "immediate"
    validity_date: Optional[str] = Field(default=None, max_length=32)
    expected_delivery_date: Optional[str] = Field(default=None, max_length=32)
    pricelist_id: Optional[str] = Field(default=None, max_length=64)
    shipping_address: Optional[str] = Field(default=None, max_length=500)
    place_of_supply: Optional[str] = Field(default=None, max_length=64)
    source_lead_id: Optional[UUID] = None
    notes: Optional[str] = Field(default=None, max_length=1500)
    items: list[SalesOrderItemCreate] = Field(..., min_length=1)

    @field_validator("shipping_address", "notes", "salesperson_name", "team_id", "team_name", "pricelist_id", "place_of_supply")
    @classmethod
    def strip_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class SalesOrderStateUpdate(BaseModel):
    status: SalesOrderStatus
    reason: Optional[str] = Field(default=None, max_length=500)


class SalesOrderItemResponse(BaseModel):
    product_id: str
    description: str
    sku: Optional[str] = None
    hsn_code: Optional[str] = None
    ordered_qty: float
    delivered_qty: float = 0.0
    invoiced_qty: float = 0.0
    returned_qty: float = 0.0
    unit_price: float
    original_unit_price: float
    discount_pct: float = 0.0
    tax_rate: float
    taxable_amount: float
    cgst_amount: float = 0.0
    sgst_amount: float = 0.0
    igst_amount: float = 0.0
    line_total: float


class SalesOrderResponse(BaseModel):
    id: str
    order_number: str
    status: SalesOrderStatus
    customer_id: str
    customer_name: str
    customer_email: Optional[str] = None
    customer_phone: Optional[str] = None
    customer_gstin: Optional[str] = None
    customer_state_code: Optional[str] = None
    currency_code: str = "INR"
    salesperson_id: Optional[str] = None
    salesperson_name: Optional[str] = None
    team_id: Optional[str] = None
    team_name: Optional[str] = None
    payment_terms: str = "immediate"
    validity_date: Optional[str] = None
    expected_delivery_date: Optional[str] = None
    pricelist_id: Optional[str] = None
    pricelist_name: Optional[str] = None
    shipping_address: Optional[str] = None
    place_of_supply: Optional[str] = None
    source_lead_id: Optional[str] = None
    subtotal: float = 0.0
    discount_total: float = 0.0
    max_discount_pct: float = 0.0
    cgst_total: float = 0.0
    sgst_total: float = 0.0
    igst_total: float = 0.0
    tax_total: float = 0.0
    grand_total: float = 0.0
    requires_approval: bool = False
    required_approval_role: Optional[str] = None
    approved_by: Optional[str] = None
    approved_at: Optional[str] = None
    match_status: str = "pending_delivery"
    linked_invoice_ids: list[str] = Field(default_factory=list)
    linked_invoice_numbers: list[str] = Field(default_factory=list)
    deliveries: list[dict] = Field(default_factory=list)
    credit_notes: list[dict] = Field(default_factory=list)
    notes: Optional[str] = None
    created_at: str
    updated_at: Optional[str] = None
    items: list[SalesOrderItemResponse] = Field(default_factory=list)


class SalesDeliverLine(BaseModel):
    product_id: UUID
    deliver_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    lot_note: Optional[str] = Field(default=None, max_length=250)


class SalesDeliverRequest(BaseModel):
    items: list[SalesDeliverLine] = Field(..., min_length=1)
    note: Optional[str] = Field(default=None, max_length=500)


class SalesCreateInvoiceRequest(BaseModel):
    invoice_date: Optional[str] = Field(default=None, max_length=32)
    invoice_mode: Literal["delivered", "ordered"] = "delivered"
    status: Literal["draft", "issued"] = "issued"
    notes: Optional[str] = Field(default=None, max_length=1000)


class SalesCreditNoteLine(BaseModel):
    product_id: UUID
    return_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    reason: Optional[str] = Field(default=None, max_length=300)


class SalesCreditNoteRequest(BaseModel):
    items: list[SalesCreditNoteLine] = Field(..., min_length=1)
    reason: Optional[str] = Field(default=None, max_length=500)


class SalesPricelistUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=2, max_length=120)
    customer_tier: Optional[str] = Field(default=None, max_length=64)
    discount_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=90)
    active: bool = True
    overrides: dict[str, Decimal] = Field(default_factory=dict)


class SalesPricelistResponse(BaseModel):
    id: str
    name: str
    customer_tier: Optional[str] = None
    discount_pct: float = 0.0
    active: bool = True
    overrides: dict[str, float] = Field(default_factory=dict)
    updated_at: Optional[str] = None


class SalesApprovalRulesUpsertRequest(BaseModel):
    max_auto_discount_pct: Decimal = Field(default=Decimal("10.00"), ge=0, le=100)
    max_auto_order_value: Optional[Decimal] = Field(default=None, ge=0)
    owner_discount_threshold_pct: Decimal = Field(default=Decimal("25.00"), ge=0, le=100)
    owner_value_threshold: Optional[Decimal] = Field(default=None, ge=0)


class SalesApprovalRulesResponse(BaseModel):
    max_auto_discount_pct: float = 10.0
    max_auto_order_value: Optional[float] = None
    owner_discount_threshold_pct: float = 25.0
    owner_value_threshold: Optional[float] = None


class SalesTeamUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=2, max_length=120)
    member_ids: list[str] = Field(default_factory=list)
    monthly_target: Decimal = Field(default=Decimal("0.00"), ge=0)
    commission_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=50)
    active: bool = True


class SalesTeamResponse(BaseModel):
    id: str
    name: str
    member_ids: list[str] = Field(default_factory=list)
    member_names: list[str] = Field(default_factory=list)
    monthly_target: float = 0.0
    commission_pct: float = 0.0
    active: bool = True
    updated_at: Optional[str] = None


class SalesChatterAttachment(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    url: Optional[str] = Field(default=None, max_length=250000)
    mime_type: Optional[str] = Field(default=None, max_length=100)


class SalesChatterPostRequest(BaseModel):
    entry_type: Literal["note", "activity", "attachment"] = "note"
    activity_kind: Optional[Literal["call", "email", "meeting", "followup"]] = None
    due_date: Optional[str] = Field(default=None, max_length=32)
    message: str = Field(..., min_length=1, max_length=2000)
    attachment: Optional[SalesChatterAttachment] = None


class SalesChatterEntryResponse(BaseModel):
    id: str
    entity_type: str
    entity_id: str
    entry_type: str
    activity_kind: Optional[str] = None
    due_date: Optional[str] = None
    message: str
    author_name: Optional[str] = None
    attachment: Optional[dict] = None
    created_at: str


class SalesLeadStageUpdate(BaseModel):
    stage: CrmPipelineStage
    probability_pct: Optional[int] = Field(default=None, ge=0, le=100)
    expected_revenue: Optional[Decimal] = Field(default=None, ge=0)
    next_activity: Optional[str] = Field(default=None, max_length=240)
    next_activity_date: Optional[str] = Field(default=None, max_length=32)
    lost_reason: Optional[str] = Field(default=None, max_length=400)


class SalesLeadConvertQuoteRequest(BaseModel):
    items: list[SalesOrderItemCreate] = Field(default_factory=list)
    payment_terms: SalesPaymentTerms = "immediate"
    validity_date: Optional[str] = Field(default=None, max_length=32)
    notes: Optional[str] = Field(default=None, max_length=1000)


class RecurringSalesCreateRequest(BaseModel):
    id: Optional[UUID] = None
    name: str = Field(..., min_length=2, max_length=150)
    customer_id: UUID
    frequency: Literal["weekly", "monthly", "quarterly"] = "monthly"
    next_run_date: str = Field(..., min_length=10, max_length=10)
    payment_terms: SalesPaymentTerms = "net_15"
    notes: Optional[str] = Field(default=None, max_length=500)
    active: bool = True
    items: list[SalesOrderItemCreate] = Field(..., min_length=1)


class RecurringSalesResponse(BaseModel):
    id: str
    name: str
    customer_id: str
    customer_name: Optional[str] = None
    frequency: Literal["weekly", "monthly", "quarterly"]
    next_run_date: str
    last_run_date: Optional[str] = None
    payment_terms: str = "net_15"
    notes: Optional[str] = None
    active: bool = True
    created_count: int = 0
    items: list[dict] = Field(default_factory=list)


class SalesAnalyticsResponse(BaseModel):
    total_revenue: float = 0.0
    invoiced_revenue: float = 0.0
    total_orders: int = 0
    total_quotes: int = 0
    confirmed_orders: int = 0
    win_rate_pct: float = 0.0
    avg_order_value: float = 0.0
    pipeline_raw_value: float = 0.0
    pipeline_weighted_value: float = 0.0
    credit_notes_total: float = 0.0
    estimated_margin: float = 0.0
    estimated_margin_pct: float = 0.0
    monthly_revenue: list[dict] = Field(default_factory=list)
    top_customers: list[dict] = Field(default_factory=list)
    top_products: list[dict] = Field(default_factory=list)
    team_performance: list[dict] = Field(default_factory=list)
    salesperson_performance: list[dict] = Field(default_factory=list)
    crm_stage_breakdown: list[dict] = Field(default_factory=list)


# =========================================================
# Stage 17: Enterprise Odoo Inventory & Products Pack (v1.7.0)
# =========================================================


class WarehouseUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    code: str = Field(..., min_length=1, max_length=24)
    name: str = Field(..., min_length=2, max_length=120)
    address: Optional[str] = Field(default=None, max_length=400)
    locations: list[str] = Field(default_factory=list)
    is_default: bool = False
    active: bool = True

    @field_validator("code")
    @classmethod
    def norm_code(cls, value: str) -> str:
        return value.strip().upper()


class WarehouseResponse(BaseModel):
    id: str
    code: str
    name: str
    address: Optional[str] = None
    locations: list[str] = Field(default_factory=list)
    is_default: bool = False
    active: bool = True
    updated_at: Optional[str] = None


class ProductMetaUpsertRequest(BaseModel):
    product_type: Literal["storable", "consumable", "service"] = "storable"
    barcode: Optional[str] = Field(default=None, max_length=80)
    uom: Optional[str] = Field(default="pcs", max_length=32)
    weight: Optional[Decimal] = Field(default=None, ge=0)
    volume: Optional[Decimal] = Field(default=None, ge=0)
    costing_method: Literal["fifo", "avco", "standard"] = "avco"
    tracking: Literal["none", "lot", "serial"] = "none"
    min_stock: Optional[Decimal] = Field(default=None, ge=0)
    max_stock: Optional[Decimal] = Field(default=None, ge=0)
    preferred_supplier_id: Optional[str] = Field(default=None, max_length=64)
    lead_time_days: Optional[int] = Field(default=None, ge=0, le=365)
    sale_notes: Optional[str] = Field(default=None, max_length=1000)
    purchase_notes: Optional[str] = Field(default=None, max_length=1000)
    accounting_notes: Optional[str] = Field(default=None, max_length=1000)
    attributes: list[dict] = Field(default_factory=list)


class ProductMetaResponse(BaseModel):
    product_id: str
    product_type: str = "storable"
    barcode: Optional[str] = None
    uom: str = "pcs"
    weight: Optional[float] = None
    volume: Optional[float] = None
    costing_method: str = "avco"
    tracking: str = "none"
    min_stock: Optional[float] = None
    max_stock: Optional[float] = None
    preferred_supplier_id: Optional[str] = None
    lead_time_days: Optional[int] = None
    sale_notes: Optional[str] = None
    purchase_notes: Optional[str] = None
    accounting_notes: Optional[str] = None
    attributes: list[dict] = Field(default_factory=list)
    updated_at: Optional[str] = None


class InventoryTransferItemCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    lot_number: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=250)


class InventoryTransferCreate(BaseModel):
    source_warehouse_id: str = Field(..., min_length=1, max_length=64)
    source_location: str = Field(default="WH/Stock", max_length=120)
    dest_warehouse_id: str = Field(..., min_length=1, max_length=64)
    dest_location: str = Field(default="WH/Stock", max_length=120)
    scheduled_date: Optional[str] = Field(default=None, max_length=32)
    notes: Optional[str] = Field(default=None, max_length=500)
    items: list[InventoryTransferItemCreate] = Field(..., min_length=1)


class InventoryTransferValidateRequest(BaseModel):
    status: Literal["ready", "done", "cancelled"] = "done"


class InventoryTransferResponse(BaseModel):
    id: str
    transfer_number: str
    status: Literal["draft", "ready", "done", "cancelled"]
    source_warehouse_id: str
    source_warehouse_name: Optional[str] = None
    source_location: str
    dest_warehouse_id: str
    dest_warehouse_name: Optional[str] = None
    dest_location: str
    scheduled_date: Optional[str] = None
    notes: Optional[str] = None
    items: list[dict] = Field(default_factory=list)
    created_by: Optional[str] = None
    validated_at: Optional[str] = None
    created_at: str


class InventoryAdjustmentCreate(BaseModel):
    product_id: UUID
    warehouse_id: str = Field(default="wh_main", max_length=64)
    counted_qty: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    reason: Literal["cycle_count", "found", "damaged", "audit"] = "cycle_count"
    note: Optional[str] = Field(default=None, max_length=400)


class InventoryAdjustmentResponse(BaseModel):
    id: str
    product_id: str
    product_name: str
    warehouse_id: str
    warehouse_name: Optional[str] = None
    theoretical_qty: float
    counted_qty: float
    diff_qty: float
    variance_value: float
    reason: str
    note: Optional[str] = None
    created_by: Optional[str] = None
    created_at: str


class InventoryScrapCreate(BaseModel):
    product_id: UUID
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    warehouse_id: str = Field(default="wh_main", max_length=64)
    lot_number: Optional[str] = Field(default=None, max_length=80)
    reason: str = Field(..., min_length=2, max_length=400)


class InventoryScrapResponse(BaseModel):
    id: str
    scrap_number: str
    product_id: str
    product_name: str
    qty: float
    unit_cost: float
    loss_value: float
    warehouse_id: str
    warehouse_name: Optional[str] = None
    lot_number: Optional[str] = None
    reason: str
    created_by: Optional[str] = None
    created_at: str


class InventoryLotCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    product_id: UUID
    lot_number: str = Field(..., min_length=1, max_length=80)
    type: Literal["lot", "serial"] = "lot"
    qty: Decimal = Field(default=Decimal("1.00"), ge=0, max_digits=12, decimal_places=2)
    warehouse_id: str = Field(default="wh_main", max_length=64)
    mfg_date: Optional[str] = Field(default=None, max_length=32)
    expiry_date: Optional[str] = Field(default=None, max_length=32)
    warranty_until: Optional[str] = Field(default=None, max_length=32)
    note: Optional[str] = Field(default=None, max_length=400)


class InventoryLotResponse(BaseModel):
    id: str
    product_id: str
    product_name: str
    lot_number: str
    type: Literal["lot", "serial"]
    qty: float
    warehouse_id: str
    warehouse_name: Optional[str] = None
    mfg_date: Optional[str] = None
    expiry_date: Optional[str] = None
    warranty_until: Optional[str] = None
    expiry_status: Literal["ok", "expiring_soon", "expired", "none"] = "none"
    note: Optional[str] = None
    created_at: str


class ReorderRuleUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    product_id: UUID
    warehouse_id: str = Field(default="wh_main", max_length=64)
    min_qty: Decimal = Field(..., ge=0, max_digits=12, decimal_places=2)
    max_qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    multiple_qty: Decimal = Field(default=Decimal("1.00"), gt=0, max_digits=12, decimal_places=2)
    preferred_supplier_id: Optional[str] = Field(default=None, max_length=64)
    auto_trigger: bool = False
    active: bool = True


class ReorderRuleResponse(BaseModel):
    id: str
    product_id: str
    product_name: str
    current_stock: float = 0.0
    warehouse_id: str
    warehouse_name: Optional[str] = None
    min_qty: float
    max_qty: float
    multiple_qty: float = 1.0
    preferred_supplier_id: Optional[str] = None
    preferred_supplier_name: Optional[str] = None
    auto_trigger: bool = False
    active: bool = True
    is_breached: bool = False
    suggested_order_qty: float = 0.0


class ReorderCheckRequest(BaseModel):
    create_rfqs: bool = False


class ReorderCheckResponse(BaseModel):
    breached_count: int = 0
    suggestions: list[dict] = Field(default_factory=list)
    created_rfqs: list[dict] = Field(default_factory=list)


class InventoryChatterAttachment(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    url: Optional[str] = Field(default=None, max_length=250000)
    mime_type: Optional[str] = Field(default=None, max_length=100)


class InventoryChatterPostRequest(BaseModel):
    entry_type: Literal["note", "activity", "attachment"] = "note"
    message: str = Field(..., min_length=1, max_length=2000)
    attachment: Optional[InventoryChatterAttachment] = None


class InventoryChatterEntryResponse(BaseModel):
    id: str
    entity_type: str
    entity_id: str
    entry_type: str
    message: str
    author_name: Optional[str] = None
    attachment: Optional[dict] = None
    created_at: str


class InventoryAnalyticsResponse(BaseModel):
    total_valuation: float = 0.0
    total_retail_value: float = 0.0
    potential_margin: float = 0.0
    total_skus: int = 0
    low_stock_count: int = 0
    out_of_stock_count: int = 0
    expiring_lots_count: int = 0
    expired_lots_count: int = 0
    total_scrap_loss: float = 0.0
    by_product_type: list[dict] = Field(default_factory=list)
    warehouse_summary: list[dict] = Field(default_factory=list)
    slow_moving_items: list[dict] = Field(default_factory=list)


# =========================================================
# Stage 18: Enterprise Odoo Accounting & Finance Pack (v1.8.0)
# =========================================================

AccountType = Literal["asset", "liability", "equity", "income", "expense"]


class AccountUpsertRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=20)
    name: str = Field(..., min_length=2, max_length=120)
    account_type: AccountType
    parent_code: Optional[str] = Field(default=None, max_length=20)
    is_active: bool = True

    @field_validator("code")
    @classmethod
    def norm_code(cls, value: str) -> str:
        return value.strip().upper()


class AccountResponse(BaseModel):
    code: str
    name: str
    account_type: AccountType
    parent_code: Optional[str] = None
    is_system: bool = False
    is_active: bool = True


class JournalResponse(BaseModel):
    code: str
    name: str
    journal_type: str


class JournalLineCreate(BaseModel):
    account_code: str = Field(..., min_length=2, max_length=20)
    partner_name: Optional[str] = Field(default=None, max_length=150)
    label: Optional[str] = Field(default=None, max_length=250)
    debit: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    credit: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)


class JournalEntryCreate(BaseModel):
    journal_code: str = Field(default="MISC", max_length=16)
    entry_date: str = Field(..., min_length=10, max_length=10)
    reference: Optional[str] = Field(default=None, max_length=120)
    narration: Optional[str] = Field(default=None, max_length=600)
    lines: list[JournalLineCreate] = Field(..., min_length=2)
    post_immediately: bool = False


class JournalEntryResponse(BaseModel):
    id: str
    entry_number: str
    journal_code: str
    entry_date: str
    reference: Optional[str] = None
    narration: Optional[str] = None
    status: Literal["draft", "posted", "reversed"]
    total_debit: float = 0.0
    total_credit: float = 0.0
    reversal_of_id: Optional[str] = None
    reversed_by_id: Optional[str] = None
    lines: list[dict] = Field(default_factory=list)
    created_by: Optional[str] = None
    posted_at: Optional[str] = None
    created_at: str


class BankAccountUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=2, max_length=120)
    bank_name: Optional[str] = Field(default=None, max_length=120)
    account_number_last4: Optional[str] = Field(default=None, max_length=8)
    ifsc_or_swift: Optional[str] = Field(default=None, max_length=32)
    currency: str = Field(default="INR", max_length=8)
    opening_balance: Decimal = Field(default=Decimal("0.00"), max_digits=14, decimal_places=2)
    account_code: str = Field(default="1010", max_length=20)
    is_active: bool = True


class BankAccountResponse(BaseModel):
    id: str
    name: str
    bank_name: Optional[str] = None
    account_number_last4: Optional[str] = None
    ifsc_or_swift: Optional[str] = None
    currency: str = "INR"
    opening_balance: float = 0.0
    current_balance: float = 0.0
    unmatched_count: int = 0
    account_code: str = "1010"
    is_active: bool = True


class BankStatementLineInput(BaseModel):
    bank_account_id: str = Field(..., min_length=1, max_length=64)
    tx_date: str = Field(..., min_length=10, max_length=10)
    description: str = Field(..., min_length=1, max_length=250)
    reference: Optional[str] = Field(default=None, max_length=120)
    amount: Decimal = Field(..., max_digits=14, decimal_places=2)


class BankStatementBatchCreate(BaseModel):
    lines: list[BankStatementLineInput] = Field(..., min_length=1)


class BankStatementLineResponse(BaseModel):
    id: str
    bank_account_id: str
    bank_account_name: Optional[str] = None
    tx_date: str
    description: str
    reference: Optional[str] = None
    amount: float
    status: Literal["unmatched", "matched"] = "unmatched"
    matched_type: Optional[str] = None
    matched_ref: Optional[str] = None
    matched_note: Optional[str] = None
    reconciled_at: Optional[str] = None
    created_at: str


class BankReconcileRequest(BaseModel):
    match_type: Literal["invoice", "purchase_bill", "payment", "expense", "manual_account"]
    match_id: Optional[str] = Field(default=None, max_length=80)
    match_ref: Optional[str] = Field(default=None, max_length=120)
    account_code: Optional[str] = Field(default=None, max_length=20)
    note: Optional[str] = Field(default=None, max_length=300)


class FixedAssetCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    category: str = Field(default="Equipment", max_length=80)
    purchase_date: str = Field(..., min_length=10, max_length=10)
    cost: Decimal = Field(..., gt=0, max_digits=14, decimal_places=2)
    salvage_value: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    useful_life_months: int = Field(..., ge=1, le=600)
    asset_account_code: str = Field(default="1500", max_length=20)
    dep_expense_code: str = Field(default="5200", max_length=20)
    status: Literal["active", "disposed"] = "active"


class FixedAssetResponse(BaseModel):
    id: str
    name: str
    category: str
    purchase_date: str
    cost: float
    salvage_value: float
    useful_life_months: int
    monthly_depreciation: float
    accumulated_depreciation: float
    book_value: float
    asset_account_code: str
    dep_expense_code: str
    status: str = "active"
    periods_posted: int = 0
    created_at: str


class RecurringJournalCreate(BaseModel):
    id: Optional[UUID] = None
    name: str = Field(..., min_length=2, max_length=150)
    journal_code: str = Field(default="MISC", max_length=16)
    frequency: Literal["weekly", "monthly", "quarterly"] = "monthly"
    next_run_date: str = Field(..., min_length=10, max_length=10)
    narration: Optional[str] = Field(default=None, max_length=400)
    active: bool = True
    lines: list[JournalLineCreate] = Field(..., min_length=2)


class RecurringJournalResponse(BaseModel):
    id: str
    name: str
    journal_code: str
    frequency: str
    next_run_date: str
    last_run_date: Optional[str] = None
    narration: Optional[str] = None
    active: bool = True
    created_count: int = 0
    lines: list[dict] = Field(default_factory=list)


class FiscalLockRequest(BaseModel):
    lock_date: Optional[str] = Field(default=None, max_length=10)
    note: Optional[str] = Field(default=None, max_length=300)


class FiscalLockResponse(BaseModel):
    lock_date: Optional[str] = None
    note: Optional[str] = None
    updated_by: Optional[str] = None
    updated_at: Optional[str] = None


class AccountingChatterAttachment(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    url: Optional[str] = Field(default=None, max_length=250000)


class AccountingChatterPostRequest(BaseModel):
    entry_type: Literal["note", "attachment"] = "note"
    message: str = Field(..., min_length=1, max_length=2000)
    attachment: Optional[AccountingChatterAttachment] = None


class AccountingChatterEntryResponse(BaseModel):
    id: str
    entity_id: str
    entry_type: str
    message: str
    author_name: Optional[str] = None
    attachment: Optional[dict] = None
    created_at: str


# =========================================================
# Stage 19: Enterprise Odoo HR, Payroll & Attendance (v1.9.0)
# =========================================================

EmploymentType = Literal["full_time", "part_time", "contract", "intern"]
EmployeeStatus = Literal["active", "on_leave", "terminated"]


class DepartmentUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=2, max_length=120)
    code: str = Field(..., min_length=1, max_length=24)
    manager_id: Optional[str] = Field(default=None, max_length=64)
    monthly_budget: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    active: bool = True

    @field_validator("code")
    @classmethod
    def norm_dept_code(cls, value: str) -> str:
        return value.strip().upper()


class DepartmentResponse(BaseModel):
    id: str
    name: str
    code: str
    manager_id: Optional[str] = None
    monthly_budget: float = 0.0
    active: bool = True
    headcount: int = 0


class SalaryStructure(BaseModel):
    basic: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    hra: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    allowances: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    pf_employee: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    esi_employee: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    professional_tax: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    tds_tax: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    other_deductions: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=14, decimal_places=2)
    overtime_hourly_rate: Decimal = Field(default=Decimal("0.00"), ge=0, max_digits=12, decimal_places=2)


class EmployeeCreate(BaseModel):
    emp_code: Optional[str] = Field(default=None, max_length=32)
    full_name: str = Field(..., min_length=2, max_length=140)
    email: Optional[str] = Field(default=None, max_length=180)
    phone: Optional[str] = Field(default=None, max_length=40)
    department_id: str = Field(default="dept_general", max_length=64)
    job_title: Optional[str] = Field(default=None, max_length=120)
    manager_id: Optional[str] = Field(default=None, max_length=64)
    employment_type: EmploymentType = "full_time"
    joining_date: Optional[str] = Field(default=None, max_length=32)
    status: EmployeeStatus = "active"
    work_shift_hours: Decimal = Field(default=Decimal("8.00"), gt=0, le=24)
    bank_name: Optional[str] = Field(default=None, max_length=120)
    account_number_last4: Optional[str] = Field(default=None, max_length=8)
    ifsc_or_swift: Optional[str] = Field(default=None, max_length=32)
    tax_id_pan: Optional[str] = Field(default=None, max_length=40)
    uan_pf: Optional[str] = Field(default=None, max_length=40)
    esi_number: Optional[str] = Field(default=None, max_length=40)
    emergency_contact: Optional[str] = Field(default=None, max_length=120)
    salary_structure: SalaryStructure = Field(default_factory=SalaryStructure)


class EmployeeUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=140)
    email: Optional[str] = Field(default=None, max_length=180)
    phone: Optional[str] = Field(default=None, max_length=40)
    department_id: Optional[str] = Field(default=None, max_length=64)
    job_title: Optional[str] = Field(default=None, max_length=120)
    manager_id: Optional[str] = Field(default=None, max_length=64)
    employment_type: Optional[EmploymentType] = None
    joining_date: Optional[str] = Field(default=None, max_length=32)
    status: Optional[EmployeeStatus] = None
    work_shift_hours: Optional[Decimal] = Field(default=None, gt=0, le=24)
    bank_name: Optional[str] = Field(default=None, max_length=120)
    account_number_last4: Optional[str] = Field(default=None, max_length=8)
    ifsc_or_swift: Optional[str] = Field(default=None, max_length=32)
    tax_id_pan: Optional[str] = Field(default=None, max_length=40)
    uan_pf: Optional[str] = Field(default=None, max_length=40)
    esi_number: Optional[str] = Field(default=None, max_length=40)
    emergency_contact: Optional[str] = Field(default=None, max_length=120)
    salary_structure: Optional[SalaryStructure] = None


class EmployeeResponse(BaseModel):
    id: str
    emp_code: str
    full_name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    department_id: str
    department_name: Optional[str] = None
    job_title: Optional[str] = None
    manager_id: Optional[str] = None
    employment_type: str = "full_time"
    joining_date: Optional[str] = None
    status: str = "active"
    work_shift_hours: float = 8.0
    bank_name: Optional[str] = None
    account_number_last4: Optional[str] = None
    ifsc_or_swift: Optional[str] = None
    tax_id_pan: Optional[str] = None
    uan_pf: Optional[str] = None
    esi_number: Optional[str] = None
    emergency_contact: Optional[str] = None
    salary_structure: dict = Field(default_factory=dict)
    created_at: str


class AttendanceCheckInRequest(BaseModel):
    employee_id: UUID
    work_date: Optional[str] = Field(default=None, max_length=10)
    shift_start: Optional[str] = Field(default=None, max_length=16)
    note: Optional[str] = Field(default=None, max_length=300)


class AttendanceCheckOutRequest(BaseModel):
    employee_id: UUID
    work_date: Optional[str] = Field(default=None, max_length=10)
    note: Optional[str] = Field(default=None, max_length=300)


class AttendanceManualRequest(BaseModel):
    employee_id: UUID
    work_date: str = Field(..., min_length=10, max_length=10)
    status: Literal["present", "absent", "half_day", "late", "holiday", "leave"] = "present"
    worked_hours: Decimal = Field(default=Decimal("8.00"), ge=0, le=24)
    overtime_hours: Decimal = Field(default=Decimal("0.00"), ge=0, le=16)
    note: Optional[str] = Field(default=None, max_length=300)


class LeaveTypeUpsertRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=2, max_length=80)
    code: str = Field(..., min_length=1, max_length=16)
    annual_quota: Decimal = Field(default=Decimal("12.00"), ge=0, le=365)
    is_paid: bool = True
    active: bool = True


class LeaveRequestCreate(BaseModel):
    employee_id: UUID
    leave_type_id: str = Field(..., min_length=1, max_length=64)
    from_date: str = Field(..., min_length=10, max_length=10)
    to_date: str = Field(..., min_length=10, max_length=10)
    half_day: bool = False
    reason: Optional[str] = Field(default=None, max_length=500)


class LeaveActionRequest(BaseModel):
    action: Literal["approved", "refused"]
    comment: Optional[str] = Field(default=None, max_length=400)


class PayrollRunCreateRequest(BaseModel):
    month: str = Field(..., min_length=7, max_length=7)
    employee_ids: list[str] = Field(default_factory=list)
    bonus_map: dict[str, Decimal] = Field(default_factory=dict)
    notes: Optional[str] = Field(default=None, max_length=500)


class PayrollRunStateRequest(BaseModel):
    status: Literal["confirmed", "paid"]


class HrExpenseClaimCreate(BaseModel):
    employee_id: UUID
    category: str = Field(..., min_length=2, max_length=80)
    expense_date: str = Field(..., min_length=10, max_length=10)
    amount: Decimal = Field(..., gt=0, max_digits=14, decimal_places=2)
    description: str = Field(..., min_length=2, max_length=500)
    receipt_url: Optional[str] = Field(default=None, max_length=500)


class HrExpenseActionRequest(BaseModel):
    action: Literal["approved", "refused", "reimbursed"]
    reimburse_via: Optional[Literal["direct_bank", "next_payroll"]] = None
    comment: Optional[str] = Field(default=None, max_length=400)


class HrChatterAttachment(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    url: Optional[str] = Field(default=None, max_length=250000)


class HrChatterPostRequest(BaseModel):
    entry_type: Literal["note", "attachment"] = "note"
    message: str = Field(..., min_length=1, max_length=2000)
    attachment: Optional[HrChatterAttachment] = None


# =========================================================
# Stage 20: SaaS Subscriptions & Billing (v2.0.0)
# =========================================================

BillingPlanId = Literal["free", "pro", "business"]
BillingCycle = Literal["monthly", "annual"]
BillingCurrency = Literal["INR", "USD"]
BillingProvider = Literal["razorpay", "stripe"]


class BillingCheckoutCreateRequest(BaseModel):
    plan_id: BillingPlanId
    billing_cycle: BillingCycle = "monthly"
    currency: BillingCurrency = "INR"
    provider: BillingProvider = "razorpay"
    success_url: Optional[str] = Field(default=None, max_length=500)
    cancel_url: Optional[str] = Field(default=None, max_length=500)


class BillingCheckoutVerifyRequest(BaseModel):
    checkout_id: str = Field(..., min_length=2, max_length=150)
    plan_id: BillingPlanId
    billing_cycle: BillingCycle = "monthly"
    currency: BillingCurrency = "INR"
    provider: BillingProvider = "razorpay"
    payment_id: Optional[str] = Field(default=None, max_length=150)
    signature: Optional[str] = Field(default=None, max_length=300)


class BillingCancelRequest(BaseModel):
    immediate: bool = False
    reason: Optional[str] = Field(default=None, max_length=400)


# =========================================================
# Stage 21: Complete Enterprise Odoo Manufacturing (MRP) (v2.1.0)
# =========================================================

MrpBomType = Literal["manufacture", "kit"]
MrpOrderState = Literal["draft", "confirmed", "in_progress", "done", "cancelled"]
MrpWorkOrderState = Literal["pending", "in_progress", "paused", "done", "cancelled"]
MrpWorkOrderAction = Literal["start", "pause", "done"]


class MrpWorkCenterRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=80)
    code: str = Field(..., min_length=1, max_length=40)
    name: str = Field(..., min_length=1, max_length=120)
    capacity_per_hour: Decimal = Field(default=Decimal("10.00"), gt=0)
    cost_per_hour: Decimal = Field(default=Decimal("0.00"), ge=0)
    efficiency_pct: Decimal = Field(default=Decimal("100.00"), gt=0, le=500)
    active: bool = True
    notes: Optional[str] = Field(default=None, max_length=500)


class MrpBomComponent(BaseModel):
    product_id: str = Field(..., min_length=1, max_length=80)
    qty: Decimal = Field(..., gt=0)
    unit_cost: Optional[Decimal] = Field(default=None, ge=0)
    scrap_pct: Decimal = Field(default=Decimal("0.00"), ge=0, le=100)


class MrpBomOperation(BaseModel):
    seq: int = Field(default=10, ge=1, le=9999)
    name: str = Field(..., min_length=1, max_length=120)
    work_center_id: Optional[str] = Field(default=None, max_length=80)
    duration_mins: Decimal = Field(default=Decimal("30.00"), gt=0)


class MrpBomCreateRequest(BaseModel):
    bom_code: Optional[str] = Field(default=None, max_length=40)
    product_id: str = Field(..., min_length=1, max_length=80)
    quantity: Decimal = Field(default=Decimal("1.00"), gt=0)
    bom_type: MrpBomType = "manufacture"
    components: list[MrpBomComponent] = Field(default_factory=list)
    operations: list[MrpBomOperation] = Field(default_factory=list)
    active: bool = True
    notes: Optional[str] = Field(default=None, max_length=1000)


class MrpBomUpdateRequest(BaseModel):
    bom_code: Optional[str] = Field(default=None, max_length=40)
    product_id: Optional[str] = Field(default=None, max_length=80)
    quantity: Optional[Decimal] = Field(default=None, gt=0)
    bom_type: Optional[MrpBomType] = None
    components: Optional[list[MrpBomComponent]] = None
    operations: Optional[list[MrpBomOperation]] = None
    active: Optional[bool] = None
    notes: Optional[str] = Field(default=None, max_length=1000)


class MrpOrderCreateRequest(BaseModel):
    bom_id: Optional[str] = Field(default=None, max_length=80)
    product_id: Optional[str] = Field(default=None, max_length=80)
    qty_to_produce: Decimal = Field(..., gt=0)
    scheduled_date: Optional[str] = Field(default=None, max_length=32)
    responsible: Optional[str] = Field(default=None, max_length=120)
    source_reference: Optional[str] = Field(default=None, max_length=120)
    components: Optional[list[MrpBomComponent]] = None
    operations: Optional[list[MrpBomOperation]] = None
    notes: Optional[str] = Field(default=None, max_length=1000)


class MrpOrderStateRequest(BaseModel):
    state: MrpOrderState
    note: Optional[str] = Field(default=None, max_length=500)


class MrpOrderProduceRequest(BaseModel):
    qty_to_produce: Optional[Decimal] = Field(default=None, gt=0)
    actual_labor_cost: Optional[Decimal] = Field(default=None, ge=0)
    lot_note: Optional[str] = Field(default=None, max_length=200)
    note: Optional[str] = Field(default=None, max_length=500)


class MrpWorkOrderActionRequest(BaseModel):
    action: MrpWorkOrderAction
    actual_duration_mins: Optional[Decimal] = Field(default=None, ge=0)
    operator_name: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)


class MrpUnbuildCreateRequest(BaseModel):
    mo_id: Optional[str] = Field(default=None, max_length=80)
    bom_id: Optional[str] = Field(default=None, max_length=80)
    product_id: Optional[str] = Field(default=None, max_length=80)
    qty: Decimal = Field(..., gt=0)
    reason: Optional[str] = Field(default=None, max_length=500)


class MrpChatterAttachment(BaseModel):
    filename: str = Field(..., min_length=1, max_length=200)
    url: Optional[str] = Field(default=None, max_length=1000)
    mime_type: Optional[str] = Field(default=None, max_length=120)


class MrpChatterPostRequest(BaseModel):
    entry_type: Literal["note", "attachment"] = "note"
    message: str = Field(..., min_length=1, max_length=2000)
    attachment: Optional[MrpChatterAttachment] = None










