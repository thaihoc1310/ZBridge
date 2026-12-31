import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator


def _require_aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        raise ValueError("Thời điểm phải kèm múi giờ.")
    return value and value.astimezone(UTC)


class MaterialCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class MaterialUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class LineInput(BaseModel):
    id: uuid.UUID | None = None
    material_id: uuid.UUID
    thickness_mm: Decimal = Field(gt=0, max_digits=7, decimal_places=3)
    quantity: int = Field(ge=1, le=1_000_000)
    note: str | None = Field(default=None, max_length=2000)


class OrderCreate(BaseModel):
    client_token: uuid.UUID
    # A customer from the list, or a walk-in typed by name: exactly one.
    customer_id: uuid.UUID | None = None
    customer_name: str | None = Field(default=None, max_length=255)
    ordered_on: date | None = None  # defaults to today in Vietnam
    due_on: date | None = None
    priority: int = Field(default=0, ge=0, le=2)  # 0 thường, 1 ưu tiên, 2 gấp
    note: str | None = Field(default=None, max_length=2000)
    lines: list[LineInput] = Field(min_length=1, max_length=200)
    file_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def _one_customer(self):
        if (self.customer_id is None) == (self.customer_name is None):
            raise ValueError("Cần đúng một trong customer_id hoặc customer_name.")
        return self


class OrderRevise(BaseModel):
    # The order's content_version the form was loaded from.
    expected_version: int
    # Either one changes the customer (refused once someone holds a line); neither keeps it.
    customer_id: uuid.UUID | None = None
    customer_name: str | None = Field(default=None, max_length=255)
    # The fields below are only applied when present in the body; due_on null clears the due day.
    ordered_on: date | None = None
    due_on: date | None = None
    priority: int | None = Field(default=None, ge=0, le=2)
    note: str | None = Field(default=None, max_length=2000)
    lines: list[LineInput] = Field(min_length=1, max_length=200)
    # None keeps the attached drawings: only an explicit list replaces them.
    file_ids: list[uuid.UUID] | None = Field(default=None, max_length=100)
    reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _one_customer(self):
        if self.customer_id is not None and self.customer_name is not None:
            raise ValueError("Chỉ gửi một trong customer_id hoặc customer_name.")
        return self


class OrderRecall(BaseModel):
    expected_version: int
    reason: str | None = Field(default=None, max_length=1000)


class CompleteRequest(BaseModel):
    # The order's content_version on the cutter's screen; a newer edit refuses the Xong.
    content_version: int | None = None


class AcknowledgeChanges(BaseModel):
    # created_at of the newest edit the cutter was shown; later edits stay unread.
    until: datetime | None = None

    _aware = field_validator("until")(_require_aware)


class AssignRequest(BaseModel):
    user_id: uuid.UUID


class ClaimRequest(BaseModel):
    line_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    content_version: int | None = None


class MaterialResponse(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool


class CustomerOption(BaseModel):
    id: uuid.UUID
    name: str


class Worker(BaseModel):
    id: uuid.UUID
    name: str
    #: Lines this account holds right now on open orders.
    holding: int


class FileResponse(BaseModel):
    id: uuid.UUID
    name: str
    size_bytes: int
    sha256: str
    kind: Literal["dxf", "dwg", "pdf", "image", "other"]
    created_at: datetime


class Person(BaseModel):
    id: uuid.UUID | None
    name: str


class LineResponse(BaseModel):
    id: uuid.UUID
    no: int
    material_id: uuid.UUID
    material_name: str
    thickness_mm: float
    quantity: int
    note: str | None
    status: Literal["OPEN", "CLAIMED", "DONE"]
    claimed_by: Person | None
    claimed_at: datetime | None
    completed_at: datetime | None
    completed_by: Person | None
    recall_acknowledged_at: datetime | None
    mine: bool


class Progress(BaseModel):
    lines_total: int
    lines_done: int
    lines_claimed: int
    lines_open: int
    qty_total: int
    qty_done: int


class CustomerRef(BaseModel):
    id: uuid.UUID | None  # None for a walk-in customer
    name: str


class OrderResponse(BaseModel):
    id: uuid.UUID
    number: int
    code: str
    status: Literal["OPEN", "DONE", "RECALLED"]
    version: int
    content_version: int
    customer: CustomerRef
    ordered_on: date
    due_on: date | None
    priority: int
    note: str | None
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None
    recalled_at: datetime | None
    created_by: Person
    recalled_by: Person | None
    recall_reason: str | None
    lines: list[LineResponse]
    files: list[FileResponse]
    progress: Progress


class FacetMaterial(BaseModel):
    id: uuid.UUID
    name: str
    count: int


class FacetThickness(BaseModel):
    value: float
    count: int


class Facets(BaseModel):
    materials: list[FacetMaterial]
    thicknesses: list[FacetThickness]


class TabCounts(BaseModel):
    open: int
    mine: int


class OrderListResponse(BaseModel):
    items: list[OrderResponse]
    total: int
    page: int
    page_size: int
    tab_counts: TabCounts
    facets: Facets


class EventResponse(BaseModel):
    id: uuid.UUID
    type: str
    line_no: int | None
    actor: Person
    data: dict[str, Any]
    created_at: datetime


class StopLine(BaseModel):
    id: uuid.UUID
    no: int
    material_name: str
    thickness_mm: float
    quantity: int


class ChangeNotice(BaseModel):
    order_id: uuid.UUID
    code: str
    customer_name: str
    events: list[EventResponse]
    #: The user's own lines in this order, so a banner can name a việc by what it is.
    lines: list[StopLine] = []


class StopRequest(BaseModel):
    order_id: uuid.UUID
    code: str
    customer_name: str
    recall_reason: str | None
    recalled_by: Person | None
    recalled_at: datetime
    lines: list[StopLine]


class DrawingText(BaseModel):
    id: str = Field(min_length=1, max_length=12)
    text: str = Field(max_length=1000)
    x: int
    y: int


class DrawingReadRequest(BaseModel):
    """A drawing the label reader was unsure about: its picture and its texts."""

    file_name: str = Field(min_length=1, max_length=255)
    # About 4 MB of PNG at most; a 2000 px line drawing is a few hundred KB.
    image: str = Field(
        max_length=5_500_000, pattern=r"^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$"
    )
    texts: list[DrawingText] = Field(max_length=600)


class DrawingReadStarted(BaseModel):
    id: uuid.UUID


class DrawingPart(BaseModel):
    quantity_text: str
    spec_texts: list[str]
    thickness_mm: float
    quantity: int


class DrawingReading(BaseModel):
    status: Literal["PROCESSING", "SUCCEEDED", "FAILED"]
    parts: list[DrawingPart] = []
