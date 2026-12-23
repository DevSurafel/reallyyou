"""Server:   uvicorn --factory reallyyou_org.main:create_app
Exports:  python -m reallyyou_org.main export-csv | export-receipts"""

from __future__ import annotations

import contextlib
import os
import sys
import threading
from collections.abc import AsyncIterator

from fastapi import FastAPI
from reallyyou import SoftwareSigner
from slack_sdk import WebClient

from .policy import load
from .service import OrgService
from .slack import add_slack
from .telegram import TelegramBot


def make_service() -> OrgService:
    data = os.environ.get("ORG_DATA", "data")
    os.makedirs(data, mode=0o700, exist_ok=True)
    signer = SoftwareSigner.from_file(f"{data}/identity.key")
    return OrgService(load(os.environ.get("ORG_POLICY", "policy.yaml")), signer, os.environ["REALLYYOU_RELAY_URL"], f"{data}/org.db")


def create_app() -> FastAPI:
    service, stop = make_service(), threading.Event()
    loops = [service.loop]
    if token := os.environ.get("TELEGRAM_BOT_TOKEN"):
        loops.append(TelegramBot(service, token).loop)

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        for loop in loops:
            threading.Thread(target=loop, args=(stop,), daemon=True).start()
        yield
        stop.set()

    app = FastAPI(title="ReallyYou org", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/healthz")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    if bot := os.environ.get("SLACK_BOT_TOKEN"):
        add_slack(app, service, os.environ["SLACK_SIGNING_SECRET"], os.environ["SLACK_TEAM_ID"], WebClient(token=bot))
    return app


if __name__ == "__main__":
    exports = {"export-csv": OrgService.export_csv, "export-receipts": OrgService.export_receipts}
    if len(sys.argv) != 2 or sys.argv[1] not in exports:
        sys.exit(__doc__)
    sys.stdout.write(exports[sys.argv[1]](make_service()))
