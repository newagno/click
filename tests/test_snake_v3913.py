import ast
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from unittest.mock import MagicMock
import pytest
from src.snake.bot import _pct, BOT_VERSION


def test_pct_function():
    # Empty list
    assert _pct([], 0.5) == 0.0
    assert _pct([], 0.95) == 0.0

    # Single item
    assert _pct([42.0], 0.0) == 42.0
    assert _pct([42.0], 0.5) == 42.0
    assert _pct([42.0], 1.0) == 42.0

    # Sorted list
    vals = [10.0, 20.0, 30.0, 40.0, 50.0]
    assert _pct(vals, 0.0) == 10.0
    assert _pct(vals, 0.5) == 30.0
    assert _pct(vals, 0.95) == 50.0
    assert _pct(vals, 0.99) == 50.0


def test_version():
    assert BOT_VERSION in ["3.9.14", "3.9.15"]


def test_bot_py_invariants():
    bot_path = Path(__file__).resolve().parent.parent / "src" / "snake" / "bot.py"
    bot_src = bot_path.read_text(encoding="utf-8")

    # Invariant: D1 clamp-before-eval (maxTurnRad defined before rawCandidates)
    idx_turn = bot_src.find("var maxTurnRad = 0.78")
    idx_cand = bot_src.find("var rawCandidates")
    assert idx_turn != -1, "var maxTurnRad = 0.78 not found"
    assert idx_cand != -1, "var rawCandidates not found"
    assert idx_turn < idx_cand, "var maxTurnRad must appear before var rawCandidates (D1)"

    # Strict v3.9.14 checks (Review items)
    assert "w.dt" not in bot_src
    assert "isThreat ?" not in bot_src
    assert "if (absDelta >= 0.70)" in bot_src
    assert "(Math.abs(enemyRel) - 0.15) / 0.45" in bot_src
    if BOT_VERSION == "3.9.14":
        assert "if (dScore >= 1) shallowPenalty = 15.0;" in bot_src
        assert "else if (headingDanger >= 3) shallowPenalty = 5.2;" in bot_src
    else:
        assert "function rolloutTrajectory" in bot_src
        assert "shallowPenalty = 15.0;" in bot_src
        assert "else if (headingDanger >= 3) shallowPenalty = 5.2;" in bot_src
    assert "straightSafe" not in bot_src
    assert "staleToken" in bot_src
    assert "polyPts" in bot_src

    # Invariant: D5 sideFactor
    assert "16.5 * sideFactor" in bot_src

    # Invariants: Telemetry & Resilience
    assert "window.__blackBox" in bot_src
    assert "finishOk" in bot_src
    assert "consecutive_errors" in bot_src

    # Invariant: Obsolete / harmful constructs absent
    assert "normFactor" not in bot_src
    assert "towardEnemyPen += 16.5;" not in bot_src


def test_embedded_js_syntax():
    node_bin = shutil.which("node")
    if not node_bin:
        pytest.skip("Node.js not available for syntax validation")

    bot_path = Path(__file__).resolve().parent.parent / "src" / "snake" / "bot.py"
    tree = ast.parse(bot_path.read_text(encoding="utf-8"))

    js_strings = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            s = node.value
            if "checkRaySafety" in s or "__verifyHooked" in s:
                js_strings.append(s)

    assert len(js_strings) >= 2, "Expected to find at least 2 embedded JS snippets"

    for idx, s in enumerate(js_strings):
        wrapped = f"(function() {{\n{s}\n}})"
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as tf:
            tf.write(wrapped)
            tf_name = tf.name
        try:
            res = subprocess.run([node_bin, "--check", tf_name], capture_output=True, text=True)
            assert res.returncode == 0, f"JS syntax check failed for snippet {idx}: {res.stderr}"
        finally:
            if os.path.exists(tf_name):
                os.remove(tf_name)


def test_mock_round_telemetry_and_blackbox(capsys, monkeypatch, tmp_path):
    import src.snake.bot as bot_mod

    # Direct blackbox dumps to tmp_path to prevent polluting logs/blackbox/
    test_bb_dir = tmp_path / "logs" / "blackbox"
    monkeypatch.setattr(bot_mod, "BLACKBOX_DIR", test_bb_dir)

    # Setup simulated responses for safe_eval
    call_count = {"ticks": 0}
    fake_blackbox = [
        {
            "t": 1700000000000 + i * 50,
            "dt": 60,
            "js": 2,
            "x": 100,
            "y": 100,
            "m": 500,
            "mr": 20,
            "hdg": 0.0,
            "ang": 0.0,
            "tgt": 0.5,
            "ed": 200,
            "sd": 150,
            "pD": 0,
            "hD": 0,
            "ev": 0,
            "lock": False,
            "actualBoost": False,
            "cands": {0: 0},
            "en": [{"n": "test", "m": 100, "r": 15, "d": 200, "hx": 200, "hy": 200, "hd": 0.0, "pts": [200, 200]}],
        }
        for i in range(1, 10)
    ]

    def mock_safe_eval(sb, script):
        if "checkRaySafety" in script:
            call_count["ticks"] += 1
            if call_count["ticks"] < 7:
                return {
                    "is_dead": False,
                    "coins": "150",
                    "len": "500",
                    "kills": "3",
                    "angle": 0.5,
                    "mass": 500,
                    "phase": 2,
                    "avoid_radius": 220,
                    "food_weight": 1.3,
                    "cluster_weight": 2.8,
                    "enemy_dist": 200,
                    "nearest_enemy": None,
                    "dist_center": 300,
                    "safe_radius": 1750,
                    "cluster_mass": 0,
                    "cluster_dist": 0,
                    "is_path_safe": True,
                    "path_safe_blocked": False,
                    "path_safe_steering_blocked": False,
                    "core_fx_active": False,
                    "should_boost": False,
                    "raycast_panicked": False,
                    "raycast_danger": 0,
                    "raycast_delta_deg": 0,
                    "run_unverified": False,
                    "verify_err": "",
                    "hx": 100,
                    "hy": 100,
                    "arena_radius": 2000,
                    "skin_dist": 150,
                    "tick_dt_ms": 16,
                    "js_ms": 2,
                }
            else:
                return {
                    "is_dead": True,
                    "coins": "150",
                    "len": "500",
                    "kills": "3",
                    "angle": 0.5,
                    "mass": 500,
                    "hx": 100,
                    "hy": 100,
                    "arena_radius": 2000,
                    "skin_dist": 150,
                    "js_ms": 2,
                }
        if "window.__blackBox = [];" in script:
            return None
        if "window.__engineKeys" in script:
            return {"me": {"alive": True, "mass": 500}, "bot": None, "world": {"radius": 2000}}
        if "return window.__blackBox || [];" in script:
            return fake_blackbox
        if "window.__immunityStats" in script:
            return {"recovered": 1, "rollbacks": 0, "softErrors": 0, "finishCalls": 1, "finishOk": True, "finishErr": "", "staleToken": False}
        if "return hud && !hud.hidden;" in script or "#cs-hud" in script:
            return True
        if ".cs-char.cs-hero-near" in script:
            return True
        if "var btn = document.querySelector('#cs-start');" in script:
            return {"text": "Start", "disabled": False}
        if "getBoundingClientRect" in script:
            return {"x": 0, "y": 0, "w": 800, "h": 600}
        if "cs-dead" in script:
            return {
                "dead": {"coins": "150", "kills": "3", "time": "10", "rank": "1"},
                "nick": "newagno",
                "my_guild": {"name": "NEAR"},
            }
        return {}

    monkeypatch.setattr(bot_mod, "safe_eval", mock_safe_eval)
    monkeypatch.setattr(bot_mod, "DRY_RUN", True)
    monkeypatch.setattr(bot_mod, "send_telegram_message", lambda *args, **kwargs: True)

    fake_sb = MagicMock()
    fake_sb.get_current_url.return_value = "https://incrypted.com/cryptosnake/"
    fake_sb.driver.execute_cdp_cmd.return_value = {}
    fake_sb.is_element_visible.return_value = False

    monkeypatch.setattr(bot_mod, "ensure_authenticated", lambda sb: True)
    monkeypatch.setattr(bot_mod, "wait_for_bypass", lambda sb, **kwargs: True)

    class MockSBContext:
        def __enter__(self):
            return fake_sb
        def __exit__(self, *args):
            pass

    monkeypatch.setattr(bot_mod, "SB", lambda **kwargs: MockSBContext())

    monkeypatch.setenv("MAX_DURATION", "5")
    bot_mod._run_snake_bot_impl(max_runs=1, headless=True)

    captured = capsys.readouterr().out

    # Verify no loop errors
    assert "Помилка циклу" not in captured

    # Verify engine keys output on tick 5
    assert "[ENGINE-KEYS]" in captured
    assert "'me'" in captured

    # Verify black-box table and dump
    assert "[BLACK-BOX]" in captured
    assert "ТЕЛЕМЕТРІЯ ОСТАННІХ 40 ТІКІВ ПЕРЕД ЗАГИБЕЛЛЮ" in captured
    assert "Дамп збережено:" in captured
    assert "death_run1_" in captured
    assert any(test_bb_dir.glob("death_run1_*.json")), "Blackbox file should be saved in test_bb_dir"
    assert not list(Path("logs/blackbox").glob("death_run1_*.json")), "No mock files should pollute logs/blackbox/"

    # Verify latency stats output
    assert "[LATENCY] Loop p50:" in captured
    assert "[LATENCY] JS   p50:" in captured

    # Verify immunity summary
    assert "[IMMUNITY] Recovered: 1" in captured
    assert "Finish Calls: 1" in captured
    assert "staleToken=False" in captured
