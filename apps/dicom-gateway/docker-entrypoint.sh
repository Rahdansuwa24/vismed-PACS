#!/bin/sh
set -eu

/opt/venv/bin/python - <<'PY'
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

directory = Path("/tmp/dicom-mcp")
directory.mkdir(mode=0o700, exist_ok=True)
host = os.getenv("DICOM_MCP_ORTHANC_HOST") or urlsplit(os.getenv("ORTHANC_URL", "")).hostname
node = {
    "host": host or "orthanc",
    "port": int(os.getenv("DICOM_MCP_ORTHANC_PORT", "4242")),
    "ae_title": os.getenv("DICOM_MCP_ORTHANC_AET", "VISMED_ORTHANC"),
    "description": "Orthanc",
}
config = {
    "nodes": {"main": node},
    "current_node": "main",
    "calling_aet": os.getenv("DICOM_MCP_CALLING_AET", "MCPSCU"),
}
# JSON is valid YAML and safely quotes environment values.
(directory / "configuration.yaml").write_text(json.dumps(config), encoding="utf-8")
PY
exec "$@"
