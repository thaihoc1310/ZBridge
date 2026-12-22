"""Cutting orders ("phiếu cắt"): materials, orders, lines, files and history.

Every mutation locks the order row first, then works on its lines, so two
cutters racing for one line serialise there and exactly one wins.
"""

import hashlib
import logging
import os
import re
import unicodedata
import uuid
from collections.abc import AsyncIterator, Iterable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

from sqlalchemy import and_, delete, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.alerts import Severity
from app.core.config import settings
from app.core.errors import AppError
from app.core.permissions import ADMIN_ROLE_CODE, CUTTING_WORK, CUTTING_WRITE
from app.models import (
    Customer,
    CuttingEvent,
    CuttingFile,
    CuttingLine,
    CuttingLineStatus,
    CuttingMaterial,
    CuttingOrder,
    CuttingOrderStatus,
    Permission,
    Role,
    RolePermission,
    User,
    ZaloGroup,
)
from app.schemas.cutting import (
    ChangeNotice,
    CustomerOption,
    CustomerRef,
    EventResponse,
    FacetMaterial,
    Facets,
    FacetThickness,
    FileResponse,
    LineInput,
    LineResponse,
    MaterialResponse,
    OrderCreate,
    OrderListResponse,
    OrderRecall,
    OrderResponse,
    OrderRevise,
    Person,
    Progress,
    StopLine,
    StopRequest,
    TabCounts,
    Worker,
)
from app.services.alerting import report

OPEN = CuttingLineStatus.OPEN
CLAIMED = CuttingLineStatus.CLAIMED
DONE = CuttingLineStatus.DONE
STAGED_TTL = timedelta(hours=24)
# A mistaken Xong can be undone for a while; after that the line is final.
REOPEN_WINDOW = timedelta(minutes=15)
INT4_MAX = 2**31 - 1
_KINDS = {
    "dxf": "dxf",
    "dwg": "dwg",
    "pdf": "pdf",
    **dict.fromkeys(("png", "jpg", "jpeg", "webp", "gif"), "image"),
}
_ORDER_LOAD = (selectinload(CuttingOrder.lines), selectinload(CuttingOrder.files))

logger = logging.getLogger(__name__)

STAGED_QUOTA_BYTES = 1024 * 1024 * 1024
VN = ZoneInfo("Asia/Ho_Chi_Minh")


def _utc(value: datetime | None) -> datetime | None:
    # SQLite (unit tests) drops the zone; PostgreSQL keeps it.
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def _now() -> datetime:
    return datetime.now(UTC)


def _today() -> date:
    return datetime.now(VN).date()


def _name(user: User) -> str:
    return user.full_name or user.email


def _num(value: Decimal) -> str:
    return format(Decimal(value).normalize(), "f")


def _note(value: str | None) -> str | None:
    return (value or "").strip() or None


def _note_key(value: str | None) -> str:
    return " ".join((value or "").casefold().split())


def material_key(name: str) -> str:
    folded = unicodedata.normalize("NFC", name).casefold()
    return "".join(char for char in folded if char.isalnum())


def order_code(number: int) -> str:
    return f"PC-{number:04d}"


# ---------------------------------------------------------------- responses


def _person(user_id: uuid.UUID | None, name: str | None) -> Person | None:
    return None if name is None else Person(id=user_id, name=name)


def file_response(file: CuttingFile) -> FileResponse:
    extension = file.original_name.rsplit(".", 1)[-1].lower() if "." in file.original_name else ""
    return FileResponse(
        id=file.id,
        name=file.original_name,
        size_bytes=file.size_bytes,
        sha256=file.sha256,
        kind=_KINDS.get(extension, "other"),
        created_at=_utc(file.created_at),
    )


def _line_response(line: CuttingLine, user_id: uuid.UUID) -> LineResponse:
    return LineResponse(
        id=line.id,
        no=line.no,
        material_id=line.material_id,
        material_name=line.material_name,
        thickness_mm=float(line.thickness_mm),
        quantity=line.quantity,
        note=line.note,
        status=line.status.value,
        claimed_by=_person(line.claimed_by_user_id, line.claimed_by_name),
        claimed_at=_utc(line.claimed_at),
        completed_at=_utc(line.completed_at),
        completed_by=_person(line.completed_by_user_id, line.completed_by_name),
        recall_acknowledged_at=_utc(line.recall_acknowledged_at),
        mine=line.claimed_by_user_id == user_id,
    )


def order_response(order: CuttingOrder, user_id: uuid.UUID) -> OrderResponse:
    lines = order.lines
    done = [line for line in lines if line.status == DONE]
    return OrderResponse(
        id=order.id,
        number=order.number,
        code=order_code(order.number),
        status=order.status.value,
        version=order.version,
        content_version=order.content_version,
        customer=CustomerRef(id=order.customer_id, name=order.customer_name),
        ordered_on=order.ordered_on,
        due_on=order.due_on,
        priority=order.priority,
        note=order.note,
        created_at=_utc(order.created_at),
        updated_at=_utc(order.updated_at),
        completed_at=_utc(order.completed_at),
        recalled_at=_utc(order.recalled_at),
        created_by=_person(order.created_by_user_id, order.created_by_name),
        recalled_by=_person(order.recalled_by_user_id, order.recalled_by_name),
        recall_reason=order.recall_reason,
        lines=[_line_response(line, user_id) for line in lines],
        files=[file_response(file) for file in order.files],
        progress=Progress(
            lines_total=len(lines),
            lines_done=len(done),
            lines_claimed=sum(line.status == CLAIMED for line in lines),
            lines_open=sum(line.status == OPEN for line in lines),
            qty_total=sum(line.quantity for line in lines),
            qty_done=sum(line.quantity for line in done),
        ),
    )


# ---------------------------------------------------------------- loading


def _not_found() -> AppError:
    return AppError("NOT_FOUND", "Không tìm thấy phiếu cắt.", 404)


async def _load(db: AsyncSession, order_id: uuid.UUID) -> CuttingOrder:
    order = await db.scalar(
        select(CuttingOrder)
        .options(*_ORDER_LOAD)
        .where(CuttingOrder.id == order_id)
        .execution_options(populate_existing=True)
    )
    if order is None:
        raise _not_found()
    return order


async def _lock(db: AsyncSession, order_id: uuid.UUID) -> CuttingOrder:
    order = await db.scalar(
        select(CuttingOrder)
        .options(*_ORDER_LOAD)
        .where(CuttingOrder.id == order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if order is None:
        raise _not_found()
    return order


async def _finish(db: AsyncSession, order_id: uuid.UUID) -> CuttingOrder:
    await db.commit()
    return await _load(db, order_id)


def _event(
    db: AsyncSession,
    order: CuttingOrder,
    actor: User,
    type_: str,
    data: dict | None = None,
    line_no: int | None = None,
    at: datetime | None = None,
) -> None:
    db.add(
        CuttingEvent(
            order_id=order.id,
            line_no=line_no,
            actor_user_id=actor.id,
            actor_name=_name(actor),
            type=type_,
            data=data or {},
            created_at=at or _now(),
        )
    )


def _snapshot(line: CuttingLine) -> dict:
    return {
        "no": line.no,
        "material_name": line.material_name,
        "thickness_mm": float(line.thickness_mm),
        "quantity": line.quantity,
        "note": line.note,
    }


def _unlink(storage_key: str) -> None:
    # Runs after the commit: a failure must not fail the request, only leave an orphan.
    try:
        (Path(settings.cutting_files_dir) / storage_key).unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.exception("cutting file unlink failed: %s", storage_key)
        report(
            "CUTTING_FILE_UNLINK_FAILED",
            f"Không xóa được bản vẽ trên đĩa ({type(exc).__name__}); tệp mồ côi còn lại.",
            severity=Severity.WARNING,
            context={"storage_key": storage_key},
            dedup_key="backend:CUTTING_FILE_UNLINK_FAILED",
        )


# ---------------------------------------------------------------- materials


async def list_materials(db: AsyncSession, include_inactive: bool) -> list[MaterialResponse]:
    query = select(CuttingMaterial)
    if not include_inactive:
        query = query.where(CuttingMaterial.is_active.is_(True))
    rows = (await db.scalars(query)).all()
    rows.sort(key=lambda item: item.name.casefold())
    return [_material_out(m) for m in rows]


def _clean_material_name(name: str) -> tuple[str, str]:
    name = " ".join(name.split())
    key = material_key(name)
    if not key:
        raise AppError("INVALID_NAME", "Tên chất liệu phải có chữ hoặc số.", 422)
    if len(key) > 100:  # casefold can lengthen text past the column
        raise AppError("INVALID_NAME", "Tên chất liệu quá dài.", 422)
    return name, key


def _material_out(material: CuttingMaterial) -> MaterialResponse:
    return MaterialResponse(id=material.id, name=material.name, is_active=material.is_active)


async def _commit_material(db: AsyncSession, name: str) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:  # lost a race on the unique key
        await db.rollback()
        raise AppError("MATERIAL_EXISTS", f"Chất liệu “{name}” đã có trong danh mục.", 409) from exc


async def create_material(db: AsyncSession, name: str) -> MaterialResponse:
    name, key = _clean_material_name(name)
    material = await db.scalar(select(CuttingMaterial).where(CuttingMaterial.name_key == key))
    if material is not None and material.is_active:
        raise AppError("MATERIAL_EXISTS", f"Chất liệu “{material.name}” đã có trong danh mục.", 409)
    if material is None:
        material = CuttingMaterial(name=name, name_key=key)
        db.add(material)
    else:  # deleted earlier but kept for old lines: adding it again brings it back
        material.name, material.is_active = name, True
    await _commit_material(db, name)
    return _material_out(material)


async def update_material(db: AsyncSession, material_id: uuid.UUID, name: str) -> MaterialResponse:
    material = await db.get(CuttingMaterial, material_id)
    if material is None or not material.is_active:
        raise AppError("NOT_FOUND", "Không tìm thấy chất liệu.", 404)
    name, key = _clean_material_name(name)
    clash = await db.scalar(select(CuttingMaterial).where(CuttingMaterial.name_key == key))
    if clash is not None and clash.id != material.id:
        message = (
            f"Chất liệu “{clash.name}” đã có trong danh mục."
            if clash.is_active
            else f"Tên này trùng chất liệu “{clash.name}” đã xóa; thêm lại tên đó để dùng lại."
        )
        raise AppError("MATERIAL_EXISTS", message, 409)
    material.name, material.name_key = name, key
    await _commit_material(db, name)
    return _material_out(material)


async def delete_material(db: AsyncSession, material_id: uuid.UUID) -> None:
    material = await db.get(CuttingMaterial, material_id)
    if material is None or not material.is_active:
        raise AppError("NOT_FOUND", "Không tìm thấy chất liệu.", 404)
    used = await db.scalar(select(exists().where(CuttingLine.material_id == material.id)))
    if used:  # old lines still point at it: hide it from new picks instead
        material.is_active = False
    else:
        await db.delete(material)
    try:
        await db.commit()
    except IntegrityError:  # an order started using it meanwhile: hide it instead
        await db.rollback()
        material = await db.get(CuttingMaterial, material_id)
        if material is not None:
            material.is_active = False
            await db.commit()


async def list_customer_options(db: AsyncSession) -> list[CustomerOption]:
    rows = await db.execute(
        select(Customer.id, ZaloGroup.name)
        .join(ZaloGroup, ZaloGroup.id == Customer.zalo_group_id)
        .where(ZaloGroup.is_available.is_(True))
        .order_by(func.lower(ZaloGroup.name))
    )
    return [CustomerOption(id=row.id, name=row.name) for row in rows]


# ---------------------------------------------------------------- files


def _safe_name(raw: str) -> str:
    name = re.sub(r"[\x00-\x1f\x7f/\\]", "", raw).strip()
    return name[-255:] or "tep"


async def _drop_stale_staged(db: AsyncSession) -> None:
    cutoff = _now() - STAGED_TTL
    # The WHERE is re-checked after any concurrent attach commits, so a file that was
    # just put on an order is never deleted here.
    keys = (
        await db.scalars(
            delete(CuttingFile)
            .where(CuttingFile.order_id.is_(None), CuttingFile.created_at < cutoff)
            .returning(CuttingFile.storage_key)
        )
    ).all()
    await db.commit()
    for key in keys:
        _unlink(key)
    for tmp in Path(settings.cutting_files_dir).glob(".tmp-*"):  # left by a killed upload
        try:
            if tmp.stat().st_mtime < cutoff.timestamp():
                tmp.unlink()
        except OSError:
            pass


async def stage_upload(
    db: AsyncSession, user: User, raw_name: str, chunks: AsyncIterator[bytes]
) -> FileResponse:
    await _drop_stale_staged(db)
    root = Path(settings.cutting_files_dir)
    root.mkdir(parents=True, exist_ok=True)
    limit = settings.cutting_max_file_mb * 1024 * 1024
    staged = await db.scalar(
        select(func.coalesce(func.sum(CuttingFile.size_bytes), 0)).where(
            CuttingFile.order_id.is_(None), CuttingFile.uploaded_by_user_id == user.id
        )
    )
    if staged + limit > STAGED_QUOTA_BYTES:
        # Cap what one account can park on the shared disk before attaching it to an order.
        limit = STAGED_QUOTA_BYTES - staged
        if limit <= 0:
            raise AppError(
                "STAGED_QUOTA",
                "Bạn đã tải lên quá nhiều tệp chưa gắn vào phiếu. Đăng phiếu hoặc chờ 24 giờ.",
                413,
            )
    tmp = root / f".tmp-{uuid.uuid4().hex}"
    digest, size = hashlib.sha256(), 0
    try:
        with tmp.open("wb") as handle:
            async for chunk in chunks:
                size += len(chunk)
                if size > limit:
                    raise AppError(
                        "FILE_TOO_LARGE",
                        f"Tệp vượt quá {settings.cutting_max_file_mb} MB.",
                        413,
                    )
                digest.update(chunk)
                handle.write(chunk)
        if size == 0:
            raise AppError("EMPTY_FILE", "Tệp trống, không có nội dung.", 400)
        file_id = uuid.uuid4()
        key = f"{file_id.hex[:2]}/{file_id}"
        (root / key).parent.mkdir(exist_ok=True)
        os.replace(tmp, root / key)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    file = CuttingFile(
        id=file_id,
        original_name=_safe_name(raw_name),
        size_bytes=size,
        sha256=digest.hexdigest(),
        storage_key=key,
        uploaded_by_user_id=user.id,
    )
    db.add(file)
    try:
        await db.commit()
    except BaseException:
        _unlink(key)
        raise
    await db.refresh(file)
    return file_response(file)


async def open_file(db: AsyncSession, user: User, file_id: uuid.UUID) -> tuple[Path, str]:
    """Path and original name of a file the user may download, else 404."""
    file = await db.get(CuttingFile, file_id)
    visible = file is not None
    if file is not None and file.order_id is None:
        visible = file.uploaded_by_user_id == user.id
    elif file is not None:
        order = await db.get(CuttingOrder, file.order_id)
        recalled = order is not None and order.status == CuttingOrderStatus.RECALLED
        visible = order is not None and (not recalled or CUTTING_WRITE in user.permission_codes)
    if not visible or file is None:
        raise AppError("NOT_FOUND", "Không tìm thấy tệp.", 404)
    path = Path(settings.cutting_files_dir) / file.storage_key
    if not path.is_file():
        # The row exists but the bytes are gone (volume lost or restored out of step): alert.
        raise AppError(
            "CUTTING_FILE_MISSING",
            f"Bản vẽ {file.original_name} bị mất trên máy chủ. Hãy báo quản trị.",
            500,
        )
    return path, file.original_name


def download_headers(name: str) -> dict[str, str]:
    ascii_name = re.sub(r'[^\x20-\x7e]|["\\]', "_", name)
    return {
        "Content-Disposition": f'attachment; filename="{ascii_name}"; '
        f"filename*=UTF-8''{quote(name, safe='')}",
        "X-Content-Type-Options": "nosniff",
    }


async def _staged_files(
    db: AsyncSession, user: User, ids: Iterable[uuid.UUID]
) -> list[CuttingFile]:
    ids = list(ids)
    if not ids:
        return []
    files = (
        await db.scalars(
            select(CuttingFile)
            .where(
                CuttingFile.id.in_(ids),
                CuttingFile.order_id.is_(None),
                CuttingFile.uploaded_by_user_id == user.id,
            )
            .with_for_update()
        )
    ).all()
    if len(files) != len(ids):
        raise AppError(
            "FILE_INVALID", "Tệp đính kèm không hợp lệ hoặc đã hết hạn, hãy tải lên lại.", 422
        )
    return list(files)


# ---------------------------------------------------------------- validation


def _walk_in(name: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise AppError("INVALID_CUSTOMER", "Nhập tên khách hàng.", 422)
    return name


async def _customer(db: AsyncSession, customer_id: uuid.UUID) -> str:
    name = await db.scalar(
        select(ZaloGroup.name)
        .join(Customer, Customer.zalo_group_id == ZaloGroup.id)
        .where(Customer.id == customer_id, ZaloGroup.is_available.is_(True))
    )
    if name is None:
        raise AppError("CUSTOMER_UNAVAILABLE", "Khách hàng không tồn tại hoặc không khả dụng.", 422)
    return name


async def _materials_for(
    db: AsyncSession, needed: dict[uuid.UUID, None]
) -> dict[uuid.UUID, CuttingMaterial]:
    """Active materials for ids a line is newly using."""
    found = {
        m.id: m
        for m in (
            await db.scalars(select(CuttingMaterial).where(CuttingMaterial.id.in_(list(needed))))
        ).all()
    }
    for material_id in needed:
        material = found.get(material_id)
        if material is None:
            raise AppError("MATERIAL_NOT_FOUND", "Chất liệu không có trong danh mục.", 422)
        if not material.is_active:
            raise AppError(
                "MATERIAL_INACTIVE", f"Chất liệu “{material.name}” đã bị xóa khỏi danh mục.", 422
            )
    return found


def _check_duplicates(rows: list[tuple[int, uuid.UUID, Decimal, str | None]]) -> None:
    seen: dict[tuple, int] = {}
    for no, material_id, thickness, note in rows:
        spec = (material_id, Decimal(thickness), _note_key(note))
        if spec in seen:
            raise AppError(
                "DUPLICATE_LINE_SPEC",
                f"Việc {seen[spec]} và việc {no} trùng chất liệu và độ dày, "
                "cần ghi chú khác nhau để phân biệt.",
                422,
            )
        seen[spec] = no


def _new_line(order: CuttingOrder, item: LineInput, material: CuttingMaterial) -> CuttingLine:
    line = CuttingLine(
        order_id=order.id,
        no=order.next_line_no,
        material_id=material.id,
        material_name=material.name,
        thickness_mm=item.thickness_mm,
        quantity=item.quantity,
        note=_note(item.note),
        status=OPEN,
    )
    order.next_line_no += 1
    return line


def _complete_order(db: AsyncSession, order: CuttingOrder, actor: User) -> None:
    order.status = CuttingOrderStatus.DONE
    order.completed_at = _now()
    _event(db, order, actor, "order_completed")


# ---------------------------------------------------------------- create


async def create_order(
    db: AsyncSession, user: User, body: OrderCreate
) -> tuple[CuttingOrder, bool]:
    if db.sync_session.get_bind().dialect.name == "postgresql":
        # Serialises number allocation; released on commit.
        await db.execute(select(func.pg_advisory_xact_lock(0x6375_7474)))
    existing = await db.scalar(
        select(CuttingOrder).where(CuttingOrder.client_token == body.client_token)
    )
    if existing is not None:
        if existing.created_by_user_id != user.id:
            raise AppError("TOKEN_IN_USE", "Mã gửi phiếu đã được dùng.", 409)
        return await _load(db, existing.id), False
    customer_name = (
        await _customer(db, body.customer_id)
        if body.customer_id is not None
        else _walk_in(body.customer_name or "")
    )
    materials = await _materials_for(db, dict.fromkeys(item.material_id for item in body.lines))
    _check_duplicates(
        [(i, it.material_id, it.thickness_mm, it.note) for i, it in enumerate(body.lines, 1)]
    )
    file_ids = list(dict.fromkeys(body.file_ids))
    files = await _staged_files(db, user, file_ids)
    number = (await db.scalar(select(func.coalesce(func.max(CuttingOrder.number), 0)))) + 1
    order = CuttingOrder(
        number=number,
        client_token=body.client_token,
        customer_id=body.customer_id,
        customer_name=customer_name,
        ordered_on=body.ordered_on or _today(),
        due_on=body.due_on,
        priority=body.priority,
        note=_note(body.note),
        created_by_user_id=user.id,
        created_by_name=_name(user),
        status=CuttingOrderStatus.OPEN,
        version=1,
        next_line_no=1,
    )
    db.add(order)
    await db.flush()
    lines = [_new_line(order, item, materials[item.material_id]) for item in body.lines]
    db.add_all(lines)
    for file in files:
        file.order_id = order.id
    _event(
        db,
        order,
        user,
        "created",
        {
            "lines": [_snapshot(line) for line in lines],
            "files": [file.original_name for file in files],
            "due_on": body.due_on.isoformat() if body.due_on else None,
        },
    )
    return await _finish(db, order.id), True


# ---------------------------------------------------------------- revise


def _locked(line: CuttingLine) -> AppError:
    if line.status == CLAIMED:
        message = (
            f"Việc {line.no} đang được {line.claimed_by_name} cắt, không xóa được. "
            "Gỡ người nhận trước nếu muốn xóa."
        )
    else:
        message = f"Việc {line.no} đã xong, không sửa được."
    return AppError("LINE_LOCKED", message, 409)


def _unchanged(line: CuttingLine, item: LineInput) -> bool:
    return (
        line.material_id == item.material_id
        and Decimal(line.thickness_mm) == item.thickness_mm
        and line.quantity == item.quantity
        and line.note == _note(item.note)
    )


async def revise_order(
    db: AsyncSession, user: User, order_id: uuid.UUID, body: OrderRevise
) -> CuttingOrder:
    order = await _lock(db, order_id)
    # Checked against edits only: cutters claiming or finishing lines meanwhile is not a
    # conflict (locked lines are guarded below), another engineer's edit is.
    if order.content_version != body.expected_version:
        raise AppError(
            "ORDER_CHANGED", "Phiếu vừa được người khác sửa. Hãy tải lại rồi sửa tiếp.", 409
        )
    if order.status != CuttingOrderStatus.OPEN:
        raise AppError("ORDER_CLOSED", "Phiếu đã đóng, không sửa được.", 409)

    by_id = {line.id: line for line in order.lines}
    kept: dict[uuid.UUID, LineInput] = {}
    for item in body.lines:
        if item.id is not None:
            if item.id not in by_id or item.id in kept:
                raise AppError("LINE_NOT_FOUND", "Việc không thuộc phiếu này.", 422)
            kept[item.id] = item
    removed = [line for line in order.lines if line.id not in kept]
    for line in removed:
        if line.status != OPEN:
            raise _locked(line)
    # A claimed line may be edited (the holder keeps it and sees the new spec); a done one may not.
    for line_id, item in kept.items():
        line = by_id[line_id]
        if line.status == DONE and not _unchanged(line, item):
            raise _locked(line)
    if all(item.id is not None and by_id[item.id].status == DONE for item in body.lines):
        raise AppError(
            "NO_OPEN_LINE",
            "Phiếu phải còn ít nhất một việc chưa xong. "
            "Nếu khách bỏ phần còn lại, hãy thu hồi phiếu.",
            422,
        )

    next_no = order.next_line_no
    rows = []
    for item in body.lines:
        if item.id is not None:
            rows.append((by_id[item.id].no, item))
        else:
            rows.append((next_no, item))
            next_no += 1
    _check_duplicates([(no, it.material_id, it.thickness_mm, it.note) for no, it in rows])
    needed = dict.fromkeys(
        it.material_id
        for it in body.lines
        if it.id is None or by_id[it.id].material_id != it.material_id
    )
    materials = await _materials_for(db, needed) if needed else {}

    if body.customer_id is not None:
        customer_changed = body.customer_id != order.customer_id
        customer_name = await _customer(db, body.customer_id) if customer_changed else None
    elif body.customer_name is not None:
        customer_name = _walk_in(body.customer_name)
        customer_changed = order.customer_id is not None or customer_name != order.customer_name
    else:
        customer_changed, customer_name = False, None
    attached = {file.id: file for file in order.files}
    desired_files = list(dict.fromkeys(attached if body.file_ids is None else body.file_ids))
    # Drawings may change while cutting (holders see the new set); the customer may not.
    if customer_changed and any(line.status != OPEN for line in order.lines):
        raise AppError(
            "ORDER_IN_PROGRESS",
            "Đã có người nhận việc. Muốn đổi khách hãy thu hồi phiếu và tạo phiếu mới.",
            409,
        )
    added_files = await _staged_files(db, user, [i for i in desired_files if i not in attached])
    removed_files = [file for file_id, file in attached.items() if file_id not in desired_files]

    data: dict = {}
    if customer_changed:
        data["customer"] = [order.customer_name, customer_name]
        order.customer_id, order.customer_name = body.customer_id, customer_name
    if "due_on" in body.model_fields_set and body.due_on != order.due_on:
        old, new = order.due_on, body.due_on
        data["due_on"] = [old and old.isoformat(), new and new.isoformat()]
        order.due_on = body.due_on
    if body.ordered_on is not None and body.ordered_on != order.ordered_on:
        data["ordered_on"] = [order.ordered_on.isoformat(), body.ordered_on.isoformat()]
        order.ordered_on = body.ordered_on
    if body.priority is not None and body.priority != order.priority:
        data["priority"] = [order.priority, body.priority]
        order.priority = body.priority
    if "note" in body.model_fields_set and _note(body.note) != order.note:
        data["note"] = [order.note, _note(body.note)]
        order.note = _note(body.note)
    changed, added = [], []
    for line_id, item in kept.items():
        line = by_id[line_id]
        if line.status == DONE:
            continue
        diff: dict[str, list] = {}
        if line.material_id != item.material_id:
            material = materials[item.material_id]
            diff["material_name"] = [line.material_name, material.name]
            line.material_id, line.material_name = material.id, material.name
        if Decimal(line.thickness_mm) != item.thickness_mm:
            diff["thickness_mm"] = [_num(line.thickness_mm), _num(item.thickness_mm)]
            line.thickness_mm = item.thickness_mm
        if line.quantity != item.quantity:
            diff["quantity"] = [line.quantity, item.quantity]
            line.quantity = item.quantity
        if line.note != _note(item.note):
            diff["note"] = [line.note, _note(item.note)]
            line.note = _note(item.note)
        if diff:
            changed.append({"no": line.no, "changes": diff})
    for item in body.lines:
        if item.id is None:
            line = _new_line(order, item, materials[item.material_id])
            db.add(line)
            added.append(_snapshot(line))
    for key, items in (
        ("lines_added", added),
        ("lines_removed", [_snapshot(line) for line in removed]),
        ("lines_changed", changed),
        ("files_added", [file.original_name for file in added_files]),
        ("files_removed", [file.original_name for file in removed_files]),
    ):
        if items:
            data[key] = items
    if not data:
        return await _finish(db, order_id)

    for line in removed:
        await db.delete(line)
    for file in added_files:
        file.order_id = order.id
    for file in removed_files:
        await db.delete(file)
    if body.reason and body.reason.strip():
        data["reason"] = body.reason.strip()
    order.version += 1
    order.content_version += 1
    _event(db, order, user, "revised", data)
    result = await _finish(db, order.id)
    for file in removed_files:
        _unlink(file.storage_key)
    return result


# ---------------------------------------------------------------- recall


async def recall_order(
    db: AsyncSession, user: User, order_id: uuid.UUID, body: OrderRecall
) -> CuttingOrder:
    order = await _lock(db, order_id)
    if order.version != body.expected_version:
        raise AppError(
            "ORDER_CHANGED", "Phiếu vừa được người khác thay đổi. Hãy tải lại rồi thử lại.", 409
        )
    if order.status != CuttingOrderStatus.OPEN:
        raise AppError("ORDER_CLOSED", "Phiếu đã đóng, không thu hồi được.", 409)
    reason = (body.reason or "").strip() or None
    order.status = CuttingOrderStatus.RECALLED
    order.recalled_at = _now()
    order.recalled_by_user_id, order.recalled_by_name = user.id, _name(user)
    order.recall_reason = reason
    order.version += 1
    holders = [
        {"line": line.no, "name": line.claimed_by_name}
        for line in order.lines
        if line.status == CLAIMED
    ]
    _event(db, order, user, "recalled", {"reason": reason, "holders": holders})
    return await _finish(db, order.id)


# ---------------------------------------------------------------- line work


def _require_open(order: CuttingOrder) -> None:
    if order.status == CuttingOrderStatus.RECALLED:
        raise AppError("ORDER_RECALLED", "Phiếu đã bị thu hồi, hãy dừng cắt.", 409)
    if order.status != CuttingOrderStatus.OPEN:
        raise AppError("ORDER_CLOSED", "Phiếu đã hoàn thành.", 409)


def _line_of(order: CuttingOrder, line_id: uuid.UUID) -> CuttingLine:
    for line in order.lines:
        if line.id == line_id:
            return line
    raise AppError("NOT_FOUND", "Không tìm thấy việc cắt.", 404)


def _take(line: CuttingLine, user: User) -> None:
    line.status = CLAIMED
    line.claimed_by_user_id, line.claimed_by_name = user.id, _name(user)
    line.claimed_at = _now()
    line.changes_seen_at = None


def _clear(line: CuttingLine) -> None:
    line.status = OPEN
    line.claimed_by_user_id = line.claimed_by_name = line.claimed_at = None
    line.completed_at = line.completed_by_user_id = line.completed_by_name = None


def _done(line: CuttingLine, user: User) -> None:
    line.status, line.completed_at = DONE, _now()
    line.completed_by_user_id, line.completed_by_name = user.id, _name(user)


def _undone(line: CuttingLine) -> None:
    # Back to whoever held it. A line closed straight from OPEN, or whose holder's account is
    # gone (user SET NULL), goes back to OPEN: a CLAIMED line nobody can finish would be stuck.
    if line.claimed_by_user_id is None:
        _clear(line)
        return
    line.completed_at = line.completed_by_user_id = line.completed_by_name = None
    line.status = CLAIMED


async def claim_lines(
    db: AsyncSession,
    user: User,
    order_id: uuid.UUID,
    line_ids: list[uuid.UUID],
    content_version: int | None = None,
) -> CuttingOrder:
    order = await _lock(db, order_id)
    _require_open(order)
    if content_version is not None and content_version != order.content_version:
        raise AppError(
            "ORDER_CHANGED", "Kỹ thuật vừa sửa phiếu này. Xem lại rồi bấm nhận lần nữa.", 409
        )
    lines = [_line_of(order, line_id) for line_id in dict.fromkeys(line_ids)]
    for line in lines:
        if line.status == DONE:
            raise AppError("LINE_DONE", f"Việc {line.no} đã xong.", 409)
        if line.status == CLAIMED and line.claimed_by_user_id != user.id:
            raise AppError(
                "LINE_TAKEN", f"Việc {line.no} đã được {line.claimed_by_name} nhận.", 409
            )
    fresh = [line for line in lines if line.status == OPEN]
    for line in fresh:
        _take(line, user)
    if fresh:
        order.version += 1
        _event(db, order, user, "claimed", {"lines": [line.no for line in fresh]})
    return await _finish(db, order.id)


async def release_line(
    db: AsyncSession, user: User, order_id: uuid.UUID, line_id: uuid.UUID
) -> CuttingOrder:
    order = await _lock(db, order_id)
    _require_open(order)
    line = _line_of(order, line_id)
    if line.status == DONE:
        raise AppError("LINE_DONE", f"Việc {line.no} đã xong, không trả được.", 409)
    if line.status == CLAIMED:
        if line.claimed_by_user_id != user.id:
            raise AppError(
                "NOT_YOUR_LINE",
                f"Việc {line.no} do {line.claimed_by_name} giữ, không phải của bạn.",
                409,
            )
        _clear(line)
        order.version += 1
        _event(db, order, user, "released", line_no=line.no)
    return await _finish(db, order.id)


async def complete_line(
    db: AsyncSession,
    user: User,
    order_id: uuid.UUID,
    line_id: uuid.UUID,
    content_version: int | None = None,
) -> CuttingOrder:
    order = await _lock(db, order_id)
    if order.status == CuttingOrderStatus.RECALLED:
        raise AppError("ORDER_RECALLED", "Phiếu đã bị thu hồi, hãy dừng cắt.", 409)
    line = _line_of(order, line_id)
    if line.claimed_by_user_id != user.id:
        holder = f"do {line.claimed_by_name} giữ" if line.claimed_by_name else "chưa có người nhận"
        raise AppError("NOT_YOUR_LINE", f"Việc {line.no} {holder}.", 409)
    if (
        line.status == CLAIMED
        and content_version is not None
        and content_version != order.content_version
    ):
        # Claimed lines are editable: a Xong from a screen showing the old spec must not stick.
        raise AppError(
            "ORDER_CHANGED", "Kỹ thuật vừa sửa phiếu này. Xem lại số mới rồi bấm Xong lần nữa.", 409
        )
    if line.status == CLAIMED:
        _done(line, user)
        order.version += 1
        _event(db, order, user, "completed", line_no=line.no)
        if all(other.status == DONE for other in order.lines):
            _complete_order(db, order, user)
    return await _finish(db, order.id)


async def reopen_line(
    db: AsyncSession, user: User, order_id: uuid.UUID, line_id: uuid.UUID
) -> CuttingOrder:
    order = await _lock(db, order_id)
    if order.status == CuttingOrderStatus.RECALLED:
        raise AppError("ORDER_RECALLED", "Phiếu đã bị thu hồi, hãy dừng cắt.", 409)
    line = _line_of(order, line_id)
    # Only the Xong you pressed yourself; one an engineer marked is theirs to undo.
    pressed_by = line.completed_by_user_id if line.status == DONE else line.claimed_by_user_id
    if line.claimed_by_user_id != user.id or pressed_by != user.id:
        raise AppError("NOT_YOUR_LINE", f"Việc {line.no} không phải của bạn.", 409)
    if line.status == DONE:
        if _utc(line.completed_at) < _now() - REOPEN_WINDOW:
            raise AppError(
                "REOPEN_EXPIRED",
                f"Việc {line.no} đã xong quá 15 phút, không hoàn tác được. "
                "Báo kỹ thuật nếu cần sửa.",
                409,
            )
        _undone(line)
        order.version += 1
        _event(db, order, user, "reopened", line_no=line.no)
        _reopen_order(db, order, user)
    return await _finish(db, order.id)


def _reopen_order(db: AsyncSession, order: CuttingOrder, actor: User) -> None:
    if order.status == CuttingOrderStatus.DONE:
        order.status, order.completed_at = CuttingOrderStatus.OPEN, None
        _event(db, order, actor, "order_reopened")


async def unassign_line(
    db: AsyncSession, user: User, order_id: uuid.UUID, line_id: uuid.UUID
) -> CuttingOrder:
    order = await _lock(db, order_id)
    _require_open(order)
    line = _line_of(order, line_id)
    if line.status != CLAIMED:
        raise AppError("LINE_NOT_CLAIMED", f"Việc {line.no} chưa có người nhận.", 409)
    holder = line.claimed_by_name
    _clear(line)
    order.version += 1
    _event(db, order, user, "unassigned", {"previous_holder": holder}, line_no=line.no)
    return await _finish(db, order.id)


def _workers():
    """Active accounts whose role grants cutting:work (admins hold every permission: left out)."""
    return (
        select(User)
        .join(Role, Role.id == User.role_id)
        .join(RolePermission, RolePermission.role_id == Role.id)
        .join(Permission, Permission.id == RolePermission.permission_id)
        .where(
            User.is_active.is_(True),
            Permission.code == CUTTING_WORK,
            Role.code != ADMIN_ROLE_CODE,
        )
    )


async def list_workers(db: AsyncSession) -> list[Worker]:
    users = (await db.scalars(_workers())).all()
    holding = dict(
        (
            await db.execute(
                select(CuttingLine.claimed_by_user_id, func.count(CuttingLine.id))
                .join(CuttingOrder, CuttingOrder.id == CuttingLine.order_id)
                .where(
                    CuttingOrder.status == CuttingOrderStatus.OPEN, CuttingLine.status == CLAIMED
                )
                .group_by(CuttingLine.claimed_by_user_id)
            )
        ).all()
    )
    workers = [Worker(id=u.id, name=_name(u), holding=holding.get(u.id, 0)) for u in users]
    return sorted(workers, key=lambda item: item.name.casefold())


async def assign_line(
    db: AsyncSession, user: User, order_id: uuid.UUID, line_id: uuid.UUID, worker_id: uuid.UUID
) -> CuttingOrder:
    order = await _lock(db, order_id)
    _require_open(order)
    line = _line_of(order, line_id)
    if line.status == DONE:
        raise AppError("LINE_DONE", f"Việc {line.no} đã xong.", 409)
    if line.status == CLAIMED:
        raise AppError("LINE_TAKEN", f"Việc {line.no} đã được {line.claimed_by_name} nhận.", 409)
    worker = await db.scalar(_workers().where(User.id == worker_id))
    if worker is None:
        raise AppError("WORKER_INVALID", "Tài khoản này không phải thợ cắt hoặc đã bị khóa.", 422)
    _take(line, worker)
    order.version += 1
    # Same instant as claimed_at: the holder's notice shows events from claimed_at on.
    _event(db, order, user, "assigned", {"to": _name(worker)}, line_no=line.no, at=line.claimed_at)
    return await _finish(db, order.id)


async def mark_done(
    db: AsyncSession, user: User, order_id: uuid.UUID, line_id: uuid.UUID
) -> CuttingOrder:
    order = await _lock(db, order_id)
    _require_open(order)
    line = _line_of(order, line_id)
    if line.status != DONE:
        holder = line.claimed_by_name
        _done(line, user)
        order.version += 1
        _event(db, order, user, "marked_done", {"holder": holder}, line_no=line.no)
        if all(other.status == DONE for other in order.lines):
            _complete_order(db, order, user)
    return await _finish(db, order.id)


async def mark_open(
    db: AsyncSession, user: User, order_id: uuid.UUID, line_id: uuid.UUID
) -> CuttingOrder:
    order = await _lock(db, order_id)
    if order.status == CuttingOrderStatus.RECALLED:
        raise AppError("ORDER_RECALLED", "Phiếu đã bị thu hồi.", 409)
    line = _line_of(order, line_id)
    if line.status == DONE:
        _undone(line)
        order.version += 1
        at = _now()
        if line.status == CLAIMED:
            # The holder gets this back as a notice; edits made while the line was done are moot.
            line.changes_seen_at = at - timedelta(microseconds=1)
        _event(
            db, order, user, "marked_open", {"holder": line.claimed_by_name}, line_no=line.no, at=at
        )
        _reopen_order(db, order, user)
    return await _finish(db, order.id)


async def acknowledge_recall(db: AsyncSession, user: User, order_id: uuid.UUID) -> None:
    order = await _lock(db, order_id)
    if order.status != CuttingOrderStatus.RECALLED:
        raise AppError("ORDER_NOT_RECALLED", "Phiếu này chưa bị thu hồi.", 409)
    pending = [
        line
        for line in order.lines
        if line.status == CLAIMED
        and line.claimed_by_user_id == user.id
        and line.recall_acknowledged_at is None
    ]
    now = _now()
    for line in pending:
        line.recall_acknowledged_at = now
    if pending:
        order.version += 1
        _event(db, order, user, "recall_acknowledged", {"lines": [line.no for line in pending]})
    await db.commit()


# ---------------------------------------------------------------- queries


async def get_order(db: AsyncSession, order_id: uuid.UUID) -> CuttingOrder:
    return await _load(db, order_id)


async def list_events(db: AsyncSession, order_id: uuid.UUID) -> list[EventResponse]:
    await _load(db, order_id)
    rows = await db.scalars(
        select(CuttingEvent)
        .where(CuttingEvent.order_id == order_id)
        .order_by(CuttingEvent.created_at.desc(), CuttingEvent.id)
    )
    return [_event_out(row) for row in rows]


def _event_out(row: CuttingEvent) -> EventResponse:
    return EventResponse(
        id=row.id,
        type=row.type,
        line_no=row.line_no,
        actor=Person(id=row.actor_user_id, name=row.actor_name),
        data=row.data,
        created_at=_utc(row.created_at),
    )


async def list_change_notices(db: AsyncSession, user: User) -> list[ChangeNotice]:
    """Edits by someone else to open orders where the user holds a line, since they last looked,
    and lines someone else assigned to the user or handed back to them as not done."""
    seen = func.coalesce(CuttingLine.changes_seen_at, CuttingLine.claimed_at)
    revised = and_(CuttingEvent.type == "revised", CuttingEvent.created_at > seen)
    assigned = and_(
        CuttingEvent.type == "assigned",
        CuttingEvent.line_no == CuttingLine.no,
        CuttingEvent.created_at >= CuttingLine.claimed_at,
        or_(
            CuttingLine.changes_seen_at.is_(None),
            CuttingEvent.created_at > CuttingLine.changes_seen_at,
        ),
    )
    reopened = and_(
        CuttingEvent.type == "marked_open",
        CuttingEvent.line_no == CuttingLine.no,
        CuttingEvent.created_at > seen,
    )
    rows = (
        await db.execute(
            select(CuttingOrder.id, CuttingOrder.number, CuttingOrder.customer_name, CuttingEvent)
            .join(CuttingLine, CuttingLine.order_id == CuttingOrder.id)
            .join(CuttingEvent, CuttingEvent.order_id == CuttingOrder.id)
            .where(
                CuttingOrder.status == CuttingOrderStatus.OPEN,
                CuttingLine.claimed_by_user_id == user.id,
                CuttingLine.status == CLAIMED,
                or_(revised, assigned, reopened),
                CuttingEvent.actor_user_id.is_distinct_from(user.id),
            )
            .order_by(CuttingEvent.created_at, CuttingEvent.id)
        )
    ).all()
    notices: dict[uuid.UUID, ChangeNotice] = {}
    for order_id, number, customer_name, event in rows:
        notice = notices.setdefault(
            order_id,
            ChangeNotice(
                order_id=order_id, code=order_code(number), customer_name=customer_name, events=[]
            ),
        )
        # Holding two lines of one order joins each event twice.
        if all(seen_event.id != event.id for seen_event in notice.events):
            notice.events.append(_event_out(event))
    return list(notices.values())


async def acknowledge_changes(
    db: AsyncSession, user: User, order_id: uuid.UUID, until: datetime | None = None
) -> None:
    order = await _lock(db, order_id)
    seen = min(_utc(until), _now()) if until else _now()
    for line in order.lines:
        if line.status == CLAIMED and line.claimed_by_user_id == user.id:
            before = _utc(line.changes_seen_at or line.claimed_at)
            line.changes_seen_at = max(before, seen) if before else seen
    await db.commit()


async def list_stop_requests(db: AsyncSession, user: User) -> list[StopRequest]:
    mine = (
        CuttingLine.order_id == CuttingOrder.id,
        CuttingLine.claimed_by_user_id == user.id,
        CuttingLine.status == CLAIMED,
        CuttingLine.recall_acknowledged_at.is_(None),
    )
    orders = (
        await db.scalars(
            select(CuttingOrder)
            .options(*_ORDER_LOAD)
            .where(CuttingOrder.status == CuttingOrderStatus.RECALLED, exists().where(*mine))
            .order_by(CuttingOrder.recalled_at)
        )
    ).all()
    return [
        StopRequest(
            order_id=order.id,
            code=order_code(order.number),
            customer_name=order.customer_name,
            recall_reason=order.recall_reason,
            recalled_by=_person(order.recalled_by_user_id, order.recalled_by_name),
            recalled_at=_utc(order.recalled_at),
            lines=[
                StopLine(
                    id=line.id,
                    no=line.no,
                    material_name=line.material_name,
                    thickness_mm=float(line.thickness_mm),
                    quantity=line.quantity,
                )
                for line in order.lines
                if line.status == CLAIMED
                and line.claimed_by_user_id == user.id
                and line.recall_acknowledged_at is None
            ],
        )
        for order in orders
    ]


def _spec_exists(material_ids: list[uuid.UUID], thicknesses: list[Decimal], open_only: bool):
    conditions = [CuttingLine.order_id == CuttingOrder.id]
    if material_ids:
        conditions.append(CuttingLine.material_id.in_(material_ids))
    if thicknesses:
        conditions.append(CuttingLine.thickness_mm.in_(thicknesses))
    if open_only:
        conditions.append(CuttingLine.status != DONE)
    return exists().where(*conditions)


async def list_orders(
    db: AsyncSession,
    user: User,
    *,
    tab: str,
    q: str | None,
    material_id: list[uuid.UUID],
    thickness: list[Decimal],
    customer_id: uuid.UUID | None,
    created_by_me: bool,
    ordered_from: date | None = None,
    ordered_to: date | None = None,
    page: int,
    page_size: int,
) -> OrderListResponse:
    holds_mine = exists().where(
        CuttingLine.order_id == CuttingOrder.id,
        CuttingLine.claimed_by_user_id == user.id,
        CuttingLine.status == CLAIMED,
    )
    status = {
        "done": CuttingOrderStatus.DONE,
        "recalled": CuttingOrderStatus.RECALLED,
    }.get(tab, CuttingOrderStatus.OPEN)
    conditions = [CuttingOrder.status == status]
    if tab == "mine":
        conditions.append(holds_mine)
    if material_id or thickness:
        conditions.append(_spec_exists(material_id, thickness, tab in ("open", "mine")))
    if customer_id is not None:
        conditions.append(CuttingOrder.customer_id == customer_id)
    if created_by_me:
        conditions.append(CuttingOrder.created_by_user_id == user.id)
    if ordered_from is not None:
        conditions.append(CuttingOrder.ordered_on >= ordered_from)
    if ordered_to is not None:
        conditions.append(CuttingOrder.ordered_on <= ordered_to)
    term = (q or "").strip()
    if term:
        matches = [
            CuttingOrder.customer_name.icontains(term, autoescape=True),
            exists().where(
                CuttingFile.order_id == CuttingOrder.id,
                CuttingFile.original_name.icontains(term, autoescape=True),
            ),
        ]
        digits = re.sub(r"^pc-?", "", term, flags=re.IGNORECASE)
        if digits.isascii() and digits.isdigit() and int(digits) <= INT4_MAX:
            matches.append(CuttingOrder.number == int(digits))
        conditions.append(or_(*matches))

    if tab == "done":
        order_by = [CuttingOrder.completed_at.desc(), CuttingOrder.id]
    elif tab == "recalled":
        order_by = [CuttingOrder.recalled_at.desc(), CuttingOrder.id]
    else:
        order_by = [
            CuttingOrder.priority.desc(),
            CuttingOrder.due_on.asc().nulls_last(),
            CuttingOrder.number,  # allocated in creation order; created_at can tie
        ]
    total = await db.scalar(select(func.count()).select_from(CuttingOrder).where(*conditions))
    ids = (
        await db.scalars(
            select(CuttingOrder.id)
            .where(*conditions)
            .order_by(*order_by)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    loaded = {
        order.id: order
        for order in (
            await db.scalars(
                select(CuttingOrder).options(*_ORDER_LOAD).where(CuttingOrder.id.in_(ids))
            )
        ).all()
    }

    open_count = await db.scalar(
        select(func.count())
        .select_from(CuttingOrder)
        .where(CuttingOrder.status == CuttingOrderStatus.OPEN)
    )
    mine_count = await db.scalar(
        select(func.count())
        .select_from(CuttingOrder)
        .where(CuttingOrder.status == CuttingOrderStatus.OPEN, holds_mine)
    )

    live = (CuttingOrder.status == CuttingOrderStatus.OPEN, CuttingLine.status != DONE)
    material_rows = await db.execute(
        select(CuttingMaterial.id, CuttingMaterial.name, func.count(CuttingLine.id))
        .select_from(CuttingLine)
        .join(CuttingOrder, CuttingOrder.id == CuttingLine.order_id)
        .join(CuttingMaterial, CuttingMaterial.id == CuttingLine.material_id)
        .where(*live)
        .group_by(CuttingMaterial.id, CuttingMaterial.name)
    )
    thickness_query = (
        select(CuttingLine.thickness_mm, func.count(CuttingLine.id))
        .select_from(CuttingLine)
        .join(CuttingOrder, CuttingOrder.id == CuttingLine.order_id)
        .where(*live)
        .group_by(CuttingLine.thickness_mm)
        .order_by(CuttingLine.thickness_mm)
    )
    if material_id:
        thickness_query = thickness_query.where(CuttingLine.material_id.in_(material_id))
    thickness_rows = await db.execute(thickness_query)
    return OrderListResponse(
        items=[order_response(loaded[i], user.id) for i in ids],
        total=total,
        page=page,
        page_size=page_size,
        tab_counts=TabCounts(open=open_count, mine=mine_count),
        facets=Facets(
            materials=sorted(
                (FacetMaterial(id=r[0], name=r[1], count=r[2]) for r in material_rows),
                key=lambda item: item.name.casefold(),
            ),
            thicknesses=[FacetThickness(value=float(r[0]), count=r[1]) for r in thickness_rows],
        ),
    )
