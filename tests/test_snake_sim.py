"""Unit tests for CryptoSnake offline simulation engine and benchmark runner."""

import json
import os
import subprocess
import sys
from pathlib import Path
import pytest


REPO_ROOT = Path(__file__).resolve().parent.parent


def test_radar_source_extraction():
    """Verify that radar JS can be cleanly extracted from src/snake/bot.py."""
    js_test = """
    const { extractRadarSource } = require('./sim/radar_v3914.js');
    const source = extractRadarSource();
    if (!source || source.length < 1000) {
        throw new Error('Radar source too short');
    }
    if (!source.includes('checkRaySafety') || !source.includes('performance.now()')) {
        throw new Error('Radar source missing key signatures');
    }
    console.log('Radar length:', source.length);
    """
    res = subprocess.run(
        ["node", "-e", js_test],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True
    )
    assert "Radar length:" in res.stdout


def test_engine_determinism():
    """Verify that two worlds with identical seeds produce identical state."""
    js_test = """
    const { World, updateBots } = require('./sim/engine.js');
    const w1 = new World({ seed: 999 });
    const w2 = new World({ seed: 999 });
    w1.fillBots();
    w2.fillBots();
    const p1 = w1.addSnake({ name: 'P1', guild: 'near', bot: false });
    const p2 = w2.addSnake({ name: 'P2', guild: 'near', bot: false });
    for (let i = 0; i < 60; i++) {
        updateBots(w1, 1/60);
        updateBots(w2, 1/60);
        w1.step(1/60);
        w2.step(1/60);
    }
    const match = (
        w1.time === w2.time &&
        w1.snakes.size === w2.snakes.size &&
        p1.pts[0] === p2.pts[0] &&
        p1.pts[1] === p2.pts[1] &&
        p1.mass === p2.mass
    );
    if (!match) throw new Error('Engine determinism failed');
    console.log('OK');
    """
    res = subprocess.run(
        ["node", "-e", js_test],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True
    )
    assert "OK" in res.stdout


def test_benchmark_cli_execution():
    """Run `node sim/benchmark.js --runs 2 --max-time 120 --latency 80 --seed 1` and verify report & JSON."""
    cmd = [
        "node",
        "sim/benchmark.js",
        "--runs", "2",
        "--max-time", "120",
        "--latency", "80",
        "--seed", "1",
        "--json"
    ]
    res = subprocess.run(
        cmd,
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8"
    )
    assert res.returncode == 0, f"Benchmark failed:\nSTDERR: {res.stderr}\nSTDOUT: {res.stdout}"

    stdout = res.stdout
    assert "BENCHMARK SUMMARY REPORT" in stdout
    assert "Death Intensity" in stdout
    assert "MTTF" in stdout
    assert "DEATH CAUSE BREAKDOWN" in stdout

    # Parse JSON output from report
    marker = "--- JSON OUTPUT ---"
    assert marker in stdout, "Missing JSON marker in benchmark output"
    json_str = stdout.split(marker)[1].strip()
    data = json.loads(json_str)

    assert data["validRunsCount"] == 2
    assert data["totalExposureSec"] > 0
    assert "lambda" in data
    assert "mttfSec" in data
    assert "deathCategories" in data
    cats = data["deathCategories"]
    assert "wall" in cats
    assert "headToHead" in cats
    assert "headToBodySmall" in cats
    assert "headToBodyBig" in cats


def test_benchmark_sprint_scoring_metrics():
    """Run sprint preset with short max-time and verify scoring metrics in report and JSON."""
    cmd = [
        "node",
        "sim/benchmark.js",
        "--sprint",
        "--runs", "2",
        "--max-time", "60",
        "--seed", "1",
        "--workers", "1",
        "--json"
    ]
    res = subprocess.run(
        cmd,
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8"
    )
    assert res.returncode == 0, f"Sprint benchmark failed:\nSTDERR: {res.stderr}\nSTDOUT: {res.stdout}"

    stdout = res.stdout
    assert "SCORING / SPRINT METRICS:" in stdout

    marker = "--- JSON OUTPUT ---"
    assert marker in stdout, "Missing JSON marker in sprint benchmark output"
    data = json.loads(stdout.split(marker)[1].strip())

    assert data["options"]["sprint"] is True
    assert data["options"]["inputInterval"] == 50
    assert data["options"]["latency"] == 120

    scoring = data["scoring"]
    for key in [
        "avgCoins",
        "medianCoins",
        "p90Coins",
        "maxCoins",
        "avgCoinsPerSec",
        "survivalRate",
        "survivedCount",
        "avgKills",
        "avgMaxMass",
    ]:
        assert key in scoring, f"Missing scoring metric: {key}"


def test_benchmark_sprint_radar_controller():
    """Run sprint benchmark with dedicated sprint radar controller and verify JSON report."""
    cmd = [
        "node",
        "sim/benchmark.js",
        "--sprint",
        "--radar", "sprint",
        "--runs", "2",
        "--max-time", "60",
        "--seed", "1",
        "--workers", "1",
        "--json"
    ]
    res = subprocess.run(
        cmd,
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8"
    )
    assert res.returncode == 0, f"Sprint radar benchmark failed:\nSTDERR: {res.stderr}\nSTDOUT: {res.stdout}"

    stdout = res.stdout
    assert "Sprint Radar (Season 2)" in stdout
    marker = "--- JSON OUTPUT ---"
    assert marker in stdout, "Missing JSON marker in sprint radar benchmark output"
    data = json.loads(stdout.split(marker)[1].strip())

    assert data["options"]["radar"] == "sprint"
    assert data["validRunsCount"] == 2
    scoring = data["scoring"]
    assert scoring["avgCoins"] > 0
    for key in [
        "avgCoins",
        "medianCoins",
        "p90Coins",
        "maxCoins",
        "avgCoinsPerSec",
        "survivalRate",
        "survivedCount",
        "avgKills",
        "avgMaxMass",
    ]:
        assert key in scoring, f"Missing scoring metric: {key}"
