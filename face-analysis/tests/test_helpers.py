import os
import sys
import types

import numpy as np
import pytest

sys.path.append(os.path.dirname(os.path.dirname(__file__)))

sys.modules.setdefault("cv2", types.ModuleType("cv2"))
sys.modules.setdefault("mediapipe", types.ModuleType("mediapipe"))

insightface_module = types.ModuleType("insightface")
insightface_app_module = types.ModuleType("insightface.app")
insightface_app_module.FaceAnalysis = object
insightface_module.app = insightface_app_module
sys.modules.setdefault("insightface", insightface_module)
sys.modules.setdefault("insightface.app", insightface_app_module)

import analyze_face
from analyze_face import available_cpu_count, calculate_head_pose, extract_region


def test_available_cpu_count_uses_affinity_mask(monkeypatch):
    # A 1-core container on a 6-core host: affinity says 1, os.cpu_count says 6.
    monkeypatch.setattr(analyze_face.os, "sched_getaffinity", lambda pid: {3}, raising=False)
    monkeypatch.setattr(analyze_face.os, "cpu_count", lambda: 6)
    assert available_cpu_count() == 1


def test_available_cpu_count_falls_back_to_host_count(monkeypatch):
    # Platforms without sched_getaffinity (e.g. macOS).
    monkeypatch.delattr(analyze_face.os, "sched_getaffinity", raising=False)
    monkeypatch.setattr(analyze_face.os, "cpu_count", lambda: 6)
    assert available_cpu_count() == 6


def test_available_cpu_count_never_below_one(monkeypatch):
    monkeypatch.delattr(analyze_face.os, "sched_getaffinity", raising=False)
    monkeypatch.setattr(analyze_face.os, "cpu_count", lambda: None)
    assert available_cpu_count() == 1


def test_calculate_head_pose_identity():
    identity = np.eye(4).reshape(-1).tolist()
    pose = calculate_head_pose(identity)

    assert pose["pitch_degrees"] == pytest.approx(0.0, abs=1e-6)
    assert pose["yaw_degrees"] == pytest.approx(0.0, abs=1e-6)
    assert pose["roll_degrees"] == pytest.approx(0.0, abs=1e-6)


def test_extract_region_bounds():
    image = np.zeros((10, 10), dtype=np.uint8)
    region = extract_region(image, x_center=5, y_center=5, width=4, height=4)

    assert region.shape == (4, 4)


def test_get_insightface_app_builds_once(monkeypatch):
    built = []

    class FakeApp:
        def __init__(self, **kwargs):
            built.append(kwargs)

        def prepare(self, **kwargs):
            pass

    monkeypatch.setattr(analyze_face, "_insightface_app", None)
    monkeypatch.setattr(analyze_face, "FaceAnalysis", FakeApp)
    monkeypatch.setattr(analyze_face, "onnx_session_options", lambda: "opts")

    first = analyze_face.get_insightface_app()
    second = analyze_face.get_insightface_app()

    assert first is second
    assert len(built) == 1
    assert built[0]["sess_options"] == "opts"
