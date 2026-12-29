"""Check the actual APK before it leaves the release build."""
import sys
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'app/src/main/assets'
EXPECTED = {'LICENSE', 'garmin.js', 'index.html', 'journal.css', 'journal.js'}


def verify(apk):
    with ZipFile(apk) as archive:
        files = [entry.filename for entry in archive.infolist() if not entry.is_dir()]
        if len(files) != len(set(files)) or archive.testzip():
            raise ValueError('APK contains duplicate entries or damaged files')
        if any(name.lower().endswith('.csv') for name in files):
            raise ValueError('CSV found in APK')
        assets = {name[len('assets/'):] for name in files if name.startswith('assets/')}
        if assets != EXPECTED:
            raise ValueError('APK assets differ from the public asset list')
        for name in EXPECTED:
            data = archive.read('assets/' + name)
            if b'garmin-preload' in data.lower():
                raise ValueError('Packaged Garmin preload found')
            if data != (ASSETS / name).read_bytes():
                raise ValueError(f'Packaged {name} differs from reviewed source')
        if archive.read('assets/LICENSE') != (ROOT / 'LICENSE').read_bytes():
            raise ValueError('Packaged license differs from repository license')
        if not {'AndroidManifest.xml', 'classes.dex'} <= set(files):
            raise ValueError('Missing Android manifest or compiled app')
    print('APK passed the public asset, preload, CSV, and license checks.')


if __name__ == '__main__':
    verify(Path(sys.argv[1]))
