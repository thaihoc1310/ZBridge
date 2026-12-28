from app.celery_app import celery_app
from app.db.database import SessionLocal
from app.services.log_retention import (
    purge_expired_delivery_logs,
    purge_expired_mention_context,
)
from app.services.staff_service import refresh_member_avatars
from app.tasks.async_utils import run_async


@celery_app.task(
    name="zbridge.maintenance.purge_expired_delivery_logs",
    ignore_result=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def purge_delivery_logs() -> None:
    run_async(purge_expired_delivery_logs())


@celery_app.task(
    name="zbridge.maintenance.purge_expired_mention_context",
    ignore_result=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def purge_mention_context() -> None:
    run_async(purge_expired_mention_context())


async def _refresh_member_avatars() -> None:
    async with SessionLocal() as db:
        await refresh_member_avatars(db)


@celery_app.task(
    name="zbridge.maintenance.refresh_member_avatars",
    ignore_result=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def refresh_avatars() -> None:
    run_async(_refresh_member_avatars())
