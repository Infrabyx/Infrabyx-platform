#!/bin/sh
# lean-root.sh <target> <app folder>: the root file system of a runtime image, with Node.js and the
# Debian packages it needs, and nothing else (PR-LD-63, R1-D-734; guide §7ou).
#
# It copies what is named here to <target>; the final stage starts `FROM scratch` and takes only that. So
# no shell, no apt, no dpkg and no Perl come along, and no lower layer still holds them. The six packages
# are entered in <target>/var/lib/dpkg/status, so a scanner goes on reading their versions.
#
# The build fails when Node.js or a native part of the app needs a library that is not in <target>.
set -eu
to="${1:?a target folder}"
app="${2:?the app folder}"

# libc6 and libstdc++6 with the two packages they need; base-files names the system (os-release);
# tzdata holds the time zones that native code reads (Node.js carries its own).
KEEP="base-files gcc-12-base libc6 libgcc-s1 libstdc++6 tzdata"

mkdir -p "$to/usr/bin" "$to/usr/sbin" "$to/usr/lib" "$to/usr/lib64" "$to/etc" "$to/usr/local/bin" \
  "$to/var/lib/dpkg/info" "$to/app"
# Debian 12 keeps /bin, /lib, /lib64 and /sbin as links into /usr.
for d in bin sbin lib lib64; do ln -s "usr/$d" "$to/$d"; done

list="$(mktemp)"
info=/var/lib/dpkg/info
for p in $KEEP; do
  f="$info/$p.list"
  [ -f "$f" ] || f="$info/$p:$(dpkg --print-architecture).list"
  # A slim image leaves documents out: only what is there. CP1255.so is the part of glibc that
  # CVE-2026-146838 is about; no app uses that character set.
  while read -r path; do
    case "$path" in */gconv/CP1255.so) continue ;; esac
    if [ -L "$path" ] || [ -f "$path" ]; then echo "${path#/}"; fi
  done < "$f" >> "$list"
  dpkg-query -s "$p" >> "$to/var/lib/dpkg/status"
  echo >> "$to/var/lib/dpkg/status"
  cp "$f" "$to/var/lib/dpkg/info/"
done
sort -u "$list" | grep -vxE 'bin|sbin|lib|lib64' > "$list.sorted"
tar -C / --no-recursion -cf - -T "$list.sorted" | tar -C "$to" --keep-directory-symlink -xpf -
rm -f "$list" "$list.sorted"

cp -p /usr/local/bin/node "$to/usr/local/bin/node"
cp -p /etc/passwd /etc/group /etc/nsswitch.conf /etc/ld.so.cache "$to/etc/"
mkdir -p "$to/tmp" "$to/run" "$to/root" && chmod 1777 "$to/tmp" && chmod 0700 "$to/root"

# Every library that Node.js and the app's native parts load has to be in the new root or in the app.
{ echo /usr/local/bin/node; find "$app" -type f \( -name '*.node' -o -name '*.so' -o -name '*.so.*' \); } |
  while read -r bin; do
    libs="$(ldd "$bin" 2>/dev/null)" || continue # built for another processor
    missing="$(echo "$libs" | grep 'not found' || true)"
    case "$missing" in
      '') ;;
      *libc.so' => '* | *libc.musl-*) continue ;; # built for musl, which this image does not have
      *) echo "lean-root: $bin: $missing" >&2; exit 1 ;;
    esac
    echo "$libs" | grep -oE '(=> )?/[^ ]+' | sed 's/^=> //' | while read -r lib; do
      case "$lib" in "$app"/*) continue ;; esac
      [ -e "$to$lib" ] || { echo "lean-root: $bin needs $lib; name its package in KEEP" >&2; exit 1; }
    done
  done
