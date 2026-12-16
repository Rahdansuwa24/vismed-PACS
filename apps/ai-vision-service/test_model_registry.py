import os
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import app_inference as vision


class ModelRegistryTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        for domain in ("ecg", "xray", "endoscopy"):
            (root / domain).mkdir()
            (root / domain / "model.onnx").touch()
        for context in (
            patch.object(vision, "MODEL_DIR", root),
            patch.dict(os.environ, VISION_MAX_LOADED_MODELS="2", VISION_PRELOAD_MODELS="false"),
        ):
            context.start()
            self.addCleanup(context.stop)
        factory = patch.object(vision.ort, "InferenceSession", side_effect=lambda *a, **kw: object())
        self.factory = factory.start()
        self.addCleanup(factory.stop)
        self.registry = vision.ModelRegistry()
        self.registry.load()

    def test_lazy_lru_and_request_snapshot(self):
        self.factory.assert_not_called()
        status = {item["domain"]: item for item in self.registry.public_status()}
        self.assertTrue(status["ecg"]["configured"])
        self.assertFalse(status["ecg"]["loaded"])
        self.assertFalse(self.registry.acquire("ct_brain")["configured"])
        self.factory.assert_not_called()
        first = self.registry.acquire("ecg")
        pending = self.registry.acquire("xray")
        self.assertIs(self.registry.acquire("ecg")["session"], first["session"])
        self.registry.acquire("endoscopy")
        self.assertEqual(list(self.registry.loaded), ["ecg", "endoscopy"])
        self.assertIsNone(self.registry.models["xray"]["session"])
        self.assertIsNotNone(pending["session"])
        self.registry.load()
        self.assertIsNotNone(first["session"])
        self.assertFalse(self.registry.loaded)
        self.assertEqual(self.factory.call_count, 3)

    def test_concurrent_load_once(self):
        start = threading.Barrier(8)

        def load(*args, **kwargs):
            time.sleep(0.03)
            return object()

        def request(_):
            start.wait(timeout=5)
            return self.registry.acquire("ecg")["session"]

        self.factory.side_effect = load
        with ThreadPoolExecutor(max_workers=8) as pool:
            sessions = list(pool.map(request, range(8)))
        self.factory.assert_called_once()
        self.assertTrue(all(session is sessions[0] for session in sessions))

    def test_preload_and_unlimited(self):
        for limit, expected in (("2", 2), ("0", 3)):
            with patch.dict(os.environ, VISION_PRELOAD_MODELS="true", VISION_MAX_LOADED_MODELS=limit):
                registry = vision.ModelRegistry()
                registry.load()
                self.assertEqual(len(registry.loaded), expected)

    def test_load_error_can_retry(self):
        self.factory.side_effect = [RuntimeError("synthetic failure"), object()]
        failed = self.registry.acquire("ecg")
        self.assertEqual(failed["error"], "synthetic failure")
        self.assertIsNone(failed["session"])
        self.assertIsNone(self.registry.acquire("ecg")["error"])
