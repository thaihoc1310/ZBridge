import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import FileResponse as FileDownload
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import ClientDisconnect

from app.api.deps import require_any_permission, require_permission
from app.core.config import settings
from app.core.errors import AppError
from app.core.permissions import (
    CUTTING_MATERIAL_MANAGE,
    CUTTING_READ,
    CUTTING_WORK,
    CUTTING_WRITE,
)
from app.db.database import get_db
from app.models import User
from app.schemas.cutting import (
    AcknowledgeChanges,
    AssignRequest,
    ChangeNotice,
    ClaimRequest,
    CompleteRequest,
    CustomerOption,
    DrawingReading,
    DrawingReadRequest,
    DrawingReadStarted,
    EventResponse,
    FileResponse,
    MaterialCreate,
    MaterialResponse,
    MaterialUpdate,
    OrderCreate,
    OrderListResponse,
    OrderRecall,
    OrderResponse,
    OrderRevise,
    StopRequest,
    Worker,
)
from app.services import cutting_ai
from app.services import cutting_service as service

router = APIRouter(prefix="/cutting", tags=["cutting"])

can_read = require_permission(CUTTING_READ)
can_write = require_permission(CUTTING_READ, CUTTING_WRITE)
can_work = require_permission(CUTTING_READ, CUTTING_WORK)


def _out(order, user: User) -> OrderResponse:
    return service.order_response(order, user.id)


@router.get("/materials", response_model=list[MaterialResponse])
async def materials(
    include_inactive: bool = False,
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(
        require_any_permission(CUTTING_READ, CUTTING_WRITE, CUTTING_MATERIAL_MANAGE)
    ),
) -> list[MaterialResponse]:
    return await service.list_materials(db, include_inactive)


@router.post("/materials", response_model=MaterialResponse, status_code=status.HTTP_201_CREATED)
async def add_material(
    body: MaterialCreate,
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(require_permission(CUTTING_MATERIAL_MANAGE)),
) -> MaterialResponse:
    return await service.create_material(db, body.name)


@router.patch("/materials/{material_id}", response_model=MaterialResponse)
async def edit_material(
    material_id: uuid.UUID,
    body: MaterialUpdate,
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(require_permission(CUTTING_MATERIAL_MANAGE)),
) -> MaterialResponse:
    return await service.update_material(db, material_id, body.name)


@router.delete("/materials/{material_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_material(
    material_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(require_permission(CUTTING_MATERIAL_MANAGE)),
) -> Response:
    await service.delete_material(db, material_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/customers", response_model=list[CustomerOption])
async def customers(
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(require_permission(CUTTING_WRITE)),
) -> list[CustomerOption]:
    return await service.list_customer_options(db)


@router.get("/workers", response_model=list[Worker])
async def workers(
    db: AsyncSession = Depends(get_db), _actor: User = Depends(can_write)
) -> list[Worker]:
    return await service.list_workers(db)


@router.post("/files", response_model=FileResponse, status_code=status.HTTP_201_CREATED)
async def upload_file(
    request: Request,
    name: str = Query(default="", max_length=1000),
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(require_permission(CUTTING_WRITE)),
) -> FileResponse:
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > settings.cutting_max_file_mb * 1024 * 1024:
        raise AppError("FILE_TOO_LARGE", f"Tệp vượt quá {settings.cutting_max_file_mb} MB.", 413)
    try:
        return await service.stage_upload(db, actor, name, request.stream())
    except ClientDisconnect as exc:  # upload cancelled or connection dropped: not a server fault
        raise AppError("UPLOAD_ABORTED", "Tải tệp bị ngắt giữa chừng.", 400) from exc


@router.get("/files/{file_id}/content")
async def download_file(
    file_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_read),
) -> FileDownload:
    path, name = await service.open_file(db, actor, file_id)
    return FileDownload(
        path, media_type="application/octet-stream", headers=service.download_headers(name)
    )


@router.post(
    "/drawing-readings", response_model=DrawingReadStarted, status_code=status.HTTP_202_ACCEPTED
)
async def start_drawing_reading(
    body: DrawingReadRequest,
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(can_write),
) -> DrawingReadStarted:
    return DrawingReadStarted(id=await cutting_ai.start_reading(db, body))


@router.get("/drawing-readings/{reading_id}", response_model=DrawingReading)
async def drawing_reading(
    reading_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _actor: User = Depends(can_write),
) -> DrawingReading:
    return await cutting_ai.get_reading(db, reading_id)


@router.get("/orders", response_model=OrderListResponse)
async def orders(
    tab: Literal["open", "mine", "done", "recalled"] = "open",
    q: str | None = Query(default=None, max_length=255),
    # Repeat a parameter to pick several: an order matches when one open việc is any of them.
    material_id: list[uuid.UUID] = Query(default=[], max_length=50),
    thickness: list[Annotated[Decimal, Field(gt=0)]] = Query(default=[], max_length=50),
    customer_id: uuid.UUID | None = None,
    created_by: Literal["me"] | None = None,
    ordered_from: date | None = None,
    ordered_to: date | None = None,
    page: int = Query(default=1, ge=1, le=100_000),
    page_size: int = Query(default=24, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_read),
) -> OrderListResponse:
    if tab == "recalled" and CUTTING_WRITE not in actor.permission_codes:
        raise AppError("FORBIDDEN", "Chỉ kỹ thuật xem được phiếu đã thu hồi.", 403)
    return await service.list_orders(
        db,
        actor,
        tab=tab,
        q=q,
        material_id=material_id,
        thickness=thickness,
        customer_id=customer_id,
        created_by_me=created_by == "me",
        ordered_from=ordered_from,
        ordered_to=ordered_to,
        page=page,
        page_size=page_size,
    )


@router.get("/stop-requests", response_model=list[StopRequest])
async def stop_requests(
    db: AsyncSession = Depends(get_db), actor: User = Depends(can_work)
) -> list[StopRequest]:
    return await service.list_stop_requests(db, actor)


@router.get("/change-notices", response_model=list[ChangeNotice])
async def change_notices(
    db: AsyncSession = Depends(get_db), actor: User = Depends(can_work)
) -> list[ChangeNotice]:
    return await service.list_change_notices(db, actor)


@router.post("/orders", response_model=OrderResponse)
async def create_order(
    body: OrderCreate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_write),
) -> OrderResponse:
    order, created = await service.create_order(db, actor, body)
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return _out(order, actor)


@router.get("/orders/{order_id}", response_model=OrderResponse)
async def order_detail(
    order_id: uuid.UUID, db: AsyncSession = Depends(get_db), actor: User = Depends(can_read)
) -> OrderResponse:
    return _out(await service.get_order(db, order_id), actor)


@router.get("/orders/{order_id}/events", response_model=list[EventResponse])
async def order_events(
    order_id: uuid.UUID, db: AsyncSession = Depends(get_db), _actor: User = Depends(can_read)
) -> list[EventResponse]:
    return await service.list_events(db, order_id)


@router.post("/orders/{order_id}/revise", response_model=OrderResponse)
async def revise(
    order_id: uuid.UUID,
    body: OrderRevise,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_write),
) -> OrderResponse:
    return _out(await service.revise_order(db, actor, order_id, body), actor)


@router.post("/orders/{order_id}/recall", response_model=OrderResponse)
async def recall(
    order_id: uuid.UUID,
    body: OrderRecall,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_write),
) -> OrderResponse:
    return _out(await service.recall_order(db, actor, order_id, body), actor)


@router.post("/orders/{order_id}/claim", response_model=OrderResponse)
async def claim(
    order_id: uuid.UUID,
    body: ClaimRequest,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_work),
) -> OrderResponse:
    order = await service.claim_lines(db, actor, order_id, body.line_ids, body.content_version)
    return _out(order, actor)


@router.post("/orders/{order_id}/lines/{line_id}/release", response_model=OrderResponse)
async def release(
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_work),
) -> OrderResponse:
    return _out(await service.release_line(db, actor, order_id, line_id), actor)


@router.post("/orders/{order_id}/lines/{line_id}/complete", response_model=OrderResponse)
async def complete(
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    body: CompleteRequest | None = None,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_work),
) -> OrderResponse:
    version = body.content_version if body else None
    return _out(await service.complete_line(db, actor, order_id, line_id, version), actor)


@router.post("/orders/{order_id}/lines/{line_id}/reopen", response_model=OrderResponse)
async def reopen(
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_work),
) -> OrderResponse:
    return _out(await service.reopen_line(db, actor, order_id, line_id), actor)


@router.post("/orders/{order_id}/lines/{line_id}/unassign", response_model=OrderResponse)
async def unassign(
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_write),
) -> OrderResponse:
    return _out(await service.unassign_line(db, actor, order_id, line_id), actor)


@router.post("/orders/{order_id}/lines/{line_id}/assign", response_model=OrderResponse)
async def assign(
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    body: AssignRequest,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_write),
) -> OrderResponse:
    order = await service.assign_line(db, actor, order_id, line_id, body.user_id)
    return _out(order, actor)


@router.post("/orders/{order_id}/lines/{line_id}/mark-open", response_model=OrderResponse)
async def mark_open(
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_write),
) -> OrderResponse:
    return _out(await service.mark_open(db, actor, order_id, line_id), actor)


@router.post("/orders/{order_id}/acknowledge-changes", status_code=status.HTTP_204_NO_CONTENT)
async def acknowledge_changes(
    order_id: uuid.UUID,
    body: AcknowledgeChanges | None = None,
    db: AsyncSession = Depends(get_db),
    actor: User = Depends(can_work),
) -> Response:
    await service.acknowledge_changes(db, actor, order_id, body.until if body else None)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/orders/{order_id}/acknowledge-recall", status_code=status.HTTP_204_NO_CONTENT)
async def acknowledge(
    order_id: uuid.UUID, db: AsyncSession = Depends(get_db), actor: User = Depends(can_work)
) -> Response:
    await service.acknowledge_recall(db, actor, order_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
