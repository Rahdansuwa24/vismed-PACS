"""Send study-stable events outside the Orthanc change callback."""

import json
import os
import queue
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from contextlib import closing

import orthanc


HOOK_URL = "http://backend-vismed:3000/pacs/internal/study-stable"
SPOOL = "/var/lib/orthanc/db/.vismed-study-events.sqlite"
TOKEN = os.environ.get("VISMED_STUDY_HOOK_TOKEN", "")
PENDING = queue.Queue(maxsize=1024)
STOP = threading.Event()


def deliver(resource_id):
    study = json.loads(orthanc.RestApiGet(f"/studies/{resource_id}"))
    tags = study.get("MainDicomTags", {})
    uid = tags.get("StudyInstanceUID")
    if not uid:
        orthanc.LogWarning("VisMed study webhook skipped a study without a UID")
        return
    request = urllib.request.Request(
        HOOK_URL,
        data=json.dumps({
            "studyId": resource_id,
            "studyInstanceUid": uid,
            "accessionNumber": tags.get("AccessionNumber"),
        }).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Vismed-Study-Token": TOKEN},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        if response.status != 202:
            raise RuntimeError("VisMed webhook did not accept the event")


def run_worker():
    while not STOP.is_set():
        try:
            with closing(sqlite3.connect(SPOOL)) as spool:
                spool.execute("""CREATE TABLE IF NOT EXISTS events (
                    study_id TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0,
                    available_at REAL NOT NULL DEFAULT 0
                )""")
                while not STOP.is_set():
                    try:
                        resource_id = PENDING.get(timeout=0.25)
                    except queue.Empty:
                        pass
                    else:
                        try:
                            with spool:
                                spool.execute("INSERT OR IGNORE INTO events (study_id) VALUES (?)", (resource_id,))
                        except sqlite3.Error:
                            # Keep the current event as part of the worker until it is durably recorded.
                            while not STOP.wait(2):
                                try:
                                    with spool:
                                        spool.execute("INSERT OR IGNORE INTO events (study_id) VALUES (?)", (resource_id,))
                                    break
                                except sqlite3.Error:
                                    orthanc.LogError("VisMed could not persist a stable study event")

                    row = spool.execute(
                        "SELECT study_id, attempts FROM events WHERE available_at <= ? ORDER BY available_at LIMIT 1",
                        (time.time(),),
                    ).fetchone()
                    if row is None:
                        continue
                    study_id, attempts = row
                    try:
                        deliver(study_id)
                    except urllib.error.HTTPError as error:
                        if error.code == 400:
                            orthanc.LogWarning("VisMed webhook rejected invalid study tags")
                        else:
                            defer(spool, study_id, attempts)
                            continue
                    except Exception:
                        defer(spool, study_id, attempts)
                        continue
                    with spool:
                        spool.execute("DELETE FROM events WHERE study_id = ?", (study_id,))
        except sqlite3.Error:
            orthanc.LogError("VisMed stable study event spool unavailable")
            STOP.wait(5)


def defer(spool, study_id, attempts):
    delay = min(300, 2 ** min(attempts + 1, 9))
    with spool:
        spool.execute("UPDATE events SET attempts = ?, available_at = ? WHERE study_id = ?",
                      (attempts + 1, time.time() + delay, study_id))


def on_change(change_type, _level, resource_id):
    if change_type == orthanc.ChangeType.ORTHANC_STARTED:
        threading.Thread(target=run_worker, daemon=True).start()
    elif change_type == orthanc.ChangeType.ORTHANC_STOPPED:
        STOP.set()
    elif change_type == orthanc.ChangeType.STABLE_STUDY:
        try:
            PENDING.put_nowait(resource_id)
        except queue.Full:
            orthanc.LogError("VisMed stable study event queue full")


if os.environ.get("VISMED_AUTO_COMPLETE") == "true" and TOKEN:
    orthanc.RegisterOnChangeCallback(on_change)
