import os
import urllib.request
import json
import base64

ORTHANC_URL = os.getenv("ORTHANC_URL", "http://localhost:8042").rstrip("/")
ORTHANC_USERNAME = os.getenv("ORTHANC_USERNAME", "")
ORTHANC_PASSWORD = os.getenv("ORTHANC_PASSWORD", "")

def make_request(url):
    req = urllib.request.Request(url)
    if ORTHANC_USERNAME or ORTHANC_PASSWORD:
        auth_str = f"{ORTHANC_USERNAME}:{ORTHANC_PASSWORD}"
        auth_b64 = base64.b64encode(auth_str.encode("utf-8")).decode("utf-8")
        req.add_header("Authorization", f"Basic {auth_b64}")
    with urllib.request.urlopen(req) as response:
        return json.loads(response.read().decode("utf-8"))

def main():
    try:
        studies = make_request(f"{ORTHANC_URL}/studies?expand")
        for study in studies:
            study_id = study.get("ID")
            patient_name = study.get("PatientMainDicomTags", {}).get("PatientName", "Unknown")
            patient_id = study.get("PatientMainDicomTags", {}).get("PatientID", "Unknown")
            study_desc = study.get("MainDicomTags", {}).get("StudyDescription", "Unknown")
            study_date = study.get("MainDicomTags", {}).get("StudyDate", "Unknown")
            
            # Query series to get modalities
            modalities = set()
            series_ids = study.get("Series", [])
            for s_id in series_ids:
                try:
                    s_data = make_request(f"{ORTHANC_URL}/series/{s_id}")
                    mod = s_data.get("MainDicomTags", {}).get("Modality")
                    if mod:
                        modalities.add(mod)
                except Exception:
                    pass
            
            mods_str = ", ".join(modalities) if modalities else "Unknown"
            print(f"ID: {study_id} | Patient: {patient_name} ({patient_id}) | Desc: {study_desc} | Mods: {mods_str} | Date: {study_date}")
    except Exception as e:
        print(f"Error: {e}")

if __name__ == "__main__":
    main()
