"""Fit the two owned game windows on the same row of the primary work area."""
import ctypes
from ctypes import wintypes
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools"))
from sbs_win import biggest, u32

area = wintypes.RECT()
if not u32.SystemParametersInfoW(0x30, 0, ctypes.byref(area), 0):
    raise ctypes.WinError()
windows = [biggest(int(pid)) for pid in sys.argv[1:]]
if len(windows) != 2 or not all(windows):
    raise RuntimeError("Both game windows must be visible")
width = min(1056, (area.right - area.left - 8) // 2)
height = min(area.bottom - area.top, round((width - 16) * .75) + 40)
left = (area.left + area.right - 2 * width - 8) // 2
top = (area.top + area.bottom - height) // 2
for index, window in enumerate(windows):
    if u32.IsZoomed(window) or u32.IsIconic(window):
        u32.ShowWindow(window, 9)
    if not u32.SetWindowPos(window, 0, left + index * (width + 8), top, width, height, 0x10):
        raise ctypes.WinError()
rects = [wintypes.RECT(), wintypes.RECT()]
for window, rect in zip(windows, rects):
    u32.GetWindowRect(window, ctypes.byref(rect))
    print(rect.left, rect.top, rect.right, rect.bottom)
if rects[0].right > rects[1].left or rects[0].top != rects[1].top:
    raise RuntimeError("The two game windows could not be tiled")
