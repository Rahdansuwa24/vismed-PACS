import io
import json
import sys
import unittest
from pathlib import Path

from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.uid import (ComprehensiveSRStorage, Comprehensive3DSRStorage,
                         CTImageStorage, ExplicitVRLittleEndian)

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "routes" / "decode-dicom"))
from sr_summary import parse_report, summarize


STUDY_UID = "2.25.100"
SR_UID = "2.25.101"
IMAGE_UID = "2.25.102"
OTHER_UID = "2.25.103"
STUDY_ID = "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd-eeeeeeee"
SR_ID = "00000000-11111111-22222222-33333333-44444444"


def dataset(**fields):
    item = Dataset()
    for key, value in fields.items():
        setattr(item, key, value)
    return item


def fixture():
    sr = FileDataset(None, {}, preamble=bytes(128), file_meta=FileMetaDataset())
    sr.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
    sr.SOPClassUID = Comprehensive3DSRStorage
    sr.SOPInstanceUID = SR_UID
    sr.StudyInstanceUID = STUDY_UID
    sr.PatientID = "SYN-SR"
    sr.Modality = "SR"
    sr.ValueType = "CONTAINER"
    sr.ContentDate = "20261216"
    sr.ContentTime = "090000"
    sr.ContentTemplateSequence = [dataset(MappingResource="DCMR", TemplateIdentifier="1500")]
    sr.CompletionFlag = "COMPLETE"
    sr.VerificationFlag = "VERIFIED"
    sr.VerifyingObserverSequence = [
        dataset(VerifyingObserverName="SYNTHETIC^DOCTOR", VerificationDateTime="20261216090000"),
    ]
    findings = dataset(ValueType="TEXT", RelationshipType="CONTAINS",
                       ConceptNameCodeSequence=[dataset(CodeValue="121071", CodingSchemeDesignator="DCM",
                                                        CodeMeaning="Finding")],
                       TextValue="Synthetic finding")
    units = dataset(CodeValue="mm", CodingSchemeDesignator="UCUM", CodeMeaning="millimeter")
    measured = dataset(NumericValue="8.5", MeasurementUnitsCodeSequence=[units])
    num = dataset(ValueType="NUM", RelationshipType="CONTAINS", MeasuredValueSequence=[measured])
    image = dataset(ValueType="IMAGE", RelationshipType="SELECTED FROM", ReferencedSOPSequence=[
        dataset(ReferencedSOPClassUID=CTImageStorage, ReferencedSOPInstanceUID=IMAGE_UID, ReferencedFrameNumber=1),
        dataset(ReferencedSOPClassUID=CTImageStorage, ReferencedSOPInstanceUID=OTHER_UID),
    ])
    coord = dataset(ValueType="SCOORD", RelationshipType="INFERRED FROM", GraphicType="POLYLINE",
                    GraphicData=[1.0, 2.0, 3.0, 4.0], ContentSequence=[image])
    coord3d = dataset(ValueType="SCOORD3D", RelationshipType="INFERRED FROM", GraphicType="POINT",
                      GraphicData=[1.0, 2.0, 3.0], ReferencedFrameOfReferenceUID="2.25.104")
    num.ContentSequence = [coord, coord3d]
    sr.ContentSequence = [findings, dataset(ValueType="CONTAINER", RelationshipType="CONTAINS",
                                           ContentSequence=[num])]
    return sr


class SrSummaryTests(unittest.TestCase):
    def test_parse_final_tid_1500_with_scoped_references(self):
        status, report = parse_report(fixture(), {IMAGE_UID})
        self.assertEqual(status, "available")
        text, measurement, coord, image, coord3d = report["items"]
        self.assertEqual(text["text"], "Synthetic finding")
        self.assertEqual(measurement["value"], "8.5")
        self.assertEqual(measurement["unit"]["scheme"], "UCUM")
        self.assertEqual(coord["coordinates"], [1.0, 2.0, 3.0, 4.0])
        self.assertEqual(image["path"], (2, 1, 1, 1))
        self.assertEqual(image["references"][0]["frames"], [1])
        self.assertEqual([ref["sopInstanceUID"] for ref in image["references"]], [IMAGE_UID])
        self.assertEqual(coord3d["frameOfReferenceUID"], "2.25.104")

    def test_distinguishes_draft_and_unsupported_formats(self):
        sr = fixture()
        sr.VerificationFlag = "UNVERIFIED"
        self.assertEqual(parse_report(sr), ("non_final", None))
        sr = fixture()
        sr.SOPClassUID = ComprehensiveSRStorage
        sr.ContentTemplateSequence[0].TemplateIdentifier = "9999"
        self.assertEqual(parse_report(sr), ("unsupported", None))

    def test_read_dicom_bytes_from_scoped_mock_and_reject_wrong_study(self):
        raw = io.BytesIO()
        fixture().save_as(raw, enforce_file_format=True)
        files = {
            f"/studies/{STUDY_ID}": {"MainDicomTags": {"StudyInstanceUID": STUDY_UID}},
            f"/studies/{STUDY_ID}/series": [{"MainDicomTags": {"Modality": "SR"}, "Instances": [SR_ID]}],
            f"/studies/{STUDY_ID}/instances": [{"MainDicomTags": {"SOPInstanceUID": uid}}
                                              for uid in (SR_UID, IMAGE_UID)],
        }
        def source(path):
            return raw.getvalue() if path == f"/instances/{SR_ID}/file" else json.dumps(files[path]).encode()
        summary = summarize(STUDY_ID, STUDY_UID, get=source)
        self.assertEqual((summary["status"], len(summary["reports"])), ("available", 1))
        with self.assertRaisesRegex(ValueError, "Study identifier mismatch"):
            summarize(STUDY_ID, OTHER_UID, get=source)


if __name__ == "__main__":
    unittest.main()
