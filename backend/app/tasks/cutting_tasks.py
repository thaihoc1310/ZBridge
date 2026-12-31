import uuid

from app.celery_app import celery_app
from app.db.database import SessionLocal
from app.services.cutting_ai import READ_TASK, read_drawing
from app.tasks.async_utils import run_async


async def _read(log_id: uuid.UUID, image: str) -> None:
    async with SessionLocal() as db:
        await read_drawing(db, log_id, image)


@celery_app.task(name=READ_TASK, ignore_result=True)
def read_cutting_drawing(log_id: str, image: str) -> None:
    """Runs on the `ai` queue, the only worker holding the model API key."""
    run_async(_read(uuid.UUID(log_id), image))
