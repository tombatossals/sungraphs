"""Tests de la estación meteorológica (script meteo.js en la BLU Gateway)."""

import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collect import (  # noqa: E402
    StaleReadingError,
    collect_shelly_meteo,
    get_meteo_value,
    save_metadata,
)


def make_payload(**overrides):
    payload = {
        "now": 1000,
        "rssi": -56,
        "last_packet_ts": 995,
        "values": {
            "temperature": {"v": 15.123, "ts": 990},
            "humidity": {"v": 71, "ts": 990},
        },
        "wind_10min": {"avg": 0.84, "gust_max": 2.16, "n": 60},
    }
    payload.update(overrides)
    return payload


def fake_response(payload):
    response = Mock()
    response.read.return_value = json.dumps(payload).encode("utf-8")
    context = Mock()
    context.__enter__ = Mock(return_value=response)
    context.__exit__ = Mock(return_value=False)
    return context


DEVICE = {
    "id": "meteo1",
    "type": "shelly_meteo",
    "url": "http://192.168.5.98/script/1/meteo",
    "samples": [
        {"id": "temperatura", "field": "temperature", "digits": 1},
        {"id": "humedad", "field": "humidity", "digits": 0},
        {"id": "racha", "field": "wind_10min.gust_max", "digits": 1},
    ],
}


class TestGetMeteoValue(unittest.TestCase):
    def test_reads_value_field(self):
        sample = {"field": "temperature", "digits": 1}
        self.assertEqual(get_meteo_value(make_payload(), sample), 15.1)

    def test_reads_wind_window(self):
        sample = {"field": "wind_10min.gust_max", "digits": 1}
        self.assertEqual(get_meteo_value(make_payload(), sample), 2.2)

    def test_stale_value_raises(self):
        payload = make_payload(values={"temperature": {"v": 15.0, "ts": 600}})
        with self.assertRaises(StaleReadingError):
            get_meteo_value(payload, {"field": "temperature", "digits": 1})

    def test_empty_wind_window_raises(self):
        payload = make_payload(wind_10min={"avg": None, "gust_max": None, "n": 0})
        with self.assertRaises(StaleReadingError):
            get_meteo_value(payload, {"field": "wind_10min.avg", "digits": 1})

    def test_missing_field_returns_none(self):
        self.assertIsNone(get_meteo_value(make_payload(), {"field": "pressure", "digits": 1}))


class TestCollectShellyMeteo(unittest.TestCase):
    def _collect(self, urlopen_side_effect):
        with tempfile.TemporaryDirectory() as tmp:
            def fake_filepath(name, target_date=None):
                return str(Path(tmp) / f"{name}.json")

            with patch("collect.urlopen", side_effect=urlopen_side_effect), \
                    patch("collect.get_filepath", side_effect=fake_filepath):
                asyncio.run(collect_shelly_meteo("meteo1", DEVICE, "1200"))

            return {
                path.stem: json.loads(path.read_text())["intervals"]["1200"]
                for path in Path(tmp).glob("*.json")
            }

    def test_writes_one_file_per_sample(self):
        intervals = self._collect(lambda *a, **k: fake_response(make_payload()))
        self.assertEqual(intervals["meteo1-temperatura"]["value"], 15.1)
        self.assertEqual(intervals["meteo1-humedad"]["value"], 71)
        self.assertEqual(intervals["meteo1-racha"]["value"], 2.2)

    def test_stale_value_is_error(self):
        payload = make_payload()
        payload["values"]["temperature"]["ts"] = 500
        intervals = self._collect(lambda *a, **k: fake_response(payload))

        temperatura = intervals["meteo1-temperatura"]
        self.assertTrue(temperatura["error"])
        self.assertEqual(temperatura["error_type"], "StaleReadingError")
        self.assertNotIn("value", temperatura)
        self.assertEqual(intervals["meteo1-humedad"]["value"], 71)

    def test_gateway_down_marks_all_errors(self):
        def boom(*args, **kwargs):
            raise TimeoutError("timed out")

        intervals = self._collect(boom)

        self.assertEqual(len(intervals), 3)
        for interval in intervals.values():
            self.assertTrue(interval["error"])
            self.assertNotIn("value", interval)


class TestSaveMetadataMeteo(unittest.TestCase):
    def test_metadata_includes_meteo_samples(self):
        with tempfile.TemporaryDirectory() as tmp:
            metadata_file = Path(tmp) / "metadata.json"
            with patch("collect.METADATA_FILE", str(metadata_file)), \
                    patch.dict("collect.config", {"devices": [dict(DEVICE, label="Estación")]}):
                save_metadata()

            metadata = json.loads(metadata_file.read_text())

        meteo = metadata["devices"][0]
        self.assertEqual(meteo["type"], "shelly_meteo")
        self.assertEqual(
            [sample["id"] for sample in meteo["samples"]],
            ["temperatura", "humedad", "racha"],
        )


if __name__ == "__main__":
    unittest.main()
