"""Rebuild the Open Agar MiniApp package with local assets."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
entries = [root / name for name in ('index.html', 'config.js', 'LICENCE')]
for folder, suffix in [('js', '.js'), ('host', '.js'), ('css', '.css'), ('audio', '.mp3'), ('img', '.png')]:
    entries.extend((root / folder).rglob('*' + suffix))

target = root / 'audio.zip'
temp = target.with_suffix('.zip.tmp')
with ZipFile(temp, 'w') as output:
    for path in sorted(entries):
        data = path.read_bytes()
        if path.suffix not in ['.mp3', '.png']:
            data = data.replace(b'\r\n', b'\n')
        output.writestr(ZipInfo(path.relative_to(root).as_posix()), data, compress_type=ZIP_DEFLATED)
with ZipFile(temp) as check:
    if check.testzip():
        raise ValueError('Archive validation failed')
temp.replace(target)
