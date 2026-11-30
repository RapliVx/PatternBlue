import { strToU8, zipSync } from 'fflate'

export type AbSlotMode = 'both' | 'active'

export interface FlashableMeta {
  sourceFileName: string
  screenLabel: string
  hasMtkHeader: boolean
  slotMode?: AbSlotMode
}

const FIND_AND_FLASH_POSIX = `detect_active_slot() {
  ACTIVE_SUFFIX=""
  if command -v getprop >/dev/null 2>&1; then
    s=$(getprop ro.boot.slot_suffix 2>/dev/null | tr -d '\\r\\n ')
    case "$s" in
      _a|_b) ACTIVE_SUFFIX="$s" ;;
      a|b) ACTIVE_SUFFIX="_$s" ;;
    esac
    if [ -z "$ACTIVE_SUFFIX" ]; then
      s=$(getprop ro.boot.slot 2>/dev/null | tr -d '\\r\\n ')
      case "$s" in
        _a|_b) ACTIVE_SUFFIX="$s" ;;
        a|b) ACTIVE_SUFFIX="_$s" ;;
      esac
    fi
  fi
  if [ -z "$ACTIVE_SUFFIX" ] && [ -r /proc/cmdline ]; then
    for tok in $(cat /proc/cmdline 2>/dev/null); do
      case "$tok" in
        androidboot.slot_suffix=_a|androidboot.slot=_a|androidboot.slot=a)
          ACTIVE_SUFFIX="_a"; break ;;
        androidboot.slot_suffix=_b|androidboot.slot=_b|androidboot.slot=b)
          ACTIVE_SUFFIX="_b"; break ;;
      esac
    done
  fi
  if [ -z "$ACTIVE_SUFFIX" ] && command -v bootctl >/dev/null 2>&1; then
    cslot=$(bootctl get-current-slot 2>/dev/null | tr -d '\\r\\n ')
    case "$cslot" in
      0) ACTIVE_SUFFIX="_a" ;;
      1) ACTIVE_SUFFIX="_b" ;;
    esac
  fi
}

append_block_target() {
  SCAN_NAME="$1"
  SCAN_TAG="$2"
  for base in /dev/block/by-name /dev/block/platform/bootdevice/by-name /dev/block/platform/*/by-name; do
    cand="$base/$SCAN_NAME"
    [ -e "$cand" ] || continue
    real=$(readlink -f "$cand" 2>/dev/null || echo "$cand")
    [ -b "$real" ] || [ -e "$real" ] || continue
    case "$SEEN_REALS" in
      *"|$real|"*) continue ;;
    esac
    SEEN_REALS="$SEEN_REALS|$real|"
    TARGETS="$TARGETS $SCAN_NAME:$real:$SCAN_TAG"
  done
}

find_logo_targets() {
  TARGET_MODE="$1"
  detect_active_slot
  SEEN_REALS=""
  TARGETS=""
  HAS_AB=0

  if [ "$ACTIVE_SUFFIX" = "_b" ]; then
    AB_ORDER="logo_b logo_a"
  else
    AB_ORDER="logo_a logo_b"
  fi

  for part_name in $AB_ORDER; do
    BEFORE_COUNT="$SEEN_REALS"
    if [ -n "$ACTIVE_SUFFIX" ]; then
      if [ "$part_name" = "logo$ACTIVE_SUFFIX" ]; then
        append_block_target "$part_name" "ACTIVE"
      elif [ "$TARGET_MODE" != "active" ]; then
        append_block_target "$part_name" "INACTIVE"
      else
        for base in /dev/block/by-name /dev/block/platform/bootdevice/by-name /dev/block/platform/*/by-name; do
          [ -e "$base/$part_name" ] && HAS_AB=1
        done
      fi
    else
      append_block_target "$part_name" "AB"
    fi
    [ "$SEEN_REALS" != "$BEFORE_COUNT" ] && HAS_AB=1
  done

  if [ "$HAS_AB" -eq 0 ]; then
    append_block_target "logo" "AONLY"
  fi
}

print_slot_summary() {
  TARGET_MODE="$1"
  if [ "$HAS_AB" -eq 1 ]; then
    if [ -n "$ACTIVE_SUFFIX" ]; then
      ui_print "- Partition scheme : A/B (Active slot: $ACTIVE_SUFFIX)"
      if [ "$TARGET_MODE" = "active" ]; then
        ui_print "- Slot scope : Active slot only (logo$ACTIVE_SUFFIX)"
      else
        ui_print "- Slot scope : Both slots (active $ACTIVE_SUFFIX first)"
      fi
    else
      ui_print "- Partition scheme : A/B (active slot suffix unavailable)"
      if [ "$TARGET_MODE" = "active" ]; then
        ui_print "! Cannot detect active slot suffix for active-only flash."
        return 1
      fi
    fi
  else
    ui_print "- Partition scheme : A-Only (logo)"
  fi
  return 0
}

check_fit_partition() {
  IMG_PATH="$1"
  BLK_DEV="$2"
  LOGO_BYTES=$(wc -c < "$IMG_PATH" 2>/dev/null | tr -d ' ')
  if [ -z "$LOGO_BYTES" ] || [ "$LOGO_BYTES" -le 0 ]; then
    ui_print "! Invalid logo image payload size."
    return 1
  fi
  if command -v blockdev >/dev/null 2>&1; then
    PART_BYTES=$(blockdev --getsize64 "$BLK_DEV" 2>/dev/null || echo "")
    if [ -n "$PART_BYTES" ] && [ "$LOGO_BYTES" -gt "$PART_BYTES" ]; then
      ui_print "! Payload ($LOGO_BYTES B) exceeds $BLK_DEV size ($PART_BYTES B)."
      return 1
    fi
  fi
  return 0
}

flash_block_safe() {
  IMG_PATH="$1"
  BLK_DEV="$2"
  if command -v blockdev >/dev/null 2>&1; then
    blockdev --setrw "$BLK_DEV" 2>/dev/null || true
  fi
  dd if="$IMG_PATH" of="$BLK_DEV" bs=4096 conv=fsync 2>/dev/null || dd if="$IMG_PATH" of="$BLK_DEV" bs=4096 || return 1
  sync
  return 0
}
`

function makeUniversalUpdateBinary(meta: FlashableMeta): string {
  const slotMode: AbSlotMode = meta.slotMode ?? 'active'
  return `#!/sbin/sh
# Universal PatternBlue installer for Custom Recovery (TWRP/OrangeFox/PBRP) & Magisk Manager
umask 022
OUTFD="$2"
ZIPFILE="$3"
WORKDIR="/tmp/patternblue_flash"
TARGET_MODE="${slotMode}"

ui_print() {
  if [ -n "$OUTFD" ] && [ -e "/proc/self/fd/$OUTFD" ]; then
    printf 'ui_print %s\\nui_print\\n' "$1" > "/proc/self/fd/$OUTFD"
  elif [ -n "$OUTFD" ]; then
    printf 'ui_print %s\\nui_print\\n' "$1" >&"$OUTFD" 2>/dev/null || echo "$1"
  else
    echo "$1"
  fi
}

# Delegate to Magisk installer only when booted in Android, never inside Custom Recovery
IS_ANDROID_BOOTED=0
if [ "$BOOTMODE" = "true" ]; then
  IS_ANDROID_BOOTED=1
elif command -v getprop >/dev/null 2>&1; then
  if [ "$(getprop sys.boot_completed 2>/dev/null)" = "1" ] || \
     [ "$(getprop init.svc.zygote 2>/dev/null)" = "running" ]; then
    IS_ANDROID_BOOTED=1
  fi
fi
if command -v getprop >/dev/null 2>&1; then
  if [ -n "$(getprop ro.twrp.boot 2>/dev/null)" ] || \
     [ "$(getprop init.svc.recovery 2>/dev/null)" = "running" ]; then
    IS_ANDROID_BOOTED=0
  fi
fi

if [ "$IS_ANDROID_BOOTED" -eq 1 ] && [ -f /data/adb/magisk/util_functions.sh ]; then
  export OUTFD ZIPFILE
  export BOOTMODE=true
  export ASH_STANDALONE=1
  . /data/adb/magisk/util_functions.sh
  install_module
  exit $?
fi

cleanup() {
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

ui_print "PatternBlue Universal Logo (Recovery)"
ui_print "- Source : ${meta.sourceFileName}"
ui_print "- Target : ${meta.screenLabel}"

mkdir -p "$WORKDIR" || { ui_print "! Cannot create temp dir."; exit 1; }
LOGO_IMG="$WORKDIR/logo.bin"
unzip -p "$ZIPFILE" "logo.bin" > "$LOGO_IMG" 2>/dev/null
if [ ! -s "$LOGO_IMG" ]; then
  ui_print "! Failed to extract logo.bin from zip."
  exit 1
fi

${FIND_AND_FLASH_POSIX}
find_logo_targets "$TARGET_MODE"
print_slot_summary "$TARGET_MODE" || exit 1
if [ -z "$TARGETS" ]; then
  ui_print "! Could not locate logo / logo_a / logo_b partition."
  exit 1
fi

for item in $TARGETS; do
  PNAME=\${item%%:*}
  REST=\${item#*:}
  PDEV=\${REST%%:*}
  PTAG=\${REST#*:}
  check_fit_partition "$LOGO_IMG" "$PDEV" || exit 1
  ui_print "- Flashing $PNAME [$PTAG] ($PDEV)..."
  flash_block_safe "$LOGO_IMG" "$PDEV" || {
    ui_print "! dd write failed on $PNAME."
    exit 1
  }
done

ui_print "- Done. Reboot system to see your new boot logo."
exit 0
`
}

function makeKsuCustomizeSh(meta: FlashableMeta): string {
  const slotMode: AbSlotMode = meta.slotMode ?? 'active'
  return `#!/system/bin/sh
# Executed by KernelSU, APatch, or Magisk install_module with selective extraction
SKIPUNZIP=1

BACKUP_DIR="$MODPATH/backup"
OLD_BACKUP_DIR="/data/adb/modules/patternblue_logo/backup"
WORK_STAGE="\${TMPDIR:-$MODPATH}"
LOGO_IMG="$WORK_STAGE/patternblue_logo.bin"
TARGET_MODE="${slotMode}"

cleanup_stage() {
  rm -f "$LOGO_IMG"
}
trap cleanup_stage EXIT

ui_print "PatternBlue Universal Logo (Module)"
ui_print "- Source : ${meta.sourceFileName}"
ui_print "- Target : ${meta.screenLabel}"

mkdir -p "$MODPATH" "$BACKUP_DIR" "$WORK_STAGE" || abort "! Failed to prepare module directories."
unzip -p "$ZIPFILE" "module.prop" > "$MODPATH/module.prop" 2>/dev/null
unzip -p "$ZIPFILE" "uninstall.sh" > "$MODPATH/uninstall.sh" 2>/dev/null
unzip -p "$ZIPFILE" "logo.bin" > "$LOGO_IMG" 2>/dev/null

if [ ! -s "$MODPATH/module.prop" ] || [ ! -s "$LOGO_IMG" ]; then
  abort "! Failed to extract module payload from zip."
fi
chmod 0644 "$MODPATH/module.prop"
[ -s "$MODPATH/uninstall.sh" ] && chmod 0755 "$MODPATH/uninstall.sh"

${FIND_AND_FLASH_POSIX}
find_logo_targets "$TARGET_MODE"
print_slot_summary "$TARGET_MODE" || abort "! Active-only slot detection failed."
if [ -z "$TARGETS" ]; then
  abort "! No MediaTek logo / logo_a / logo_b partition found."
fi

for item in $TARGETS; do
  PNAME=\${item%%:*}
  REST=\${item#*:}
  PDEV=\${REST%%:*}
  PTAG=\${REST#*:}
  if ! check_fit_partition "$LOGO_IMG" "$PDEV"; then
    abort "! Aborting: payload does not fit $PNAME."
  fi

  if [ -s "$OLD_BACKUP_DIR/$PNAME.img" ]; then
    ui_print "- Keeping existing stock backup for $PNAME."
    cp -f "$OLD_BACKUP_DIR/$PNAME.img" "$BACKUP_DIR/$PNAME.img"
  elif [ ! -s "$BACKUP_DIR/$PNAME.img" ]; then
    ui_print "- Backing up stock $PNAME to module backup/..."
    dd if="$PDEV" of="$BACKUP_DIR/$PNAME.img" bs=4096 2>/dev/null || dd if="$PDEV" of="$BACKUP_DIR/$PNAME.img" || abort "! Failed to back up stock $PNAME."
    sync
    [ -s "$BACKUP_DIR/$PNAME.img" ] || abort "! Stock backup for $PNAME is empty."
  fi

  ui_print "- Flashing $PNAME [$PTAG] ($PDEV)..."
  if ! flash_block_safe "$LOGO_IMG" "$PDEV"; then
    abort "! Failed to write logo.bin to $PNAME."
  fi
done

ui_print "- Done! Uninstall this module anytime to restore stock logo."
ui_print "- Reboot to apply the new bootloader image."
`
}

function makeKsuUninstallSh(): string {
  return `#!/system/bin/sh
# Restores original logo partition backed up by PatternBlue during module install.
MODDIR="\${0%/*}"
BACKUP_DIR="$MODDIR/backup"

[ -d "$BACKUP_DIR" ] || exit 0

for bk in "$BACKUP_DIR"/*.img; do
  [ -s "$bk" ] || continue
  PNAME=$(basename "$bk" .img)
  TARGET_DEV=""
  for cand in \\
    "/dev/block/by-name/$PNAME" \\
    "/dev/block/platform/bootdevice/by-name/$PNAME" \\
    /dev/block/platform/*/by-name/"$PNAME"
  do
    if [ -e "$cand" ]; then
      TARGET_DEV=$(readlink -f "$cand" 2>/dev/null || echo "$cand")
      break
    fi
  done
  [ -n "$TARGET_DEV" ] && [ -e "$TARGET_DEV" ] || continue
  if command -v blockdev >/dev/null 2>&1; then
    BK_BYTES=$(wc -c < "$bk" 2>/dev/null | tr -d ' ')
    PART_BYTES=$(blockdev --getsize64 "$TARGET_DEV" 2>/dev/null || echo "")
    if [ -n "$PART_BYTES" ] && [ -n "$BK_BYTES" ] && [ "$BK_BYTES" -gt "$PART_BYTES" ]; then
      continue
    fi
    blockdev --setrw "$TARGET_DEV" 2>/dev/null || true
  fi
  dd if="$bk" of="$TARGET_DEV" bs=4096 conv=fsync 2>/dev/null || dd if="$bk" of="$TARGET_DEV" bs=4096
  sync
done
`
}

/**
 * Builds a universal flashable ZIP compatible with Custom Recovery (TWRP/OrangeFox/PBRP),
 * Magisk Manager, KernelSU, and APatch, including automatic A/B active slot detection.
 */
export function buildUniversalFlashableZip(logoBytes: Uint8Array, meta: FlashableMeta): Blob {
  const prop = [
    'id=patternblue_logo',
    'name=PatternBlue Boot Logo Flasher',
    'version=v1.0',
    'versionCode=1',
    'author=PatternBlue',
    `description=Universal MediaTek logo flasher (${meta.screenLabel}) for Custom Recovery, KernelSU, APatch, and Magisk.`,
    '',
  ].join('\n')

  const files: Record<string, Uint8Array> = {
    'module.prop': strToU8(prop),
    'customize.sh': strToU8(makeKsuCustomizeSh(meta)),
    'uninstall.sh': strToU8(makeKsuUninstallSh()),
    'META-INF/com/google/android/update-binary': strToU8(makeUniversalUpdateBinary(meta)),
    'META-INF/com/google/android/updater-script': strToU8('#MAGISK\n'),
    'logo.bin': logoBytes,
  }
  const zipped = zipSync(files, { level: 6 })
  return new Blob([new Uint8Array(zipped)], { type: 'application/zip' })
}
