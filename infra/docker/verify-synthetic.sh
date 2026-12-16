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
assert len(services) == 7
selected = {key: services[key] for key in ("orthanc", "dicom-gateway", "ai-vision-service")}
for service in selected.values():
    for key in ("container_name", "ports", "extra_hosts", "networks"):
        service.pop(key, None)
for mount in selected["orthanc"]["volumes"]:
    if mount["target"] == "/var/lib/orthanc/db":
        mount.clear()
        mount.update(type="volume", source="testdb", target="/var/lib/orthanc/db")
json.dump({"services": selected, "volumes": {"testdb": {}},
           "networks": {"default": {"internal": True}}}, sys.stdout)
' > "$scratch/test.json"

compose() {
  "${base[@]}" -f "$scratch/test.json" "$@"
}
trap 'compose down -v; rm -f "$scratch/test.json"' EXIT
compose build dicom-gateway ai-vision-service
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
test -s "$WORKLIST_DIR/mwl-SYN001.wl"
curl -fsS "$url/api/mwl-get" | grep -q SYN001
ffmpeg -loglevel error -f lavfi -i color=blue:s=320x240:r=25 -t 1 -c:v libx264 /tmp/synth.mp4
curl -fsS "$url/api/upload-video" -F video=@/tmp/synth.mp4 -F patientID=SYN001 \
  -F name=TEST -F modality=ES -F bodypart=STOMACH -F date=20261215 -F time=120000 >/dev/null
curl -fsS "$url/dicom-mcp/tools" | grep -q query_patients
curl -fsS "$url/dicom-mcp/patients?patientId=SYN001" | grep -q SYN001
echo "Health, MWL, video dan C-FIND sintetis lulus."
CHECK
