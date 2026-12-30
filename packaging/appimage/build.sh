#!/bin/sh
# Builds dist/Razer_Synapse-<version>-x86_64.AppImage. Needs Rust, curl, unzip
# and xz. Everything else is fetched here, pinned by checksum.
set -eu
cd "$(dirname "$(readlink -f "$0")")/../.."

ELECTRON=43.10.1
fetch() { # file, sha256, address
  if ! echo "$2  $get/$1" | sha256sum -c --status 2>/dev/null; then
    curl -fsSL --proto '=https' --retry 3 -o "$get/$1" "$3"
    echo "$2  $get/$1" | sha256sum -c --quiet
  fi
}
get=target/appimage/get
dir=target/appimage/AppDir
rm -rf "$dir"
mkdir -p "$get" "$dir/usr/bin" "$dir/usr/lib/electron" dist
gh=https://github.com
fetch electron.zip 37e0737659a90feef9e005fd19a04a2745871e2e0ce019a949acc43f9e41cfbf "$gh/electron/electron/releases/download/v$ELECTRON/electron-v$ELECTRON-linux-x64.zip"
fetch 7z.tar.xz 2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e "$gh/ip7z/7zip/releases/download/26.06/7z2606-linux-x64.tar.xz"
fetch appimagetool ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0 "$gh/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage"
fetch runtime 2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d "$gh/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64"
chmod +x "$get/appimagetool"

cargo build --release --locked
version=$(sed -n 's/^version = "\(.*\)"/\1/p' setup/Cargo.toml)

root=$dir/usr/share/razer-synapse-linux
mkdir -p "$root/client" "$root/target/release"
cp -r bin packaging LICENSE README.md "$root/"
cp -r client/linux client/appimage client/package.json "$root/client/"
cp target/release/libhidraw.so target/release/synapse-setup "$root/target/release/"
unzip -q "$get/electron.zip" -d "$dir/usr/lib/electron"
tar -xJf "$get/7z.tar.xz" -C "$dir/usr/bin" 7zzs
mv "$dir/usr/bin/7zzs" "$dir/usr/bin/7z"
tar -xJf "$get/7z.tar.xz" -C "$root" License.txt
mv "$root/License.txt" "$root/7-Zip-License.txt"
cp packaging/appimage/AppRun packaging/appimage/razer-synapse-linux.desktop packaging/appimage/razer-synapse-linux.svg "$dir/"
ln -s razer-synapse-linux.svg "$dir/.DirIcon"
chmod +x "$dir/AppRun" "$root/packaging/appimage/system-setup.sh"

out=dist/Razer_Synapse-$version-x86_64.AppImage
ARCH=x86_64 VERSION=$version "$get/appimagetool" --appimage-extract-and-run --no-appstream --runtime-file "$get/runtime" "$dir" "$out"
echo "Built $out"
