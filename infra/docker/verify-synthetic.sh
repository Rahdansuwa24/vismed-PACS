#!/usr/bin/env bash
set -euo pipefail
umask 077
test "$(id -u)" = 1000
scratch=$(mktemp -d)
echo "Direktori uji: $scratch"
mkdir "$scratch/worklists" "$scratch/models"
export WORKLIST_DIR="$scratch/worklists" VISION_MODEL_DIR="$scratch/models"
export ORTHANC_USERNAME=synthetic
ORTHANC_PASSWORD=$(openssl rand -hex 24)
export ORTHANC_PASSWORD
POSTGRES_ADMIN_PASSWORD=$(openssl rand -hex 24)
ORTHANC_DB_PASSWORD=$(openssl rand -hex 24)
VISMED_APP_DB_PASSWORD=$(openssl rand -hex 24)
VISMED_STUDY_HOOK_TOKEN=$(openssl rand -hex 32)
export POSTGRES_ADMIN_PASSWORD ORTHANC_DB_PASSWORD VISMED_APP_DB_PASSWORD VISMED_STUDY_HOOK_TOKEN
export VISMED_AUTO_COMPLETE=true
VISMED_VIEWER_SECRET=$(openssl rand -hex 32)
VISMED_INTERNAL_TOKEN=$(openssl rand -hex 32)
VISMED_SR_SERVICE_TOKEN=$(openssl rand -hex 32)
VISMED_SYNTHETIC_ADMIN_PASSWORD=$(openssl rand -hex 24)
export VISMED_VIEWER_SECRET VISMED_INTERNAL_TOKEN VISMED_SR_SERVICE_TOKEN VISMED_SYNTHETIC_ADMIN_PASSWORD
export VISMED_PUBLIC_ORIGIN=http://backend-vismed:3000 VISMED_SECURE_COOKIES=false
unset DICOM_MCP_ORTHANC_HOST DICOM_MCP_ORTHANC_PORT DICOM_MCP_ORTHANC_AET DICOM_MCP_CALLING_AET
unset VISION_SERVICE_URL OLLAMA_HOST
touch "$scratch/synthetic.env"
base=(docker compose --env-file "$scratch/synthetic.env" -p "vismed-test-$$")
"${base[@]}" -f docker-compose.yml config --no-env-resolution --quiet

# Resolve relative build paths, then isolate the test database and network.
"${base[@]}" -f docker-compose.yml config --no-env-resolution --format json |
  python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
assert len(services) == 8
selected = {key: services[key] for key in (
    "postgres-pacs", "orthanc", "dicom-gateway", "ai-vision-service", "backend-vismed"
)}
for service in selected.values():
    for key in ("container_name", "ports", "extra_hosts", "networks"):
        service.pop(key, None)
for mount in selected["orthanc"]["volumes"]:
    if mount["target"] == "/var/lib/orthanc/db":
        mount.clear()
        mount.update(type="volume", source="testdb", target="/var/lib/orthanc/db")
for mount in selected["postgres-pacs"]["volumes"]:
    if mount["target"] == "/var/lib/postgresql/data":
        mount.clear()
        mount.update(type="volume", source="testpg", target="/var/lib/postgresql/data")
json.dump({"services": selected, "volumes": {
               "testdb": {}, "testpg": {}, "backend-ecg-logs": {}, "backend-mwl-store": {}
           },
           "networks": {"default": {"internal": True}}}, sys.stdout)
' > "$scratch/test.json"

compose() {
  "${base[@]}" -f "$scratch/test.json" "$@"
}
trap 'compose down -v; rm -f "$scratch/test.json"' EXIT
compose build dicom-gateway ai-vision-service backend-vismed
compose up -d --wait --wait-timeout 180
compose exec -T ai-vision-service python -c '
import cv2, pydicom, onnxruntime, urllib.request, json
with urllib.request.urlopen("http://127.0.0.1:5000/health") as response:
    assert json.load(response)["status"] == "ok"
'
compose exec -T dicom-gateway sh -eu <<'CHECK'
for tool in ffmpeg ffprobe dump2dcm dcm2json img2dcm uv; do command -v "$tool"; done
/opt/venv/bin/python -c 'import pydicom, PIL, numpy'
cd /opt/dicom-mcp
uv run --offline --no-sync dicom-mcp --help >/dev/null
url=http://127.0.0.1:4000
curl -fsS "$url/api/decode-dicom/health" >/dev/null
curl -fsS "$url/api/mwl-post" -H 'Content-Type: application/json' \
  -d '{"patientID":"SYN001","patientName":"TEST ONLY","birthDate":"20000101","accessionNumber":"SYN001","scheduleDate":"20261215","scheduleTime":"120000"}' >/dev/null
test -s "$WORKLIST_DIR/SYN001.wl"
curl -fsS "$url/api/mwl-get" | grep -q SYN001
ffmpeg -loglevel error -f lavfi -i color=blue:s=320x240:r=25 -t 1 -c:v libx264 /tmp/synth.mp4
curl -fsS "$url/api/upload-video" -F video=@/tmp/synth.mp4 -F patientID=SYN001 \
  -F name=TEST -F modality=ES -F bodypart=STOMACH -F date=20261215 -F time=120000 >/dev/null
curl -fsS "$url/dicom-mcp/tools" | grep -q query_patients
curl -fsS "$url/dicom-mcp/patients?patientId=SYN001" | grep -q SYN001
echo "Health, MWL, video dan C-FIND sintetis lulus."
CHECK

printf '%s\n' "$VISMED_SYNTHETIC_ADMIN_PASSWORD" | compose exec -T backend-vismed node bin/provision-admin synthetic-admin
compose exec -T -e VISMED_SYNTHETIC_ADMIN_PASSWORD dicom-gateway /opt/venv/bin/python - <<'CHECK'
import base64
import io
import http.cookiejar
import json
import os
import pathlib
import time
from datetime import date
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen

from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, SecondaryCaptureImageStorage, generate_uid

backend = "http://backend-vismed:3000"
manager = f"{backend}/mwl/manager"
browser = build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))

def send_json(url, body=None):
    request = Request(url, data=json.dumps(body).encode() if body is not None else None,
                      headers={"Content-Type": "application/json", "Origin": backend})
    with browser.open(request, timeout=10) as response:
        return json.load(response)

admin_password = os.environ["VISMED_SYNTHETIC_ADMIN_PASSWORD"]
send_json(f"{backend}/auth/login", {"kind": "staff", "username": "synthetic-admin", "password": admin_password})
request = Request(f"{backend}/auth/staff", data=json.dumps({
    "username": "synthetic-radiographer", "password": admin_password, "role": "RADIOGRAPHER",
}).encode(), headers={"Content-Type": "application/json", "Origin": backend})
with browser.open(request, timeout=15) as response:
    assert response.status == 201
send_json(f"{backend}/auth/login", {"kind": "staff", "username": "synthetic-radiographer", "password": admin_password})

order = send_json(f"{manager}/orders", {
    "patientID": "SYN-STABLE", "patientName": "SYNTHETIC ONLY",
    "birthDate": "20000101", "scheduleDate": date.today().isoformat(),
    "scheduleTime": "120000", "accessionNumber": "SYN-STABLE-01", "modality": "DX",
})
order_id = order["orderId"]
order = send_json(f"{manager}/orders/{order_id}/schedule", {})
worklist = pathlib.Path(os.environ["WORKLIST_DIR"]) / "SYN-STABLE-01.wl"
assert worklist.is_file()

meta = FileMetaDataset()
meta.TransferSyntaxUID = ExplicitVRLittleEndian
meta.MediaStorageSOPClassUID = SecondaryCaptureImageStorage
meta.MediaStorageSOPInstanceUID = generate_uid()
image = FileDataset(None, {}, file_meta=meta, preamble=b"\0" * 128)
image.SOPClassUID = meta.MediaStorageSOPClassUID
image.SOPInstanceUID = meta.MediaStorageSOPInstanceUID
image.StudyInstanceUID = order["studyInstanceUid"]
image.SeriesInstanceUID = generate_uid()
image.PatientID = "SYN-STABLE"
image.PatientName = "SYNTHETIC^ONLY"
image.AccessionNumber = "SYN-STABLE-01"
image.Modality = "DX"
image.Rows = image.Columns = 2
image.SamplesPerPixel = 1
image.PhotometricInterpretation = "MONOCHROME2"
image.BitsAllocated = image.BitsStored = 8
image.HighBit = 7
image.PixelRepresentation = 0
image.PixelData = bytes(4)
payload = io.BytesIO()
image.save_as(payload)
credentials = f'{os.environ["ORTHANC_USERNAME"]}:{os.environ["ORTHANC_PASSWORD"]}'
authorization = "Basic " + base64.b64encode(credentials.encode()).decode()
request = Request("http://orthanc:8042/instances", data=payload.getvalue(),
                  headers={"Authorization": authorization, "Content-Type": "application/dicom"})
with urlopen(request, timeout=10) as response:
    assert json.load(response)["Status"] == "Success"

deadline = time.monotonic() + 90
while time.monotonic() < deadline:
    orders = send_json(manager)["orders"]
    if any(entry["orderId"] == order_id and entry["status"] == "COMPLETED" for entry in orders):
        assert not worklist.exists()
        print("PostgreSQL, webhook STABLE_STUDY dan penghapusan MWL sintetis lulus.")
        break
    time.sleep(2)
else:
    raise AssertionError("Synthetic order was not completed after STABLE_STUDY")
CHECK
