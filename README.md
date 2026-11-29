# PatternBlue

Local MediaTek (`Transsion` Tecno / Infinix / Itel and standard MTK) `logo.bin` / `logo.img` visual studio and CLI repack tool (`logo_tool.py`) for unpacking, inspecting, previewing, and replacing bootloader splash frames.

All decoding, pixel conversion (`BGRA32` / `RGB565`), and `zlib` repacking run locally in your browser via Web Workers or on the command line via Python (`Pillow` + `numpy`). No firmware file leaves your machine.

> [!WARNING]
> **DWYOR (Do With Your Own Risk).** Flashing a corrupted or oversized `logo` partition (`logo_a` / `logo_b`) or exceeding your bootloader `lk` buffer can cause blank splash screens or boot issues. Always keep a verified backup of your stock `logo` partition ready before flashing.
>
> An unlocked bootloader or a patched `lk` image (such as a [Fenrir](https://github.com/RapliVx/fenrir.git)-patched `lk`) is required when flashing modified `logo` images on AVB-enforced MediaTek devices.

## Why Container & Buffer Integrity Matters

MediaTek `lk` (`load_logo()`) does not decode PNG or JPEG files directly at boot. Instead, the `logo` partition stores a packed sequence of individually `zlib`-compressed raw framebuffer streams (`BGRA32` little-endian or `RGB565`), optionally preceded by a `512`-byte (`0x200`) MTK `mkimage` header (`0x58881688`).

Editing raw bytes naively breaks the entry offset table, desynchronizes `dsize` at header offset `0x0004`, or overflows `lk`'s `16 MiB` (`0x1000000`) payload limit. **PatternBlue** preserves static MTK header bytes (`0x0028..0x01ff`), validates non-overlapping offset boundaries (`start >= 8 + count * 4`), recomputes `dsize` and `total_sz`, and keeps byte-identical kernel boot mirror entries synchronized automatically.

## Tooling Overview

| Component | PatternBlue Web Studio (`web`) | Python CLI (`logo_tool.py`) |
| :--- | :--- | :--- |
| **Runtime** | React 19 + TypeScript + Vite + Material Design 3 | Python 3 + `Pillow` + `numpy` |
| **Parallelism** | Dedicated `Web Worker` pool (`logoWorker.ts`) | Direct synchronous `zlib` + `numpy` vectorized swap |
| **Pixel Formats** | Auto-detected `BGRA32` (4 bpp) and `RGB565` (2 bpp) via 16-bit LUT | Auto-detected `BGRA32` (4 bpp) and `RGB565` (2 bpp) |
| **Image Placement** | Interactive `contain`, `cover`, `stretch` fit + hex background color | `--fit contain\|cover\|stretch` + `--bg RRGGBB` |
| **Preview** | Full-screen phone bezel Carousel (`After`, `Before`, `Compare`) | PNG extraction per entry via `extract` |

---

## Container Binary Layout & Pipeline

Both the Web Studio and `logo_tool.py` parse MTK containers using strict bounds validation (`start >= 8 + count * 4` and `end <= payload.length`) and auto-detect screen dimensions (`COMMON_MTK_RESOLUTIONS` presets from `480x800` up to `1440x3200`, or ratio-based inference):

```mermaid
flowchart LR
    IN["logo.bin / logo.img"] --> HDR["Check MTK Magic 0x58881688 (512 B)"]
    HDR --> TBL["Parse count, total_sz, and offset table"]
    TBL --> DEC["Inflate zlib streams in parallel"]
    DEC --> DET["Detect Resolution & BGRA32 / RGB565"]
    DET --> EDIT["Replace targets + sync Boot Logo Mirrors"]
    EDIT --> PACK["Recompute offsets, dsize (0x0004), and total_sz"]
    PACK --> OUT["Repacked logo_custom.bin"]
```

### Container Structure

| Container Offset | Field | Size | Purpose |
| :--- | :--- | :--- | :--- |
| `0x0000` | `magic` | `4` bytes (`LE`) | Optional MTK `mkimage` magic `0x58881688` (raw containers omit the 512-byte header) |
| `0x0004` | `dsize` | `4` bytes (`LE`) | Total payload byte length excluding the 512-byte MTK header |
| `0x0008` | `part_name` | `32` bytes (`ASCII`) | Partition name string (`logo`); trailing bytes `0x0028..0x01ff` are preserved verbatim |
| `0x0200 + 0x00` | `count` | `4` bytes (`LE`) | Number of compressed asset entries in the container |
| `0x0200 + 0x04` | `total_sz` | `4` bytes (`LE`) | Total payload size covered by the table and compressed streams |
| `0x0200 + 0x08` | `offsets[0..N-1]` | `4 * N` bytes (`LE`) | Relative start offset of each `zlib` stream from the start of payload |
| `table_end..` | `zlib` payloads | Variable | Raw `BGRA32` or `RGB565` framebuffers compressed individually with `zlib` |

> [!NOTE]
> Two hardware and encoding constraints apply when repacking:
> - Standard `lk` `load_logo()` allocates a `16 MiB` (`0x1000000`) buffer by default. Override the limit only if your bootloader partition and `lk` build allocate a larger region (`Screen Profile & Payload Limit` in Web UI or `--max-bytes` in CLI).
> - Replacement photos with EXIF rotation tags are automatically normalized before scaling (`createImageBitmap` in Web Studio and `ImageOps.exif_transpose` in `logo_tool.py`).

---

## Usage

### Step 1: Pull your stock `logo` image

Pull the active `logo` partition from a rooted device or your firmware package, and save an untouched backup copy:

```bash
adb shell "getprop ro.boot.slot_suffix"
adb pull /dev/block/by-name/logo_b logo_stock.bin
```

For A-only MediaTek devices, pull `/dev/block/by-name/logo` instead.

### Step 2A: Edit with PatternBlue Web Studio (GitHub Pages)

Open the hosted **PatternBlue** site ([raplivx.github.io/PatternBlue](https://raplivx.github.io/PatternBlue/)) directly in your browser (no installation required; all container parsing, scaling, and `zlib` repacking run 100% locally via Web Workers):

1. Open [https://raplivx.github.io/PatternBlue/](https://raplivx.github.io/PatternBlue/) and load `logo_stock.bin` or `logo.img`.
2. Verify the auto-detected **Screen Profile** (`width`, `height`, and `BGRA32` / `RGB565`), or adjust manually if needed.
3. Click entries in the gallery (or use filter and preset chips like `Boot & Key`, `Boot Logo (...)`, or `Fastboot (60)` / `Final Frame`) to choose target screens such as `Boot Logo (lk / Primary)`, `Boot Logo Mirror (Kernel)`, `Charging Screen`, or `Fastboot / Final Screen`.
4. Upload any PNG/JPEG/WEBP image, pick `contain`, `cover`, or `stretch` fit mode, and inspect `After`, `Before`, and `Compare` in the phone bezel Carousel.
5. Click download/build to export your repacked `.bin`.

### Step 2B: Edit with the Python CLI

Install the Python dependencies:

```bash
pip install pillow numpy
```

Inspect container entries, resolution, pixel format, offsets, and compressed sizes:

```bash
python3 logo_tool.py list logo_stock.bin
```

Extract all fullscreen frames as PNG files for reference or editing:

```bash
python3 logo_tool.py extract logo_stock.bin -o extracted_logos
```

Patch the auto-detected primary boot logo and its kernel mirrors (`--index` defaults to `boot_targets()` when omitted):

```bash
python3 logo_tool.py patch logo_stock.bin custom_boot.png -o logo_custom.bin
```

Common override flags for `patch` (`--fit`, `--bg`, `--index`, `--max-bytes`, `--width`, `--height`, `--format`):

```bash
python3 logo_tool.py patch logo_stock.bin custom.png \
  --index 0 38 \
  --fit cover \
  --bg 000000 \
  --width 1080 --height 2436 --format bgra32 \
  -o logo_custom.bin
```

Pass `--max-bytes 0` if your partition supports payloads larger than the default `16 MiB` limit.

### Step 3: Flash and verify on device

1. Keep `logo_stock.bin` backed up in a safe location before flashing.
2. Flash `logo_custom.bin` to the active slot (or both slots on A/B devices) using Fastboot, rooted `dd`, or BROM:

```bash
fastboot flash logo_a logo_custom.bin
fastboot flash logo_b logo_custom.bin
fastboot reboot
```

3. Verify a cold boot (`Boot Logo` -> kernel handoff), Fastboot screen, and offline charging icon frames render without clipping or color inversion.

---

## Local Development & GitHub Pages Build

The Web Studio uses Vite with `base: './'` in `web/vite.config.ts`, so static output builds cleanly for any GitHub Pages subpath (`https://<user>.github.io/<repo>/`):

```bash
cd web
bun install
bun run dev     # local development server
bun run build   # type-check + static bundle in web/dist
```

---

## Repository Files

- `logo_tool.py`: Python CLI (`list`, `extract`, `patch`) and MTK `logo.bin` container parser/repacker.
- `web/src/lib/mtkLogo.ts`: Client-side container parser, `BGRA32`/`RGB565` LUT codec, duplicate detector, and `.bin`/`.zip` exporter.
- `web/src/workers/logoWorker.ts`: Background Web Worker for parallel `zlib` inflation, thumbnail rasterization, and encoding.
- `web/src/lib/logoWorkerClient.ts`: Adaptive Web Worker pool scheduler and crash recovery manager.
- `web/src/App.tsx`: PatternBlue workspace state, Material 3 UI shell, mobile pill navigation bar, and build pipeline.
- `web/src/components/EntryGallery.tsx`: Selectable entry grid with duplicate thumbnail deduplication.
- `web/src/components/LogoCustomizer.tsx`: Image uploader, fit controls, hex background picker, and full-screen phone bezel Carousel (`After` / `Before` / `Compare`).
- `LICENSE`: GNU Affero General Public License v3.0 (`AGPL-3.0`).

## License

PatternBlue is licensed under the GNU Affero General Public License v3.0. See [`LICENSE`](LICENSE) for the full text.
