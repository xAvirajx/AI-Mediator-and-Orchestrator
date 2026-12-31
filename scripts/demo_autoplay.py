# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "pyautogui>=0.9.54",
#   "playwright>=1.48.0",
#   "pyperclip>=1.9.0",
# ]
# ///
"""
Standalone live-browser demo autoplay script for AI Mediator & Orchestrator.

Drives real Google Chrome while moving the real Windows OS mouse cursor with
pyautogui so Rust Studio auto-zoom tracks every click and hover smoothly.

Usage:
  uv run scripts/demo_autoplay.py
  uv run scripts/demo_autoplay.py --url https://ai-mediator-and-orchestrator.onrender.com
  uv run scripts/demo_autoplay.py --cdp-url http://127.0.0.1:9222
  uv run scripts/demo_autoplay.py --start-delay 10
  uv run scripts/demo_autoplay.py --dry-run

Safety:
  pyautogui.FAILSAFE = True — slam the mouse to the top-left corner (0, 0)
  at any time to abort immediately.
"""

from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes
import os
import random
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Optional

import pyautogui
import pyperclip
from playwright.sync_api import Locator, Page, sync_playwright

# Mandatory safety failsafe: moving mouse to top-left corner aborts immediately.
pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.08

DEFAULT_URL = "http://localhost:5173"
DEFAULT_CDP_PORT = 9222
DEFAULT_START_DELAY = 10

# Keep the real OS cursor out of Windows auto-hide taskbar trigger zone & failsafe corner.
BOTTOM_SAFE_MARGIN_PX = 100
TOP_SAFE_MARGIN_PX = 8
SIDE_SAFE_MARGIN_PX = 8

DEMO_HANDOFF_OUTPUT = (
    "Confirmed 2026 free-tier checklist: AWS Amplify 12-mo free tier with $0.01 "
    "budget alert; Vercel Hobby non-commercial + Supabase Free 500 MB Postgres "
    "and 7-day idle pause verified."
)

CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]


def enable_windows_dpi_awareness() -> None:
    """Ensure pyautogui coordinates match physical Windows pixels."""
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # Per-monitor DPI aware
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def get_windows_work_area() -> tuple[int, int, int, int]:
    """Return (left, top, right, bottom) of the primary monitor work area in physical px."""
    if sys.platform == "win32":
        rect = ctypes.wintypes.RECT()
        ok = ctypes.windll.user32.SystemParametersInfoW(
            0x0030,  # SPI_GETWORKAREA
            0,
            ctypes.byref(rect),
            0,
        )
        if ok:
            return (rect.left, rect.top, rect.right, rect.bottom)
    w, h = pyautogui.size()
    return (0, 0, w, h)


def get_safe_screen_bounds() -> tuple[int, int, int, int]:
    """Return safe (left, top, right, bottom) physical px bounds excluding taskbar trigger zone."""
    phys_w, phys_h = pyautogui.size()
    work_left, work_top, work_right, work_bottom = get_windows_work_area()
    left = max(work_left, 0) + SIDE_SAFE_MARGIN_PX
    top = max(work_top, 0) + TOP_SAFE_MARGIN_PX
    right = min(work_right, phys_w) - SIDE_SAFE_MARGIN_PX
    # Auto-hide taskbars leave work_bottom == phys_h, so enforce BOTTOM_SAFE_MARGIN_PX unconditionally.
    bottom = min(work_bottom, phys_h) - BOTTOM_SAFE_MARGIN_PX
    return (left, top, max(left + 1, right), max(top + 1, bottom))


def find_chrome_hwnd(pid: Optional[int] = None) -> Optional[int]:
    """Find the visible top-level Chrome window HWND on Windows."""
    if sys.platform != "win32":
        return None
    user32 = ctypes.windll.user32
    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.wintypes.HWND, ctypes.wintypes.LPARAM)

    pid_matches: list[int] = []
    title_matches: list[int] = []

    def _callback(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value
        if "chrome" not in title.lower() and "ai mediator" not in title.lower():
            return True

        win_pid = ctypes.wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(win_pid))
        if pid is not None and win_pid.value == pid:
            pid_matches.append(hwnd)
        elif "ai mediator" in title.lower() and "chrome" in title.lower():
            title_matches.insert(0, hwnd)
        elif "google chrome" in title.lower():
            title_matches.append(hwnd)
        return True

    user32.EnumWindows(WNDENUMPROC(_callback), 0)
    if pid_matches:
        return pid_matches[0]
    if title_matches:
        return title_matches[0]
    return None


def get_hwnd_frame_bounds(hwnd: int) -> Optional[tuple[int, int, int, int]]:
    """Return exact visible physical pixel bounds (left, top, right, bottom) of a Windows HWND."""
    if sys.platform != "win32":
        return None
    rect = ctypes.wintypes.RECT()
    DWMWA_EXTENDED_FRAME_BOUNDS = 9
    try:
        hr = ctypes.windll.dwmapi.DwmGetWindowAttribute(
            ctypes.wintypes.HWND(hwnd),
            ctypes.wintypes.DWORD(DWMWA_EXTENDED_FRAME_BOUNDS),
            ctypes.byref(rect),
            ctypes.sizeof(rect),
        )
        if hr == 0 and rect.right > rect.left and rect.bottom > rect.top:
            return (rect.left, rect.top, rect.right, rect.bottom)
    except Exception:
        pass
    try:
        if ctypes.windll.user32.GetWindowRect(ctypes.wintypes.HWND(hwnd), ctypes.byref(rect)):
            if rect.right > rect.left and rect.bottom > rect.top:
                return (rect.left, rect.top, rect.right, rect.bottom)
    except Exception:
        pass
    return None


def focus_chrome_window(page: Page, pid: Optional[int] = None) -> None:
    """Explicitly bring the Chrome window back to the OS foreground."""
    try:
        page.bring_to_front()
    except Exception as exc:
        print(f"  [warn] page.bring_to_front() failed: {exc}")

    if sys.platform != "win32":
        return

    hwnd = find_chrome_hwnd(pid)
    if not hwnd:
        print("  [warn] Could not locate Chrome HWND for Windows foreground refocus.")
        return

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    SW_RESTORE = 9
    SW_SHOW = 5
    try:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)

        if user32.GetForegroundWindow() == hwnd:
            return

        fg_hwnd = user32.GetForegroundWindow()
        cur_tid = kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
        attached = False
        try:
            if fg_tid and fg_tid != cur_tid:
                attached = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
        finally:
            if attached:
                user32.AttachThreadInput(cur_tid, fg_tid, False)
        time.sleep(0.25)
    except Exception as exc:
        print(f"  [warn] Windows foreground refocus failed: {exc}")


_ACTIVE_CHROME_PID: Optional[int] = None


def find_chrome_executable() -> Optional[str]:
    for candidate in CHROME_CANDIDATES:
        if os.path.isfile(candidate):
            return candidate
    local_app_data = Path.home() / "AppData" / "Local" / "Google" / "Chrome" / "Application" / "chrome.exe"
    if local_app_data.is_file():
        return str(local_app_data)
    return shutil.which("chrome") or shutil.which("google-chrome")


def pick_free_port(preferred: int = DEFAULT_CDP_PORT) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_for_cdp(cdp_url: str, timeout_s: float = 15.0) -> None:
    deadline = time.time() + timeout_s
    version_url = f"{cdp_url.rstrip('/')}/json/version"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(version_url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for Chrome DevTools endpoint at {version_url}")


def launch_chrome(url: str, port: int) -> tuple[subprocess.Popen[bytes], str]:
    chrome_exe = find_chrome_executable()
    if not chrome_exe:
        raise RuntimeError(
            "Google Chrome executable not found. Install Chrome or pass --cdp-url to connect to an existing browser."
        )
    profile_dir = tempfile.mkdtemp(prefix="ai_mediator_demo_chrome_")
    args = [
        chrome_exe,
        f"--remote-debugging-port={port}",
        f"--user-data-dir={profile_dir}",
        "--start-maximized",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        url,
    ]
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile_dir


def smooth_duration() -> float:
    return random.uniform(0.6, 0.9)


def get_viewport_screen_transform(page: Page) -> dict[str, float]:
    """Compute exact viewport-to-physical-screen transform accounting for DPI, zoom, and browser chrome."""
    metrics = page.evaluate(
        """() => ({
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            outerWidth: window.outerWidth,
            outerHeight: window.outerHeight,
            screenX: window.screenX,
            screenY: window.screenY,
            screenWidth: window.screen.width,
            screenHeight: window.screen.height,
            devicePixelRatio: window.devicePixelRatio || 1,
        })"""
    )
    work_left, work_top, work_right, work_bottom = get_windows_work_area()
    work_w = work_right - work_left
    work_h = work_bottom - work_top
    phys_w, _phys_h = pyautogui.size()
    os_dpi = phys_w / max(metrics["screenWidth"], 1)

    hwnd = find_chrome_hwnd(_ACTIVE_CHROME_PID)
    frame_bounds = get_hwnd_frame_bounds(hwnd) if hwnd else None

    if frame_bounds is not None:
        frame_l, frame_t, frame_r, frame_b = frame_bounds
        frame_w = max(frame_r - frame_l, 1)
        scale = frame_w / max(metrics["innerWidth"], 1)
        viewport_left = float(frame_l)
        viewport_top = float(frame_b) - (metrics["innerHeight"] * scale)
    else:
        est_outer_w = metrics["outerWidth"] * os_dpi
        est_outer_h = metrics["outerHeight"] * os_dpi
        is_maximized = abs(est_outer_w - work_w) <= 40 and abs(est_outer_h - work_h) <= 40
        chrome_h_css = max(0.0, metrics["outerHeight"] - metrics["innerHeight"])

        if is_maximized:
            scale = work_w / max(metrics["innerWidth"], 1)
            viewport_left = float(work_left)
            viewport_top = float(work_bottom) - (metrics["innerHeight"] * scale)
        else:
            est_inner_w_phys = est_outer_w - 16 * os_dpi
            scale = est_inner_w_phys / max(metrics["innerWidth"], 1)
            viewport_left = metrics["screenX"] * os_dpi + (est_outer_w - metrics["innerWidth"] * scale) / 2.0
            # Anchor from outer bottom (less invisible shadow border) so browser chrome height is exact.
            viewport_top = (metrics["screenY"] + metrics["outerHeight"]) * os_dpi - 8 * os_dpi - (metrics["innerHeight"] * scale)
            if viewport_top < metrics["screenY"] * os_dpi:
                viewport_top = (metrics["screenY"] + chrome_h_css) * os_dpi

    return {
        "viewport_left": viewport_left,
        "viewport_top": viewport_top,
        "scale": scale,
        "inner_width": float(metrics["innerWidth"]),
        "inner_height": float(metrics["innerHeight"]),
        "device_pixel_ratio": float(metrics["devicePixelRatio"]),
        "os_dpi": float(os_dpi),
    }


def css_to_screen(page: Page, css_x: float, css_y: float) -> tuple[int, int]:
    """Translate viewport CSS pixel coordinates to exact Windows OS physical screen coordinates."""
    tf = get_viewport_screen_transform(page)
    sx = int(round(tf["viewport_left"] + css_x * tf["scale"]))
    sy = int(round(tf["viewport_top"] + css_y * tf["scale"]))
    return (sx, sy)


def wait_for_element_scroll_settle(locator: Locator, *, min_wait_s: float = 0.25, timeout_s: float = 0.85) -> None:
    """Wait briefly until smooth scrolling settles (bounding rect stops changing)."""
    time.sleep(min_wait_s)
    deadline = time.time() + max(0.0, timeout_s - min_wait_s)
    prev = locator.bounding_box()
    while time.time() < deadline:
        time.sleep(0.1)
        curr = locator.bounding_box()
        if prev and curr and abs(curr["y"] - prev["y"]) < 1.0 and abs(curr["x"] - prev["x"]) < 1.0:
            return
        prev = curr


def scroll_locator_to_center(locator: Locator) -> None:
    """Smoothly scroll an element to the vertical/horizontal center of its scrollable container(s)."""
    try:
        locator.evaluate(
            """(el) => {
                el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
            }"""
        )
        wait_for_element_scroll_settle(locator)
    except Exception:
        try:
            locator.scroll_into_view_if_needed(timeout=5000)
            time.sleep(0.25)
        except Exception:
            pass


def scroll_element_ancestor_by(locator: Locator, delta_y_css: float) -> bool:
    """Scroll the element's nearest vertically scrollable ancestor (or window) by delta_y_css."""
    try:
        scrolled = locator.evaluate(
            """(el, deltaY) => {
                let node = el.parentElement;
                while (node && node !== document.documentElement && node !== document.body) {
                    const style = window.getComputedStyle(node);
                    const oy = style.overflowY;
                    if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 1) {
                        const before = node.scrollTop;
                        node.scrollBy({ top: deltaY, behavior: 'smooth' });
                        return Math.abs(node.scrollHeight - node.clientHeight - before) > 1 || deltaY < 0;
                    }
                    node = node.parentElement;
                }
                window.scrollBy({ top: deltaY, behavior: 'smooth' });
                return true;
            }""",
            delta_y_css,
        )
        wait_for_element_scroll_settle(locator, min_wait_s=0.3, timeout_s=0.8)
        return bool(scrolled)
    except Exception:
        return False


def clamp_to_safe_bounds(sx: int, sy: int, *, label: str = "") -> tuple[int, int]:
    """Enforce strict safe screen bounds so the cursor never triggers auto-hide taskbar or failsafe."""
    safe_left, safe_top, safe_right, safe_bottom = get_safe_screen_bounds()
    clamped_x = max(safe_left, min(sx, safe_right))
    clamped_y = max(safe_top, min(sy, safe_bottom))
    if (clamped_x, clamped_y) != (sx, sy):
        tag = f" ({label})" if label else ""
        print(
            f"  [safe-clamp]{tag} ({sx}, {sy}) -> ({clamped_x}, {clamped_y}) "
            f"[safe_bottom={safe_bottom}]"
        )
    return (clamped_x, clamped_y)


def get_element_screen_center(
    page: Page,
    locator: Locator,
    *,
    scroll: bool = True,
    offset_x: float = 0.0,
    offset_y: float = 0.0,
    label: str = "",
) -> tuple[int, int]:
    locator.wait_for(state="visible", timeout=15000)
    if scroll:
        scroll_locator_to_center(locator)

    safe_left, safe_top, safe_right, safe_bottom = get_safe_screen_bounds()
    sx = sy = 0
    for attempt in range(3):
        tf = get_viewport_screen_transform(page)
        box = locator.bounding_box()
        if not box:
            raise RuntimeError("Could not determine bounding box for target element.")

        # For tall elements that exceed the safe viewport height, aim at their visible intersection center.
        safe_bottom_css = (safe_bottom - tf["viewport_top"]) / max(tf["scale"], 0.01)
        safe_top_css = max(0.0, (safe_top - tf["viewport_top"]) / max(tf["scale"], 0.01))
        visible_top = max(box["y"], safe_top_css)
        visible_bottom = min(box["y"] + box["height"], min(tf["inner_height"], safe_bottom_css))

        cx = box["x"] + box["width"] / 2.0 + offset_x
        if visible_bottom > visible_top and box["height"] > (safe_bottom_css - safe_top_css) * 0.85:
            cy = (visible_top + visible_bottom) / 2.0 + offset_y
        else:
            cy = box["y"] + box["height"] / 2.0 + offset_y

        sx, sy = css_to_screen(page, cx, cy)
        if not scroll or sy <= safe_bottom or attempt == 2:
            break

        # Target still sits inside the bottom 100px taskbar trigger zone: scroll container down into middle safe zone.
        desired_screen_y = (safe_top + safe_bottom) / 2.0
        deficit_css = (sy - desired_screen_y) / max(tf["scale"], 0.01)
        if not scroll_element_ancestor_by(locator, deficit_css):
            break

    return clamp_to_safe_bounds(sx, sy, label=label)


def move_to_locator(
    page: Page,
    locator: Locator,
    *,
    duration: Optional[float] = None,
    scroll: bool = True,
    offset_x: float = 0.0,
    offset_y: float = 0.0,
    label: str = "",
) -> tuple[int, int]:
    sx, sy = get_element_screen_center(
        page, locator, scroll=scroll, offset_x=offset_x, offset_y=offset_y, label=label
    )
    pyautogui.moveTo(
        sx,
        sy,
        duration=duration if duration is not None else smooth_duration(),
        tween=pyautogui.easeInOutQuad,
    )
    return (sx, sy)


def scroll_pane_safely(
    page: Page,
    pane_locator: Locator,
    clicks: int,
    *,
    label: str = "pane scroll",
) -> None:
    """Move cursor to the vertical/horizontal center of a pane (never near bottom) and scroll."""
    move_to_locator(page, pane_locator, scroll=False, duration=0.5, label=label)
    time.sleep(0.15)
    pyautogui.scroll(clicks)
    time.sleep(0.35)


def click_locator(
    page: Page,
    locator: Locator,
    *,
    label: str = "",
    duration: Optional[float] = None,
    scroll: bool = True,
) -> None:
    if label:
        print(f"  -> Click: {label}")
    move_to_locator(page, locator, duration=duration, scroll=scroll, label=label)
    time.sleep(0.12)
    pyautogui.click()


def hover_locator(
    page: Page,
    locator: Locator,
    *,
    hold_s: float = 3.0,
    label: str = "",
    duration: Optional[float] = None,
) -> None:
    if label:
        print(f"  -> Hover ({hold_s:.1f}s): {label}")
    move_to_locator(page, locator, duration=duration, label=label)
    time.sleep(hold_s)


def apply_browser_zoom_110(page: Page) -> None:
    """Nudge Chrome zoom to ~110% (one Ctrl+= step) using real keyboard shortcut."""
    try:
        # Focus the page first by resetting zoom to 100%, then stepping up once to 110%.
        focus_chrome_window(page, _ACTIVE_CHROME_PID)
        time.sleep(0.25)
        pyautogui.hotkey("ctrl", "0")
        time.sleep(0.25)
        pyautogui.hotkey("ctrl", "=")
        time.sleep(0.35)
    except Exception as exc:
        print(f"  [warn] Could not apply 110% zoom automatically: {exc}")


def dismiss_welcome_or_tutorial(page: Page) -> None:
    """Dismiss the first-visit Welcome modal or Tutorial overlay before recording starts."""
    try:
        welcome = page.get_by_role("dialog", name="Welcome to AI Mediator")
        if welcome.is_visible(timeout=2000):
            print("  -> Dismissing Welcome modal (Skip for Now)...")
            welcome.get_by_role("button", name="Skip for Now").click()
            welcome.wait_for(state="hidden", timeout=5000)
    except Exception:
        pass

    try:
        tutorial = page.get_by_role("dialog", name="Interactive tutorial")
        if tutorial.is_visible(timeout=1000):
            print("  -> Dismissing Tutorial overlay (Skip)...")
            tutorial.get_by_role("button", name="Skip").click()
            tutorial.wait_for(state="hidden", timeout=5000)
    except Exception:
        pass


def countdown(seconds: int = DEFAULT_START_DELAY) -> None:
    if seconds <= 0:
        return
    print()
    print("=" * 72)
    print("  Chrome window is open and ready.")
    print("  Go to Rust Studio -> Refresh windows -> select this Chrome window")
    print("  -> Start recording.")
    print("  Failsafe: Slam mouse to TOP-LEFT corner (0, 0) to abort!")
    print("=" * 72)
    print("  Autoplay starts in ", end="", flush=True)
    for remaining in range(seconds, 0, -1):
        suffix = "s... " if remaining == seconds else "... "
        print(f"{remaining}{suffix}", end="", flush=True)
        time.sleep(1.0)
    print("GO!\n", flush=True)


def wait_for_handoff_option_b(page: Page, drawer: Locator) -> None:
    """Ensure Option B (Guided Manual Steps) is active so prompt & textarea are visible."""
    drawer.wait_for(state="visible", timeout=20000)
    textarea = page.locator("#handoff-paste-textarea")
    if textarea.is_visible(timeout=500):
        return
    option_b = drawer.get_by_role("tab", name="Option B: Guided Manual Steps")
    if option_b.is_visible(timeout=1500):
        click_locator(page, option_b, label="Option B: Guided Manual Steps")
        textarea.wait_for(state="visible", timeout=5000)


def open_judge_demo(page: Page) -> Locator:
    demo_btn = page.locator("header").get_by_role("button", name="Judge Demo")
    click_locator(page, demo_btn, label="Judge Demo")
    popover = page.get_by_role("dialog", name="Judge demo replay presets")
    popover.wait_for(state="visible", timeout=5000)
    return popover


def run_dry_check(page: Page) -> int:
    """Verify key DOM selectors match the live app without moving the OS mouse."""
    print("\n[Dry-Run Selector Check]")
    dismiss_welcome_or_tutorial(page)

    checks = [
        ("TopBar: Judge Demo button", page.locator("header").get_by_role("button", name="Judge Demo")),
        ("TopBar: API Keys button", page.locator("header").get_by_role("button", name="API Keys")),
        ("TopBar: Offline Demo switch", page.get_by_role("switch", name="Offline Demo")),
        ("TopBar: Single Answer tab", page.get_by_role("tab", name="Single Answer")),
        ("TopBar: Multi-Step Plan tab", page.get_by_role("tab", name="Multi-Step Plan")),
        ("Mode 1: Prompt textarea", page.locator("#mode1-prompt-input")),
    ]
    failures = 0
    for label, loc in checks:
        try:
            loc.wait_for(state="visible", timeout=5000)
            box = loc.bounding_box()
            print(f"  [OK] {label} -> box={box}")
        except Exception as exc:
            print(f"  [FAIL] {label} -> {exc}")
            failures += 1

    # Temporarily open Judge Demo popover to verify Preset 1, 2, 3 buttons
    try:
        page.locator("header").get_by_role("button", name="Judge Demo").click()
        popover = page.get_by_role("dialog", name="Judge demo replay presets")
        popover.wait_for(state="visible", timeout=5000)
        for p_label in [
            "Run Demo — Preset 1: Monty Self-Fix",
            "Run Demo — Preset 2: Cross-Family Rollback",
            "Run Demo — Preset 3: $0/mo MVP Stack DAG",
        ]:
            btn = popover.get_by_role("button", name=p_label)
            btn.wait_for(state="visible", timeout=3000)
            print(f"  [OK] Popover: {p_label}")
        page.keyboard.press("Escape")
    except Exception as exc:
        print(f"  [FAIL] Judge Demo popover presets -> {exc}")
        failures += 1

    print(f"\nDry-run complete: {failures} failure(s).")
    return failures


def click_preset_button(page: Page, popover: Locator, label: str) -> None:
    """Click a Judge Demo preset button and verify the popover closes."""
    btn = popover.get_by_role("button", name=label, exact=True)
    btn.wait_for(state="visible", timeout=5000)
    click_locator(page, btn, label=label, scroll=False)
    try:
        popover.wait_for(state="hidden", timeout=5000)
    except Exception as exc:
        raise RuntimeError(
            f"Diagnostic: Clicked '{label}' but the Judge Demo popover did not close. "
            "Check foreground focus, DPI scaling, or overlapping UI."
        ) from exc


def run_choreography(page: Page) -> None:
    # ------------------------------------------------------------------
    # Step 1: Wait 3 seconds on the clean home screen
    # ------------------------------------------------------------------
    print("[Step 1/7] Holding 3s on clean home screen...")
    time.sleep(3.0)

    # ------------------------------------------------------------------
    # Step 2: Smoothly move to "Judge Demo" in top bar and click it
    # ------------------------------------------------------------------
    print("[Step 2/7] Opening Judge Demo popover...")
    popover = open_judge_demo(page)
    time.sleep(0.9)

    # ------------------------------------------------------------------
    # Step 3: Click Preset 1 (Mode 1 Python Self-Fix), wait, show Diff
    # ------------------------------------------------------------------
    print("[Step 3/7] Running Preset 1 (Monty Self-Fix)...")
    click_preset_button(page, popover, "Run Demo — Preset 1: Monty Self-Fix")

    telemetry = page.get_by_test_id("telemetry-strip")
    telemetry.wait_for(state="visible", timeout=30000)
    print("  -> Preset 1 finished. Pausing 2s...")
    time.sleep(2.0)

    diff_section = page.get_by_role("region", name="See What Was Fixed")
    diff_section.wait_for(state="visible", timeout=10000)
    diff_toggle = diff_section.get_by_role("button", name="See What Was Fixed")

    is_expanded = diff_toggle.get_attribute("aria-expanded") == "true"
    if is_expanded:
        print("  -> Diff already expanded; centering 'See What Was Fixed' header...")
        move_to_locator(page, diff_toggle, duration=0.8, label="See What Was Fixed header")
        time.sleep(0.4)
    else:
        click_locator(page, diff_toggle, label="See What Was Fixed (expand)")
        time.sleep(0.35)

    # Center and hover over the diff code block (not the full tall section) to stay well above taskbar zone.
    diff_code_block = diff_section.locator(".overflow-x-auto").first
    if diff_code_block.is_visible(timeout=2000):
        move_to_locator(page, diff_code_block, duration=0.7, label="Diff code block")
    else:
        move_to_locator(page, diff_toggle, duration=0.7, label="See What Was Fixed header")

    print("  -> Holding 6s so viewers can read the diff...")
    time.sleep(6.0)

    # ------------------------------------------------------------------
    # Step 4: Open Judge Demo -> Preset 2 (Strict JSON / Rollback)
    # ------------------------------------------------------------------
    print("[Step 4/7] Running Preset 2 (Cross-Family Rollback)...")
    popover = open_judge_demo(page)
    time.sleep(0.7)
    click_preset_button(page, popover, "Run Demo — Preset 2: Cross-Family Rollback")

    prompt_input = page.locator("#mode1-prompt-input")
    try:
        page.wait_for_function(
            """() => {
                const input = document.querySelector('#mode1-prompt-input');
                return Boolean(input && /strict json incident triage summary/i.test(input.value || ''));
            }""",
            timeout=6000,
        )
    except Exception as exc:
        current_prompt = ""
        current_telemetry = ""
        try:
            current_prompt = prompt_input.input_value(timeout=1000)
        except Exception:
            pass
        try:
            current_telemetry = telemetry.inner_text(timeout=1000)
        except Exception:
            pass
        raise RuntimeError(
            "Preset 2 did NOT start after clicking 'Run Demo — Preset 2: Cross-Family Rollback'. "
            f"Popover still visible={popover.is_visible()}, "
            f"prompt={current_prompt!r}, telemetry={current_telemetry!r}"
        ) from exc

    # Explicitly verify Preset 2 completed (distinct from Preset 1: ROLLBACK + glm + caught: 1)
    try:
        page.wait_for_function(
            r"""() => {
                const el = document.querySelector('[data-testid="telemetry-strip"]');
                if (!el) return false;
                const text = el.textContent || '';
                return /ROLLBACK/i.test(text) && /glm/i.test(text) && /caught:\s*1(?!\d)/i.test(text);
            }""",
            timeout=30000,
        )
    except Exception as exc:
        current_telemetry = ""
        try:
            current_telemetry = telemetry.inner_text(timeout=1000)
        except Exception:
            pass
        raise RuntimeError(
            "Preset 2 started but did NOT transition to its expected completed telemetry state "
            f"(expected ROLLBACK, glm, caught: 1). Current telemetry={current_telemetry!r}"
        ) from exc
    print("  -> Verified Preset 2 rendered (ROLLBACK · glm · caught: 1).")
    time.sleep(1.0)

    print("  -> Hovering smoothly over verification / rollback badges (4s)...")
    rollback_badge = page.locator("main").get_by_text("ROLLBACK", exact=True).first
    if rollback_badge.is_visible(timeout=2000):
        move_to_locator(page, rollback_badge, duration=0.8, label="ROLLBACK badge")
        time.sleep(2.0)
        move_to_locator(page, telemetry, duration=0.7, offset_x=-80, label="Telemetry strip")
        time.sleep(2.0)
    else:
        hover_locator(page, telemetry, hold_s=4.0, label="Verification telemetry strip")

    # ------------------------------------------------------------------
    # Step 5: Open Judge Demo -> Preset 3 (Multi-Step Plan / DAG)
    # ------------------------------------------------------------------
    print("[Step 5/7] Running Preset 3 ($0/mo MVP Stack DAG)...")
    popover = open_judge_demo(page)
    time.sleep(0.7)
    click_preset_button(page, popover, "Run Demo — Preset 3: $0/mo MVP Stack DAG")

    flow_nodes = page.locator(".react-flow__node")
    flow_nodes.first.wait_for(state="visible", timeout=25000)
    print("  -> DAG rendered. Pausing 4s on the visual flowchart...")
    time.sleep(4.0)

    # Execute plan until paused at "Your Turn: External Tool Step"
    run_plan_btn = page.get_by_role("button", name="Run Plan")
    click_locator(page, run_plan_btn, label="Run Plan")

    drawer = page.get_by_role("region", name="Your Turn: External Tool Step")
    wait_for_handoff_option_b(page, drawer)

    # Hover over the copy-ready prompt for 3 seconds
    copy_prompt_block = drawer.locator("pre").first
    if copy_prompt_block.is_visible(timeout=3000):
        hover_locator(page, copy_prompt_block, hold_s=3.0, label="Copy-ready prompt")
    else:
        hover_locator(page, drawer, hold_s=3.0, label="Your Turn handoff drawer")

    # Press F5 to refresh browser and prove SQLite reload recovery
    print("  -> Pressing F5 to refresh browser (reload recovery demo)...")
    pyautogui.press("f5")
    page.wait_for_load_state("domcontentloaded", timeout=20000)
    drawer.wait_for(state="visible", timeout=25000)
    wait_for_handoff_option_b(page, drawer)
    print("  -> Reload recovered paused drawer! Waiting 4s...")
    time.sleep(4.0)

    # Paste & submit demo handoff output for all paused handoff steps until COMPLETED
    strip = page.get_by_test_id("mode2-telemetry-strip")
    for step in range(1, 4):
        if not drawer.is_visible(timeout=1500):
            break
        wait_for_handoff_option_b(page, drawer)
        textarea = page.locator("#handoff-paste-textarea")
        print(f"  -> Submitting demo handoff output (pause #{step})...")
        click_locator(page, textarea, label="Handoff paste textarea")
        time.sleep(0.2)
        pyperclip.copy(DEMO_HANDOFF_OUTPUT)
        pyautogui.hotkey("ctrl", "v")
        time.sleep(0.4)

        submit_btn = drawer.get_by_role("button", name="Check & Continue")
        click_locator(page, submit_btn, label="Check & Continue")
        time.sleep(1.5)

        accept_btn = page.get_by_role("button", name="Accept As-Is & Continue")
        if accept_btn.is_visible(timeout=1500):
            click_locator(page, accept_btn, label="Accept As-Is & Continue")
            time.sleep(1.2)

    print("  -> Waiting for workflow to reach COMPLETED...")
    page.wait_for_function(
        """() => {
            const el = document.querySelector('[data-testid="mode2-telemetry-strip"]');
            return el && /status:\\s*COMPLETED/i.test(el.textContent || '');
        }""",
        timeout=30000,
    )
    time.sleep(2.5)

    # ------------------------------------------------------------------
    # Step 6: Open "API Keys" (BYOK) modal, pause 4s, close, pause 3s
    # ------------------------------------------------------------------
    print("[Step 6/7] Opening API Keys (BYOK) modal...")
    api_keys_btn = page.locator("header").get_by_role("button", name="API Keys")
    click_locator(page, api_keys_btn, label="API Keys")

    byok_dialog = page.get_by_role("dialog", name="Private API Keys")
    byok_dialog.wait_for(state="visible", timeout=5000)
    print("  -> Holding 4s on API Keys providers...")
    time.sleep(4.0)

    close_btn = byok_dialog.get_by_role("button", name="Close API Keys")
    click_locator(page, close_btn, label="Close API Keys")
    byok_dialog.wait_for(state="hidden", timeout=5000)

    print("  -> Holding 3s on clean finished workspace...")
    time.sleep(3.0)

    # ------------------------------------------------------------------
    # Step 7: Done!
    # ------------------------------------------------------------------
    print("\n" + "=" * 64)
    print("DEMO COMPLETE — press Ctrl+Shift+F9 in Rust Studio to stop!")
    print("=" * 64)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Auto-play the AI Mediator demo in real Chrome with smooth OS cursor movement."
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_URL,
        help=f"App URL to open (default: {DEFAULT_URL})",
    )
    parser.add_argument(
        "--cdp-url",
        default=None,
        help="Optional existing Chrome CDP URL (e.g. http://127.0.0.1:9222). If omitted, launches Chrome maximized.",
    )
    parser.add_argument(
        "--no-zoom",
        action="store_true",
        help="Skip sending Ctrl+0 / Ctrl+= to set Chrome to 110%% zoom.",
    )
    parser.add_argument(
        "--start-delay",
        type=int,
        default=DEFAULT_START_DELAY,
        help=f"Seconds to wait after Chrome loads before any mouse/keyboard automation (default: {DEFAULT_START_DELAY}; 0 with --dry-run).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Verify key selectors against the live page without moving the OS mouse.",
    )
    return parser.parse_args()


def main() -> int:
    global _ACTIVE_CHROME_PID
    enable_windows_dpi_awareness()
    args = parse_args()

    chrome_proc: Optional[subprocess.Popen[bytes]] = None
    profile_dir: Optional[str] = None

    try:
        if args.cdp_url:
            cdp_url = args.cdp_url.rstrip("/")
            print(f"Connecting to existing Chrome at {cdp_url}...")
        else:
            port = pick_free_port(DEFAULT_CDP_PORT)
            cdp_url = f"http://127.0.0.1:{port}"
            print(f"Launching Google Chrome maximized at {args.url} ...")
            chrome_proc, profile_dir = launch_chrome(args.url, port)
            _ACTIVE_CHROME_PID = chrome_proc.pid
            wait_for_cdp(cdp_url, timeout_s=20.0)

        with sync_playwright() as p:
            browser = p.chromium.connect_over_cdp(cdp_url)
            context = browser.contexts[0] if browser.contexts else browser.new_context()
            page = context.pages[0] if context.pages else context.new_page()

            if args.cdp_url and args.url not in page.url:
                page.goto(args.url, wait_until="load", timeout=30000)
            else:
                page.wait_for_load_state("load", timeout=30000)

            # Give React/Vite a moment to hydrate and render cleanly
            page.locator("header").wait_for(state="visible", timeout=20000)
            time.sleep(0.8)

            if args.dry_run:
                return run_dry_check(page)

            # Dismiss Welcome/Tutorial modal via Playwright DOM click (zero pyautogui movement)
            dismiss_welcome_or_tutorial(page)

            start_delay = max(0, args.start_delay)
            countdown(start_delay)

            # Explicitly refocus Chrome after the startup buffer before any OS input
            focus_chrome_window(page, _ACTIVE_CHROME_PID)

            if not args.no_zoom:
                print("Setting Chrome zoom to 110% (Ctrl+0 then Ctrl+=)...")
                apply_browser_zoom_110(page)

            run_choreography(page)
            return 0
    except pyautogui.FailSafeException:
        print("\n[ABORTED] pyautogui FAILSAFE triggered (mouse moved to top-left corner).")
        return 130
    except KeyboardInterrupt:
        print("\n[ABORTED] Interrupted by user (Ctrl+C).")
        return 130
    finally:
        if chrome_proc is not None:
            print("Leaving Chrome open for you to review (close it manually when done).")
        if profile_dir and chrome_proc is None:
            shutil.rmtree(profile_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
