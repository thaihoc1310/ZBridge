"""AI reading of a cutting drawing the label reader was unsure about.

The browser sends a picture of the drawing and its texts; the model says which texts make up
each part. It never supplies numbers of its own: the browser checks every quantity and
thickness against the texts it named. The call runs on the `ai` queue (the only worker holding
the model key) and its ModelCallLog row carries the result the browser polls for.
"""

import asyncio
import logging
import uuid
from datetime import UTC, datetime

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.celery_app import celery_app
from app.core.config import settings
from app.core.errors import AppError
from app.models import ModelCallLog
from app.models.entities import MentionFollowupTrigger, ModelCallStatus
from app.schemas.cutting import DrawingPart, DrawingReading, DrawingReadRequest
from app.services.mention_classifier import complete_structured

logger = logging.getLogger("zbridge.cutting")

READ_TASK = "zbridge.cutting.read_drawing"
# A reading nobody waits for is not worth a model call: the form gives up long before this.
TASK_EXPIRES_SECONDS = 120
# Someone waits at the form; a reading usually takes 1-5 s. One retry makes the worst case ~30 s.
READ_TIMEOUT_SECONDS = 15.0

PROMPT = """You help read a drawing sent to a Vietnamese fiber-laser cutting shop.

Input: an image of the drawing, and the drawing's texts as JSON, each with an id and its position
(x, y in pixels of the image, origin top-left).

Some parts are labelled only with a quantity ("Chi tiết 3, SL: 20", "sl6") and take their material
and thickness from a heading elsewhere ("THÉP TẤM 10MM", "TÔN 5LY"): a heading names a band, frame,
column or table of parts. Use the layout in the image to find, for each such quantity, the heading
its part belongs to. A quantity on the flat pattern of a part that already has its own full label
("TÔN 6, SL=4" beside "BẢN TRẢI PHÔI, SL=4") is that same part: leave it out.

Output parts, one per quantity you can place with confidence:
- quantity_text: id of the text holding the quantity; quantity: that number.
- spec_texts: id(s) of the heading giving material and thickness; thickness_mm: as written there
  ("ly"/"li" = mm).
Leave out a quantity whose heading you are unsure of, and any label that already states its own
thickness and quantity: the shop's rules read those. Numbers must come from the texts, never from
the image. Return an empty list when nothing needs placing."""


class _Reading(BaseModel):
    parts: list[DrawingPart]


async def start_reading(db: AsyncSession, body: DrawingReadRequest) -> uuid.UUID:
    log = ModelCallLog(
        customer_name=body.file_name,
        trigger=MentionFollowupTrigger.CUTTING_DRAWING,
        provider=settings.llm_provider,
        model=settings.llm_model,
        # The picture travels with the task only; the log keeps what can be read back.
        request_payload={
            "file": body.file_name,
            "texts": [text.model_dump() for text in body.texts],
        },
        status=ModelCallStatus.PROCESSING,
    )
    db.add(log)
    await db.commit()
    try:
        await asyncio.to_thread(
            celery_app.send_task,
            READ_TASK,
            args=[str(log.id), body.image],
            expires=TASK_EXPIRES_SECONDS,
            retry=False,
        )
    except Exception as exc:
        logger.exception("CUTTING_DRAWING_ENQUEUE_FAILED log_id=%s", log.id)
        await _fail(db, log, "ENQUEUE_FAILED", exc)
    return log.id


async def read_drawing(db: AsyncSession, log_id: uuid.UUID, image: str) -> None:
    log = await db.get(ModelCallLog, log_id)
    if log is None or log.status != ModelCallStatus.PROCESSING:
        return
    try:
        result = await complete_structured(
            log.request_payload,
            prompt=PROMPT,
            schema=_Reading,
            images=(image,),
            timeout=READ_TIMEOUT_SECONDS,
        )
    except Exception as exc:
        logger.warning("CUTTING_DRAWING_AI_FAILED log_id=%s error=%s", log_id, type(exc).__name__)
        await _fail(db, log, "FAILED", exc)
        return
    reading = result.parsed
    assert isinstance(reading, _Reading)
    log.status = ModelCallStatus.SUCCEEDED
    log.outcome = "READ"
    log.response_payload = reading.model_dump(mode="json")
    log.input_tokens = result.input_tokens
    log.output_tokens = result.output_tokens
    log.latency_ms = result.latency_ms
    log.finished_at = datetime.now(UTC)
    await db.commit()


async def get_reading(db: AsyncSession, log_id: uuid.UUID) -> DrawingReading:
    log = await db.get(ModelCallLog, log_id)
    if log is None or log.trigger != MentionFollowupTrigger.CUTTING_DRAWING:
        raise AppError("NOT_FOUND", "Không tìm thấy lượt đọc bản vẽ.", 404)
    if log.status != ModelCallStatus.SUCCEEDED:
        return DrawingReading(status=log.status.value)
    return DrawingReading(status="SUCCEEDED", **(log.response_payload or {}))


async def _fail(db: AsyncSession, log: ModelCallLog, outcome: str, exc: Exception) -> None:
    log.status = ModelCallStatus.FAILED
    log.outcome = outcome
    log.error_type = type(exc).__name__
    log.error_message = str(exc)[:500]
    log.finished_at = datetime.now(UTC)
    await db.commit()
