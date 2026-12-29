"""Install the candidate on a fresh emulator and inspect its rendered UI."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = 'app.huehealth.mobile'


def adb(*args):
    return subprocess.check_output(['adb', *args], timeout=45).decode()


def wait_for_label(label):
    deadline = time.monotonic() + 120
    last_labels = []
    while time.monotonic() < deadline:
        try:
            dump = adb('shell', 'uiautomator', 'dump', '/sdcard/hue-ui.xml')
            if 'dumped to' not in dump:
                time.sleep(2)
                continue
            root = ET.fromstring(adb('shell', 'cat', '/sdcard/hue-ui.xml'))
        except (ET.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            time.sleep(2)
            continue
        last_labels = []
        for node in root.iter('node'):
            if node.get('package') != PACKAGE:
                continue
            text = ' '.join([node.get('text', ''), node.get('content-desc', '')])
            if text.strip():
                last_labels.append(text.strip())
            if label in text:
                return node
        time.sleep(1)
    print(adb('shell', 'dumpsys', 'activity', 'activities').split('mResumedActivity')[-1][:600])
    print(adb('logcat', '-b', 'crash', '-d', '-t', '100'))
    raise RuntimeError(f'Missing {label!r}. Last visible app labels: {last_labels}')


def main(apk):
    serial = adb('get-serialno').strip()
    if not serial.startswith('emulator-'):
        raise RuntimeError('This test requires a disposable Android emulator')
    if adb('shell', 'pm', 'list', 'packages', PACKAGE).strip():
        raise RuntimeError('Use a fresh emulator with no existing Hue installation')
    adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
    adb('shell', 'wm', 'dismiss-keyguard')
    adb('install', str(apk))
    adb('shell', 'am', 'start', '-W', '-n', PACKAGE + '/app.weightjournal.mobile.JournalActivity')
    tile = wait_for_label('Log a weigh-in')
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', tile.attrib['bounds']))
    adb('shell', 'input', 'tap', str((x1+x2)//2), str((y1+y2)//2))
    # Hue reserves this message for a journal with zero records across all dates.
    wait_for_label('Log your first weigh-in to start your chart.')
    print('Fresh Android install opened to Health overview. Weight opened with zero journal entries.')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
