import unittest
from unittest.mock import mock_open, patch

import main


class DeadmanCoreTests(unittest.TestCase):
    def setUp(self):
        log_patcher = patch("main.log_incident")
        fetch_patcher = patch("main.fetch_incidents", return_value=[])
        self.log_incident = log_patcher.start()
        fetch_patcher.start()
        self.addCleanup(log_patcher.stop)
        self.addCleanup(fetch_patcher.stop)
        self.core = main.DeadmanCore()

    def test_parse_qnx_status_accepts_resource_manager_text(self):
        status = main.parse_qnx_status(
            "state=SAFE_HOLD fault=OUT_OF_BOUNDS seq=6 output=0"
        )

        self.assertEqual(
            status,
            {"state": "SAFE_HOLD", "fault": "OUT_OF_BOUNDS", "seq": 6, "output": 0},
        )

    def test_parse_qnx_status_rejects_malformed_values(self):
        with self.assertRaisesRegex(ValueError, "integer seq and output"):
            main.parse_qnx_status("state=ACTIVE fault=NONE seq=bad output=0")

    def test_native_safe_hold_is_recorded_once_and_freezes_timeline(self):
        for _ in range(5):
            self.core.step()

        with patch("main.USE_QNX_DEVICE", True), patch(
            "builtins.open",
            mock_open(read_data="state=SAFE_HOLD fault=OUT_OF_BOUNDS seq=6 output=0"),
        ):
            snapshot = self.core.step()
            self.assertTrue(snapshot["frozen"])
            self.assertEqual(
                [frame["phase"] for frame in snapshot["blackbox"]].count("FAULT"), 1
            )

            repeated_snapshot = self.core.step()

        self.assertEqual(
            [frame["phase"] for frame in repeated_snapshot["blackbox"]].count("FAULT"), 1
        )
        self.log_incident.assert_called_once()

    def test_native_mode_does_not_fake_a_local_rearm(self):
        with patch("main.USE_QNX_DEVICE", True):
            with self.assertRaises(main.HTTPException) as error:
                main.command(main.CommandPayload(action="REARM"))

        self.assertEqual(error.exception.status_code, 409)

    def test_fault_capture_keeps_preroll_and_collects_postroll_with_output_clamped(self):
        for _ in range(self.core.PRE_FAULT_FRAMES + 5):
            self.core.step()

        self.core.handle_command("OUT_OF_BOUNDS")
        snapshot = self.core.snapshot()
        for _ in range(self.core.POST_FAULT_FRAMES):
            snapshot = self.core.step()

        phases = [frame["phase"] for frame in snapshot["blackbox"]]
        self.assertEqual(phases.count("ACTIVE"), self.core.PRE_FAULT_FRAMES)
        self.assertEqual(phases.count("FAULT"), 1)
        self.assertEqual(phases.count("POST_FAULT"), self.core.POST_FAULT_FRAMES)
        self.assertEqual(len(snapshot["blackbox"]), 256)
        self.assertTrue(snapshot["frozen"])
        self.assertEqual(snapshot["output"], 0)
        self.assertTrue(all(frame["output"] == 0 for frame in snapshot["blackbox"] if frame["phase"] != "ACTIVE"))
        fault_frame = next(frame for frame in snapshot["blackbox"] if frame["phase"] == "FAULT")
        self.assertEqual(fault_frame["actuator_cmd"], 1720)
        self.log_incident.assert_called_once()

    def test_jitter_injection_raises_early_warning_before_fault(self):
        for _ in range(12):
            self.core.step()

        self.core.handle_command("JITTER_DRIFT")
        for _ in range(8):
            snapshot = self.core.step()

        self.assertIn(snapshot["anomaly"], ("ELEVATED_JITTER", "ANOMALY_WARN"))
        self.assertEqual(snapshot["state"], "ACTIVE")

    def test_vercel_database_uses_writable_temp_directory(self):
        env = {"DEADMANQ_DB_PATH": "", "VERCEL": "1"}
        with patch("main.os.getenv", side_effect=lambda key, default=None: env.get(key, default)):
            with patch("main.tempfile.gettempdir", return_value="/tmp"):
                self.assertEqual(main.resolve_db_path(), main.os.path.join("/tmp", "incidents.db"))


if __name__ == "__main__":
    unittest.main()
