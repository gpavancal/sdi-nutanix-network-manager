from sqlalchemy import (
    Column, String, Integer, Float, Boolean, DateTime, Text, ForeignKey, JSON, Index
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.database import Base
import uuid


def gen_uuid():
    return str(uuid.uuid4())


class Endpoint(Base):
    __tablename__ = "endpoints"

    id = Column(String, primary_key=True, default=gen_uuid)
    name = Column(String(255), nullable=False)
    url = Column(String(512), nullable=False)
    username = Column(String(255), nullable=False)
    password = Column(Text, nullable=False)
    project = Column(String(255), nullable=True)
    sync_interval = Column(Integer, default=30)  # minutes
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    vms = relationship("VMInventory", back_populates="endpoint", cascade="all, delete-orphan")
    thresholds = relationship("Threshold", back_populates="endpoint", cascade="all, delete-orphan")
    threads = relationship("Thread", back_populates="endpoint")
    schedules = relationship("Schedule", back_populates="endpoint", cascade="all, delete-orphan")
    insights = relationship("Insight", back_populates="endpoint", cascade="all, delete-orphan")


class VMInventory(Base):
    __tablename__ = "vm_inventory"

    id = Column(String, primary_key=True, default=gen_uuid)
    endpoint_id = Column(String, ForeignKey("endpoints.id", ondelete="CASCADE"), nullable=False)
    vm_uuid = Column(String(255), nullable=False)
    vm_name = Column(String(255), nullable=False)
    project = Column(String(255), nullable=True)
    num_vcpus = Column(Integer, default=1)
    num_sockets = Column(Integer, default=1)
    memory_mb = Column(Integer, default=1024)
    disks = Column(JSON, default=list)
    nics = Column(JSON, default=list)
    power_state = Column(String(50), default="UNKNOWN")
    ip_addresses = Column(JSON, default=list)
    os_type = Column(String(100), nullable=True)
    cluster = Column(String(255), nullable=True)
    last_synced = Column(DateTime(timezone=True), server_default=func.now())

    endpoint = relationship("Endpoint", back_populates="vms")


class Threshold(Base):
    __tablename__ = "thresholds"

    id = Column(String, primary_key=True, default=gen_uuid)
    endpoint_id = Column(String, ForeignKey("endpoints.id", ondelete="CASCADE"), nullable=False)
    project = Column(String(255), nullable=True, default="__global__")
    max_cpu_count = Column(Integer, default=16)
    max_memory_gb = Column(Float, default=64.0)
    max_disk_gb = Column(Float, default=500.0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    endpoint = relationship("Endpoint", back_populates="thresholds")


class Thread(Base):
    __tablename__ = "threads"

    id = Column(String, primary_key=True, default=gen_uuid)
    title = Column(String(512), nullable=False)
    vm_uuid = Column(String(255), nullable=True)
    vm_name = Column(String(255), nullable=True)
    vm_uuids = Column(JSON, nullable=True)  # List of {vm_uuid: str, vm_name: str}
    endpoint_id = Column(String, ForeignKey("endpoints.id"), nullable=True)
    project = Column(String(255), nullable=True)
    status = Column(String(50), default="active")  # active, archived
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    endpoint = relationship("Endpoint", back_populates="threads")
    messages = relationship("Message", back_populates="thread", cascade="all, delete-orphan", order_by="Message.created_at")
    changes = relationship("ChangeRequest", back_populates="thread", cascade="all, delete-orphan")
    logs = relationship("LogEntry", back_populates="thread", cascade="all, delete-orphan", order_by="LogEntry.created_at")


class Message(Base):
    __tablename__ = "messages"

    id = Column(String, primary_key=True, default=gen_uuid)
    thread_id = Column(String, ForeignKey("threads.id", ondelete="CASCADE"), nullable=False)
    role = Column(String(50), nullable=False)  # user, assistant, system
    content = Column(Text, nullable=False)
    message_type = Column(String(50), default="chat")  # chat, status, error
    metadata_ = Column("metadata", JSON, default=dict)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    thread = relationship("Thread", back_populates="messages")


class ChangeRequest(Base):
    __tablename__ = "change_requests"

    id = Column(String, primary_key=True, default=gen_uuid)
    thread_id = Column(String, ForeignKey("threads.id", ondelete="CASCADE"), nullable=False)
    vm_uuid = Column(String(255), nullable=False)
    vm_name = Column(String(255), nullable=True)
    change_type = Column(String(100), nullable=False)  # resize, reboot, snapshot, disk_add, etc.
    change_data = Column(JSON, default=dict)  # requested changes
    terraform_code = Column(Text, nullable=True)
    pre_change_state = Column(JSON, nullable=True)   # VM state snapshot before apply (enables rollback)
    status = Column(String(50), default="pending")   # pending, validated, approved, rejected, applying, applied, failed, rolled_back
    validation_notes = Column(Text, nullable=True)
    applied_result = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    approved_at = Column(DateTime(timezone=True), nullable=True)
    applied_at = Column(DateTime(timezone=True), nullable=True)

    thread = relationship("Thread", back_populates="changes")


class LogEntry(Base):
    __tablename__ = "log_entries"

    id = Column(String, primary_key=True, default=gen_uuid)
    thread_id = Column(String, ForeignKey("threads.id", ondelete="CASCADE"), nullable=False)
    change_request_id = Column(String, ForeignKey("change_requests.id", ondelete="SET NULL"), nullable=True)
    agent = Column(String(100), nullable=False)  # chatbot, supervisor, iac, system
    step = Column(String(255), nullable=False)
    status = Column(String(50), default="info")  # info, success, warning, error, pending
    content = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    thread = relationship("Thread", back_populates="logs")


# ── Feature: Scheduled Operations ──────────────────────────────────────────

class Schedule(Base):
    __tablename__ = "schedules"

    id = Column(String, primary_key=True, default=gen_uuid)
    endpoint_id = Column(String, ForeignKey("endpoints.id", ondelete="CASCADE"), nullable=False)
    vm_uuid = Column(String(255), nullable=False)
    vm_name = Column(String(255), nullable=True)
    operation = Column(String(100), nullable=False)    # reboot, shutdown, power_on, snapshot
    snapshot_name_prefix = Column(String(255), nullable=True)
    cron_expr = Column(String(255), nullable=False)    # e.g. "0 2 * * 0"
    label = Column(String(255), nullable=True)
    enabled = Column(Boolean, default=True)
    last_run_at = Column(DateTime(timezone=True), nullable=True)
    last_run_status = Column(String(50), nullable=True)
    last_run_result = Column(Text, nullable=True)
    next_run_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    endpoint = relationship("Endpoint", back_populates="schedules")


# ── Feature: SDI Agent Proactive Insights ───────────────────────────────────────

class Insight(Base):
    __tablename__ = "insights"

    id = Column(String, primary_key=True, default=gen_uuid)
    endpoint_id = Column(String, ForeignKey("endpoints.id", ondelete="CASCADE"), nullable=False)
    vm_uuid = Column(String(255), nullable=True)
    vm_name = Column(String(255), nullable=True)
    insight_type = Column(String(100), nullable=False)
    severity = Column(String(50), default="info")    # info, warning, critical
    title = Column(String(512), nullable=False)
    message = Column(Text, nullable=False)
    recommendation = Column(Text, nullable=True)
    dismissed = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    endpoint = relationship("Endpoint", back_populates="insights")


# ── Feature: Slack/Teams Webhooks ──────────────────────────────────────────

class WebhookConfig(Base):
    __tablename__ = "webhook_configs"

    id = Column(String, primary_key=True, default=gen_uuid)
    name = Column(String(255), nullable=False)
    url = Column(String(1024), nullable=False)
    webhook_type = Column(String(50), default="generic")  # slack, teams, generic
    events = Column(JSON, default=list)  # change_approved, change_applied, change_failed, insight_critical
    enabled = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


# ── Feature: App Settings (PIN approval, preferences) ──────────────────────

class AppSettings(Base):
    __tablename__ = "app_settings"

    id = Column(String, primary_key=True, default="global")
    approval_pin_hash = Column(String(255), nullable=True)  # bcrypt; null = no PIN required
    require_pin_for_apply = Column(Boolean, default=False)
    insights_scan_interval_hours = Column(Integer, default=6)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


# ── Auth: User accounts ───────────────────────────────────────────────────────

class User(Base):
    __tablename__ = "users"

    id = Column(String, primary_key=True, default=gen_uuid)
    username = Column(String(255), nullable=False, unique=True, index=True)
    email = Column(String(255), nullable=True)
    full_name = Column(String(255), nullable=True)
    hashed_password = Column(Text, nullable=True)   # null for AD/LDAP users
    role = Column(String(50), nullable=False, default="viewer")  # admin | operator | viewer
    auth_type = Column(String(20), nullable=False, default="local")  # local | ldap
    is_active = Column(Boolean, default=True)
    must_change_password = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


# ── Auth: Active Directory / LDAP configuration ───────────────────────────────

class ADConfig(Base):
    __tablename__ = "ad_config"

    id = Column(String, primary_key=True, default="global")
    server_url = Column(String(512), nullable=True)          # ldap://dc.corp.com or ldaps://
    bind_dn = Column(String(512), nullable=True)             # service account DN (optional)
    bind_password = Column(Text, nullable=True)
    base_dn = Column(String(512), nullable=True)             # DC=corp,DC=com
    user_search_filter = Column(String(512), default="(sAMAccountName={username})")
    admin_group_dn = Column(String(512), nullable=True)
    operator_group_dn = Column(String(512), nullable=True)
    viewer_group_dn = Column(String(512), nullable=True)
    default_role = Column(String(50), default="viewer")
    enabled = Column(Boolean, default=False)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
