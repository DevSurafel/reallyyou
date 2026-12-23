from __future__ import annotations

import os
from dataclasses import dataclass, field


def _int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


@dataclass(frozen=True)
class Config:
    database: str = field(default_factory=lambda: os.environ.get("RELAY_DATABASE", "relay.db"))
    retention_seconds: int = field(default_factory=lambda: min(_int("RELAY_RETENTION_SECONDS", 86_400), 86_400))
    max_queue: int = field(default_factory=lambda: _int("RELAY_MAX_QUEUE", 100))
    mailboxes_per_hour: int = field(default_factory=lambda: _int("RELAY_MAILBOXES_PER_HOUR", 20))
    sends_per_minute_ip: int = field(default_factory=lambda: _int("RELAY_SENDS_PER_MINUTE_IP", 60))
    sends_per_minute_mailbox: int = field(default_factory=lambda: _int("RELAY_SENDS_PER_MINUTE_MAILBOX", 30))
    pushes_per_minute_mailbox: int = field(default_factory=lambda: _int("RELAY_PUSHES_PER_MINUTE_MAILBOX", 6))
    idle_days: int = field(default_factory=lambda: _int("RELAY_IDLE_DAYS", 365))
    apns_key_file: str = field(default_factory=lambda: os.environ.get("APNS_KEY_FILE", ""))
    apns_key_id: str = field(default_factory=lambda: os.environ.get("APNS_KEY_ID", ""))
    apns_team_id: str = field(default_factory=lambda: os.environ.get("APNS_TEAM_ID", ""))
    apns_topic: str = field(default_factory=lambda: os.environ.get("APNS_TOPIC", ""))
    fcm_service_account_file: str = field(default_factory=lambda: os.environ.get("FCM_SERVICE_ACCOUNT_FILE", ""))
