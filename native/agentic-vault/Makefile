.PHONY: all test release
all:
	cargo build --locked --manifest-path transport/Cargo.toml
	mkdir -p bin
	cp transport/target/debug/av-iroh bin/av-iroh
	go build -o bin/av ./cmd/av

test: all
	go test ./...
	cargo test --locked --manifest-path transport/Cargo.toml

OUT ?= bin/release
CARGO_TARGET_DIR ?= transport/target

release:
	mkdir -p "$(OUT)"
	CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false -ldflags="-s -w" -o "$(OUT)/av" ./cmd/av
	cargo build --release --locked --manifest-path transport/Cargo.toml --target-dir "$(CARGO_TARGET_DIR)"
	cp "$(CARGO_TARGET_DIR)/release/av-iroh" "$(OUT)/av-iroh"
	chmod 755 "$(OUT)/av" "$(OUT)/av-iroh"
	"$(OUT)/av" --version
	"$(OUT)/av-iroh" --version
