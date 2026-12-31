from __future__ import annotations

import enum
import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func
from sqlalchemy.types import Uuid

from app.db.database import Base


class BotStatus(enum.StrEnum):
    CONNECTED = "CONNECTED"
    DISCONNECTED = "DISCONNECTED"
    CONNECTING = "CONNECTING"
    AUTH_REQUIRED = "AUTH_REQUIRED"
    ERROR = "ERROR"


class DeliveryStatus(enum.StrEnum):
    SENT = "SENT"
    FAILED = "FAILED"


class DeliveryType(enum.StrEnum):
    MANUAL_MESSAGE = "MANUAL_MESSAGE"
    MENTION_AUTOMATION = "MENTION_AUTOMATION"
    DEBT_PAYMENT_CONFIRMATION = "DEBT_PAYMENT_CONFIRMATION"
    DEBT_REMINDER_IMAGE = "DEBT_REMINDER_IMAGE"
    DEBT_REMINDER_LINK = "DEBT_REMINDER_LINK"
    DEBT_REMINDER_MESSAGE = "DEBT_REMINDER_MESSAGE"


class DebtReminderStatus(enum.StrEnum):
    PENDING = "PENDING"
    PROCESSING = "PROCESSING"
    SENT = "SENT"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"
    CANCELLED = "CANCELLED"


class MentionTargetKind(enum.StrEnum):
    """Which automation a target is listed for; one person may be in both."""

    MENTION = "MENTION"
    PRICE = "PRICE"


class MentionFollowupTrigger(enum.StrEnum):
    """What created the follow-up; both paths require a confident AI verdict."""

    MENTION = "MENTION"
    PRICE_INQUIRY = "PRICE_INQUIRY"
    #: Only ever on a ModelCallLog: the AI check behind a payment notice.
    PAYMENT_CONFIRMATION = "PAYMENT_CONFIRMATION"
    #: Only ever on a ModelCallLog: the AI reading of a cutting drawing.
    CUTTING_DRAWING = "CUTTING_DRAWING"


class PaymentConfirmationStatus(enum.StrEnum):
    """PENDING (AI deciding) -> CONFIRMED -> SENDING -> SENT, or a terminal
    SKIPPED (not an affirmative payment, or no debt sheet) or FAILED.

    DUPLICATE is no longer produced (a once-a-day limit was dropped) and is kept
    only so any row written under it still loads.
    """

    PENDING = "PENDING"
    CONFIRMED = "CONFIRMED"
    SENDING = "SENDING"
    SENT = "SENT"
    SKIPPED = "SKIPPED"
    DUPLICATE = "DUPLICATE"
    FAILED = "FAILED"


class MentionFollowupStatus(enum.StrEnum):
    CLASSIFYING = "CLASSIFYING"
    PENDING = "PENDING"
    PROCESSING = "PROCESSING"
    SENT = "SENT"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"
    CANCELLED = "CANCELLED"


class ModelCallStatus(enum.StrEnum):
    PROCESSING = "PROCESSING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"


class DriveConversionJobStatus(enum.StrEnum):
    SCANNING = "SCANNING"
    READY = "READY"
    QUEUED = "QUEUED"
    PROCESSING = "PROCESSING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


class DriveConversionItemStatus(enum.StrEnum):
    DISCOVERED = "DISCOVERED"
    PENDING = "PENDING"
    PROCESSING = "PROCESSING"
    CONVERTED = "CONVERTED"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"


class CuttingOrderStatus(enum.StrEnum):
    OPEN = "OPEN"
    DONE = "DONE"
    RECALLED = "RECALLED"


class CuttingLineStatus(enum.StrEnum):
    OPEN = "OPEN"
    CLAIMED = "CLAIMED"
    DONE = "DONE"


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Permission(TimestampMixin, Base):
    __tablename__ = "permissions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)

    roles: Mapped[list[Role]] = relationship(
        secondary="role_permissions", back_populates="permissions"
    )


class Role(TimestampMixin, Base):
    __tablename__ = "roles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    permissions: Mapped[list[Permission]] = relationship(
        secondary="role_permissions",
        back_populates="roles",
        order_by="Permission.code",
    )
    users: Mapped[list[User]] = relationship(back_populates="role")


class RolePermission(Base):
    __tablename__ = "role_permissions"

    role_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("roles.id", ondelete="CASCADE"), primary_key=True
    )
    permission_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("permissions.id", ondelete="CASCADE"), primary_key=True
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(255))
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    password_changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    role_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("roles.id", ondelete="RESTRICT"), nullable=False, index=True
    )

    role: Mapped[Role] = relationship(back_populates="users")

    @property
    def permission_codes(self) -> frozenset[str]:
        """Requires ``role.permissions`` to be eager-loaded (see ``api.deps``)."""
        return frozenset(permission.code for permission in self.role.permissions)


class ZaloAccount(TimestampMixin, Base):
    __tablename__ = "zalo_accounts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    zalo_user_id: Mapped[str | None] = mapped_column(String(128), unique=True)
    display_name: Mapped[str | None] = mapped_column(String(255))
    avatar_url: Mapped[str | None] = mapped_column(Text)
    status: Mapped[BotStatus] = mapped_column(
        Enum(BotStatus, native_enum=False), default=BotStatus.AUTH_REQUIRED, nullable=False
    )
    last_connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_health_check_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)

    groups: Mapped[list[ZaloGroup]] = relationship(back_populates="account")


class ZaloGroup(TimestampMixin, Base):
    __tablename__ = "zalo_groups"
    __table_args__ = (
        UniqueConstraint("zalo_account_id", "zalo_group_id", name="uq_account_zalo_group"),
        Index("ix_zalo_groups_available_name", "is_available", "name"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    zalo_account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("zalo_accounts.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    zalo_group_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(Text)
    member_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    missing_sync_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    last_synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    account: Mapped[ZaloAccount] = relationship(back_populates="groups")
    customer: Mapped[Customer | None] = relationship(
        back_populates="group", cascade="all, delete-orphan", uselist=False
    )
    mention_automation: Mapped[MentionAutomation | None] = relationship(
        back_populates="group", cascade="all, delete-orphan", uselist=False
    )


class Customer(TimestampMixin, Base):
    __tablename__ = "customers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    zalo_group_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("zalo_groups.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    has_debt: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    last_debt_paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text)
    #: The Google Sheet the debt reminder screenshots, verified when saved.
    debt_file_url: Mapped[str | None] = mapped_column(Text)

    group: Mapped[ZaloGroup] = relationship(back_populates="customer")
    delivery_logs: Mapped[list[BotDeliveryLog]] = relationship(back_populates="customer")
    debt_reminder: Mapped[DebtReminderAutomation | None] = relationship(
        back_populates="customer", cascade="all, delete-orphan", uselist=False
    )
    payment_confirmations: Mapped[list[DebtPaymentConfirmation]] = relationship(
        back_populates="customer", cascade="all, delete-orphan"
    )


class BotDeliveryLog(Base):
    __tablename__ = "bot_delivery_logs"
    __table_args__ = (
        Index("ix_bot_delivery_logs_customer_created", "customer_id", "created_at"),
        Index("ix_bot_delivery_logs_status_created", "status", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    customer_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    type: Mapped[DeliveryType] = mapped_column(
        Enum(DeliveryType, native_enum=False), nullable=False
    )
    status: Mapped[DeliveryStatus] = mapped_column(
        Enum(DeliveryStatus, native_enum=False), nullable=False
    )
    zalo_message_id: Mapped[str | None] = mapped_column(String(128))
    error_code: Mapped[str | None] = mapped_column(String(64))
    error_message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    customer: Mapped[Customer] = relationship(back_populates="delivery_logs")


class MentionAutomation(TimestampMixin, Base):
    __tablename__ = "mention_automations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    zalo_group_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("zalo_groups.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    #: Master switch, kept in step with the two feature flags below so the
    #: scheduler and classifier can keep asking one question.
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    mention_tag_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    price_inquiry_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    delay_minutes: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    active_windows: Mapped[list[dict[str, str]]] = mapped_column(
        JSON,
        default=lambda: [
            {"start": "08:00", "end": "12:00"},
            {"start": "14:00", "end": "18:00"},
        ],
        nullable=False,
    )

    group: Mapped[ZaloGroup] = relationship(back_populates="mention_automation")
    targets: Mapped[list[MentionTarget]] = relationship(
        back_populates="automation",
        cascade="all, delete-orphan",
        order_by="MentionTarget.display_name",
    )
    followups: Mapped[list[MentionFollowup]] = relationship(
        back_populates="automation", cascade="all, delete-orphan"
    )
    context_messages: Mapped[list[MentionContextMessage]] = relationship(
        back_populates="automation", cascade="all, delete-orphan"
    )


class MentionClassifierSettings(TimestampMixin, Base):
    """One global policy shared by every mention automation."""

    __tablename__ = "mention_classifier_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    ai_classifier_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    bare_mention_requires_response: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    skip_phrases: Mapped[list[str]] = mapped_column(JSON, nullable=False)


class DebtPaymentSettings(TimestampMixin, Base):
    """One global rule for messages that mark a customer as paid."""

    __tablename__ = "debt_payment_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    tracked_members: Mapped[list[dict[str, str | None]]] = mapped_column(
        JSON, default=list, nullable=False
    )
    notification_targets: Mapped[list[dict[str, str | None]]] = mapped_column(
        JSON, default=list, nullable=False
    )
    phrases: Mapped[list[str]] = mapped_column(JSON, nullable=False)


class DebtPaymentConfirmation(Base):
    """One trusted "đã thanh toán" message and the group notice it led to.

    The debt state itself is left to staff: a customer can pay several times.
    """

    __tablename__ = "debt_payment_confirmations"
    __table_args__ = (
        UniqueConstraint(
            "customer_id", "source_message_id", name="uq_debt_payment_confirmation_message"
        ),
        Index("ix_debt_payment_confirmations_created", "created_at"),
        Index("ix_debt_payment_confirmations_customer_status", "customer_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    customer_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_message_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sender_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sender_display_name: Mapped[str | None] = mapped_column(String(255))
    content: Mapped[str] = mapped_column(Text, nullable=False)
    matched_phrase: Mapped[str] = mapped_column(String(100), nullable=False)
    message_sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[PaymentConfirmationStatus] = mapped_column(
        Enum(PaymentConfirmationStatus, native_enum=False, length=16),
        default=PaymentConfirmationStatus.PENDING,
        nullable=False,
    )
    ai_confidence: Mapped[float | None] = mapped_column(Float)
    ai_reason: Mapped[str | None] = mapped_column(Text)
    classified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Set once Zalo accepts each acknowledgement, so a retry skips what already went out.
    reply_message_id: Mapped[str | None] = mapped_column(String(128))
    link_message_id: Mapped[str | None] = mapped_column(String(128))
    # applied_at: when every notice went out. failed_at: when it was given up.
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    customer: Mapped[Customer] = relationship(back_populates="payment_confirmations")


class MentionContextMessage(Base):
    """Short-lived inbound message history used only by the mention classifier."""

    __tablename__ = "mention_context_messages"
    __table_args__ = (
        UniqueConstraint("automation_id", "message_id", name="uq_mention_context_message"),
        Index("ix_mention_context_group_sent", "automation_id", "sent_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    automation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("mention_automations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    message_id: Mapped[str] = mapped_column(String(128), nullable=False)
    #: All non-zero msgId/cliMsgId aliases supplied by zca-js. A reaction may
    #: identify the same message by either value depending on the Zalo client.
    message_aliases: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    sender_id: Mapped[str | None] = mapped_column(String(128))
    sender_display_name: Mapped[str | None] = mapped_column(String(255))
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    mentions: Mapped[list[dict[str, object]]] = mapped_column(JSON, default=list, nullable=False)
    #: Heart/like events are embedded in their message so retention removes
    #: both together and the classifier never receives an orphan reaction.
    reactions: Mapped[list[dict[str, object]]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    automation: Mapped[MentionAutomation] = relationship(back_populates="context_messages")


class MentionTarget(TimestampMixin, Base):
    __tablename__ = "mention_targets"
    __table_args__ = (
        UniqueConstraint("automation_id", "zalo_user_id", "kind", name="uq_mention_target_user"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    automation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("mention_automations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    zalo_user_id: Mapped[str] = mapped_column(String(128), nullable=False)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(Text)
    kind: Mapped[MentionTargetKind] = mapped_column(
        Enum(MentionTargetKind, native_enum=False),
        default=MentionTargetKind.MENTION,
        server_default=MentionTargetKind.MENTION.value,
        nullable=False,
    )

    automation: Mapped[MentionAutomation] = relationship(back_populates="targets")


class StaffMember(TimestampMixin, Base):
    """The handful of people who get tagged, kept once instead of per customer.

    Picking a target used to mean fetching one group's members from Zalo. A
    company-wide roster makes the bulk editor instant, and makes "this person is
    in 6 of 8 customers" answerable without asking the gateway again.
    """

    __tablename__ = "staff_members"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    zalo_user_id: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(String(255))


class MentionFollowup(Base):
    __tablename__ = "mention_followups"
    __table_args__ = (
        UniqueConstraint("automation_id", "source_message_id", name="uq_mention_followup_source"),
        Index("ix_mention_followups_due", "status", "due_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    automation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("mention_automations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_message_id: Mapped[str] = mapped_column(String(128), nullable=False)
    source_sender_id: Mapped[str | None] = mapped_column(String(128))
    trigger: Mapped[MentionFollowupTrigger] = mapped_column(
        Enum(MentionFollowupTrigger, native_enum=False),
        default=MentionFollowupTrigger.MENTION,
        server_default=MentionFollowupTrigger.MENTION.value,
        nullable=False,
    )
    target_user_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    target_display_names: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # The exact due_at value whose send was most recently approved by the model.
    # A successful send/postpone changes due_at, making the next cycle require a
    # fresh read of the conversation before it can reach Zalo.
    evaluated_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[MentionFollowupStatus] = mapped_column(
        Enum(MentionFollowupStatus, native_enum=False),
        default=MentionFollowupStatus.PENDING,
        nullable=False,
    )
    #: Claims of the current work item, reset by whichever stage settles it.
    #: Deliberately NOT the retry budget: a failed send forces a fresh
    #: classification, and that classification resets this counter.
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    #: Zalo sends attempted for the tag currently owed. Only a confirmed send or
    #: a reply clears it, so MAX_ATTEMPTS is actually reachable.
    send_attempt_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    #: Times this loop has been re-pointed at a newer message, so a run of
    #: "ok"/"cảm ơn" cannot buy an unbounded number of model calls.
    repoint_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    send_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # When it last entered CLASSIFYING. Unlike claimed_at, a new message never
    # clears it, so the stuck watchdog can measure how long a verdict is taking.
    classifying_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_message_id: Mapped[str | None] = mapped_column(String(128))
    error_message: Mapped[str | None] = mapped_column(Text)
    classification_model: Mapped[str | None] = mapped_column(String(128))
    classification_result: Mapped[list[dict[str, object]] | None] = mapped_column(JSON)
    classification_error: Mapped[str | None] = mapped_column(Text)
    classification_input_tokens: Mapped[int | None] = mapped_column(Integer)
    classification_output_tokens: Mapped[int | None] = mapped_column(Integer)
    classification_latency_ms: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    automation: Mapped[MentionAutomation] = relationship(back_populates="followups")


class ModelCallLog(Base):
    """Seven-day audit trail for classifier requests and model responses."""

    __tablename__ = "model_call_logs"
    __table_args__ = (
        Index("ix_model_call_logs_created", "created_at"),
        Index("ix_model_call_logs_followup_created", "followup_id", "created_at"),
        Index("ix_model_call_logs_status_created", "status", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    followup_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("mention_followups.id", ondelete="SET NULL"),
        nullable=True,
    )
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("customers.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    customer_name: Mapped[str] = mapped_column(String(255), nullable=False)
    trigger: Mapped[MentionFollowupTrigger] = mapped_column(
        Enum(MentionFollowupTrigger, native_enum=False), nullable=False
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    request_payload: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False)
    response_payload: Mapped[dict[str, object] | None] = mapped_column(JSON)
    status: Mapped[ModelCallStatus] = mapped_column(
        Enum(ModelCallStatus, native_enum=False),
        default=ModelCallStatus.PROCESSING,
        nullable=False,
    )
    outcome: Mapped[str | None] = mapped_column(String(64))
    error_type: Mapped[str | None] = mapped_column(String(128))
    error_message: Mapped[str | None] = mapped_column(Text)
    input_tokens: Mapped[int | None] = mapped_column(Integer)
    output_tokens: Mapped[int | None] = mapped_column(Integer)
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DebtReminderAutomation(TimestampMixin, Base):
    __tablename__ = "debt_reminder_automations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    customer_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("customers.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    day_of_month: Mapped[int] = mapped_column(Integer, default=25, nullable=False)
    repeat_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="true", nullable=False
    )
    repeat_interval_days: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    send_time: Mapped[time] = mapped_column(
        Time(timezone=False), default=time(9, 0), nullable=False
    )
    message_parts: Mapped[list[dict[str, str]]] = mapped_column(
        JSON,
        default=lambda: [{"type": "text", "text": "Vui lòng thanh toán công nợ giúp mình nhé."}],
        nullable=False,
    )
    next_run_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )

    customer: Mapped[Customer] = relationship(back_populates="debt_reminder")
    runs: Mapped[list[DebtReminderRun]] = relationship(
        back_populates="automation", cascade="all, delete-orphan"
    )


class DebtReminderRun(TimestampMixin, Base):
    __tablename__ = "debt_reminder_runs"
    __table_args__ = (
        # Automatic slots stay unique. Manual sends use `now` as scheduled_for
        # and must not collide with a due automatic row at the same instant.
        Index(
            "uq_debt_reminder_run_schedule",
            "automation_id",
            "scheduled_for",
            unique=True,
            postgresql_where=text("NOT is_manual"),
            sqlite_where=text("NOT is_manual"),
        ),
        Index(
            "uq_debt_reminder_run_manual_request",
            "automation_id",
            "triggered_by_user_id",
            "manual_request_id",
            unique=True,
            postgresql_where=text("is_manual AND manual_request_id IS NOT NULL"),
            sqlite_where=text("is_manual AND manual_request_id IS NOT NULL"),
        ),
        Index("ix_debt_reminder_runs_due", "status", "retry_at"),
        Index(
            "uq_debt_reminder_runs_active_automation",
            "automation_id",
            unique=True,
            postgresql_where=text("status IN ('PENDING', 'PROCESSING')"),
            sqlite_where=text("status IN ('PENDING', 'PROCESSING')"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    automation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("debt_reminder_automations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    scheduled_for: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    is_manual: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="false", nullable=False
    )
    triggered_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    triggered_by_email: Mapped[str | None] = mapped_column(String(320))
    manual_request_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    retry_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[DebtReminderStatus] = mapped_column(
        Enum(DebtReminderStatus, native_enum=False),
        default=DebtReminderStatus.PENDING,
        nullable=False,
    )
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sheet_file_id: Mapped[str | None] = mapped_column(String(255))
    sheet_name: Mapped[str | None] = mapped_column(String(255))
    sheet_url: Mapped[str | None] = mapped_column(Text)
    image_message_id: Mapped[str | None] = mapped_column(String(128))
    link_message_id: Mapped[str | None] = mapped_column(String(128))
    text_message_id: Mapped[str | None] = mapped_column(String(128))
    error_code: Mapped[str | None] = mapped_column(String(64))
    error_message: Mapped[str | None] = mapped_column(Text)

    automation: Mapped[DebtReminderAutomation] = relationship(back_populates="runs")


class DriveConversionFolder(TimestampMixin, Base):
    __tablename__ = "drive_conversion_folders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    folder_id: Mapped[str] = mapped_column(String(255), nullable=False, unique=True, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    drive_id: Mapped[str | None] = mapped_column(String(255))
    capabilities: Mapped[dict[str, object]] = mapped_column(JSON, default=dict, nullable=False)
    last_checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    jobs: Mapped[list[DriveConversionJob]] = relationship(
        back_populates="folder", cascade="all, delete-orphan"
    )


class GoogleOAuthConnection(TimestampMixin, Base):
    """Singleton Google account used by Drive conversion jobs.

    The refresh token is encrypted by the application before it reaches this
    table. Keeping the connection system-wide matches the system-wide Drive
    converter permission and avoids different workers seeing different users.
    """

    __tablename__ = "google_oauth_connections"
    __table_args__ = (CheckConstraint("id = 1", name="ck_google_oauth_connection_singleton"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    encrypted_refresh_token: Mapped[str] = mapped_column(Text, nullable=False)
    scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    connected_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    connected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    last_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)


class DriveConversionJob(TimestampMixin, Base):
    __tablename__ = "drive_conversion_jobs"
    __table_args__ = (
        Index("ix_drive_conversion_jobs_folder_created", "folder_id", "created_at"),
        Index("ix_drive_conversion_jobs_status_created", "status", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    folder_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("drive_conversion_folders.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    status: Mapped[DriveConversionJobStatus] = mapped_column(
        Enum(DriveConversionJobStatus, native_enum=False),
        default=DriveConversionJobStatus.SCANNING,
        nullable=False,
    )
    delete_originals: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    total_files: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    selected_files: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    converted_files: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failed_files: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    skipped_files: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_message: Mapped[str | None] = mapped_column(Text)
    # Celery may redeliver an acks-late task. The token lets the same delivery
    # resume after a crash while rejecting a different task trying to process
    # the job concurrently.
    claim_token: Mapped[str | None] = mapped_column(String(255), index=True)

    folder: Mapped[DriveConversionFolder] = relationship(back_populates="jobs")
    items: Mapped[list[DriveConversionItem]] = relationship(
        back_populates="job", cascade="all, delete-orphan"
    )


class DriveConversionItem(TimestampMixin, Base):
    __tablename__ = "drive_conversion_items"
    __table_args__ = (
        UniqueConstraint("job_id", "source_file_id", name="uq_drive_conversion_job_source"),
        Index("ix_drive_conversion_items_job_status", "job_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    job_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("drive_conversion_jobs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    source_file_id: Mapped[str] = mapped_column(String(255), nullable=False)
    source_name: Mapped[str] = mapped_column(String(500), nullable=False)
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    parent_folder_id: Mapped[str] = mapped_column(String(255), nullable=False)
    parent_folder_name: Mapped[str] = mapped_column(String(500), nullable=False)
    parent_folder_url: Mapped[str] = mapped_column(Text, nullable=False)
    relative_path: Mapped[str] = mapped_column(Text, nullable=False)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    can_download: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_trash: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    selected: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[DriveConversionItemStatus] = mapped_column(
        Enum(DriveConversionItemStatus, native_enum=False),
        default=DriveConversionItemStatus.DISCOVERED,
        nullable=False,
    )
    destination_file_id: Mapped[str | None] = mapped_column(String(255))
    destination_url: Mapped[str | None] = mapped_column(Text)
    original_trashed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(64))
    error_message: Mapped[str | None] = mapped_column(Text)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    job: Mapped[DriveConversionJob] = relationship(back_populates="items")


class CuttingMaterial(TimestampMixin, Base):
    __tablename__ = "cutting_materials"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    #: Letters and digits only, casefolded, so "Inox 304" and "INOX-304." collide.
    name_key: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class CuttingOrder(TimestampMixin, Base):
    __tablename__ = "cutting_orders"
    __table_args__ = (
        CheckConstraint("priority BETWEEN 0 AND 2", name="ck_cutting_orders_priority"),
        Index("ix_cutting_orders_status_due", "status", "due_on"),
        Index("ix_cutting_orders_status_completed", "status", "completed_at"),
        Index("ix_cutting_orders_status_recalled", "status", "recalled_at"),
        Index("ix_cutting_orders_customer_id", "customer_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    number: Mapped[int] = mapped_column(Integer, unique=True, nullable=False)
    client_token: Mapped[uuid.UUID | None] = mapped_column(Uuid, unique=True)
    #: NULL for a walk-in customer typed by name ("khách lẻ").
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("customers.id", ondelete="RESTRICT")
    )
    customer_name: Mapped[str] = mapped_column(String(255), nullable=False)
    #: Vietnam calendar day the customer ordered; defaults to the day the order was created.
    ordered_on: Mapped[date] = mapped_column(Date, nullable=False)
    #: 0 thường, 1 ưu tiên, 2 gấp; open orders list by priority, then due day.
    priority: Mapped[int] = mapped_column(
        SmallInteger, default=0, server_default="0", nullable=False
    )
    note: Mapped[str | None] = mapped_column(Text)
    status: Mapped[CuttingOrderStatus] = mapped_column(
        Enum(CuttingOrderStatus, native_enum=False, length=16),
        default=CuttingOrderStatus.OPEN,
        nullable=False,
    )
    #: Bumped on every change to the order or its lines; clients echo it back.
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1", nullable=False)
    # Bumped only by an engineer's edit, so edits and claims made from a stale screen are
    # refused without cutters' claims and Xong making every screen stale.
    content_version: Mapped[int] = mapped_column(
        Integer, default=1, server_default="1", nullable=False
    )
    #: Line numbers are never reused, even after a line is removed.
    next_line_no: Mapped[int] = mapped_column(
        Integer, default=1, server_default="1", nullable=False
    )
    #: Vietnam calendar day; late once that day has passed.
    due_on: Mapped[date | None] = mapped_column(Date)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    created_by_name: Mapped[str] = mapped_column(String(255), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recalled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recalled_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    recalled_by_name: Mapped[str | None] = mapped_column(String(255))
    recall_reason: Mapped[str | None] = mapped_column(Text)

    lines: Mapped[list[CuttingLine]] = relationship(
        back_populates="order",
        order_by="CuttingLine.no",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    files: Mapped[list[CuttingFile]] = relationship(
        back_populates="order", order_by="CuttingFile.created_at, CuttingFile.id"
    )


class CuttingLine(TimestampMixin, Base):
    __tablename__ = "cutting_lines"
    __table_args__ = (
        UniqueConstraint("order_id", "no", name="uq_cutting_lines_order_no"),
        CheckConstraint("thickness_mm > 0", name="ck_cutting_lines_thickness"),
        CheckConstraint("quantity > 0", name="ck_cutting_lines_quantity"),
        Index("ix_cutting_lines_order_id", "order_id"),
        Index("ix_cutting_lines_claimed_status", "claimed_by_user_id", "status"),
        Index("ix_cutting_lines_spec_status", "material_id", "thickness_mm", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("cutting_orders.id", ondelete="CASCADE"), nullable=False
    )
    no: Mapped[int] = mapped_column(Integer, nullable=False)
    material_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("cutting_materials.id", ondelete="RESTRICT"), nullable=False
    )
    material_name: Mapped[str] = mapped_column(String(100), nullable=False)
    thickness_mm: Mapped[Decimal] = mapped_column(Numeric(7, 3), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    status: Mapped[CuttingLineStatus] = mapped_column(
        Enum(CuttingLineStatus, native_enum=False, length=16),
        default=CuttingLineStatus.OPEN,
        nullable=False,
    )
    claimed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    claimed_by_name: Mapped[str | None] = mapped_column(String(255))
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Whoever pressed Xong: the holder, or an engineer marking it done.
    completed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    completed_by_name: Mapped[str | None] = mapped_column(String(255))
    recall_acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Holder last dismissed the "phiếu vừa sửa" notice; null means since claimed_at.
    changes_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    order: Mapped[CuttingOrder] = relationship(back_populates="lines")


class CuttingFile(Base):
    __tablename__ = "cutting_files"
    __table_args__ = (Index("ix_cutting_files_order_id", "order_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    #: NULL while the upload is staged and not yet attached to an order.
    order_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("cutting_orders.id", ondelete="CASCADE")
    )
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(255), nullable=False)
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    order: Mapped[CuttingOrder | None] = relationship(back_populates="files")


class CuttingEvent(Base):
    """Append-only history; `data` holds whatever is needed to render a sentence."""

    __tablename__ = "cutting_events"
    __table_args__ = (Index("ix_cutting_events_order_created", "order_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("cutting_orders.id", ondelete="CASCADE"), nullable=False
    )
    line_no: Mapped[int | None] = mapped_column(Integer)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    actor_name: Mapped[str] = mapped_column(String(255), nullable=False)
    type: Mapped[str] = mapped_column(String(40), nullable=False)
    data: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
