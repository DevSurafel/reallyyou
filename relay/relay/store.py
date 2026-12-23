"""SQLite storage. Holds only: hashed mailbox addresses and tokens, push tokens, and opaque blobs."""

from __future__ import annotations

import hashlib
import hmac
import sqlite3
import threading

SCHEMA = """
CREATE TABLE IF NOT EXISTS mailbox (
  id INTEGER PRIMARY KEY, address BLOB UNIQUE NOT NULL, token BLOB NOT NULL,
  platform TEXT, push_token TEXT, created_at INTEGER NOT NULL, last_seen INTEGER);
CREATE TABLE IF NOT EXISTS message (
  id INTEGER PRIMARY KEY AUTOINCREMENT, mailbox INTEGER NOT NULL REFERENCES mailbox(id) ON DELETE CASCADE,
  blob BLOB NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS message_mailbox ON message(mailbox, id);
CREATE INDEX IF NOT EXISTS message_created ON message(created_at);
"""


def digest(b: bytes) -> bytes:
    # Addresses and tokens are 256 random bits, so a plain hash cannot be reversed by guessing.
    return hashlib.sha256(b).digest()


class Store:
    def __init__(self, path: str) -> None:
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._lock = threading.Lock()
        self._db.executescript(SCHEMA)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute("PRAGMA foreign_keys=ON")
        self._db.execute("PRAGMA secure_delete=ON")

    def _run(self, sql: str, *args: object) -> list[tuple[object, ...]]:
        with self._lock:
            return self._db.execute(sql, args).fetchall()

    def create(self, address: bytes, token: bytes, now: int) -> None:
        self._run("INSERT INTO mailbox(address, token, created_at) VALUES (?,?,?)", digest(address), digest(token), now)

    def find(self, address: bytes) -> int | None:
        rows = self._run("SELECT id FROM mailbox WHERE address=?", digest(address))
        return int(str(rows[0][0])) if rows else None

    def authenticate(self, address: bytes, token: bytes, now: int) -> int | None:
        rows = self._run("SELECT id, token FROM mailbox WHERE address=?", digest(address))
        if not rows or not hmac.compare_digest(bytes(rows[0][1]), digest(token)):  # type: ignore[call-overload]
            return None
        self._run("UPDATE mailbox SET last_seen=? WHERE id=?", now, rows[0][0])
        return int(str(rows[0][0]))

    def delete(self, box: int) -> None:
        self._run("DELETE FROM mailbox WHERE id=?", box)

    def set_push(self, box: int, platform: str | None, token: str | None) -> None:
        self._run("UPDATE mailbox SET platform=?, push_token=? WHERE id=?", platform, token, box)

    def get_push(self, box: int) -> tuple[str, str] | None:
        rows = self._run("SELECT platform, push_token FROM mailbox WHERE id=? AND push_token IS NOT NULL", box)
        return (str(rows[0][0]), str(rows[0][1])) if rows else None

    def clear_push(self, box: int, token: str) -> None:
        self._run("UPDATE mailbox SET platform=NULL, push_token=NULL WHERE id=? AND push_token=?", box, token)

    def add(self, box: int, blob: bytes, now: int, limit: int) -> bool:
        """False if the mailbox already holds `limit` messages."""
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO message(mailbox, blob, created_at) SELECT ?,?,? WHERE (SELECT count(*) FROM message WHERE mailbox=?) < ?",
                (box, blob, now, box, limit),
            )
            return cur.rowcount == 1

    def messages(self, box: int, not_before: int) -> list[tuple[int, bytes]]:
        rows = self._run("SELECT id, blob FROM message WHERE mailbox=? AND created_at>? ORDER BY id LIMIT 50", box, not_before)
        return [(int(str(i)), bytes(b)) for i, b in rows]  # type: ignore[call-overload]

    def ack(self, box: int, message: int) -> None:
        self._run("DELETE FROM message WHERE mailbox=? AND id=?", box, message)

    def purge(self, not_before: int, idle_before: int, unused_before: int) -> None:
        self._run("DELETE FROM message WHERE created_at<=?", not_before)
        self._run("DELETE FROM mailbox WHERE last_seen<=? OR (last_seen IS NULL AND created_at<=?)", idle_before, unused_before)

    def ping(self) -> None:
        self._run("SELECT 1")

    def close(self) -> None:
        with self._lock:  # closing during a query in another thread crashes SQLite
            self._db.close()
