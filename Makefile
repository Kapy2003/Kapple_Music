.DEFAULT_GOAL := help

FLATPAK_ID := io.github.Kapy2003.KappleMusic
FLATPAK_MANIFEST := flatpak/$(FLATPAK_ID).yml
FLATHUB_REPO := https://dl.flathub.org/repo/flathub.flatpakrepo

.PHONY: help fairplay build dev clean flatpak flatpak-bundle

help:
	@echo "Usage: make [target]"
	@echo "  fairplay : Download & verify Apple FairPlay libraries (for ALAC lossless)"
	@echo "  build    : Build complete Linux package (DRM + Go Engine + Electron AppImage)"
	@echo "  dev      : Launch local development instance"
	@echo "  clean    : Remove build artifacts"
	@echo "  flatpak  : Build and export the Fedora Silverblue Flatpak"

fairplay:
	$(MAKE) -C drm android-stubs
	bash scripts/fetch-fairplay-libs.sh --dest drm/rootfs/system/lib64 --lock drm/fairplay-libs.lock --stubs drm/stubs/out

build: fairplay
	cd electron && npm install && npm run dist

dev:
	cd electron && bash build.sh

clean:
	bash scripts/clean.sh

flatpak:
	@test "$$(uname -m)" = x86_64 || { echo "The Flatpak build requires an x86_64 host." >&2; exit 1; }
	cd electron && npm ci && npm run dist:dir
	$(MAKE) flatpak-bundle

# The release workflow already builds electron/dist/linux-unpacked for the AppImage.
flatpak-bundle:
	flatpak remote-add --if-not-exists --user flathub $(FLATHUB_REPO)
	mkdir -p dist/flatpak
	flatpak-builder --user --arch=x86_64 --disable-rofiles-fuse --force-clean \
		--state-dir=dist/flatpak/state --repo=dist/flatpak/repo --install-deps-from=flathub \
		dist/flatpak/build $(FLATPAK_MANIFEST)
	flatpak build-bundle --arch=x86_64 --runtime-repo=$(FLATHUB_REPO) dist/flatpak/repo \
		dist/$(FLATPAK_ID).flatpak $(FLATPAK_ID)

