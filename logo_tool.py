#!/usr/bin/env python3
"""Universal MediaTek (Transsion Tecno / Infinix / Itel) logo.bin / logo.img CLI tool."""

from __future__ import annotations

import argparse
import math
import re
import struct
import sys
import zlib
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

MTK_HEADER_MAGIC = 0x58881688
MTK_HEADER_SIZE = 0x200
MAX_LOGO_PAYLOAD_BYTES = 0x1000000  # Standard 16 MiB lk load_logo() buffer

COMMON_MTK_RESOLUTIONS: tuple[tuple[int, int], ...] = (
    (480, 800), (480, 854), (480, 960),
    (540, 960), (540, 1140), (540, 1200),
    (600, 1024),
    (720, 1280), (720, 1440), (720, 1480), (720, 1520), (720, 1560),
    (720, 1600), (720, 1612), (720, 1640), (720, 1650),
    (800, 1280), (800, 1340), (900, 1600),
    (1080, 1920), (1080, 2160), (1080, 2220), (1080, 2246), (1080, 2280),
    (1080, 2340), (1080, 2400), (1080, 2408), (1080, 2412), (1080, 2436),
    (1080, 2448), (1080, 2460), (1080, 2480), (1080, 2520), (1080, 2640),
    (1200, 1920), (1200, 2000), (1920, 1200), (2000, 1200),
    (1220, 2712), (1224, 2700), (1260, 2800), (1264, 2780),
    (1440, 2560), (1440, 3120), (1440, 3200),
)

CANDIDATE_WIDTHS: tuple[int, ...] = (
    1080, 720, 1224, 1264, 1220, 1260, 1440, 1200, 900, 800, 600, 540, 480, 2000, 1920, 1600, 1280,
)


def bytes_per_pixel(pixel_format: str) -> int:
    return 2 if pixel_format == "rgb565" else 4


@dataclass(frozen=True)
class ScreenSpec:
    width: int
    height: int
    pixel_format: str = "bgra32"
    source: str = "preset"

    @property
    def raw_bytes(self) -> int:
        return self.width * self.height * bytes_per_pixel(self.pixel_format)


@dataclass(frozen=True)
class LogoEntry:
    index: int
    offset: int
    zsize: int
    raw_size: int
    is_fullscreen: bool
    matches_primary_boot: bool
    label: str


def detect_screen_spec(raw_sizes: list[int]) -> ScreenSpec:
    """Detect (width, height, pixel_format) from decompressed entry byte counts."""
    first_raw = raw_sizes[0] if raw_sizes else 0
    max_raw = max(raw_sizes, default=0)
    target_raw = first_raw if first_raw >= 480 * 800 * 2 else max_raw

    if target_raw > 0:
        for fmt in ("bgra32", "rgb565"):
            bpp = bytes_per_pixel(fmt)
            if target_raw % bpp != 0:
                continue
            pixels = target_raw // bpp
            for w, h in COMMON_MTK_RESOLUTIONS:
                if w * h == pixels:
                    return ScreenSpec(w, h, fmt, "preset")

        for fmt in ("bgra32", "rgb565"):
            bpp = bytes_per_pixel(fmt)
            if target_raw % bpp != 0:
                continue
            pixels = target_raw // bpp
            for w in CANDIDATE_WIDTHS:
                if pixels % w != 0:
                    continue
                h = pixels // w
                ratio = max(w, h) / min(w, h)
                if 320 <= h <= 4096 and 1.15 <= ratio <= 2.65:
                    return ScreenSpec(w, h, fmt, "inferred")

    return ScreenSpec(1080, 2436, "bgra32", "default")


@dataclass
class LogoImage:
    mtk_header: bytearray | None
    entries: list[bytes]
    offsets: tuple[int, ...]
    raw_sizes: list[int]
    screen: ScreenSpec
    part_name: str = "logo"

    @classmethod
    def from_file(cls, path: Path, screen_override: ScreenSpec | None = None) -> LogoImage:
        """Load and validate an MTK logo.bin / logo.img or raw bmp_to_raw container."""
        data = path.read_bytes()
        if len(data) < 16:
            raise ValueError(f"File too small to be an MTK logo image: {path}")

        magic = struct.unpack_from("<I", data, 0)[0]
        if magic == MTK_HEADER_MAGIC:
            if len(data) < MTK_HEADER_SIZE + 8:
                raise ValueError(f"File too small after MTK header: {path}")
            dsize = struct.unpack_from("<I", data, 4)[0]
            part_name = data[8:40].split(b"\x00", 1)[0].decode("ascii", errors="replace")
            if part_name and not part_name.lower().startswith("logo"):
                raise ValueError(f"Unexpected MTK partition name '{part_name}' (magic=0x{magic:08x})")
            if MTK_HEADER_SIZE + dsize > len(data):
                raise ValueError(f"Truncated logo payload: expected {dsize} bytes after header")
            mtk_header: bytearray | None = bytearray(data[:MTK_HEADER_SIZE])
            payload = data[MTK_HEADER_SIZE : MTK_HEADER_SIZE + dsize]
        else:
            raw_count, raw_total_sz = struct.unpack_from("<II", data, 0)
            first_off = struct.unpack_from("<I", data, 8)[0] if len(data) >= 12 else 0
            if 0 < raw_count <= 512 and first_off == 8 + raw_count * 4 and raw_total_sz <= len(data):
                mtk_header = None
                part_name = "raw"
                payload = data[:raw_total_sz]
            else:
                raise ValueError(f"Invalid MTK logo header (magic=0x{magic:08x})")

        count, total_sz = struct.unpack_from("<II", payload, 0)
        table_end = 8 + count * 4
        if count == 0 or table_end > len(payload):
            raise ValueError(f"Corrupt logo table header (count={count})")

        offsets = struct.unpack_from(f"<{count}I", payload, 8)
        blobs: list[bytes] = []
        raw_sizes: list[int] = []
        for idx in range(count):
            start = offsets[idx]
            end = offsets[idx + 1] if idx + 1 < count else total_sz
            if start < table_end or end <= start or end > len(payload):
                raise ValueError(f"Invalid entry bounds at index {idx}: {start}..{end}")
            chunk = payload[start:end]
            try:
                raw_sizes.append(len(zlib.decompress(chunk)))
            except zlib.error as exc:
                raise ValueError(f"Failed to decompress zlib stream on entry #{idx}: {exc}") from exc
            blobs.append(chunk)

        detected = screen_override or detect_screen_spec(raw_sizes)
        return cls(
            mtk_header=mtk_header,
            entries=blobs,
            offsets=offsets,
            raw_sizes=raw_sizes,
            screen=detected,
            part_name=part_name or "logo",
        )

    def boot_targets(self) -> list[int]:
        """Return index 0 (if fullscreen) plus any byte-identical mirror indices."""
        fs_bytes = self.screen.raw_bytes
        if not self.entries or self.raw_sizes[0] != fs_bytes:
            return [i for i, sz in enumerate(self.raw_sizes) if sz == fs_bytes][:1]
        primary = self.entries[0]
        return [
            i for i, (blob, sz) in enumerate(zip(self.entries, self.raw_sizes))
            if sz == fs_bytes and (i == 0 or blob == primary)
        ]

    def metadata(self) -> list[LogoEntry]:
        """Return structured metadata for every entry in the container."""
        count = len(self.entries)
        pos = 8 + count * 4
        fs_bytes = self.screen.raw_bytes
        primary_blob = self.entries[0] if self.entries and self.raw_sizes[0] == fs_bytes else None

        last_fs = None
        for idx, sz in enumerate(self.raw_sizes):
            if sz == fs_bytes:
                last_fs = idx

        mirrors = set(self.boot_targets())
        trailing_key = last_fs if (last_fs is not None and last_fs > 3 and last_fs not in mirrors) else None

        result: list[LogoEntry] = []
        for idx, (blob, raw_sz) in enumerate(zip(self.entries, self.raw_sizes)):
            entry_offset = self.offsets[idx] if idx < len(self.offsets) else pos
            is_fs = raw_sz == fs_bytes
            matches_boot = bool(is_fs and primary_blob is not None and (idx == 0 or blob == primary_blob))
            if idx == 0 and is_fs:
                label = "Boot Logo (lk / Primary)"
            elif matches_boot:
                label = "Boot Logo Mirror (Kernel)"
            elif idx == 1 and is_fs:
                label = "Empty Battery"
            elif idx == 2 and is_fs:
                label = "Charging Screen"
            elif idx == 3 and is_fs:
                label = "Charger Warning"
            elif trailing_key == idx:
                label = "Fastboot / Final Screen" if count >= 60 else "Final Fullscreen Frame"
            elif is_fs:
                label = f"Fullscreen Frame #{idx:02d}"
            else:
                label = "Small Overlay"

            result.append(
                LogoEntry(
                    index=idx,
                    offset=entry_offset,
                    zsize=len(blob),
                    raw_size=raw_sz,
                    is_fullscreen=is_fs,
                    matches_primary_boot=matches_boot,
                    label=label,
                )
            )
            pos += len(blob)
        return result

    def extract_to_png(self, index: int, out_path: Path) -> None:
        """Decompress entry at index and write as PNG matching self.screen."""
        raw = zlib.decompress(self.entries[index])
        expected = self.screen.raw_bytes
        if len(raw) != expected:
            raise ValueError(
                f"Entry {index} ({len(raw)} bytes) does not match {self.screen.width}x{self.screen.height} {self.screen.pixel_format}"
            )
        w, h = self.screen.width, self.screen.height
        if self.screen.pixel_format == "rgb565":
            arr16 = np.frombuffer(raw, dtype="<u2").reshape(h, w)
            r5 = ((arr16 >> 11) & 0x1F).astype(np.uint8)
            g6 = ((arr16 >> 5) & 0x3F).astype(np.uint8)
            b5 = (arr16 & 0x1F).astype(np.uint8)
            r = (r5 << 3) | (r5 >> 2)
            g = (g6 << 2) | (g6 >> 4)
            b = (b5 << 3) | (b5 >> 2)
            a = np.full_like(r, 255)
            rgba = np.stack([r, g, b, a], axis=-1)
        else:
            arr = np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 4)
            rgba = arr[:, :, [2, 1, 0, 3]]
        out_path.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgba, "RGBA").save(out_path)

    def replace_with_image(self, indices: list[int], image_path: Path, fit: str, bg_hex: str) -> None:
        """Encode image_path once matching self.screen and write compressed blob to indices."""
        expected = self.screen.raw_bytes
        for idx in indices:
            if not (0 <= idx < len(self.entries)):
                raise ValueError(f"Index {idx} out of range (0..{len(self.entries) - 1})")
            if self.raw_sizes[idx] != expected:
                raise ValueError(
                    f"Entry {idx} ({self.raw_sizes[idx]} bytes) does not match {self.screen.width}x{self.screen.height} {self.screen.pixel_format}"
                )

        compressed = encode_image_to_target_zlib(image_path, self.screen, fit=fit, bg_hex=bg_hex)
        for idx in indices:
            self.entries[idx] = compressed
            self.raw_sizes[idx] = expected

    def default_budget_bytes(self) -> int:
        total_sz = 8 + len(self.entries) * 4 + sum(len(b) for b in self.entries)
        if total_sz <= MAX_LOGO_PAYLOAD_BYTES:
            return MAX_LOGO_PAYLOAD_BYTES
        return math.ceil(total_sz / 0x800000) * 0x800000

    def to_bytes(self, max_payload_bytes: int | None = None) -> bytes:
        """Serialize optional MTK header + rebuilt offset table + zlib entries."""
        count = len(self.entries)
        table_size = 8 + count * 4
        offsets: list[int] = []
        cursor = table_size
        for blob in self.entries:
            offsets.append(cursor)
            cursor += len(blob)

        total_sz = cursor
        limit = self.default_budget_bytes() if max_payload_bytes is None else max_payload_bytes
        if limit > 0 and total_sz > limit:
            raise ValueError(
                f"Repacked logo payload ({total_sz} bytes) exceeds active limit ({limit} bytes)"
            )

        payload_hdr = struct.pack(f"<II{count}I", count, total_sz, *offsets)
        payload = payload_hdr + b"".join(self.entries)
        if self.mtk_header is None:
            return payload

        hdr = bytearray(self.mtk_header)
        struct.pack_into("<I", hdr, 4, total_sz)
        return bytes(hdr) + payload


def parse_hex_color(bg_hex: str) -> tuple[int, int, int, int]:
    cleaned = bg_hex.strip().removeprefix("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", cleaned):
        raise ValueError(f"Expected 6-digit hex color (e.g. 000000), got '{bg_hex}'")
    r = int(cleaned[0:2], 16)
    g = int(cleaned[2:4], 16)
    b = int(cleaned[4:6], 16)
    return (r, g, b, 255)


def encode_image_to_target_zlib(
    image_path: Path,
    screen: ScreenSpec,
    fit: str = "contain",
    bg_hex: str = "000000",
) -> bytes:
    """Convert any PIL-supported image to zlib-compressed target framebuffer bytes."""
    bg = parse_hex_color(bg_hex)
    size = (screen.width, screen.height)
    with Image.open(image_path) as src:
        img = ImageOps.exif_transpose(src).convert("RGBA")
        canvas = Image.new("RGBA", size, bg)
        if fit == "contain":
            fg = ImageOps.contain(img, size, method=Image.Resampling.LANCZOS)
        elif fit == "cover":
            fg = ImageOps.fit(img, size, method=Image.Resampling.LANCZOS)
        elif fit == "stretch":
            fg = img.resize(size, resample=Image.Resampling.LANCZOS)
        else:
            raise ValueError(f"Unsupported fit mode: {fit}")

        x = (screen.width - fg.width) // 2
        y = (screen.height - fg.height) // 2
        canvas.alpha_composite(fg, (x, y))

    rgba = np.asarray(canvas, dtype=np.uint8)
    if screen.pixel_format == "rgb565":
        r5 = (rgba[:, :, 0] >> 3).astype("<u2")
        g6 = (rgba[:, :, 1] >> 2).astype("<u2")
        b5 = (rgba[:, :, 2] >> 3).astype("<u2")
        packed = ((r5 << 11) | (g6 << 5) | b5).astype("<u2")
        return zlib.compress(packed.tobytes(), level=9)

    bgra = rgba[:, :, [2, 1, 0, 3]]
    return zlib.compress(bgra.tobytes(), level=9)


def print_entries(logo_path: Path, logo: LogoImage, fullscreen_only: bool = False) -> None:
    entries = logo.metadata()
    total_sz = 8 + len(logo.entries) * 4 + sum(len(b) for b in logo.entries)
    res_label = f"{logo.screen.width}x{logo.screen.height} {logo.screen.pixel_format}"
    print(
        f"\nFile: {logo_path} | entries={len(entries)} | screen={res_label} ({logo.screen.source}) | "
        f"payload={total_sz} B | boot_targets={logo.boot_targets()}"
    )
    print(f"{'IDX':>3}  {'OFFSET':>10}  {'ZLIB_B':>8}  {'RAW_B':>10}  {'RES':>11}  LABEL")
    for e in entries:
        if fullscreen_only and not e.is_fullscreen:
            continue
        res = f"{logo.screen.width}x{logo.screen.height}" if e.is_fullscreen else "overlay"
        mirror_note = " (matches #00)" if e.matches_primary_boot and e.index != 0 else ""
        print(f"{e.index:3d}  0x{e.offset:08x}  {e.zsize:8d}  {e.raw_size:10d}  {res:>11}  {e.label}{mirror_note}")


def resolve_screen_override(args: argparse.Namespace) -> ScreenSpec | None:
    if args.width is None and args.height is None and args.format is None:
        return None
    if args.width is None or args.height is None:
        raise ValueError("Provide both --width and --height when overriding screen resolution")
    if not (1 <= args.width <= 8192 and 1 <= args.height <= 8192):
        raise ValueError(f"Screen dimensions must be between 1 and 8192, got {args.width}x{args.height}")
    return ScreenSpec(args.width, args.height, args.format or "bgra32", "custom")


# --- CLI Commands ---


def cmd_list(args: argparse.Namespace) -> int:
    logo = LogoImage.from_file(args.logo, screen_override=resolve_screen_override(args))
    print_entries(args.logo, logo)
    return 0


def cmd_extract(args: argparse.Namespace) -> int:
    logo = LogoImage.from_file(args.logo, screen_override=resolve_screen_override(args))
    indices = args.index if args.index else [e.index for e in logo.metadata() if e.is_fullscreen]
    out_dir: Path = args.output
    out_dir.mkdir(parents=True, exist_ok=True)
    exported = 0
    for idx in indices:
        if not (0 <= idx < len(logo.entries)):
            print(f"Error: Index {idx} out of range (0..{len(logo.entries) - 1})", file=sys.stderr)
            return 1
        logo.extract_to_png(idx, out_dir / f"idx_{idx:02d}.png")
        exported += 1
    print(f"Extracted {exported} PNG file(s) ({logo.screen.width}x{logo.screen.height}) to {out_dir}")
    return 0


def cmd_patch(args: argparse.Namespace) -> int:
    if not args.image.is_file():
        print(f"Error: Image not found: {args.image}", file=sys.stderr)
        return 1

    logo = LogoImage.from_file(args.logo, screen_override=resolve_screen_override(args))
    indices = args.index if args.index else logo.boot_targets()
    if not indices:
        raise ValueError("No matching fullscreen boot entries found to patch")
    logo.replace_with_image(indices, args.image, fit=args.fit, bg_hex=args.bg)

    out_bytes = logo.to_bytes(max_payload_bytes=args.max_bytes)
    out_path = args.output or args.logo.with_name(f"{args.logo.stem}_custom{args.logo.suffix or '.bin'}")
    out_path.write_bytes(out_bytes)
    new_dsize = len(out_bytes) - (MTK_HEADER_SIZE if logo.mtk_header is not None else 0)
    print(f"Patched indices {indices} with {args.image} ({logo.screen.width}x{logo.screen.height} {logo.screen.pixel_format}, fit={args.fit}, bg=#{args.bg})")
    print(f"Saved: {out_path} ({len(out_bytes)} bytes, payload={new_dsize} bytes)")
    return 0


def add_screen_flags(p: argparse.ArgumentParser) -> None:
    p.add_argument("--width", type=int, help="Override detected screen width")
    p.add_argument("--height", type=int, help="Override detected screen height")
    p.add_argument("--format", choices=["bgra32", "rgb565"], help="Override pixel format (default: auto)")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Universal MediaTek (Transsion Tecno / Infinix / Itel) logo.bin / logo.img CLI tool.",
    )
    sub = parser.add_subparsers(dest="command")

    p_list = sub.add_parser("list", help="List entries inside logo.bin / logo.img")
    p_list.add_argument("logo", type=Path, help="Path to logo.bin or logo.img")
    add_screen_flags(p_list)

    p_ext = sub.add_parser("extract", help="Extract entries as PNG files")
    p_ext.add_argument("logo", type=Path, help="Path to logo.bin or logo.img")
    p_ext.add_argument("-o", "--output", type=Path, default=Path("extracted_logos"), help="Output directory")
    p_ext.add_argument("--index", type=int, nargs="+", help="Entry index(es) to extract (default: all fullscreen)")
    add_screen_flags(p_ext)

    p_patch = sub.add_parser("patch", help="Replace boot/fastboot logo entries with a custom image")
    p_patch.add_argument("logo", type=Path, help="Path to input logo.bin or logo.img")
    p_patch.add_argument("image", type=Path, help="Path to replacement image (PNG/JPG/WEBP/BMP)")
    p_patch.add_argument("-o", "--output", type=Path, help="Output logo file path")
    p_patch.add_argument("--index", type=int, nargs="+", help="Entry index(es) to replace (default: auto-detected boot targets)")
    p_patch.add_argument("--fit", choices=["contain", "cover", "stretch"], default="contain", help="Resize mode")
    p_patch.add_argument("--bg", default="000000", help="Hex background color for contain mode (default: 000000)")
    p_patch.add_argument("--max-bytes", type=int, help="Override max payload size limit (0 disables check)")
    add_screen_flags(p_patch)

    return parser


def main() -> int:
    parser = build_parser()
    if len(sys.argv) == 1:
        parser.print_help()
        return 0
    args = parser.parse_args()

    try:
        if args.command == "list":
            return cmd_list(args)
        if args.command == "extract":
            return cmd_extract(args)
        if args.command == "patch":
            return cmd_patch(args)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
