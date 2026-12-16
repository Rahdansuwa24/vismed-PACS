"""Extract explicitly coded TID 1500 content without invoking image analysis."""

import base64
import io
import json
import os
import re
import sys
from urllib.request import HTTPRedirectHandler, Request, build_opener

from pydicom import dcmread
from pydicom.uid import ComprehensiveSRStorage, Comprehensive3DSRStorage


ORTHANC_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{8}){4}", re.I)
MAX_DOCUMENT = 16 * 1024 * 1024
MAX_REPORTS = 30


def code(sequence):
    if not sequence:
        return None
    item = sequence[0]
    return {
        "value": str(item.get("CodeValue", item.get("LongCodeValue", item.get("URNCodeValue", "")))),
        "scheme": str(item.get("CodingSchemeDesignator", "")),
        "meaning": str(item.get("CodeMeaning", "")),
    }


def parse_report(dataset, allowed_instances=None):
    if dataset.get("SOPClassUID") not in (ComprehensiveSRStorage, Comprehensive3DSRStorage):
        return "unsupported", None
    template = dataset.get("ContentTemplateSequence", [])
    if (not template or str(template[0].get("TemplateIdentifier")) != "1500"
            or str(template[0].get("MappingResource")) != "DCMR"):
        return "unsupported", None
    if dataset.get("CompletionFlag") != "COMPLETE" or dataset.get("VerificationFlag") != "VERIFIED":
        return "non_final", None
    items = []
    queue = [((index,), item) for index, item in reversed(list(enumerate(dataset.get("ContentSequence", []), 1)))]
    visited = 0
    while queue:
        position, item = queue.pop()
        visited += 1
        if len(position) > 32 or visited > 10000:
            raise ValueError("SR content exceeds bounds")
        value_type = item.get("ValueType")
        entry = {"type": value_type, "concept": code(item.get("ConceptNameCodeSequence")),
                 "relationship": item.get("RelationshipType"), "path": position}
        if value_type == "TEXT":
            entry["text"] = str(item.get("TextValue", ""))
        elif value_type == "NUM" and item.get("MeasuredValueSequence"):
            measure = item.MeasuredValueSequence[0]
            entry["value"] = str(measure.get("NumericValue", measure.get("FloatingPointValue", "")))
            entry["unit"] = code(measure.get("MeasurementUnitsCodeSequence"))
        elif value_type in ("SCOORD", "SCOORD3D"):
            entry["graphicType"] = str(item.get("GraphicType", ""))
            entry["coordinates"] = [float(value) for value in item.get("GraphicData", [])]
            if value_type == "SCOORD3D":
                entry["frameOfReferenceUID"] = str(item.get("ReferencedFrameOfReferenceUID", ""))
        elif value_type == "IMAGE":
            references = []
            for ref in item.get("ReferencedSOPSequence", []):
                uid = str(ref.get("ReferencedSOPInstanceUID", ""))
                if not uid or (allowed_instances is not None and uid not in allowed_instances):
                    continue
                frames = ref.get("ReferencedFrameNumber")
                references.append({
                    "sopInstanceUID": uid,
                    "sopClassUID": str(ref.get("ReferencedSOPClassUID", "")),
                    "frames": [] if frames is None else
                    [int(frames)] if isinstance(frames, int) else [int(frame) for frame in frames],
                })
            entry["references"] = references
        else:
            entry = None
        if entry is not None:
            items.append(entry)
        queue.extend(((*position, index), child)
                     for index, child in reversed(list(enumerate(item.get("ContentSequence", []), 1))))
    return "available", {
        "instanceUID": str(dataset.get("SOPInstanceUID", "")),
        "date": str(dataset.get("ContentDate", "")),
        "time": str(dataset.get("ContentTime", "")),
        "observers": [
            {"name": str(observer.get("VerifyingObserverName", "")),
             "verifiedAt": str(observer.get("VerificationDateTime", ""))}
            for observer in dataset.get("VerifyingObserverSequence", [])
        ],
        "items": items,
    }


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def orthanc_get(path):
    base = os.environ.get("ORTHANC_URL", "http://127.0.0.1:8042").rstrip("/")
    username = os.environ.get("ORTHANC_USERNAME") or os.environ.get("ORTHANC_USER", "")
    password = os.environ.get("ORTHANC_PASSWORD") or os.environ.get("ORTHANC_PASS", "")
    headers = {}
    if username or password:
        credentials = base64.b64encode(f"{username}:{password}".encode()).decode("ascii")
        headers["Authorization"] = f"Basic {credentials}"
    request = Request(f"{base}{path}", headers=headers)
    with build_opener(NoRedirect()).open(request, timeout=8) as upstream:
        data = upstream.read(MAX_DOCUMENT + 1)
    if len(data) > MAX_DOCUMENT:
        raise ValueError("Orthanc response exceeds bounds")
    return data


def summarize(study_id, study_uid, get=orthanc_get):
    if not ORTHANC_ID.fullmatch(study_id):
        raise ValueError("Invalid Orthanc identifier")
    study = json.loads(get(f"/studies/{study_id}"))
    if study.get("MainDicomTags", {}).get("StudyInstanceUID") != study_uid:
        raise ValueError("Study identifier mismatch")
    series = json.loads(get(f"/studies/{study_id}/series"))
    instances = json.loads(get(f"/studies/{study_id}/instances"))
    allowed = {entry.get("MainDicomTags", {}).get("SOPInstanceUID") for entry in instances}
    sr_ids = [instance for entry in series if entry.get("MainDicomTags", {}).get("Modality") == "SR"
              for instance in entry.get("Instances", [])]
    if len(sr_ids) > MAX_REPORTS:
        raise ValueError("Too many SR documents in study")
    reports = []
    states = set()
    for instance in sr_ids:
        if not ORTHANC_ID.fullmatch(instance):
            states.add("unavailable")
            continue
        try:
            dataset = dcmread(io.BytesIO(get(f"/instances/{instance}/file")), stop_before_pixels=True)
            if dataset.get("StudyInstanceUID") != study_uid or dataset.get("SOPInstanceUID") not in allowed:
                raise ValueError("SR instance is outside the study")
            status, report = parse_report(dataset, allowed)
            states.add(status)
            if report:
                reports.append(report)
        except Exception:
            states.add("unavailable")
    status = next((value for value in ("available", "unavailable", "non_final", "unsupported")
                   if value in states), "absent")
    return {"status": status, "reports": reports, "partial": bool(reports and states != {"available"})}


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        print(json.dumps(summarize(payload["orthancId"], payload["studyInstanceUID"]), allow_nan=False))
    except Exception:
        sys.exit(1)
