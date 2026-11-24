"""Read-only export from this visitor's VM. No host paths, links or mutations."""
import os
import stat
import sys

path = sys.argv[1]
limit = int(sys.argv[2])
if not path.startswith(('/source/', '/work/')) or any(c in path for c in ('\\', ':', '\0')):
    raise ValueError('Only /source and your /work files can be presented')
parts = path.split('/')[1:]
if any(p in ('', '.', '..') for p in parts):
    raise ValueError('Invalid file path')
fd = os.open('/' + parts[0], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
try:
    for part in parts[1:-1]:
        nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
        os.close(fd)
        fd = nxt
    source = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(source, 'rb') as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or (parts[0] == 'work' and before.st_nlink != 1) or before.st_size > limit:
            raise ValueError('Only bounded regular files without hard links can be presented')
        remaining = before.st_size
        while remaining:
            data = stream.read(min(65536, remaining))
            if not data:
                raise ValueError('File changed during export')
            sys.stdout.buffer.write(data)
            remaining -= len(data)
        after = os.fstat(stream.fileno())
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns) or (parts[0] == 'work' and after.st_nlink != 1):
            raise ValueError('File changed during export')
        sys.stdout.buffer.flush()
finally:
    os.close(fd)
