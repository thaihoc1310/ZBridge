import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, delete, exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.database import SessionLocal
from app.models import (
    BotDeliveryLog,
    DebtPaymentConfirmation,
    DebtReminderRun,
    DriveConversionJob,
    MentionContextMessage,
    MentionFollowup,
    ModelCallLog,
)
from app.models.entities import (
    CuttingEvent,
    CuttingFile,
    CuttingLine,
    CuttingOrder,
    CuttingOrderStatus,
    DebtReminderStatus,
    DriveConversionJobStatus,
    MentionFollowupStatus,
)
from app.services.cutting_service import _unlink

logger = logging.getLogger(__name__)

ACTIVITY_LOG_RETENTION_DAYS = 30
DEBT_REMINDER_RUN_RETENTION_DAYS = 30
DEBT_PAYMENT_CONFIRMATION_RETENTION_DAYS = 30
DRIVE_CONVERSION_JOB_RETENTION_DAYS = 30
#: Finished or recalled cutting orders, with their việc, history and drawings.
CUTTING_ORDER_RETENTION_DAYS = 180


async def delete_expired_delivery_logs(
    db: AsyncSession,
    *,
    now: datetime | None = None,
) -> int:
    reference = now or datetime.now(UTC)
    cutoff = reference - timedelta(days=ACTIVITY_LOG_RETENTION_DAYS)
    debt_cutoff = reference - timedelta(days=DEBT_REMINDER_RUN_RETENTION_DAYS)
    drive_cutoff = reference - timedelta(days=DRIVE_CONVERSION_JOB_RETENTION_DAYS)
    result = await db.execute(
        delete(BotDeliveryLog).where(BotDeliveryLog.created_at < cutoff)
    )
    await db.execute(
        delete(DebtReminderRun).where(
            DebtReminderRun.processed_at < debt_cutoff,
            DebtReminderRun.status.in_(
                [
                    DebtReminderStatus.SENT,
                    DebtReminderStatus.FAILED,
                    DebtReminderStatus.SKIPPED,
                    DebtReminderStatus.CANCELLED,
                ]
            ),
        )
    )
    await db.execute(
        delete(DebtPaymentConfirmation).where(
            DebtPaymentConfirmation.created_at < debt_cutoff
        )
    )
    # Follow-ups in a terminal state only: PENDING/PROCESSING rows are live loops
    # still waiting for the customer to reply.
    await db.execute(
        delete(MentionFollowup).where(
            MentionFollowup.processed_at < cutoff,
            MentionFollowup.status.in_(
                [
                    MentionFollowupStatus.SENT,
                    MentionFollowupStatus.FAILED,
                    MentionFollowupStatus.SKIPPED,
                    MentionFollowupStatus.CANCELLED,
                ]
            ),
        )
    )
    # Folder registrations are configuration and stay. Finished scan/conversion
    # jobs are transient history; deleting a job cascades to its discovered item
    # rows and prevents file metadata from accumulating forever.
    await db.execute(
        delete(DriveConversionJob).where(
            DriveConversionJob.finished_at < drive_cutoff,
            DriveConversionJob.status.in_(
                [
                    DriveConversionJobStatus.COMPLETED,
                    DriveConversionJobStatus.FAILED,
                ]
            ),
        )
    )
    await db.commit()
    return result.rowcount or 0


async def delete_expired_model_call_logs(
    db: AsyncSession,
    *,
    now: datetime | None = None,
) -> int:
    cutoff = (now or datetime.now(UTC)) - timedelta(days=ACTIVITY_LOG_RETENTION_DAYS)
    result = await db.execute(
        delete(ModelCallLog).where(ModelCallLog.created_at < cutoff)
    )
    await db.commit()
    return result.rowcount or 0


async def delete_expired_mention_context(
    db: AsyncSession,
    *,
    now: datetime | None = None,
) -> int:
    cutoff = (now or datetime.now(UTC)) - timedelta(
        hours=settings.mention_context_retention_hours
    )
    active_source = exists(
        select(MentionFollowup.id).where(
            MentionFollowup.automation_id == MentionContextMessage.automation_id,
            MentionFollowup.source_message_id == MentionContextMessage.message_id,
            MentionFollowup.status.in_(
                {
                    MentionFollowupStatus.CLASSIFYING,
                    MentionFollowupStatus.PENDING,
                    MentionFollowupStatus.PROCESSING,
                }
            ),
        )
    )
    result = await db.execute(
        delete(MentionContextMessage).where(
            MentionContextMessage.sent_at < cutoff,
            ~active_source,
        )
    )
    await db.commit()
    return result.rowcount or 0


async def delete_expired_cutting_orders(
    db: AsyncSession, *, now: datetime | None = None
) -> int:
    """Orders done or recalled more than CUTTING_ORDER_RETENTION_DAYS ago, files included.

    Open orders stay however old they are. Drawings are unlinked only after the commit.
    """
    cutoff = (now or datetime.now(UTC)) - timedelta(days=CUTTING_ORDER_RETENTION_DAYS)
    expired = select(CuttingOrder.id).where(
        or_(
            and_(
                CuttingOrder.status == CuttingOrderStatus.DONE,
                CuttingOrder.completed_at < cutoff,
            ),
            and_(
                CuttingOrder.status == CuttingOrderStatus.RECALLED,
                CuttingOrder.recalled_at < cutoff,
            ),
        )
    )
    ids = list((await db.scalars(expired)).all())
    if not ids:
        return 0
    files = select(CuttingFile.storage_key).where(CuttingFile.order_id.in_(ids))
    keys = list((await db.scalars(files)).all())
    for child in (CuttingEvent, CuttingFile, CuttingLine):
        await db.execute(delete(child).where(child.order_id.in_(ids)))
    await db.execute(delete(CuttingOrder).where(CuttingOrder.id.in_(ids)))
    await db.commit()
    for key in keys:
        _unlink(key)
    return len(ids)


async def purge_expired_delivery_logs() -> int:
    async with SessionLocal() as db:
        deleted_count = await delete_expired_delivery_logs(db)
        deleted_model_calls = await delete_expired_model_call_logs(db)
        deleted_cutting_orders = await delete_expired_cutting_orders(db)

    logger.info(
        "Activity log retention completed: retention_days=%d "
        "debt_retention_days=%d drive_retention_days=%d "
        "delivery_deleted=%d model_calls_deleted=%d cutting_orders_deleted=%d",
        ACTIVITY_LOG_RETENTION_DAYS,
        DEBT_REMINDER_RUN_RETENTION_DAYS,
        DRIVE_CONVERSION_JOB_RETENTION_DAYS,
        deleted_count,
        deleted_model_calls,
        deleted_cutting_orders,
    )
    return deleted_count


async def purge_expired_mention_context() -> int:
    async with SessionLocal() as db:
        deleted_count = await delete_expired_mention_context(db)
    logger.info(
        "Mention context retention completed: retention_hours=%d deleted=%d",
        settings.mention_context_retention_hours,
        deleted_count,
    )
    return deleted_count
