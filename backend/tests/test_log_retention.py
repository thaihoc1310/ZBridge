from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.database import Base
from app.models import (
    BotDeliveryLog,
    Customer,
    DebtReminderAutomation,
    DebtReminderRun,
    DriveConversionFolder,
    DriveConversionJob,
    MentionAutomation,
    MentionContextMessage,
    MentionFollowup,
    ModelCallLog,
    ZaloAccount,
    ZaloGroup,
)
from app.models.entities import (
    DebtReminderStatus,
    DeliveryStatus,
    DeliveryType,
    DriveConversionJobStatus,
    MentionFollowupStatus,
    MentionFollowupTrigger,
    ModelCallStatus,
)
from app.services.log_retention import (
    delete_expired_delivery_logs,
    delete_expired_mention_context,
    delete_expired_model_call_logs,
)


async def test_delivery_logs_are_deleted_only_after_seven_days() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2026, 8, 17, 2, tzinfo=UTC)

    async with session_factory() as db:
        account = ZaloAccount()
        db.add(account)
        await db.flush()
        group = ZaloGroup(
            zalo_account_id=account.id,
            zalo_group_id="retention-group",
            name="Khách hàng kiểm thử retention",
            member_count=3,
            is_available=True,
            last_synced_at=now,
        )
        db.add(group)
        await db.flush()
        db.add(Customer(id=group.id, zalo_group_id=group.id))
        await db.flush()
        db.add_all(
            [
                BotDeliveryLog(
                    customer_id=group.id,
                    type=DeliveryType.MENTION_AUTOMATION,
                    status=DeliveryStatus.SENT,
                    created_at=now - timedelta(days=31),
                ),
                BotDeliveryLog(
                    customer_id=group.id,
                    type=DeliveryType.MENTION_AUTOMATION,
                    status=DeliveryStatus.FAILED,
                    created_at=now - timedelta(days=30),
                ),
                BotDeliveryLog(
                    customer_id=group.id,
                    type=DeliveryType.MANUAL_MESSAGE,
                    status=DeliveryStatus.SENT,
                    created_at=now - timedelta(days=29),
                ),
            ]
        )
        await db.commit()

        deleted_count = await delete_expired_delivery_logs(db, now=now)
        remaining_logs = list(
            await db.scalars(select(BotDeliveryLog).order_by(BotDeliveryLog.created_at))
        )

        assert deleted_count == 1
        assert len(remaining_logs) == 2
        assert remaining_logs[0].created_at == (now - timedelta(days=30)).replace(tzinfo=None)

    await engine.dispose()


async def test_model_call_logs_keep_exactly_thirty_days() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2026, 8, 24, 2, tzinfo=UTC)

    async with session_factory() as db:
        for age in (31, 30, 29):
            db.add(
                ModelCallLog(
                    customer_name=f"Khách {age}",
                    trigger=MentionFollowupTrigger.MENTION,
                    provider="fptcloud",
                    model="DeepSeek-V4-Flash",
                    request_payload={"conversation": [{"text": f"tin {age}"}]},
                    status=ModelCallStatus.SUCCEEDED,
                    outcome="SKIPPED",
                    created_at=now - timedelta(days=age),
                )
            )
        await db.commit()

        assert await delete_expired_model_call_logs(db, now=now) == 1
        remaining = list(
            await db.scalars(select(ModelCallLog).order_by(ModelCallLog.created_at))
        )
        assert [row.customer_name for row in remaining] == ["Khách 30", "Khách 29"]

    await engine.dispose()


async def test_context_keeps_the_source_of_an_active_loop() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2026, 8, 24, 2, tzinfo=UTC)
    old = now - timedelta(days=8)

    async with session_factory() as db:
        account = ZaloAccount()
        db.add(account)
        await db.flush()
        group = ZaloGroup(
            zalo_account_id=account.id,
            zalo_group_id="context-retention",
            name="Nhóm giữ nguồn",
            member_count=2,
            is_available=True,
            last_synced_at=now,
        )
        db.add(group)
        await db.flush()
        automation = MentionAutomation(
            zalo_group_id=group.id,
            enabled=True,
            delay_minutes=60,
            active_windows=[{"start": "00:00", "end": "23:59"}],
        )
        db.add(automation)
        await db.flush()
        db.add_all(
            [
                MentionContextMessage(
                    automation_id=automation.id,
                    message_id="active-source",
                    content="@A xử lý giúp",
                    reactions=[
                        {
                            "event_id": "active-reaction",
                            "reactor_id": "a",
                            "reaction": "heart",
                            "reacted_at": old.isoformat(),
                        }
                    ],
                    sent_at=old,
                ),
                MentionContextMessage(
                    automation_id=automation.id,
                    message_id="unreferenced-old",
                    content="tin cũ",
                    reactions=[
                        {
                            "event_id": "expired-reaction",
                            "reactor_id": "b",
                            "reaction": "like",
                            "reacted_at": old.isoformat(),
                        }
                    ],
                    sent_at=old,
                ),
                MentionFollowup(
                    automation_id=automation.id,
                    source_message_id="active-source",
                    target_user_ids=["a"],
                    target_display_names=["A"],
                    due_at=now,
                    status=MentionFollowupStatus.PENDING,
                ),
            ]
        )
        await db.commit()

        assert await delete_expired_mention_context(db, now=now) == 1
        remaining = list(await db.scalars(select(MentionContextMessage)))
        assert [message.message_id for message in remaining] == ["active-source"]
        assert remaining[0].reactions[0]["event_id"] == "active-reaction"

    await engine.dispose()


async def test_finished_debt_reminder_runs_keep_exactly_30_days() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2026, 8, 24, 2, tzinfo=UTC)

    async with session_factory() as db:
        account = ZaloAccount()
        db.add(account)
        await db.flush()
        group = ZaloGroup(
            zalo_account_id=account.id,
            zalo_group_id="debt-run-retention",
            name="Khách kiểm thử lịch sử công nợ",
            member_count=2,
            is_available=True,
            last_synced_at=now,
        )
        db.add(group)
        await db.flush()
        customer = Customer(zalo_group_id=group.id)
        db.add(customer)
        await db.flush()
        automation = DebtReminderAutomation(
            customer_id=customer.id,
            message_parts=[{"type": "text", "text": "Nhắc nợ"}],
        )
        db.add(automation)
        await db.flush()
        for age in (31, 30, 10):
            processed_at = now - timedelta(days=age)
            db.add(
                DebtReminderRun(
                    automation_id=automation.id,
                    scheduled_for=processed_at,
                    retry_at=processed_at,
                    status=DebtReminderStatus.SENT,
                    processed_at=processed_at,
                )
            )
        db.add(
            DebtReminderRun(
                automation_id=automation.id,
                scheduled_for=now - timedelta(days=90),
                retry_at=now - timedelta(days=90),
                status=DebtReminderStatus.PENDING,
            )
        )
        await db.commit()

        await delete_expired_delivery_logs(db, now=now)
        remaining = list(await db.scalars(select(DebtReminderRun)))

        assert len(remaining) == 3
        assert any(run.status == DebtReminderStatus.PENDING for run in remaining)
        assert sorted(
            (now.replace(tzinfo=None) - run.processed_at).days
            for run in remaining
            if run.processed_at is not None
        ) == [10, 30]

    await engine.dispose()


async def test_finished_drive_jobs_keep_exactly_30_days() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2026, 8, 24, 2, tzinfo=UTC)

    async with session_factory() as db:
        folder = DriveConversionFolder(
            folder_id="retention-drive-folder",
            name="Drive retention",
            url="https://drive.google.com/drive/folders/retention-drive-folder",
            capabilities={},
            last_checked_at=now,
        )
        db.add(folder)
        await db.flush()
        for age in (31, 30, 10):
            db.add(
                DriveConversionJob(
                    folder_id=folder.id,
                    status=DriveConversionJobStatus.COMPLETED,
                    finished_at=now - timedelta(days=age),
                )
            )
        db.add(
            DriveConversionJob(
                folder_id=folder.id,
                status=DriveConversionJobStatus.PROCESSING,
                started_at=now - timedelta(days=90),
            )
        )
        await db.commit()

        await delete_expired_delivery_logs(db, now=now)
        remaining = list(await db.scalars(select(DriveConversionJob)))

        assert len(remaining) == 3
        assert any(job.status == DriveConversionJobStatus.PROCESSING for job in remaining)
        assert sorted(
            (now.replace(tzinfo=None) - job.finished_at).days
            for job in remaining
            if job.finished_at is not None
        ) == [10, 30]

    await engine.dispose()


async def test_only_finished_mention_followups_are_purged() -> None:
    """Live loops must survive retention; a cancelled one from months ago must not."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2026, 8, 17, 2, tzinfo=UTC)
    long_ago = now - timedelta(days=90)

    async with session_factory() as db:
        account = ZaloAccount()
        db.add(account)
        await db.flush()
        group = ZaloGroup(
            zalo_account_id=account.id,
            zalo_group_id="followup-retention",
            name="Nhóm dọn followup",
            member_count=2,
            is_available=True,
            last_synced_at=now,
        )
        db.add(group)
        await db.flush()
        automation = MentionAutomation(
            zalo_group_id=group.id,
            enabled=True,
            delay_minutes=60,
            active_windows=[{"start": "00:00", "end": "23:59"}],
        )
        db.add(automation)
        await db.flush()
        db.add_all(
            [
                MentionFollowup(
                    automation_id=automation.id,
                    source_message_id="old-cancelled",
                    target_user_ids=["u1"],
                    target_display_names=["Người 1"],
                    due_at=long_ago,
                    processed_at=long_ago,
                    status=MentionFollowupStatus.CANCELLED,
                ),
                MentionFollowup(
                    automation_id=automation.id,
                    source_message_id="old-failed",
                    target_user_ids=["u2"],
                    target_display_names=["Người 2"],
                    due_at=long_ago,
                    processed_at=long_ago,
                    status=MentionFollowupStatus.FAILED,
                ),
                # Still looping: no processed_at, must never be deleted.
                MentionFollowup(
                    automation_id=automation.id,
                    source_message_id="still-waiting",
                    target_user_ids=["u3"],
                    target_display_names=["Người 3"],
                    due_at=long_ago,
                    status=MentionFollowupStatus.PENDING,
                ),
                MentionFollowup(
                    automation_id=automation.id,
                    source_message_id="recently-cancelled",
                    target_user_ids=["u4"],
                    target_display_names=["Người 4"],
                    due_at=now,
                    processed_at=now - timedelta(days=2),
                    status=MentionFollowupStatus.CANCELLED,
                ),
            ]
        )
        await db.commit()

        await delete_expired_delivery_logs(db, now=now)

        remaining = sorted(
            row for row in (await db.scalars(select(MentionFollowup.source_message_id))).all()
        )
        assert remaining == ["recently-cancelled", "still-waiting"]

    await engine.dispose()


async def test_finished_cutting_orders_and_drawings_go_after_180_days(
    tmp_path, monkeypatch
) -> None:
    from decimal import Decimal

    from app.core.config import settings
    from app.models.entities import (
        CuttingEvent,
        CuttingFile,
        CuttingLine,
        CuttingMaterial,
        CuttingOrder,
        CuttingOrderStatus,
    )
    from app.services.log_retention import delete_expired_cutting_orders

    monkeypatch.setattr(settings, "cutting_files_dir", str(tmp_path))
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime(2027, 7, 1, tzinfo=UTC)
    old, recent = now - timedelta(days=181), now - timedelta(days=179)
    specs = {
        "done-old": (CuttingOrderStatus.DONE, {"completed_at": old}),
        "recalled-old": (CuttingOrderStatus.RECALLED, {"recalled_at": old}),
        "done-recent": (CuttingOrderStatus.DONE, {"completed_at": recent}),
        "open-ancient": (CuttingOrderStatus.OPEN, {}),
    }
    async with sessions() as db:
        material = CuttingMaterial(name="Inox 304", name_key="inox 304")
        db.add(material)
        await db.flush()
        for number, (name, (status, stamps)) in enumerate(specs.items(), start=1):
            order = CuttingOrder(
                number=number,
                customer_name=name,
                ordered_on=(now - timedelta(days=400)).date(),
                status=status,
                created_by_name="Kỹ thuật",
                **stamps,
            )
            db.add(order)
            await db.flush()
            db.add(
                CuttingLine(
                    order_id=order.id,
                    no=1,
                    material_id=material.id,
                    material_name="Inox 304",
                    thickness_mm=Decimal(2),
                    quantity=1,
                )
            )
            db.add(CuttingEvent(order_id=order.id, actor_name="Kỹ thuật", type="created"))
            db.add(
                CuttingFile(
                    order_id=order.id,
                    original_name=f"{name}.dxf",
                    size_bytes=1,
                    sha256="0" * 64,
                    storage_key=name,
                )
            )
            (tmp_path / name).write_bytes(b"x")
        await db.commit()

        assert await delete_expired_cutting_orders(db, now=now) == 2
        assert await delete_expired_cutting_orders(db, now=now) == 0
        left = set((await db.scalars(select(CuttingOrder.customer_name))).all())
        assert left == {"done-recent", "open-ancient"}
        assert len((await db.scalars(select(CuttingLine.id))).all()) == 2
        assert len((await db.scalars(select(CuttingEvent.id))).all()) == 2
        assert sorted(p.name for p in tmp_path.iterdir()) == ["done-recent", "open-ancient"]
    await engine.dispose()
