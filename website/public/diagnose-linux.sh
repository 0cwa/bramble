#!/usr/bin/env bash
# Collects what Bramble support needs when Bramble for Linux freezes or quits, in one file.
#
# Nothing leaves this computer unless you send the file yourself. The script:
#   1. copies Bramble's log and any recent crash reports for Bramble,
#   2. unpacks your Bramble AppImage and opens that copy, so crash reports can name the code,
#   3. while you unlock, notes once a second how much memory and processor Bramble uses,
#   4. if the window freezes and you press Enter, has Bramble write a crash report,
#   5. packs the text into one file in your home folder and removes the unpacked copy.
#
# The file holds no passwords or vault contents. Crash dumps hold what was in Bramble's memory,
# so they never go in it, and at the end it offers to delete them from this computer.
#
#   bash diagnose-linux.sh [path/to/Bramble.AppImage]

set -u
[ -t 0 ] || exec </dev/tty

say() { printf '\n%s\n' "$*"; }
ask() {
	printf '\n%s ' "$*"
	read -r answer
}

stamp=$(date +%Y%m%d-%H%M%S)
work="${XDG_CACHE_HOME:-$HOME/.cache}/bramble-diagnostics-$stamp"
report="$work/bramble-diagnostics-$stamp"
archive="$HOME/bramble-diagnostics-$stamp.tar.gz"
data="${XDG_DATA_HOME:-$HOME/.local/share}/app.bramble.desktop"
APP=
appimage="${1:-}"
installed=
start=$(date +%s)
mkdir -p "$report" || exit 1
# Into the report rather than the screen: shell notices like "Aborted" mean nothing to the reader.
exec 2>>"$report/script-errors.txt"

alive() {
	local stat
	[ -n "$APP" ] || return 1
	read -r stat 2>/dev/null <"/proc/$APP/stat" || return 1
	[[ $stat != *") Z "* ]]
}

cleanup() {
	if alive; then
		say "Bramble is still running from $work. Delete that folder once you close it."
	else
		rm -rf -- "$work"
	fi
}
trap cleanup EXIT

journal() {
	journalctl --no-pager -o short-iso --since "$1" 2>/dev/null |
		grep -iE 'brambl|webkit|systemd-oomd|oom-kill|out of memory'
}

# $1: since, $2: output file. Bramble's AppImage mounts and this script's folder both carry "brambl".
crash_reports() {
	local list="${2%.txt}-list.txt"
	COLUMNS=1000 coredumpctl list --no-pager --since "$1" 2>/dev/null | grep -i brambl >"$list"
	# The PID is the first all-digit field; the time before it never is, in any locale.
	awk '{ for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+$/) { print $i; break } }' "$list" | while read -r pid; do
		coredumpctl info --no-pager "$pid" 2>&1
		echo
	done >"$2"
}

find_bramble() {
	if [ -z "$appimage" ]; then
		appimage=$(
			{
				find "$HOME" -maxdepth 3 -path "$HOME/.*" -prune -o -type f -iname '*bramble*.appimage' -printf '%T@ %p\n'
				find "$HOME/.local/bin" -maxdepth 1 -type f -iname '*bramble*.appimage' -printf '%T@ %p\n'
			} 2>/dev/null | sort -rn | head -1 | cut -d' ' -f2-
		)
	fi
	if [ -z "$appimage" ]; then
		installed=$(command -v bramble-desktop)
	fi
	if [ -z "$appimage" ] && [ -z "$installed" ]; then
		ask "Couldn't find Bramble. Drag your Bramble AppImage into this window (or type its path) and press Enter:"
		appimage=${answer#file://}
		appimage=${appimage#[\'\"]}
		appimage=${appimage%[\'\"]}
		appimage=${appimage/#\~/$HOME}
	fi
	if [ -n "$appimage" ]; then
		[ -f "$appimage" ] || {
			say "There's no file at $appimage."
			exit 1
		}
		appimage=$(realpath -- "$appimage")
		say "Using $appimage"
	else
		say "Using $installed"
	fi

	if pgrep -x bramble-desktop >/dev/null; then
		ask "Bramble is open, and it has to start fresh for this. Close it now? [Y/n]"
		case "$answer" in [nN]*) exit 0 ;; esac
		pkill -x bramble-desktop
		for _ in $(seq 20); do
			pgrep -x bramble-desktop >/dev/null || break
			sleep 0.5
		done
		pkill -KILL -x bramble-desktop 2>/dev/null
		sleep 1
	fi
}

collect_before() {
	say "Saving Bramble's log and recent crash reports..."
	cp -- "$data/logs/bramble.log" "$report/log-before.txt" 2>/dev/null ||
		echo "No log at $data/logs" >"$report/log-before.txt"
	journal -3d >"$report/journal-before.txt"
	crash_reports -3d "$report/crashes-before.txt"

	{
		if [ -n "$appimage" ]; then
			echo "AppImage: ${appimage##*/}, $(stat -c %s -- "$appimage") bytes"
			echo "sha256: $(sha256sum -- "$appimage" | cut -d' ' -f1)"
		else
			echo "Installed: $installed"
			rpm -qf "$installed" 2>/dev/null || dpkg -S "$installed" 2>/dev/null
		fi
		echo "Kernel: $(uname -r) $(uname -m)"
		echo "Session: ${XDG_SESSION_TYPE:-unknown}, ${XDG_CURRENT_DESKTOP:-unknown}"
		grep -E '^(MemTotal|SwapTotal):' /proc/meminfo
		echo "systemd-oomd: $(systemctl is-active systemd-oomd 2>/dev/null)"
		lspci 2>/dev/null | grep -iE 'vga|3d|display'
		head -1 /proc/driver/nvidia/version 2>/dev/null
		env | grep -E '^(WEBKIT|GDK|GSK|GTK|LIBGL|MESA|__GL|__NV)'
		echo
		cat /etc/os-release
	} >"$report/system.txt" 2>&1
}

own_scope=
members() {
	local cg
	if [ -n "$own_scope" ] && cg=$(sed -n 's/^0:://p' "/proc/$APP/cgroup" 2>/dev/null) &&
		[ -r "/sys/fs/cgroup$cg/cgroup.procs" ]; then
		cat "/sys/fs/cgroup$cg/cgroup.procs"
	else
		echo "$APP"
		pgrep -P "$APP"
	fi
}

# Every thread's /proc stat line, kernel wait point and syscall, once a second. Minute files,
# keeping the last few, so a long wait before unlocking doesn't grow the report.
sample() {
	local n=0 p t line w s
	trap - EXIT
	while alive; do
		{
			echo "== $(date +%T.%3N)"
			grep -E '^(MemAvailable|SwapFree):' /proc/meminfo
			echo "pressure $(head -1 /proc/pressure/memory)"
			for p in $(members); do
				read -r line <"/proc/$p/statm" && echo "statm $p $line"
				for t in /proc/"$p"/task/*; do
					read -r line <"$t/stat" || continue
					w='' s=''
					read -r w <"$t/wchan"
					read -r s _ <"$t/syscall"
					echo "$line | $w | $s"
				done
			done
		} >>"$report/samples-$((n / 60 + 1000)).txt" 2>/dev/null
		n=$((n + 1))
		[ $((n % 60)) -eq 0 ] && rm -f -- "$report/samples-$((n / 60 + 1000 - 4)).txt"
		sleep 1
	done
}

run_bramble() {
	local launch src launcher sampler froze rc status p c targets missing
	if [ -n "$appimage" ]; then
		say "Unpacking Bramble (this can take a minute)..."
		src="$appimage"
		if [ ! -x "$src" ]; then
			src="$work/Bramble.AppImage"
			cp -- "$appimage" "$src" && chmod +x "$src"
		fi
		if ! (cd "$work" && "$src" --appimage-extract >/dev/null 2>&1) || [ ! -x "$work/squashfs-root/AppRun" ]; then
			say "Couldn't unpack $appimage. Packing what there is."
			return
		fi
		rm -f -- "$work/Bramble.AppImage"
		# APPIMAGE keeps browser links and updates pointed at your real AppImage, not this copy.
		launch=(env APPIMAGE="$appimage" "$work/squashfs-root/AppRun")
	else
		launch=("$installed")
	fi
	# Its own group, so if the system ends Bramble for using too much memory, it ends only Bramble.
	if systemd-run --user --scope --quiet true 2>/dev/null; then
		launch=(systemd-run --user --scope --quiet --unit="bramble-diagnostics-$stamp" "${launch[@]}")
		own_scope=1
	fi

	start=$(date +%s)
	"${launch[@]}" >"$report/app-output.txt" 2>&1 &
	launcher=$!
	for _ in $(seq 60); do
		APP=$(pgrep -nx bramble-desktop) && break
		sleep 0.5
	done
	if [ -z "$APP" ]; then
		say "Bramble didn't start. Packing what there is."
		return
	fi

	sample &
	sampler=$!
	say "Bramble is open. Unlock your vault the way you usually do.

  If the window freezes, come back here and press Enter straight away,
  before Bramble closes (that's usually about 20 seconds).
  If Bramble closes by itself, or works this time, just wait here or close it."
	froze=
	while alive; do
		read -r -t 1 _
		rc=$?
		if [ $rc -eq 0 ]; then
			froze=1
			break
		fi
		[ $rc -gt 128 ] || sleep 1
	done

	targets=("$APP")
	if [ -n "$froze" ]; then
		echo "Enter pressed at $(date +%T.%3N)" >>"$report/events.txt"
		targets=()
		for p in $(members); do
			read -r c 2>/dev/null <"/proc/$p/comm" || continue
			case "$c" in bramble-desktop | WebKitWebProces*) targets+=("$p") ;; esac
		done
		kill -ABRT "${targets[@]}" 2>/dev/null
		say "Thanks. Bramble is writing crash reports, which can take a minute..."
	fi
	for _ in $(seq 120); do
		alive || break
		sleep 1
	done
	alive && kill -KILL "$APP" 2>/dev/null
	wait "$launcher" 2>/dev/null
	status=$?
	wait "$sampler" 2>/dev/null
	echo "Bramble ended at $(date +%T.%3N) with status $status" >>"$report/events.txt"

	# 132-136 and 139: signals that write a crash report, which lands after the exit.
	command -v coredumpctl >/dev/null && grep -q systemd-coredump /proc/sys/kernel/core_pattern || return
	case "$status" in 13[2-6] | 139)
		for _ in $(seq 90); do
			missing=0
			for p in "${targets[@]}"; do
				coredumpctl info --no-pager "$p" >/dev/null 2>&1 || missing=1
			done
			[ $missing -eq 0 ] && break
			sleep 1
		done
		;;
	esac
}

pack() {
	local f host user cores
	cp -- "$data/logs/bramble.log" "$report/log.txt" 2>/dev/null
	journal "@$start" >"$report/journal.txt"
	crash_reports "@$start" "$report/crashes.txt"
	for f in "$report"/samples-*.txt; do
		[ -e "$f" ] && cat "$f" >>"$report/samples.txt" && rm -f -- "$f"
	done

	mapfile -t cores < <(
		grep -hoE '/var/lib/systemd/coredump/core\.[^ ]+' "$report"/crashes*.txt 2>/dev/null | sort -u |
			while read -r f; do [ -e "$f" ] && echo "$f"; done
	)

	# Your user name, this computer's name and its machine ID, out of every file.
	host=$(uname -n)
	user=$(id -un)
	for f in "$report"/*; do
		sed -i -e "s|$HOME|~|g" -e "s|/home/$user\b|~|g" -e "s|($user)|(user)|g" \
			-e '/^ *Hostname:/d' -e '/^ *Machine ID:/d' "$f"
	done
	for f in "$report"/journal*.txt; do
		sed -i -E "s|^(\S+) $host |\1 host |" "$f"
	done

	tar -czf "$archive" -C "$work" "${report##*/}" || {
		say "Couldn't write $archive."
		exit 1
	}

	if [ ${#cores[@]} -gt 0 ]; then
		say "This computer keeps ${#cores[@]} crash dump(s) of Bramble. They hold what was in Bramble's
memory, which can include your unlocked vault, so they are NOT in the report."
		ask "Delete them now? It asks for your password. [Y/n]"
		case "$answer" in
		[nN]*) say "To delete them later: sudo rm ${cores[*]}" ;;
		*) sudo rm -f -- "${cores[@]}" && echo "Deleted." ;;
		esac
	fi

	say "Done. Your report is $archive

It's plain text: Bramble's log, crash reports, memory and processor readings, and system
details. Open it if you'd like to see everything in it, then send it to support@bramble.sh
or attach it where you reported the problem."
}

find_bramble
collect_before
run_bramble
pack
