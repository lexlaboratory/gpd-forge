# GPD Forge service recovery

## Health

Read GET /health and inspect watchdog.state. Startup reports starting. The first full control tick with recent telemetry changes this to ready. Six seconds without a sample produces sampler-stalled. Fifteen seconds without a completed control tick while samples still arrive produces control-stalled. When fan control is enabled, six seconds without a completed fan tick produces fan-stalled. Each stall sets ok to false while keeping the endpoint reachable. Recovery clears the warning. An HTTP timeout still needs an external check. Starting a second controller during a stalled write is unsafe.

## Isolated telemetry

An installation with hardware enabled launches its CPU hardware monitor in a separate helper. The independent GPU helper is off by default. To opt in during an authorized installation use the following command.

    .\scripts\install-gpd-forge.ps1 -EnableGpuTemperature

For a previously driverless installation the hardware gate also requires explicit -EnableHardware. That flag enables the normal hardware backends as well. Keep the driverless configuration if only WMI is desired. To remove the GPU temperature permission use -DisableGpuTemperature. The service requires both GPDFORGE_ENABLE_HARDWARE=1 and GPDFORGE_ENABLE_GPU_TEMPERATURE=1. The Radeon settings agent and this temperature helper have independent permissions. Maintenance preserves an existing Radeon profiles opt-in. Use -DisableGpuProfiles to remove it explicitly.

Check GET /telemetry after several samples. A missing GPU value is valid on unsupported devices. Each process has one outstanding request and a three-second response deadline. A failed CPU helper waits ten seconds before retrying. The optional GPU process waits five minutes. The service never waits for a GPU result before publishing CPU, battery and fan data. A pending GPU response older than three seconds at resume is discarded. Isolation protects against a helper crash. Kernel driver faults remain possible. Hardware validation is pending.

## Recovery and installation

The installer publishes to a private staging directory, checks the assembly and builds the UI before stopping the service. It reuses an existing service with the expected binary path. Hardware, fan, FPS and GPU temperature permissions retain their previous off state during maintenance unless explicitly enabled. The Radeon profile agent and global hotkeys retain their existing install-time opt-in semantics. Service environment entries outside managed keys survive. GPDFORGE_AUTO_PROFILES is forced off. The installer leaves ProgramData in place.

Only changed service files and the web root are swapped. Old payloads remain under backup-service-<id>. Failed startup, health or commit verification triggers a file and service-environment rollback. This covers service upgrades only. Desktop binaries, shortcuts and unexpected power loss during replacement fall outside this scope. If recovery itself fails, keep the staged files and backup together. Check the installer transcript, match the changed files with their backup and verify /version, /health and /telemetry after supervised restoration. Avoid removing backups until the new build has passed physical checks.

The active mode file is flushed before atomic replacement. A torn write can recover the previous valid mode from mode.json.bak. Unknown profile names remain rejected. This recovers profile selection. Temporary manual wattage is separate.

The following test exercises environment merging, changes, full rollback and a failure during replacement with synthetic files. It does not touch Windows services. Service tests use fake clocks and channels to exercise hangs, retries, resume, and unavailable hardware.

    .\scripts\test-service-upgrade.ps1
