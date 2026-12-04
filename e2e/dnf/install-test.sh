#!/usr/bin/env bash
# Install Bramble from the RPM repository the way a user does, in a container that has never seen
# it, and assert the result. Run by scripts/test-dnf-install.ts against Fedora and openSUSE images;
# runnable by hand inside either.
#
# The commands under test are the ones in the help center (install-desktop-app.mdx) and
# docs/apt-releases.md. If they change there, change them here.
#
# BRAMBLE_REPO_BASE points it at a copy of the repository that is not live yet (the published
# bramble.repo names https://apt.bramble.sh, so the copy's URLs are swapped in).

set -euo pipefail

IMAGE="${1:-unknown}"
LIVE="https://apt.bramble.sh"
BASE="${BRAMBLE_REPO_BASE:-$LIVE}"
say() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
ok() { printf '  ok: %s\n' "$1"; }
die() {
	printf '  FAIL: %s\n' "$1" >&2
	exit 1
}

if command -v dnf > /dev/null; then
	PM=dnf
	REPO_FILE=/etc/yum.repos.d/bramble.repo
elif command -v zypper > /dev/null; then
	PM=zypper
	REPO_FILE=/etc/zypp/repos.d/bramble.repo
else
	die "neither dnf nor zypper on $IMAGE"
fi

say "$IMAGE: prerequisites"
command -v curl > /dev/null || zypper -n -q install -y curl > /dev/null
ok "$PM, curl"

published_repo() { curl -fsSL "$BASE/rpm/bramble.repo" | sed "s#$LIVE#$BASE#g"; }

# ---- the negative case first --------------------------------------------------------------------
# A repository nobody can verify must install nothing. With no key to check it against, it can't.
say "$IMAGE: refuses to install without Bramble's key"
published_repo | sed 's#^gpgkey=.*#gpgkey=file:///dev/null#' > "$REPO_FILE"
if [ "$PM" = dnf ]; then
	dnf -y install bramble > /tmp/refused.log 2>&1 && die "dnf installed without Bramble's key"
else
	zypper -n --gpg-auto-import-keys install bramble > /tmp/refused.log 2>&1 &&
		die "zypper installed without Bramble's key"
fi
# dnf 5 skips a repository it cannot verify (Fedora sets skip_if_unavailable) and says why only in
# its log.
grep -qiE "signature|unknown key|signing key" /tmp/refused.log /var/log/dnf5.log 2> /dev/null ||
	die "refused, but not over the signature: $(tail -3 /tmp/refused.log)"
rm -f "$REPO_FILE"
if [ "$PM" = zypper ]; then zypper -n -q clean --all > /dev/null; fi
ok "refused"

# ---- the published commands ---------------------------------------------------------------------
say "$IMAGE: the published install commands"
if [ "$PM" = dnf ]; then
	published_repo | tee "$REPO_FILE" > /dev/null
	dnf -y install bramble 2>&1 | tail -3
elif [ "$BASE" = "$LIVE" ]; then
	zypper -n --gpg-auto-import-keys addrepo "$LIVE/rpm/bramble.repo"
	zypper -n --gpg-auto-import-keys install bramble 2>&1 | tail -3
else
	published_repo > /tmp/bramble.repo
	zypper -n --gpg-auto-import-keys addrepo /tmp/bramble.repo
	zypper -n --gpg-auto-import-keys install bramble 2>&1 | tail -3
fi
ok "$PM install bramble"

# ---- what actually landed -----------------------------------------------------------------------
say "$IMAGE: the installed package"
VERSION="$(rpm -q --qf '%{VERSION}-%{RELEASE}' bramble)" || die "package is not installed"
ok "version $VERSION"

# gpgcheck=1 already refused an unsigned package; this shows which key signed it. An Ed25519
# signature is a header signature, so it is in DSAHEADER (rpm 6's `rpm -qi` prints it blank).
sig="$(rpm -q --qf '%{DSAHEADER:pgpsig}%{RSAHEADER:pgpsig}' bramble | sed 's/(none)//g')"
case "$sig" in *"Key ID"*) ok "signed: $sig" ;; *) die "installed package carries no signature: $sig" ;; esac

[ -x /usr/bin/bramble-desktop ] || die "no executable at /usr/bin/bramble-desktop"
ok "/usr/bin/bramble-desktop is executable"
# manifest.rs resolves the browser proxy as a sibling of the running executable.
[ -e /usr/bin/bramble-proxy ] || die "no browser proxy beside the binary"
ok "the browser proxy is beside the binary"
[ -f /usr/share/applications/Bramble.desktop ] || die "no .desktop entry"
ok "desktop entry installed"

if ldd /usr/bin/bramble-desktop 2>/dev/null | grep -q "not found"; then
	ldd /usr/bin/bramble-desktop | grep "not found"
	die "unresolved shared libraries"
fi
ok "no unresolved shared libraries"

say "$IMAGE: removal"
if [ "$PM" = dnf ]; then dnf -y -q remove bramble > /dev/null; else zypper -n -q remove bramble > /dev/null; fi
[ -e /usr/bin/bramble-desktop ] && die "binary survived removal"
ok "removes cleanly"

printf '\n\033[1;32mPASS\033[0m %s (bramble %s)\n' "$IMAGE" "$VERSION"
