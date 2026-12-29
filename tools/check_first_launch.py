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
    deadline = time.monotonic() + 70
    while time.monotonic() < deadline:
        adb('shell', 'uiautomator', 'dump', '/sdcard/hue-ui.xml')
        try:
            root = ET.fromstring(adb('shell', 'cat', '/sdcard/hue-ui.xml'))
        except ET.ParseError:
            continue
        for node in root.iter('node'):
            if node.get('package') != PACKAGE:
                continue
            text = ' '.join([node.get('text', ''), node.get('content-desc', '')])
            if label in text:
                return node
        time.sleep(1)
    raise RuntimeError(f'Expected accessible label was missing: {label}')


def main(apk):
    serial = adb('get-serialno').strip()
    if not serial.startswith('emulator-'):
        raise RuntimeError('This test requires a disposable Android emulator')
    if adb('shell', 'pm', 'list', 'packages', PACKAGE).strip():
        raise RuntimeError('Use a fresh emulator with no existing Hue installation')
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
