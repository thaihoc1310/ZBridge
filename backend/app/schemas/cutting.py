import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


def _require_aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        raise ValueError("Thời điểm phải kèm múi giờ.")
    return value and value.astimezone(UTC)


class MaterialCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class MaterialUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    is_active: bool | None = None


class LineInput(BaseModel):
    id: uuid.UUID | None = None
    material_id: uuid.UUID
    thickness_mm: Decimal = Field(gt=0, max_digits=7, decimal_places=3)
    quantity: int = Field(ge=1, le=1_000_000)
    note: str | None = Field(default=None, max_length=2000)


class OrderCreate(BaseModel):
    client_token: uuid.UUID
    customer_id: uuid.UUID
    due_at: datetime | None = None
    lines: list[LineInput] = Field(min_length=1, max_length=200)
    file_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)

    _aware = field_validator("due_at")(_require_aware)


class OrderRevise(BaseModel):
    # The order's content_version the form was loaded from.
    expected_version: int
    customer_id: uuid.UUID | None = None
    due_at: datetime | None = None  # only applied when present in the body
    lines: list[LineInput] = Field(min_length=1, max_length=200)
    # None keeps the attached drawings: only an explicit list replaces them.
    file_ids: list[uuid.UUID] | None = Field(default=None, max_length=100)
    reason: str | None = Field(default=None, max_length=1000)

    _aware = field_validator("due_at")(_require_aware)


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
    id: uuid.UUID
    name: str


class OrderResponse(BaseModel):
    id: uuid.UUID
    number: int
    code: str
    status: Literal["OPEN", "DONE", "RECALLED"]
    version: int
    content_version: int
    customer: CustomerRef
    due_at: datetime | None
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


class ChangeNotice(BaseModel):
    order_id: uuid.UUID
    code: str
    customer_name: str
    events: list[EventResponse]


class StopLine(BaseModel):
    id: uuid.UUID
    no: int
    material_name: str
    thickness_mm: float
    quantity: int


class StopRequest(BaseModel):
    order_id: uuid.UUID
    code: str
    customer_name: str
    recall_reason: str | None
    recalled_by: Person | None
    recalled_at: datetime
    lines: list[StopLine]
