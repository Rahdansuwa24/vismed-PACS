import sys
import os
import json
import argparse
import math

import pydicom
from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.uid import UID
from pydicom.encaps import encapsulate

# ─────────────────────────────────────────────────────────────
# SOP CLASS
# Video Endoscopic Image Storage
# ─────────────────────────────────────────────────────────────
SOP_CLASS = "1.2.840.10008.5.1.4.1.1.77.1.4.1"

# MPEG4 AVC / H264 HP 4.1
TRANSFER_SYNTAX = "1.2.840.10008.1.2.4.102"


def make_dicom(p: dict):
    try:
        width = int(p["width"])
        height = int(p["height"])
        total_frames = int(p["totalFrames"])
        fps = float(p["fps"])
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError("width, height, totalFrames, and fps must be valid numbers") from error

    if width <= 0 or height <= 0 or total_frames <= 0:
        raise ValueError("width, height, and totalFrames must be positive")
    if not math.isfinite(fps) or fps <= 0:
        raise ValueError("fps must be positive")

    required_fields = ("patientName", "patientID", "modality", "bodypart", "date", "time")
    missing_fields = [field for field in required_fields if not str(p.get(field, "")).strip()]
    if missing_fields:
        raise ValueError(f"Missing required DICOM metadata: {', '.join(missing_fields)}")

    # ─────────────────────────────────────────────────────────
    # READ MP4
    # ─────────────────────────────────────────────────────────
    with open(p["mp4Path"], "rb") as f:
        mp4_bytes = f.read()

    # ─────────────────────────────────────────────────────────
    # FILE META
    # ─────────────────────────────────────────────────────────
    file_meta = FileMetaDataset()

    file_meta.MediaStorageSOPClassUID = UID(SOP_CLASS)
    file_meta.MediaStorageSOPInstanceUID = UID(p["sopUID"])
    file_meta.TransferSyntaxUID = UID(TRANSFER_SYNTAX)

    file_meta.ImplementationClassUID = UID(
        "1.2.826.0.1.3680043.10.188.1"
    )

    file_meta.ImplementationVersionName = "PYDICOMVIDEO"

    # ─────────────────────────────────────────────────────────
    # DATASET
    # ─────────────────────────────────────────────────────────
    ds = FileDataset(
        p["dcmPath"],
        {},
        file_meta=file_meta,
        preamble=b"\0" * 128
    )

    # ─────────────────────────────────────────────────────────
    # PATIENT
    # ─────────────────────────────────────────────────────────
    ds.PatientName = p["patientName"]
    ds.PatientID = p["patientID"]
    ds.PatientBirthDate = p.get("patientDOB", "")
    ds.PatientSex = p.get("patientSex", "")

    # ─────────────────────────────────────────────────────────
    # STUDY
    # ─────────────────────────────────────────────────────────
    ds.StudyInstanceUID = p["studyUID"]

    ds.StudyDate = p["date"]
    ds.StudyTime = p["time"]

    ds.AccessionNumber = p.get("accessionNumber", "")

    ds.ReferringPhysicianName = p.get(
        "referringPhysician",
        ""
    )

    ds.StudyDescription = "VIDEO ENDOSCOPY"

    # ─────────────────────────────────────────────────────────
    # SERIES
    # ─────────────────────────────────────────────────────────
    ds.SeriesInstanceUID = p["seriesUID"]

    ds.SeriesNumber = "1"

    ds.Modality = p.get("modality") or "ES"

    ds.SeriesDescription = p.get("seriesDescription") or "Endoscopy Video"

    ds.BodyPartExamined = p.get("bodypart", "")

    ds.SeriesDate = p["date"]
    ds.SeriesTime = p["time"]

    # ─────────────────────────────────────────────────────────
    # EQUIPMENT
    # ─────────────────────────────────────────────────────────
    ds.Manufacturer = p.get("manufacturer", "CUSTOM")

    ds.ManufacturerModelName = p.get(
        "modelName",
        "VideoConverter"
    )

    ds.SoftwareVersions = "1.0"

    ds.InstitutionName = p.get("institution", "")

    # ─────────────────────────────────────────────────────────
    # SOP
    # ─────────────────────────────────────────────────────────
    ds.SOPClassUID = UID(SOP_CLASS)

    ds.SOPInstanceUID = UID(p["sopUID"])

    ds.InstanceNumber = "1"

    ds.ContentDate = p["date"]
    ds.ContentTime = p["time"]

    ds.AcquisitionDateTime = (
        p["date"] + p["time"]
    )

    ds.SpecificCharacterSet = "ISO_IR 192"

    ds.ImageType = ["DERIVED", "PRIMARY"]

    ds.BurnedInAnnotation = "NO"

    ds.PresentationLUTShape = "IDENTITY"


    ds.RecognizableVisualFeatures = "YES"

    ds.ConversionType = "WSD"

    ds.PixelSpacing = [1, 1]
    # ─────────────────────────────────────────────────────────
    # VIDEO
    # ─────────────────────────────────────────────────────────
    frame_time = round(1000 / fps, 4)

    ds.Rows = height
    ds.Columns = width

    ds.NumberOfFrames = str(total_frames)

    ds.FrameTime = str(frame_time)

    ds.CineRate = int(round(fps))

    ds.FrameIncrementPointer = [0x00181063]

    # ─────────────────────────────────────────────────────────
    # PIXEL FORMAT
    # ─────────────────────────────────────────────────────────
    ds.SamplesPerPixel = 3

    ds.PhotometricInterpretation = "YBR_PARTIAL_420"

    ds.PlanarConfiguration = 0

    ds.BitsAllocated = 8
    ds.BitsStored = 8

    ds.HighBit = 7

    ds.PixelRepresentation = 0

    #ds.PixelAspectRatio = "1\\1"

    # ─────────────────────────────────────────────────────────
    # LOSSY COMPRESSION
    # ─────────────────────────────────────────────────────────
    ds.LossyImageCompression = "01"

    ds.LossyImageCompressionRatio = "10"

    ds.LossyImageCompressionMethod = "ISO_14496_10"

    # ─────────────────────────────────────────────────────────
    # ENCAPSULATE VIDEO
    # ─────────────────────────────────────────────────────────
    # JANGAN gunakan encapsulate_extended()
    # OHIF lebih stabil dengan encapsulate biasa
    # ─────────────────────────────────────────────────────────
    ds.PixelData = encapsulate([mp4_bytes])

    ds["PixelData"].is_undefined_length = True

    # ─────────────────────────────────────────────────────────
    # SAVE
    # ─────────────────────────────────────────────────────────
    pydicom.dcmwrite(
        p["dcmPath"],
        ds,
        enforce_file_format=True
    )

    size_mb = os.path.getsize(
        p["dcmPath"]
    ) / 1024 / 1024

    print(
        f"OK|{size_mb:.2f}|{width}x{height}|{total_frames}"
    )


# ─────────────────────────────────────────────────────────────
# ENTRY
# ─────────────────────────────────────────────────────────────
if __name__ == "__main__":

    parser = argparse.ArgumentParser()

    parser.add_argument(
        "--params",
        required=True
    )

    args = parser.parse_args()

    with open(args.params, "r", encoding="utf-8") as f:
        params = json.load(f)

    make_dicom(params)
