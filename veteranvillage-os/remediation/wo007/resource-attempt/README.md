# Interrupted local-resource run

The initial full embedded run was interrupted by V8/ArrayBuffer allocation failures; its raw TAP and JSON are preserved here. They are not passing acceptance results. An earlier two-file parallel embedded attempt also failed to allocate buffers. Focused sequential tests outside the sandbox passed.

The first full native retry passed database.test.mjs, then failed during the next cluster's initdb with: `could not extend file "base/1/2609": No space left on device`. C: had zero free bytes. No operator database was involved.

Only five stopped disposable clusters created under this work order's .wo007-runtime/pg16-* were removed after absolute-path and PID-file checks (about 260 MB reclaimed); an empty failed-init directory was also removed. Older work-order files, committed evidence, migrations, reviewer inputs and all user databases were preserved.

The native runner now stops and validates its own new cluster, then removes only that stopped, resolved direct child of .wo007-runtime. All 40 native tests subsequently passed.

Sequential embedded attempts, including a 512 MB JS heap limit, NodeFS disk backing, 8 MB shared buffers and one Wasm compilation task, still failed during WebAssembly initialization. The final embedded JSON records 20 passing pure tests, 36 hook failures classified as resource-blocked and four native-only skips. A 64 MB initial-Wasm-memory experiment stalled and was explicitly stopped; that experimental setting was reverted. It is not counted as a pass. Future invocations also include a per-file timeout. Complete embedded acceptance remains blocked until local memory/commit capacity is available.
