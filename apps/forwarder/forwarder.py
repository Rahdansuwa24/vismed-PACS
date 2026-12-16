import ctypes
import logging
import os
import re
import signal
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from logging.handlers import RotatingFileHandler
from pathlib import Path

import fitz
import pydicom
import requests
from dotenv import load_dotenv
from PIL import Image
from pydicom.dataset import Dataset, FileDataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, SecondaryCaptureImageStorage, generate_uid
from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import FTPHandler
from pyftpdlib.servers import FTPServer


logger = logging.getLogger("vismed.ecg_forwarder")


class Config:
    """Read and validate all local .env settings."""

    def __init__(self):
        load_dotenv(Path(__file__).with_name(".env"))
        self.ftp_host = self._required("FTP_HOST")
        self.ftp_port = self._integer("FTP_PORT", 1, 65535)
        self.ftp_username = self._required("FTP_USERNAME")
        self.ftp_password = self._required("FTP_PASSWORD")
        self.ftp_root = Path(self._required("FTP_ROOT")).expanduser()
        self.ftp_passive_ports = self._port_range("FTP_PASSIVE_PORTS")
        self.ftp_masquerade_address = self._value("FTP_MASQUERADE_ADDRESS", "")

        self.orthanc_url = self._required("ORTHANC_URL").rstrip("/")
        self.orthanc_username = self._required("ORTHANC_USERNAME")
        self.orthanc_password = self._required("ORTHANC_PASSWORD")
        self.orthanc_retries = self._integer("ORTHANC_RETRIES", 1, 10)
        self.backend_url = self._value("BACKEND_URL", "").rstrip("/")
        self.heartbeat_seconds = self._integer("HEARTBEAT_SECONDS", 1, 300)
        self.processing_workers = self._integer("PROCESSING_WORKERS", 1, 8)
        self.dicom_aet = self._required("DICOM_AET")
        self.dicom_station_name = self._required("STATION_NAME")
        self.dicom_institution_name = self._required("DICOM_INSTITUTION_NAME")

        self.simrs_check_pelayanan_url = self._value("SIMRS_CHECK_PELAYANAN_URL", "")
        self.simrs_get_token_url = self._value("SIMRS_GET_TOKEN_URL", "")
        self.simrs_upload_ecg_url = self._value("SIMRS_UPLOAD_ECG_URL", "")
        self.simrs_token_ttl_seconds = self._integer("SIMRS_TOKEN_TTL_SECONDS", 30, 86400)
        settings = (self.simrs_check_pelayanan_url, self.simrs_get_token_url, self.simrs_upload_ecg_url)
        if any(settings) and not all(settings):
            raise ValueError("Konfigurasi SIMRS tidak lengkap. Isi ketiga URL SIMRS atau kosongkan seluruh konfigurasi SIMRS.")
        self.simrs_enabled = all(settings)

    @staticmethod
    def _value(name, default):
        return os.getenv(name, default).strip()

    @classmethod
    def _required(cls, name):
        value = cls._value(name, "")
        if not value:
            raise ValueError(f"{name} wajib diisi pada .env.")
        return value

    @classmethod
    def _integer(cls, name, minimum, maximum):
        try:
            value = int(cls._required(name))
        except ValueError as error:
            raise ValueError(f"{name} harus berupa angka.") from error
        if not minimum <= value <= maximum:
            raise ValueError(f"{name} harus berada di antara {minimum} dan {maximum}.")
        return value

    @classmethod
    def _boolean(cls, name, default):
        value = cls._value(name, str(default)).lower()
        if value in {"1", "true", "yes", "on"}:
            return True
        if value in {"0", "false", "no", "off"}:
            return False
        raise ValueError(f"{name} harus true atau false.")

    @classmethod
    def _port_range(cls, name):
        raw = cls._value(name, "")
        if not raw:
            return None
        parts = [part.strip() for part in raw.split("-", 1)]
        try:
            start = int(parts[0])
            end = int(parts[1]) if len(parts) == 2 else start
        except ValueError as error:
            raise ValueError(f"{name} harus berupa angka atau rentang START-END (contoh: 60000-60010).") from error
        if not (1 <= start <= end <= 65535):
            raise ValueError(f"{name} harus berada di antara 1 dan 65535 (START <= END).")
        return range(start, end + 1)


class EmbeddedFTPHandler(FTPHandler):
    orchestrator = None

    def on_file_received(self, file_path):
        super().on_file_received(file_path)
        if self.orchestrator:
            self.orchestrator.submit_received_file(Path(file_path), "ftp")


class EmbeddedFTPServer:
    """EDAN FTP server; pyftpdlib calls on_file_received after upload completes."""

    def __init__(self, config, orchestrator):
        self.config, self.orchestrator = config, orchestrator
        self.server = self.thread = None

    def start(self):
        authorizer = DummyAuthorizer()
        authorizer.add_user(self.config.ftp_username, self.config.ftp_password, str(self.config.ftp_root), perm="elradfmwMT")
        handler = type("VisMedEDANFTPHandler", (EmbeddedFTPHandler,), {})
        handler.authorizer, handler.orchestrator = authorizer, self.orchestrator
        if self.config.ftp_passive_ports:
            handler.passive_ports = self.config.ftp_passive_ports
        if self.config.ftp_masquerade_address:
            handler.masquerade_address = self.config.ftp_masquerade_address
        self.server = FTPServer((self.config.ftp_host, self.config.ftp_port), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, name="embedded-ftp", daemon=True)
        self.thread.start()
        logger.info("FTP EDAN aktif pada %s:%s, root: %s", self.config.ftp_host, self.config.ftp_port, self.config.ftp_root)

    def stop(self):
        if self.server:
            self.server.close_all()
        if self.thread:
            self.thread.join(timeout=5)


class SIMRSClient:
    """Patient lookup, per-patient token cache, and ECG PNG upload."""

    def __init__(self, config):
        self.config, self.session = config, requests.Session()
        self._tokens = {}
        self._token_lock = threading.Lock()

    @staticmethod
    def _response_data(response):
        body = response.json()
        if not isinstance(body, dict):
            return body
        for key in ("response", "data"):
            value = body.get(key)
            if isinstance(value, dict):
                return value
            if isinstance(value, list) and value and isinstance(value[0], dict):
                return value[0]
        return body

    @staticmethod
    def _first(data, *keys):
        for key in keys:
            value = data.get(key)
            if value is not None and str(value).strip():
                return str(value).strip()
        return ""

    @staticmethod
    def _to_dmy(value):
        raw = str(value or "").strip()
        match_dmy = re.match(r"^(\d{2})[-/](\d{2})[-/](\d{4})", raw)
        if match_dmy:
            return f"{match_dmy.group(1)}-{match_dmy.group(2)}-{match_dmy.group(3)}"
        match_iso = re.match(r"^(\d{4})[-/](\d{2})[-/](\d{2})", raw)
        if match_iso:
            return f"{match_iso.group(3)}-{match_iso.group(2)}-{match_iso.group(1)}"
        return raw

    def check_pelayanan(self, nomor_pelayanan):
        try:
            payload = {"id_pelayanan": int(nomor_pelayanan) if nomor_pelayanan.isdigit() else nomor_pelayanan}
            response = self.session.post(self.config.simrs_check_pelayanan_url, json=payload, timeout=10)
            response.raise_for_status()
            data = self._response_data(response)
        except (requests.RequestException, ValueError) as error:
            logger.error("SIMRS cek pelayanan gagal untuk %s: %s", nomor_pelayanan, error)
            return None
        if not isinstance(data, dict):
            logger.error("SIMRS cek pelayanan %s mengembalikan struktur tidak valid.", nomor_pelayanan)
            return None
        patient = {
            "no_rm": self._first(data, "no_rm", "norm", "nomor_rm", "no_rekam_medis", "no_rkm_medis"),
            "nama_pasien": self._first(data, "nama_pasien", "pasien", "nama", "nama_lengkap", "nm_pasien"),
            "pelayanan_id": self._first(data, "pelayanan_id", "id_pelayanan") or str(nomor_pelayanan),
            "kunjungan_id": self._first(data, "kunjungan_id", "id_kunjungan", "no_rawat"),
            "pasien_id": self._first(data, "pasien_id", "id_pasien"),
            "tanggal_kunjungan": self._first(data, "tanggal_kunjungan", "tgl_kunjungan", "tgl_registrasi", "tgl"),
            "tanggal_kunjungan_dmy": self._to_dmy(
                self._first(data, "tgl_kunjungan_dmy", "tanggal_kunjungan_dmy", "tanggal_kunjungan", "tgl_kunjungan", "tgl_registrasi", "tgl")
            ),
            "jenis_kelamin": self._first(data, "jenis_kelamin"),
            "usia": self._first(data, "usia"),
            "unit": self._first(data, "unit"),
            # Prefer ISO YYYY-MM-DD because that is the auth API format. The
            # DMY value is retained only as a fallback for older responses.
            "birthdate": self._first(data, "birthdate", "tgl_lahir", "birth_date", "tanggal_lahir", "tgl_lahir_dmy"),
        }
        missing = [field for field in ("no_rm", "nama_pasien", "pelayanan_id", "kunjungan_id") if not patient[field]]
        if not patient["birthdate"]:
            missing.append("birthdate")
        if missing:
            logger.error("Data pelayanan %s tidak lengkap: %s", nomor_pelayanan, ", ".join(missing))
            return None
        logger.info("Data pelayanan %s ditemukan.", nomor_pelayanan)
        return patient

    def get_token(self, norm=None, birthdate=None, force_refresh=False):
        target_norm = str(norm or "").strip()
        target_birthdate = str(birthdate or "").strip()
        if not target_norm or not target_birthdate:
            logger.error("Kredensial SIMRS tidak lengkap: norm dan birthdate wajib tersedia.")
            return None

        with self._token_lock:
            cached = self._tokens.get(target_norm)
            if not force_refresh and cached and time.monotonic() < cached["expires_at"]:
                return cached["token"]
            try:
                response = self.session.post(self.config.simrs_get_token_url, json={"norm": target_norm, "birthdate": target_birthdate}, timeout=10)
                response.raise_for_status()
                body = response.json()
            except (requests.RequestException, ValueError) as error:
                logger.error("Gagal mendapatkan token SIMRS: %s", error)
                return None
            token = self._extract_token(body)
            if not token:
                logger.error("Respons token SIMRS tidak memiliki access token yang dikenali.")
                return None
            self._tokens[target_norm] = {
                "token": token,
                "expires_at": time.monotonic() + self._extract_ttl(body),
            }
            logger.info("Token SIMRS pasien berhasil diperbarui.")
            return token

    @staticmethod
    def _extract_token(body):
        if isinstance(body, str):
            return body.strip()
        if isinstance(body, dict):
            for item in (body, body.get("data"), body.get("response")):
                if isinstance(item, dict) and (item.get("access_token") or item.get("token")):
                    return str(item.get("access_token") or item.get("token")).strip()
        return None

    def _extract_ttl(self, body):
        items = [body]
        if isinstance(body, dict):
            items.extend((body.get("data"), body.get("response")))
        for item in items:
            if isinstance(item, dict) and str(item.get("expires_in", "")).isdigit():
                return max(30, int(item["expires_in"]) - 30)
        return self.config.simrs_token_ttl_seconds

    def upload_ecg(self, image_bytes, patient, filename):
        token = self.get_token(norm=patient.get("no_rm"), birthdate=patient.get("birthdate"))
        if not token:
            return False
        for attempt in (1, 2):
            try:
                response = self.session.post(
                    self.config.simrs_upload_ecg_url,
                    headers={"Authorization": f"Bearer {token}"},
                    data={"tanggal_kunjungan": patient.get("tanggal_kunjungan_dmy") or patient["tanggal_kunjungan"], "kunjungan_id": patient["kunjungan_id"], "pelayanan_id": patient["pelayanan_id"], "no_rm": patient["no_rm"], "nama_pasien": patient["nama_pasien"], "jenis_berkas": "HASIL ECG", "klaim": "0", "cetak_mcu": "1", "pasien_id": patient["pasien_id"]},
                    files={"files": (filename, image_bytes, "image/png")}, timeout=20,
                )
            except requests.RequestException as error:
                logger.error("Upload ECG SIMRS gagal untuk pelayanan %s: %s", patient["pelayanan_id"], error)
                return False
            if response.status_code in (200, 201):
                return True
            if response.status_code == 401 and attempt == 1 and (token := self.get_token(norm=patient.get("no_rm"), birthdate=patient.get("birthdate"), force_refresh=True)):
                continue
            logger.error("Upload ECG SIMRS gagal untuk pelayanan %s (HTTP %s).", patient["pelayanan_id"], response.status_code)
            return False
        return False


class DICOMConverter:
    def __init__(self, config):
        self.config = config

    @staticmethod
    def pdf_to_png(pdf_path):
        try:
            document = fitz.open(str(pdf_path))
            try:
                if document.page_count < 1:
                    raise ValueError("PDF tidak memiliki halaman.")
                return document.load_page(0).get_pixmap(dpi=150).tobytes("png")
            finally:
                document.close()
        except Exception as error:
            logger.error("Konversi PDF gagal (%s): %s", pdf_path.name, error)
            return None

    def to_dicom(self, image_bytes, nomor_pelayanan, patient=None, unit_hint=""):
        image = Image.open(BytesIO(image_bytes)).convert("L")
        meta = FileMetaDataset()
        meta.MediaStorageSOPClassUID, meta.MediaStorageSOPInstanceUID = SecondaryCaptureImageStorage, generate_uid()
        meta.TransferSyntaxUID, meta.ImplementationClassUID = ExplicitVRLittleEndian, generate_uid()
        ds = FileDataset(None, Dataset(), file_meta=meta, preamble=b"\0" * 128)
        ds.SOPClassUID, ds.SOPInstanceUID = SecondaryCaptureImageStorage, meta.MediaStorageSOPInstanceUID
        ds.StudyInstanceUID, ds.SeriesInstanceUID = generate_uid(), generate_uid()
        ds.PatientName = str(patient["nama_pasien"] if patient else f"UNKNOWN^{nomor_pelayanan}")
        ds.PatientID = str(patient["no_rm"] if patient else nomor_pelayanan)
        ds.AccessionNumber = str(patient["pelayanan_id"] if patient else nomor_pelayanan)
        ds.Modality, ds.Manufacturer = "ECG", "EDAN"
        ds.SeriesDescription = "ECG EDAN SE-1200 Express"
        ds.StudyDescription = f"ECG - {patient['unit']}" if patient and patient["unit"] else "Pemeriksaan ECG"
        station_raw = (patient.get("unit") if patient else "") or unit_hint
        ds.StationName = self._station_name(station_raw, self.config.dicom_station_name)
        ds.StationAETitle = self.config.dicom_aet
        ds.InstitutionName = self.config.dicom_institution_name
        ds.SeriesNumber, ds.InstanceNumber = 1, 1
        date, now_time = self._date(patient.get("tanggal_kunjungan") if patient else "") or time.strftime("%Y%m%d"), time.strftime("%H%M%S")
        ds.StudyDate = ds.SeriesDate = ds.ContentDate = ds.InstanceCreationDate = date
        ds.StudyTime = ds.SeriesTime = ds.ContentTime = ds.InstanceCreationTime = now_time
        if patient:
            if birthdate := self._date(patient.get("birthdate")):
                ds.PatientBirthDate = birthdate
            if sex := self._sex(patient.get("jenis_kelamin")):
                ds.PatientSex = sex
            usia_str = str(patient.get("usia") or "").strip()
            if usia_str.isdigit():
                ds.PatientAge = f"{int(usia_str):03d}Y"
        ds.SamplesPerPixel, ds.PhotometricInterpretation = 1, "MONOCHROME2"
        ds.Rows, ds.Columns = image.height, image.width
        ds.BitsAllocated = ds.BitsStored = 8
        ds.HighBit, ds.PixelRepresentation, ds.PixelData = 7, 0, image.tobytes()
        with BytesIO() as buffer:
            pydicom.dcmwrite(buffer, ds, enforce_file_format=True)
            return buffer.getvalue()

    @staticmethod
    def _date(value):
        raw = str(value or "").strip()
        match_iso = re.match(r"^(\d{4})[-/](\d{2})[-/](\d{2})", raw)
        if match_iso:
            return f"{match_iso.group(1)}{match_iso.group(2)}{match_iso.group(3)}"

        match_dmy = re.match(r"^(\d{2})[-/](\d{2})[-/](\d{2,4})", raw)
        if match_dmy:
            year = match_dmy.group(3)
            if len(year) == 2:
                year = f"20{year}"
            return f"{year}{match_dmy.group(2)}{match_dmy.group(1)}"

        digits = re.sub(r"\D", "", raw)
        return digits[:8] if len(digits) >= 8 else ""

    @staticmethod
    def _station_name(value, fallback):
        # DICOM StationName (VR=SH) supports at most 16 characters without backslashes or control chars.
        candidate = str(value or "").strip() or str(fallback or "").strip()
        sanitized = re.sub(r"[\r\n\t\\]+", " ", candidate)
        sanitized = re.sub(r"\s+", " ", sanitized).strip()
        return sanitized[:16].strip() or "ECG_FORWARDER"

    @staticmethod
    def _sex(value):
        value = str(value or "").upper()
        if value in {"M", "MALE"} or "LAK" in value:
            return "M"
        if value in {"F", "FEMALE"} or "PER" in value or "WAN" in value:
            return "F"
        return ""


class OrthancClient:
    def __init__(self, config, stop_event):
        self.config, self.stop_event, self.session = config, stop_event, requests.Session()

    def upload(self, dicom_bytes, filename):
        for attempt in range(1, self.config.orthanc_retries + 1):
            try:
                response = self.session.post(f"{self.config.orthanc_url}/instances", data=dicom_bytes, headers={"Content-Type": "application/dicom"}, auth=(self.config.orthanc_username, self.config.orthanc_password), timeout=30)
                if response.status_code == 200:
                    return True
                logger.error("Orthanc gagal menerima %s (attempt %s/%s, HTTP %s).", filename, attempt, self.config.orthanc_retries, response.status_code)
            except requests.RequestException as error:
                logger.error("Orthanc tidak dapat dihubungi untuk %s (attempt %s/%s): %s", filename, attempt, self.config.orthanc_retries, error)
            if attempt < self.config.orthanc_retries:
                self.stop_event.wait(5)
        return False


class ForwarderOrchestrator:
    def __init__(self, config):
        self.config, self.stop_event = config, threading.Event()
        self.executor = ThreadPoolExecutor(max_workers=config.processing_workers, thread_name_prefix="ecg-process")
        self.simrs, self.converter = SIMRSClient(config), DICOMConverter(config)
        self.orthanc, self.ftp = OrthancClient(config, self.stop_event), EmbeddedFTPServer(config, self)
        self._in_flight, self._in_flight_lock, self._mutex_handle = set(), threading.Lock(), None

    def run(self):
        self._acquire_single_instance()
        self._register_signals()
        self.config.ftp_root.mkdir(parents=True, exist_ok=True)
        if self.config.backend_url:
            threading.Thread(target=self._heartbeat_loop, name="heartbeat", daemon=True).start()
        else:
            logger.info("BACKEND_URL kosong; telemetry dan heartbeat HTTP dinonaktifkan.")
        self.ftp.start()
        self.send_log("INFO", "-", "-", "info", "Forwarder ECG aktif; menunggu upload FTP EDAN.")
        try:
            while not self.stop_event.wait(1): pass
        except KeyboardInterrupt:
            logger.info("Forwarder dihentikan dari terminal.")
        finally:
            self.shutdown()

    def _register_signals(self):
        if threading.current_thread() is not threading.main_thread():
            return
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, lambda *_: self.stop_event.set())

    def _acquire_single_instance(self):
        if os.name == "nt":
            self._mutex_handle = ctypes.windll.kernel32.CreateMutexW(None, True, "Local\\VisMedECGForwarder")
            if not self._mutex_handle:
                raise RuntimeError("Tidak dapat membuat mutex aplikasi forwarder.")
            if ctypes.windll.kernel32.GetLastError() == 183:
                raise RuntimeError("VisMed ECG Forwarder sudah berjalan.")

    def submit_received_file(self, file_path, source):
        if file_path.suffix.lower() != ".pdf":
            logger.info("File %s dari %s diabaikan; hanya PDF yang diproses.", file_path.name, source)
            return
        try:
            resolved_path = file_path.resolve()
            if not resolved_path.is_file():
                logger.error("File %s tidak ditemukan.", file_path)
                return
        except OSError as error:
            logger.error("File %s tidak dapat dibaca: %s", file_path, error)
            return
        key = str(resolved_path).lower()
        with self._in_flight_lock:
            if key in self._in_flight:
                logger.info("File %s sedang diproses; pemicu paralel dilewati.", file_path.name)
                return
            self._in_flight.add(key)
        try:
            self.executor.submit(self._process_pdf, resolved_path, source, key)
        except RuntimeError as error:
            with self._in_flight_lock:
                self._in_flight.discard(key)
            logger.error("Gagal menjadwalkan pemrosesan %s: %s", file_path.name, error)

    @staticmethod
    def _extract_nomor_pelayanan(filename):
        parts = Path(filename).stem.split("-")
        return parts[-1].strip() if len(parts) >= 3 and parts[-1].strip() else "UNKNOWN"

    @staticmethod
    def _extract_unit_hint(filename):
        parts = Path(filename).stem.split("-")
        if len(parts) < 4:
            return ""
        return "-".join(parts[2:-1]).strip().upper()

    def _process_pdf(self, file_path, source, key=None):
        try:
            filename = file_path.name
            nomor = self._extract_nomor_pelayanan(filename)
            unit_hint = self._extract_unit_hint(filename)
            self.send_log("INFO", filename, nomor, "info", f"PDF diterima melalui {source}; memulai pemrosesan.")
            image = self.converter.pdf_to_png(file_path)
            if not image:
                self.send_log("ERROR", filename, nomor, "error", "Gagal mengonversi PDF ke PNG.")
                return
            patient = None
            if nomor == "UNKNOWN":
                self.send_log("WARNING", filename, nomor, "warning", "Format nama file tidak memuat nomor pelayanan; SIMRS dilewati.")
            elif self.config.simrs_enabled:
                patient = self.simrs.check_pelayanan(nomor)
                if patient and self.simrs.upload_ecg(image, patient, f"{nomor}.png"):
                    self.send_log("INFO", filename, nomor, "success", "PNG ECG berhasil diunggah ke SIMRS.")
                elif patient:
                    self.send_log("ERROR", filename, nomor, "error", "Upload PNG ECG ke SIMRS gagal.")
                else:
                    self.send_log("WARNING", filename, nomor, "warning", "Data pelayanan tidak ditemukan/tidak lengkap; upload SIMRS dilewati.")
            else:
                self.send_log("WARNING", filename, nomor, "warning", "Integrasi SIMRS tidak dikonfigurasi; upload SIMRS dilewati.")
            try:
                dicom = self.converter.to_dicom(image, nomor, patient, unit_hint=unit_hint)
            except Exception as error:
                logger.exception("Gagal membuat DICOM untuk %s", filename)
                self.send_log("ERROR", filename, nomor, "error", f"Gagal membungkus DICOM SC: {error}")
                return
            self.send_log("INFO", filename, nomor, "info", "Berhasil membungkus citra menjadi DICOM Secondary Capture.")
            if self.orthanc.upload(dicom, filename):
                self.send_log("INFO", filename, nomor, "success", "DICOM Secondary Capture berhasil diunggah ke Orthanc PACS.")
            else:
                self.send_log("ERROR", filename, nomor, "error", "Upload DICOM ke Orthanc PACS gagal setelah semua retry.")
        finally:
            if key is not None:
                with self._in_flight_lock:
                    self._in_flight.discard(key)

    def send_log(self, level, filename, nomor, status, message):
        if not self.config.backend_url:
            return
        try:
            requests.post(f"{self.config.backend_url}/pacs/ecg-log", json={"timestamp": time.strftime("%Y-%m-%d %H:%M:%S"), "level": level, "filename": filename, "nomor_pelayanan": str(nomor), "status": status, "message": message}, headers={"X-Vismed-Internal-Token": os.getenv("VISMED_INTERNAL_TOKEN", "")}, timeout=2)
        except requests.RequestException: logger.debug("Backend VisMed tidak dapat menerima telemetry log.")

    def _heartbeat_loop(self):
        while not self.stop_event.is_set():
            try:
                requests.post(f"{self.config.backend_url}/pacs/ecg-heartbeat", json={"watchDir": str(self.config.ftp_root), "orthancUrl": self.config.orthanc_url, "stationName": self.config.dicom_station_name}, headers={"X-Vismed-Internal-Token": os.getenv("VISMED_INTERNAL_TOKEN", "")}, timeout=2)
            except requests.RequestException: logger.debug("Backend VisMed tidak dapat menerima heartbeat.")
            self.stop_event.wait(self.config.heartbeat_seconds)

    def shutdown(self):
        self.stop_event.set()
        self.ftp.stop()
        self.executor.shutdown(wait=True, cancel_futures=False)
        self.send_log("INFO", "-", "-", "warning", "Forwarder ECG dihentikan.")
        if self._mutex_handle and os.name == "nt":
            try:
                ctypes.windll.kernel32.CloseHandle(self._mutex_handle)
            except Exception:
                logger.debug("Handle mutex Windows gagal ditutup.")
            finally:
                self._mutex_handle = None


def main():
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s - %(levelname)s - [%(filename)s:%(lineno)d] - %(message)s",
        handlers=[
            RotatingFileHandler("forwarder.log", maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8"),
            logging.StreamHandler(),
        ],
    )
    try:
        ForwarderOrchestrator(Config()).run()
    except (ValueError, RuntimeError, OSError) as error:
        logger.error("Forwarder tidak dapat dimulai: %s", error)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
