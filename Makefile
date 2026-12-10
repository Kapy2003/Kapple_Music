.DEFAULT_GOAL := help

.PHONY: help fairplay build dev clean flatpak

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

flatpak: build
	convert electron/icon.png -resize 512x512 flatpak/io.github.Kapy2003.KappleMusic.png
	flatpak remote-add --if-not-exists --user flathub https://dl.flathub.org/repo/flathub.flatpakrepo
	flatpak-builder --user --force-clean --repo=flatpak-repo --install-deps-from=flathub build-dir flatpak/io.github.Kapy2003.KappleMusic.yml
	mkdir -p dist
	flatpak build-bundle flatpak-repo dist/io.github.Kapy2003.KappleMusic.flatpak io.github.Kapy2003.KappleMusic

