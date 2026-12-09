import os
import sys
import tempfile
import unittest

import pydicom

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "routes", "convert-dicom"))
from make_video_dicom import SOP_CLASS, TRANSFER_SYNTAX, make_dicom


class MakeVideoDicomTests(unittest.TestCase):
    def test_writes_synthetic_video_dicom_metadata(self):
        with tempfile.TemporaryDirectory(prefix="vismed-dicom-test-") as directory:
            mp4_path = os.path.join(directory, "synthetic.mp4")
            dcm_path = os.path.join(directory, "synthetic.dcm")
            with open(mp4_path, "wb") as video_file:
                video_file.write(b"synthetic-video-payload")

            make_dicom(
                {
                    "mp4Path": mp4_path,
                    "dcmPath": dcm_path,
                    "studyUID": "2.25.10001",
                    "seriesUID": "2.25.10002",
                    "sopUID": "2.25.10003",
                    "width": 320,
                    "height": 240,
                    "fps": 25,
                    "totalFrames": 50,
                    "patientName": "SYNTH^PATIENT",
                    "patientID": "SYNTH-PATIENT-01",
                    "patientDOB": "20000102",
                    "patientSex": "F",
                    "modality": "ES",
                    "bodypart": "STOMACH",
                    "seriesDescription": "Synthetic endoscopy video",
                    "accessionNumber": "SYNTH-ACC-01",
                    "date": "20261209",
                    "time": "111213",
                }
            )

            dataset = pydicom.dcmread(dcm_path)
            self.assertEqual(dataset.PatientID, "SYNTH-PATIENT-01")
            self.assertEqual(str(dataset.PatientName), "SYNTH^PATIENT")
            self.assertEqual(dataset.Modality, "ES")
            self.assertEqual(dataset.BodyPartExamined, "STOMACH")
            self.assertEqual(dataset.StudyDate, "20261209")
            self.assertEqual(dataset.StudyTime, "111213")
            self.assertEqual(dataset.AccessionNumber, "SYNTH-ACC-01")
            self.assertEqual(str(dataset.SOPClassUID), SOP_CLASS)
            self.assertEqual(str(dataset.file_meta.TransferSyntaxUID), TRANSFER_SYNTAX)
            self.assertEqual(dataset.SeriesDescription, "Synthetic endoscopy video")

    def test_rejects_invalid_video_parameters_before_reading_input(self):
        for invalid_value in (0, -1):
            with self.subTest(fps=invalid_value):
                with self.assertRaisesRegex(ValueError, "must be positive"):
                    make_dicom(
                        {
                            "mp4Path": "not-opened.mp4",
                            "width": 320,
                            "height": 240,
                            "fps": invalid_value,
                            "totalFrames": 50,
                        }
                    )


if __name__ == "__main__":
    unittest.main()
