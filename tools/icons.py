"""Reproduce the two PNG app icons with the Python standard library."""

import math
import struct
import zlib
from pathlib import Path


def chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


def sample(x, y):
    distance = math.hypot(x, y)
    if distance > 0.62:
        return (26, 41, 32)
    arcs = min(abs(y - 0.33 * x), abs(x + 0.40 * y),
               abs(math.hypot(x - 0.70, y - 0.42) - 0.79),
               abs(math.hypot(x + 0.70, y + 0.42) - 0.79))
    if arcs < 0.024 or distance > 0.591:
        return (26, 41, 32)
    return (218, 237, 149)


def png(size, path):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            samples = [
                sample(2 * (x + ox) / size - 1, 2 * (y + oy) / size - 1)
                for ox, oy in ((.25, .25), (.25, .75), (.75, .25), (.75, .75))
            ]
            rows.extend(sum(s[channel] for s in samples) // 4 for channel in range(3))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


if __name__ == "__main__":
    for size in (192, 512):
        png(size, Path(__file__).resolve().parents[1] / "docs" / f"icon-{size}.png")
