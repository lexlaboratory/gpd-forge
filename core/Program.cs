// GPD Forge — core service entry point + local HTTP API. GPL-3.0-or-later.
//
// Daemon-first: this SYSTEM service owns all hardware access and exposes the local API
// (see docs/api.md). The Tauri UI, the overlay, and external agents are clients.

using GpdForge;
using GpdForge.Advisor;
using GpdForge.Ai;
using GpdForge.Api;
using GpdForge.Tdp;
using GpdForge.Fan;
using GpdForge.Telemetry;
using GpdForge.Broker;
using GpdForge.Profiles;
using GpdForge.Power;
using GpdForge.Standby;
using GpdForge.Hid;
using GpdForge.Display;
using GpdForge.SystemControl;
using GpdForge.Guardian;
using GpdForge.History;
using GpdForge.Import;
using GpdForge.Tuner;
using GpdForge.Update;
using GpdForge.Led;
using GpdForge.Battery;
using GpdForge.Undervolt;
using GpdForge.Health;
using GpdForge.Onboarding;
using GpdForge.Alerts;
using GpdForge.Gpu;
using GpdForge.Sessions;
using Microsoft.Extensions.Logging;
using System.Text.Json.Serialization;

if (args.Contains("--sensor-host"))
{
    if (args is ["--sensor-host", "gpu" or "cpu"]) SensorHost.Run(args[1] == "gpu");
    else Environment.ExitCode = 2;
    return;
}

// HID config probes. READ ONLY — neither of these writes a byte to the controller.
//
// They exist to establish the byte offsets in ConfigOffsets, which are placeholders that have never
// been confirmed against hardware. The loop is: dump, change ONE setting in GPD's own WinControls,
// dump again, diff. The bytes that moved are the offset. WinControls does the writing with the
// vendor's protocol; GPD Forge only observes, which is the difference between confirming an offset
// and betting on one.
//
//   dotnet GpdForge.Service.dll --probe-hid-dump before.bin
//   (remap L4 in WinControls)
//   dotnet GpdForge.Service.dll --probe-hid-dump after.bin
//   dotnet GpdForge.Service.dll --probe-hid-diff before.bin after.bin
if (args.Contains("--probe-hid-dump"))
{
    var outPath = args.SkipWhile(a => a != "--probe-hid-dump").Skip(1).FirstOrDefault() ?? "hid-config.bin";
    var paths = HidConfigPaths.Candidates().ToArray();

    Console.WriteLine("GPD Forge HID config dump (read-only):");
    Console.WriteLine($"  candidate interfaces: {paths.Length}");
    foreach (var candidate in paths) Console.WriteLine($"    {candidate}");

    // Try EVERY interface, not just the first that opens: opening succeeds on all three, and only
    // one of them actually carries feature reports. Stopping at the first open was why this reported
    // failure on a device that answers perfectly well on another node.
    byte[]? blob = null;
    string? source = null;
    foreach (var candidate in paths)
    {
        using var dev = WindowsHidConfigDevice.TryOpen([candidate], out var why);
        if (dev is null) { Console.WriteLine($"  {candidate}: {why}"); continue; }

        var len = dev.FeatureReportLength();
        Console.WriteLine($"  {candidate}: feature report length {(len is null ? "unreadable" : len.ToString())}");
        try
        {
            blob = dev.GetConfig();
            source = candidate;
            break;
        }
        catch (Exception e) { Console.WriteLine($"    read failed: {e.Message}"); }
    }

    if (blob is null) { Console.WriteLine("  No interface returned a feature report."); return; }

    Console.WriteLine($"  read from {source}");
    try
    {
        File.WriteAllBytes(outPath, blob);
        Console.WriteLine($"  wrote {blob.Length} bytes to {Path.GetFullPath(outPath)}");
        // A blob that is entirely one value is almost certainly not the config: say so rather than
        // let someone diff two pages of zeroes and conclude the offsets do not exist.
        if (blob.Distinct().Count() <= 1)
            Console.WriteLine("  WARNING: every byte is identical — this interface probably is not the config one.");
    }
    catch (Exception e) { Console.WriteLine($"  write failed: {e.Message}"); }
    return;
}

if (args.Contains("--probe-hid-diff"))
{
    var rest = args.SkipWhile(a => a != "--probe-hid-diff").Skip(1).Take(2).ToArray();
    if (rest.Length != 2) { Console.WriteLine("usage: --probe-hid-diff <before.bin> <after.bin>"); return; }

    var a = File.ReadAllBytes(rest[0]);
    var b = File.ReadAllBytes(rest[1]);
    if (a.Length != b.Length) { Console.WriteLine($"different sizes: {a.Length} vs {b.Length}"); return; }

    var changed = Enumerable.Range(0, a.Length).Where(i => a[i] != b[i]).ToArray();
    Console.WriteLine($"GPD Forge HID config diff: {changed.Length} byte(s) changed of {a.Length}");
    foreach (var i in changed)
        Console.WriteLine($"  0x{i:X3}  {a[i]:X2} -> {b[i]:X2}   ({a[i]} -> {b[i]})");

    if (changed.Length == 0)
        Console.WriteLine("  Nothing moved. Either the setting was not applied, or it does not live in this blob.");
    else if (changed.Length > 32)
        Console.WriteLine("  That is a lot of movement for one setting — check that only ONE thing was changed.");
    return;
}

// The GPU agent: `dotnet GpdForge.Service.dll --gpu-agent`, started in the USER'S session.
//
// ADLX cannot be reached from the daemon — it runs as LocalSystem in session 0 and ADLX needs the
// display driver stack of an interactive session (measured 2026-08-29). This is the same assembly
// rather than a second executable on purpose: every new unsigned binary is another thing Smart App
// Control can refuse, and reusing one Windows already accepts costs nothing.
//
// Despite the name it is the SESSION agent: it always reports the app in front (the daemon cannot see
// it from session 0), and only drives Radeon settings when GPDFORGE_ENABLE_GPU_PROFILES=1. The switch
// keeps its name because installed shortcuts and the installer's process matching use it.
if (args.Contains("--gpu-agent"))
{
    // Not `return await ...`: this file is a top-level program, and returning a value here would
    // retype Main as Task<int> and force every other early exit to return one too.
    using var agentCts = new CancellationTokenSource();
    Console.CancelKeyPress += (_, e) => { e.Cancel = true; agentCts.Cancel(); };
    // Same override as the daemon, so an agent can be pointed at a throwaway instance for testing
    // without touching the installed service.
    var agentPort = Environment.GetEnvironmentVariable("GPDFORGE_PORT") is string ap && int.TryParse(ap, out var parsedAgentPort)
        ? parsedAgentPort
        : 8787;
    // A real logger since audit round 2 (2026-09-24): a refused foreground report is logged at Warning
    // once per outage, and with a null logger that warning went nowhere.
    using var agentLogs = LoggerFactory.Create(b => b.AddSimpleConsole(o => o.SingleLine = true));
    await GpuAgentLoop.RunAsync($"http://127.0.0.1:{agentPort}", agentLogs.CreateLogger("GpdForge.Agent"), agentCts.Token);
    return;
}

// AMD GPU profile probe: `dotnet run -- --probe-gpu`. Initialises ADLX and verifies the hand-written
// vtable layout against a fact read independently over WMI, then terminates. Reads only — it does not
// change a single Radeon setting. This is the check that has to pass before anything is allowed to
// WRITE through those function pointers, because a wrong slot index calls an arbitrary function
// inside the graphics driver.
if (args.Contains("--probe-gpu"))
{
    var mem = new WmiSystemMemoryProbe();
    var ramMb = mem.TotalRamMb();
    Console.WriteLine("GPD Forge AMD GPU probe (read-only):");
    Console.WriteLine($"  amdadlx64.dll present : {AdlxInterop.LibraryPresent()}");
    Console.WriteLine($"  system RAM (WMI)      : {(ramMb == 0 ? "unknown" : ramMb + " MB")}");

    using var adlx = new AdlxInterop();
    var result = adlx.Initialise(ramMb);
    Console.WriteLine($"  status                : {result.Status}");
    Console.WriteLine($"  ADLX version          : {result.Version ?? "unknown"}");
    Console.WriteLine($"  detail                : {result.Detail}");
    if (result.Status == AdlxStatus.Ready)
    {
        var services = adlx.Get3DSettingsServices();
        Console.WriteLine($"  3D settings services  : {(services == IntPtr.Zero ? "NOT reachable" : "reachable")}");

        // Read-only pass over the 3D settings. Prints what the driver reports right now; writes
        // nothing. "unreadable" is distinct from "unsupported" on purpose — the first means the call
        // did not answer, the second means this GPU cannot do it.
        var settings = new AdlxSettings(adlx.System);
        var snap = settings.Read();
        static string Describe(GpuFeatureState? f) => f is null
            ? "unreadable"
            : !f.Supported ? "unsupported"
            : f.Value is int v ? $"{(f.Enabled ? "on" : "off")} (value {v})"
            : f.Enabled ? "on" : "off";

        Console.WriteLine($"  anti-lag              : {Describe(snap.AntiLag)}");
        Console.WriteLine($"  chill                 : {Describe(snap.Chill)}");
        Console.WriteLine($"  boost                 : {Describe(snap.Boost)}");
        Console.WriteLine($"  image sharpening      : {Describe(snap.ImageSharpening)}");
        Console.WriteLine($"  frame rate cap (FRTC) : {Describe(snap.FrameRateTargetControl)}");
        Console.WriteLine($"  super resolution (RSR): {Describe(snap.RadeonSuperResolution)}");

        if (snap.AntiLag is null)
        {
            Console.WriteLine("  -- diagnosis (the acquire chain, step by step) --");
            foreach (var step in settings.Diagnose()) Console.WriteLine($"     {step}");
        }
    }
    return;
}

// Read-only TDP probe: runs `ryzenadj --info` once and prints its output VERBATIM, then what the
// daemon's parser makes of it. No write of any kind — `--info` only reads the PM table.
//
// Exists because the Strix Point parser fixture (core.tests/RyzenAdjFixtures.cs) is rebuilt from
// ryzenadj's printer, not captured: a non-elevated run on the HX 370 refused with "WinRing0 Err: Driver
// not loaded" (2026-09-24). The 30 s reassert decides whether to write from this parse, so the real
// table is worth having byte for byte. Run from an ELEVATED shell and paste the output into the fixture:
//   dotnet GpdForge.Service.dll --probe-tdp
// Processor power policy (plan F4 / roadmap H4). `--probe-power-policy` is read-only; the installer runs
// `--restore-power-policy` on -Restore and -Uninstall to put back the EPP / boost / max-state values
// captured before GPD Forge first wrote them. A CLI rather than a PowerShell copy of the logic so the
// restore that ships is the one core.tests exercises.
if (args.Contains("--probe-power-policy") || args.Contains("--restore-power-policy"))
{
    var policy = new PowerPolicyService(new SystemProcessRunner(), PowerPolicyPaths.Originals(DataRoot.Current));
    if (args.Contains("--restore-power-policy"))
    {
        var (restored, detail) = await policy.RestoreAsync(CancellationToken.None);
        Console.WriteLine(detail);
        Environment.ExitCode = restored || !policy.OriginalsCaptured ? 0 : 1;
        return;
    }
    var read = await policy.ReadAsync(CancellationToken.None);
    Console.WriteLine($"GPD Forge processor power policy probe (read-only). Active scheme: {read.Scheme ?? "(unreadable)"}");
    Console.WriteLine(read.Current is null ? $"  {read.Detail}" : $"  current: {PowerPolicyService.Describe(read.Current)}");
    Console.WriteLine($"  originals recorded: {policy.OriginalsCaptured}");
    return;
}

if (args.Contains("--probe-tdp"))
{
    string ryzenPath = Environment.GetEnvironmentVariable("GPDFORGE_RYZENADJ")
        ?? @"C:\Program Files\Motion Assistant\amd\ryzenadj.exe";
    Console.WriteLine($"GPD Forge TDP probe (read-only): {ryzenPath} --info");
    if (!File.Exists(ryzenPath))
    {
        Console.WriteLine("  ryzenadj not found (set GPDFORGE_RYZENADJ to its path).");
        return;
    }
    string info = await new SystemProcessRunner().RunAsync(ryzenPath, "--info", CancellationToken.None);
    Console.WriteLine("----- raw output (verbatim) -----");
    Console.Write(info);
    Console.WriteLine("----- end of raw output -----");
    var parsed = RyzenAdjOutput.Parse(info);
    Console.WriteLine($"  parsed STAPM LIMIT    = {parsed.StapmW?.ToString() ?? "(not found)"} W");
    Console.WriteLine($"  parsed PPT LIMIT FAST = {parsed.PptW?.ToString() ?? "(not found)"} W");
    Console.WriteLine($"  parsed PPT LIMIT SLOW = {parsed.PptSlowW?.ToString() ?? "(not found — not judged)"} W");
    Console.WriteLine($"  parsed THM LIMIT CORE = {parsed.TctlC?.ToString() ?? "(not found — not judged)"} °C");
    if (parsed.StapmW is null || parsed.PptW is null)
        Console.WriteLine("  Unreadable: the 30 s reassert would do nothing with this. Not elevated? (WinRing0 needs it.)");
    return;
}

// Read-only telemetry probe: `dotnet run -- --probe`. No hosting, no hardware writes.
if (args.Contains("--probe"))
{
    using var probe = new WmiTelemetryService();
    var s = await probe.ReadAsync(CancellationToken.None);
    Console.WriteLine("GPD Forge telemetry probe (read-only, WMI):");
    Console.WriteLine($"  cpuTempC   = {s.CpuTempC:F1}");
    Console.WriteLine($"  cpuClock   = {(s.CpuClockMhz is int mhz ? mhz + " MHz" : "n/a (static base clock, or no sensor)")}");
    Console.WriteLine($"  battery    = {s.BatteryPct}%");
    Console.WriteLine($"  ac         = {s.AcConnected}");
    Console.WriteLine($"  dischargeW = {s.DischargeW:F1}");
    Console.WriteLine($"  packageW   = {s.PackageW}  (n/a — needs broker)");
    Console.WriteLine($"  fanRpm     = {s.FanRpm}  (n/a — needs broker)");
    Console.WriteLine($"  fps        = {s.Fps}  (n/a — needs PresentMon)");
    return;
}

// Read-only probe WITH LibreHardwareMonitor sensors (needs elevation for the driver): shows
// real package watts / temps / fan RPM. `dotnet run -- --probe-hw` from an elevated shell.
if (args.Contains("--probe-hw"))
{
    using var sensors = new LhmHardwareSensors();
    using var telemetry = new WmiTelemetryService(sensors);
    var s = await telemetry.ReadAsync(CancellationToken.None);
    Console.WriteLine("GPD Forge telemetry probe (read-only, WMI + LibreHardwareMonitor):");
    Console.WriteLine($"  cpuTempC   = {s.CpuTempC:F1}");
    Console.WriteLine($"  packageW   = {s.PackageW:F1}");
    Console.WriteLine($"  gpuTempC   = {s.GpuTempC:F1}");
    Console.WriteLine($"  fanRpm     = {s.FanRpm}");
    Console.WriteLine($"  cpuClock   = {(s.CpuClockMhz is int mhz ? mhz + " MHz" : "n/a (static base clock, or no sensor)")}");
    Console.WriteLine($"  battery    = {s.BatteryPct}%   ac = {s.AcConnected}");
    Console.WriteLine("  (0s here usually mean the sensor needs elevation or isn't exposed on this device.)");
    return;
}

// READ-ONLY EC fan probe (needs elevation for PawnIO). Reads the RPM register once with NO
// control writes, so it cannot change fan state. `dotnet run -- --probe-ec` from an elevated shell.
if (args.Contains("--probe-ec"))
{
    var r = GpdForge.Fan.GpdFanReader.ProbeRpm();
    Console.WriteLine("GPD Forge EC fan probe (READ-ONLY, no control writes):");
    Console.WriteLine($"  board detect : vendor='{r.Vendor}' product='{r.Product}' version='{r.BoardVersion}'");
    if (r.Device is null)
    {
        Console.WriteLine($"  matched      : (none) - {r.Error}");
    }
    else
    {
        Console.WriteLine($"  matched      : {r.Device.BoardName} (slot {r.Device.Slot}, RpmRead 0x{r.Device.RpmRead:X4}, PwmMax {r.Device.PwmMax})");
        if (r.Error is not null) Console.WriteLine($"  ERROR        : {r.Error}");
        else
        {
            Console.WriteLine($"  fan RPM      : {r.RpmPure}");
            if (r.RpmPure is 0)
                Console.WriteLine("  (0 = likely needs an enable/init write, which this probe does NOT do. Stays gated.)");
            else
                Console.WriteLine("  -> RPM register map VERIFIED read-only on this device.");
        }
    }
    return;
}

// Diagnostic (no elevation, metadata only): what PawnIO/EC types + resources does the bundled
// LibreHardwareMonitorLib expose. Used to bind the EC port to the right API.
if (args.Contains("--probe-ec-types"))
{
    // Body lives in core/System/EcTypeProbe.cs so that Main does not reference the LHM assembly.
    // Inline, the JIT resolved it while compiling Main and a Smart-App-Control block on that DLL
    // killed EVERY entry point at startup, including the driverless ones. See that file.
    EcTypeProbe.Run();
    return;
}

// GATED fan-WRITE probe (the PARENT runs this manually, on-device, elevated, to validate the manual
// PWM duty write sequence against real hardware — see core/Fan/GpdFanController.cs). Requires BOTH
// GPDFORGE_ENABLE_FAN_CONTROL=1 (this project's extra opt-in for fan WRITES specifically, on top of
// the general hardware gate) and elevation (the PawnIO EC driver). Sets a manual duty, prints the
// read-back + RPM, then AUTOMATICALLY restores AUTOMATIC after a 5s dwell so a probe run and
// forgotten never leaves the fan pinned in manual. `dotnet run -- --probe-fan-set 128` (0-255).
if (args.Contains("--probe-fan-set"))
{
    if (!FanControlPolicy.IsEnvironmentGateOpen())
    {
        Console.WriteLine("--probe-fan-set refused: set BOTH GPDFORGE_ENABLE_HARDWARE=1 and GPDFORGE_ENABLE_FAN_CONTROL=1 (and run elevated) to allow this probe to write the EC.");
        return;
    }
    int flagIdx = Array.IndexOf(args, "--probe-fan-set");
    if (flagIdx < 0 || flagIdx + 1 >= args.Length || !int.TryParse(args[flagIdx + 1], out int requestedDuty))
    {
        Console.WriteLine("Usage: --probe-fan-set <0-255>");
        return;
    }
    var (fsVendor, fsProduct, fsVersion) = GpdForge.Fan.GpdFanReader.DetectBoard();
    var fsDevice = GpdForge.Fan.GpdDeviceDb.MatchBoard(fsVendor, fsProduct, fsVersion);
    if (fsDevice is null)
    {
        Console.WriteLine($"GPD Forge fan-set probe: no matching board for '{fsVendor}/{fsProduct}/{fsVersion}'.");
        return;
    }
    Console.WriteLine($"GPD Forge fan-set probe (GATED — WRITES the EC): {fsDevice.BoardName}, requested duty {requestedDuty} (0-255 user scale).");
    Console.WriteLine("This drives the REAL fan. It will restore AUTOMATIC after a 5s dwell — let it finish.");
    using (var controller = new GpdForge.Fan.GpdFanController(fsDevice))
    {
        bool verified = controller.SetManualDuty(requestedDuty);
        int? readBack = controller.ReadDuty();
        var rpm = GpdForge.Fan.GpdFanReader.ProbeRpm(fsVendor, fsProduct, fsVersion);
        Console.WriteLine($"  verified      : {verified}");
        Console.WriteLine($"  duty read-back: {(readBack?.ToString() ?? "(none)")} (0-255 user scale)");
        Console.WriteLine($"  fan RPM       : {(rpm.RpmPure?.ToString() ?? rpm.Error ?? "(unknown)")}");
        Console.WriteLine("  dwelling 5s before restoring AUTOMATIC...");
        await Task.Delay(5000);
        controller.SetAuto();
        Console.WriteLine("  restored AUTOMATIC (manual_control_enable = 0).");
    }
    return;
}

// Force AUTOMATIC fan control (GATED — writes the EC). The parent's tool to bail a stuck manual
// state back to firmware control. `dotnet run -- --probe-fan-auto` from an elevated shell.
if (args.Contains("--probe-fan-auto"))
{
    if (!FanControlPolicy.IsEnvironmentGateOpen())
    {
        Console.WriteLine("--probe-fan-auto refused: set BOTH GPDFORGE_ENABLE_HARDWARE=1 and GPDFORGE_ENABLE_FAN_CONTROL=1 (and run elevated) to allow this probe to write the EC.");
        return;
    }
    var (faVendor, faProduct, faVersion) = GpdForge.Fan.GpdFanReader.DetectBoard();
    var faDevice = GpdForge.Fan.GpdDeviceDb.MatchBoard(faVendor, faProduct, faVersion);
    if (faDevice is null)
    {
        Console.WriteLine($"GPD Forge fan-auto probe: no matching board for '{faVendor}/{faProduct}/{faVersion}'.");
        return;
    }
    using var autoController = new GpdForge.Fan.GpdFanController(faDevice);
    autoController.SetAuto();
    Console.WriteLine($"GPD Forge fan-auto probe: {faDevice.BoardName} — wrote manual_control_enable = 0 (AUTOMATIC).");
    return;
}

// Read-only display probe: current brightness via WMI.
if (args.Contains("--probe-display"))
{
    var d = new DisplayService();
    Console.WriteLine("GPD Forge display probe (WMI):");
    Console.WriteLine($"  brightness = {d.GetBrightness()?.ToString() ?? "(not available)"}");
    return;
}

// Read-only focus probe: which app is in front, and which mode it resolves to. No elevation needed.
if (args.Contains("--probe-focus"))
{
    var fg = new Win32ForegroundApp();
    var engine = new FocusProfileEngine();
    var cur = fg.Current();
    Console.WriteLine("GPD Forge focus probe (read-only):");
    Console.WriteLine($"  foreground process : {cur ?? "(none)"}");
    Console.WriteLine($"  resolves to mode   : {engine.Resolve(cur, acConnected: true)}  (AC assumed)");
    Console.WriteLine("  (default rules: ollama/lmstudio->ai, steam/emulators->gaming, else windows/battery)");
    return;
}

// Read-only standby diagnostics (powercfg). Some entries need elevation for full detail.
if (args.Contains("--probe-standby"))
{
    var doctor = new StandbyDoctor(
        new SystemProcessRunner(),
        new ClosedLoopTdpController(new StubTdpBackend(), new SystemDelay()),
        new StubFanController());
    var report = await doctor.DiagnoseAsync(CancellationToken.None);
    Console.WriteLine("GPD Forge standby probe (read-only):");
    Console.WriteLine($"  last wake reason : {report.LastWakeReason ?? "(not available)"}");
    Console.WriteLine($"  sleep blockers   : {(report.SleepBlockers.Count == 0 ? "(none)" : report.SleepBlockers.Count.ToString())}");
    foreach (var b in report.SleepBlockers) Console.WriteLine($"    - {b}");
    return;
}

// Modern Standby forensics. `--probe-sleepstudy <file.html>` re-reads an existing report instead of
// generating one, which is how the parser gets exercised against a real multi-megabyte report
// without needing elevation.
if (args.Contains("--probe-sleepstudy"))
{
    var idx = Array.IndexOf(args, "--probe-sleepstudy");
    var file = idx + 1 < args.Length && !args[idx + 1].StartsWith("--") ? args[idx + 1] : null;

    SleepStudyOutcome outcome;
    if (file is not null)
        outcome = File.Exists(file)
            ? new SleepStudyOutcome(true, null, SleepStudyParser.Parse(await File.ReadAllTextAsync(file)))
            : new SleepStudyOutcome(false, $"no such report: {file}", null);
    else
        outcome = await new SleepStudyProbe(new SystemProcessRunner()).RunAsync(7, CancellationToken.None);

    Console.WriteLine("GPD Forge sleep study probe (read-only):");
    if (!outcome.Available)
    {
        Console.WriteLine($"  unavailable: {outcome.Error}");
        return;
    }

    var study = outcome.Report!;
    Console.WriteLine($"  sessions parsed  : {study.Sessions.Count}");

    var worst = study.WorstDrain;
    Console.WriteLine(worst is null
        ? "  worst drain      : (no session with a measurable discharge)"
        : $"  worst drain      : {worst.DrainMilliwatts:F0} mW ({worst.DrainPctPerHour:F2} %/h) over {worst.Duration.TotalHours:F2} h from {worst.EntryAt.ToLocalTime():yyyy-MM-dd HH:mm} [{worst.Type}]");

    foreach (var b in study.Bugchecks)
        Console.WriteLine($"  BUGCHECK         : {b.EntryAt.ToLocalTime():yyyy-MM-dd HH:mm}  stop code {b.BugcheckCode ?? "(unknown)"}");

    foreach (var f in study.FailedResumes)
        Console.WriteLine($"  failed resume    : {f.Type} at {f.EntryAt.ToLocalTime():yyyy-MM-dd HH:mm} for {f.Duration.TotalHours:F2} h — next session was an abnormal shutdown");

    Console.WriteLine($"  abnormal shutdowns: {study.AbnormalShutdowns.Count}");
    return;
}

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,   // find wwwroot next to the binary, not the service CWD
});

builder.Services.AddWindowsService(options => options.ServiceName = "GPD Forge");
// CORS: an explicit allowlist, not AllowAnyOrigin.
//
// Until 2026-09-02 this was `AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()`, and the hole was
// demonstrated against the running service before it was closed: a preflight sent with
// `Origin: https://evil.example.com` for `POST /tdp` returned 204 with `Access-Control-Allow-Origin: *`
// and `Access-Control-Allow-Methods: POST`, and `GET /audit` answered 200 with the same header — so
// any page the user happened to be visiting could set power limits, trigger a panic cool, and READ
// this machine's hardware audit log, against a daemon running as SYSTEM.
//
// ⚠️ What this does NOT do, stated plainly so nobody mistakes it for authentication: CORS is enforced
// by browsers. It stops "a web page the user visited", which is the vector that existed here. It does
// nothing about a local process, which can still reach loopback and call every route. Whether that
// needs a token is a separate decision, recorded rather than assumed — see docs/api.md.
//
// The first-party surfaces are NOT in this list because they do not need to be: the panel and the
// overlay are served by this daemon from wwwroot, so they are same-origin and CORS never applies.
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(
        // The Tauri desktop shell. Its page origin is tauri.localhost, not the daemon's, so the
        // shell's fetches ARE cross-origin. Both schemes: Windows serves http today, and a WebView2
        // configuration change to https must not silently break the app.
        "http://tauri.localhost",
        "https://tauri.localhost",
        // Development and E2E. Ports are strictPort in ui/vite.config.ts (5188 dev, 4173 preview),
        // and both host spellings are listed because 127.0.0.1 and localhost are different origins
        // to CORS — omitting one produces a failure that looks like a bug in the app.
        "http://localhost:5188", "http://127.0.0.1:5188",
        "http://localhost:4173", "http://127.0.0.1:4173")
    .AllowAnyHeader()
    .AllowAnyMethod()));

// Enums go out as their NAMES, not their ordinals. Without this, System.Text.Json serialized
// AlertSeverity.Aviso as `1`, while the mock daemon, docs/api.md and ui/src/types.ts all agree the
// wire format is "Aviso". The UI called severity.toLowerCase() on a number, React threw during
// render, and with no boundary the whole app unmounted - the window went blank and nothing was
// clickable. An ordinal is also a worse contract: reordering an enum member would silently change
// the meaning of stored alerts.
builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter()));

// Hardware subsystems. Phase-0/1 wiring; real backends land in later phases.
builder.Services.AddSingleton<IBroker, NullBroker>();
builder.Services.AddSingleton<IDelay, SystemDelay>();

// TDP backend: SAFE by default. The real RyzenAdj backend (which writes to the SMU) is only
// wired when GPDFORGE_ENABLE_HARDWARE=1 AND the service runs elevated. Otherwise a stub that
// never touches hardware. This is the metal-access gate.
bool enableHardware = Environment.GetEnvironmentVariable("GPDFORGE_ENABLE_HARDWARE") == "1";
TdpBackendRegistration.Register(builder.Services, enableHardware,
    Environment.GetEnvironmentVariable("GPDFORGE_TDP_BACKEND"),
    Environment.GetEnvironmentVariable("GPDFORGE_RYZENADJ"));
// The fixed GPU clock (core/Gpu/GpuClock.cs) rides the same backend; remembered per boot.
builder.Services.AddSingleton(sp => new GpuClockService(
    sp.GetRequiredService<IGpuClockControl>(), new GpuClockStore(DataRoot.Current)));
if (enableHardware)
{
    // Read-only richer sensors (package watts, temps). LHM loads its own read-only driver.
    builder.Services.AddSingleton<IHardwareSensors, IsolatedHardwareSensors>();
    // Real GPD fan RPM via the PawnIO EC read (LHM doesn't expose it). Read-only, keeps one port open.
    builder.Services.AddSingleton<GpdForge.Fan.IFanRpm, GpdForge.Fan.PawnIoFanRpm>();
}
else
{
    builder.Services.AddSingleton<ITdpBackend, StubTdpBackend>();
}

// FPS telemetry, behind its OWN gate. Frame timing is an ETW capability with nothing in common with
// the MSR/EC access above, and the hardware path is physically validated — a PresentMon failure must
// not be able to take it down. Not registering the probe is a supported state: WmiTelemetryService
// takes it as a nullable constructor parameter and simply reports fps 0.
if (Environment.GetEnvironmentVariable("GPDFORGE_ENABLE_FPS") == "1")
{
    var presentMon = PresentMonFrameRateProbe.Locate();
    if (presentMon is not null)
    {
        // The reading follows the foreground app, then the user's app rules (FrameTarget). One probe
        // instance serves both views of it: the FPS summary and the 10 s frame-time buffer (plan F2).
        builder.Services.AddSingleton(sp => new PresentMonFrameRateProbe(
            presentMon,
            sp.GetService<ILogger<PresentMonFrameRateProbe>>(),
            sp.GetService<IForegroundApp>(),
            sp.GetService<IAppRuleStore>()));
        builder.Services.AddSingleton<IFrameRateProbe>(sp => sp.GetRequiredService<PresentMonFrameRateProbe>());
        builder.Services.AddSingleton<IFrameTimeSource>(sp => sp.GetRequiredService<PresentMonFrameRateProbe>());
    }
    // else: PresentMon is not installed. Left unregistered on purpose — fps stays 0 ("n/a") rather
    // than the service failing to start over an optional sensor.
}

// Gated fan (PWM duty) WRITE control: fan writes are riskier than a read (commanding the wrong duty
// is an immediate physical risk), so they require a SECOND, separate opt-in on top of the general
// hardware gate — GPDFORGE_ENABLE_HARDWARE=1 alone is not enough. Even with both set, an unmatched
// board falls back to the honest no-op (never guesses at a register map). See
// core/Fan/GpdFanController.cs for the write sequence + safety floor.
bool enableFanControl = FanControlPolicy.IsEnvironmentGateOpen();
// Every hardware write this daemon performs is recorded here. Specified with the broker in Phase 1
// and never built until 2026-08-30; when a handheld runs hot or wakes up odd, "GPD Forge did nothing"
// should be a fact rather than a claim — especially on a machine where MotionAssistant, GPD Tool and
// Adrenalin all write to the same hardware.
builder.Services.AddSingleton<HardwareAuditLog>();

if (enableFanControl)
{
    var (fcVendor, fcProduct, fcVersion) = GpdForge.Fan.GpdFanReader.DetectBoard();
    var fcDevice = GpdForge.Fan.GpdDeviceDb.MatchBoard(fcVendor, fcProduct, fcVersion);
    if (fcDevice is not null)
    {
        builder.Services.AddSingleton<GpdForge.Fan.IGpdFanController>(sp => new AuditingGpdFanController(
            new GpdForge.Fan.GpdFanController(fcDevice, logger: sp.GetService<ILogger<GpdForge.Fan.GpdFanController>>()),
            sp.GetRequiredService<HardwareAuditLog>()));
    }
    else
    {
        // Decorated even when it is a no-op: a refused write is exactly the thing worth having a
        // record of, and an audit log with holes in it is not one.
        builder.Services.AddSingleton<GpdForge.Fan.IGpdFanController>(sp => new AuditingGpdFanController(
            new GpdForge.Fan.NoOpGpdFanController(), sp.GetRequiredService<HardwareAuditLog>()));
    }
}
else
{
    builder.Services.AddSingleton<GpdForge.Fan.IGpdFanController>(sp => new AuditingGpdFanController(
        new GpdForge.Fan.NoOpGpdFanController(), sp.GetRequiredService<HardwareAuditLog>()));
}

builder.Services.AddSingleton<TdpState>();
// Which PM-table rows judge "the write held". ONE instance for the closed loop and the 30 s reassert, so
// a slow/Tctl row this APU turns out not to report stops being judged by both at once
// (core/Tdp/TdpReadbackRule.cs, audit round 3).
builder.Services.AddSingleton<TdpReadbackRule>();
// Outermost: one write at a time (core/Tdp/SerializedTdpController.cs). Five writers run on their
// own threads, and two overlapping closed loops fight retry by retry; the 30 s reassert also needs
// its "nothing wrote since I read" check to be atomic with its write.
builder.Services.AddSingleton(sp => new SerializedTdpController(new AuditingTdpController(
    ActivatorUtilities.CreateInstance<ClosedLoopTdpController>(sp),
    sp.GetRequiredService<HardwareAuditLog>(),
    sp.GetRequiredService<TdpState>(),
    // The backend NAME travels to the wire because GET /tdp is otherwise unreadable: with the
    // hardware gate closed StubTdpBackend echoes back whatever it was handed, so every write
    // "verifies". Reporting verified:true without saying the backend is a stub is a liar with a
    // timestamp — resolved from the registered backend rather than from the gate variable, so it
    // describes what is actually wired.
    TdpBackendRegistration.Name(sp.GetRequiredService<ITdpBackend>())),
    sp.GetRequiredService<TdpState>()));
builder.Services.AddSingleton<ITdpController>(sp => sp.GetRequiredService<SerializedTdpController>());
builder.Services.AddSingleton<IFanController, StubFanController>();
// Telemetry: ONE hardware reader, ONE loop reading it. WmiTelemetryService is registered as the
// reader, and the only thing that resolves it is TelemetrySampler; every endpoint and worker takes
// ITelemetrySource and reads the sampler's last reading (TelemetrySamplerTests enforce both halves).
// Until 2026-09-24 six callers each did a full ~100–140 ms read on their own timers.
builder.Services.AddSingleton<ITelemetryService, WmiTelemetryService>();
builder.Services.AddSingleton<TelemetrySampler>();
builder.Services.AddSingleton(sp => new ServiceWatchdog(sp.GetRequiredService<ITelemetrySource>(),
    sp.GetService<ILogger<ServiceWatchdog>>(), monitorFan: enableFanControl));
builder.Services.AddHostedService(sp => sp.GetRequiredService<ServiceWatchdog>());
builder.Services.AddSingleton<ITelemetrySource>(sp => sp.GetRequiredService<TelemetrySampler>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<TelemetrySampler>());
// Standby Doctor: powercfg diagnostics plus a MEASURED overnight drain. The sampler runs
// continuously because a drain figure needs a battery reading from *before* the suspend — there is
// no way to reconstruct one afterwards.
// Registered rather than left to the constructor default: both the drain sampler and the resume
// worker need the same sleep-excluding clock, and an unregistered interface here would leave them
// silently depending on the DI container honouring optional parameters.
builder.Services.AddSingleton<IUnbiasedClock, Win32UnbiasedClock>();
builder.Services.AddSingleton<ResumeTdpGuard>();
builder.Services.AddSingleton<IStandbyService, StandbyService>();
builder.Services.AddHostedService<StandbyDrainWorker>();
// ...and the restore that used to wait for someone to press a button. The EC comes back from a
// suspend uninitialized whether or not the panel is open, so the resume is detected and repaired
// without a human: see core/Standby/ResumeRestoreWorker.cs.
builder.Services.AddHostedService<ResumeRestoreWorker>();
// The sleep study is what explains a machine that slept and never came back — but it costs tens of
// seconds and ~9 MB per run, so it is sampled on a slow cadence into a cache that GET /standby reads.
builder.Services.AddSingleton<SleepStudyCache>();
// The last resume-restore step that had no backend. Registered unconditionally: it only ever acts on
// a controller node Windows itself reports as faulted, so on a healthy wake it reads and does nothing.
builder.Services.AddSingleton<IHidDeviceEnumerator, WmiHidDeviceEnumerator>();
// Built by hand rather than by convention: IProcessRunner is only registered when the hardware gate
// is open (see below), and a required constructor dependency that is sometimes absent would stop the
// whole daemon from starting rather than degrade this one step. pnputil is an in-box command and the
// enumeration is read-only, so neither half belongs behind that gate.
builder.Services.AddSingleton(sp => new HidReenumerator(
    sp.GetRequiredService<IHidDeviceEnumerator>(),
    sp.GetService<IProcessRunner>() ?? new SystemProcessRunner(),
    sp.GetService<ILogger<HidReenumerator>>()));
builder.Services.AddHostedService<SleepStudyWorker>();
// Persisted (core/Profiles/ModeStore.cs): ForgeWorker writes the active mode's TDP at start, so after a
// restart the active mode must be the one the user picked, not an in-memory `windows`.
builder.Services.AddSingleton(sp => new ModeState(new ModeStore(DataRoot.Current),
    sp.GetService<ILogger<ModeState>>(), manualOnly: true));
builder.Services.AddSingleton(sp => new ModePresetStore(DataRoot.Current, sp.GetService<ILogger<ModePresetStore>>()));
builder.Services.AddSingleton<TelemetryHistory>();

// Agents / AI mode: anti-Modern-Standby during inference (REAL — an unprivileged, fully reversible
// Win32 power request, so it is NOT gated behind GPDFORGE_ENABLE_HARDWARE; see
// core/Ai/AntiStandbyService.cs) + VRAM/UMA advisory (read-only WMI; no write path exists, so it
// stays advisory-only; see core/Ai/VramAdvisor.cs).
builder.Services.AddSingleton<IExecutionStateSink, Win32ExecutionStateSink>();
builder.Services.AddSingleton<AntiStandbyService>();
builder.Services.AddSingleton<IVramReader, WmiVramReader>();
builder.Services.AddSingleton<AiState>();

// AMD GPU profiles. The daemon deliberately holds NO ADLX handle and never calls it.
//
// It used to. On 2026-08-30 that crashed the service with an access violation
// (0xc0000005 in AdlxSettings.SetEnabled) moments after install, taking TDP and fan control down
// with it. Two mistakes compounded: the daemon still applied GPU profiles through ProfileApplier —
// leftover from before the agent existed — and GpuProfileService built its OWN AdlxInterop whose
// Dispose calls ADLXTerminate, which invalidates every ADLX object in the PROCESS. The other
// handle's pointers became invalid memory and the next call walked into it. That is precisely the
// ADLX_ORPHAN_OBJECTS condition the SDK warns about.
//
// The lesson that generalises: an AccessViolationException is NOT catchable in .NET. The try/catch
// around those interop calls reads like containment and provides none — the process simply dies.
// The only real containment is to not make the call, which is why every ADLX call now lives in the
// user-session agent (where it must be anyway, session 0 cannot reach ADLX) and the daemon merely
// stores what the agent reports.
builder.Services.AddSingleton<GpuAgentState>();
// SystemProcessRunner was never registered: types took it as an optional constructor argument and
// quietly got null. HibernateService needs it for real, and a missing registration is a runtime
// failure rather than a build one — this endpoint returned 500 until the host was actually started.
builder.Services.AddSingleton<IProcessRunner, SystemProcessRunner>();
builder.Services.AddSingleton<HibernateService>();
// Processor power policy per mode (plan F4 / roadmap H4). The service is always there so GET
// /power-policy can report what Windows holds; the worker that WRITES it sits behind the hardware gate
// like every other write — a dev run or the contract suite must never re-tune the machine's scheme.
builder.Services.AddSingleton(sp => new PowerPolicyService(
    sp.GetRequiredService<IProcessRunner>(),
    PowerPolicyPaths.Originals(DataRoot.Current),
    sp.GetRequiredService<HardwareAuditLog>(),
    sp.GetService<ILogger<PowerPolicyService>>()));
if (enableHardware) builder.Services.AddHostedService<PowerPolicyWorker>();
builder.Services.AddSingleton(new PowerInputMonitor(PowerInputMonitor.ReadWindows));
builder.Services.AddSingleton<GpuDesiredState>();

// Battery health — how much of the pack's factory capacity survives. Not behind the hardware gate:
// full-charge capacity is a plain WMI read and design capacity comes from `powercfg /batteryreport`,
// the same trust level as the sleep study. Nothing here writes to the battery, and nothing can —
// see docs/adr and GET /battery/charge-limit for why a charge threshold is a different matter.
builder.Services.AddSingleton<IDesignCapacitySource>(sp => new PowercfgDesignCapacitySource(
    sp.GetRequiredService<IProcessRunner>(),
    logger: sp.GetService<ILogger<PowercfgDesignCapacitySource>>()));
builder.Services.AddSingleton<IBatteryHealthProbe>(sp => new WmiBatteryHealthProbe(
    sp.GetRequiredService<IDesignCapacitySource>(),
    sp.GetService<ILogger<WmiBatteryHealthProbe>>()));
builder.Services.AddSingleton<IBatteryHealthStore>(_ => new FileBatteryHealthStore(DataRoot.Current));
builder.Services.AddSingleton<BatteryHealthHistory>();
builder.Services.AddHostedService<BatteryHealthSampler>();

// Charge guard — counts hours spent plugged in at a high state of charge, and optionally holds a
// cooler ceiling while that happens. It cannot stop the charge: the threshold is an EC/BIOS value
// with no verified path on this board (see GET /battery/charge-limit), so this attacks the half of
// lithium ageing that IS reachable, which is the temperature. Evaluated by ForgeWorker.
builder.Services.AddSingleton<IChargeGuardStore>(_ => new FileChargeGuardStore(DataRoot.Current));
builder.Services.AddSingleton<ChargeGuardService>();

// P3.3 — the UMA split stays BIOS-only, but the reading is persisted so a change can be CONFIRMED
// across a reboot instead of assumed. A read plus a small local file, so not behind the hardware gate.
//
// These registrations were lost on 2026-08-30 when the GPU DI block above was removed and the cut
// took the lines below it as well. Nothing failed at build time and every unit test stayed green,
// because none of them start the web host: ASP.NET could not construct the /ai endpoint, endpoint
// routing threw, and EVERY request returned 500 — including /health. Caught by verify-install, which
// is exactly what that step is for.
builder.Services.AddSingleton<IBootClock, WmiBootClock>();
builder.Services.AddSingleton<IVramHistoryStore>(sp => new FileVramHistoryStore());
builder.Services.AddSingleton<VramHistory>();

// P3.2 — keep the machine awake for inference GPD Forge did NOT start. Not behind
// GPDFORGE_ENABLE_HARDWARE: SetThreadExecutionState is an unprivileged, self-cleaning power request.
// Ships OBSERVE-ONLY; it only takes a real hold when GPDFORGE_INFERENCE_HOLD=1.
var inferenceHold = InferenceHoldOptions.FromEnvironment();
builder.Services.AddSingleton(inferenceHold);
builder.Services.AddSingleton(new InferenceHoldState(inferenceHold));
builder.Services.AddSingleton<IProcessCpuSampler, SystemProcessCpuSampler>();
builder.Services.AddHostedService<InferenceHoldWorker>();

builder.Services.AddSingleton<JobsState>();   // holds an anti-standby lock while a job is "running"
builder.Services.AddSingleton<IPowerControllerDetector, ProcessPowerControllerDetector>();
// What should be in force when no transient owner holds TDP: the mode's preset, or the value POST /tdp
// set by hand, which lives until the mode changes (ProfileApplier ends it). The guardian's restore,
// the resume restore and the throttle ceiling all resolve through it — see core/Profiles/TdpIntent.cs.
builder.Services.AddSingleton<TdpIntent>();
builder.Services.AddSingleton<ProfileApplier>();
// The 30 s readback that keeps the last write in force, and writes only when the limits moved
// (core/Tdp/TdpReasserter.cs). ForgeWorker calls it from its tick; it yields to rival controllers.
builder.Services.AddSingleton<TdpReasserter>();
builder.Services.AddSingleton<DisplayService>();

// Display domain extensions: refresh-rate switching + night mode (gamma ramp) are REAL, unprivileged
// OS-level APIs (no EC/BIOS), so they are NOT gated. Tablet mode writes a system-wide registry value
// (see TabletModeService.cs) so, like the TDP backend above, it only WRITES when
// GPDFORGE_ENABLE_HARDWARE=1 — reads always work. Keyboard backlight has no known safe write path at
// all (EC-controlled, same blocked path as the fan) and stays advisory-only unconditionally.
builder.Services.AddSingleton<IDisplayModeSource, Win32DisplayModeSource>();
builder.Services.AddSingleton<RefreshRateService>();
builder.Services.AddSingleton<IGammaRampSink, Win32GammaRampSink>();
builder.Services.AddSingleton<NightModeService>();
builder.Services.AddSingleton<ITabletModeRegistry, WindowsTabletModeRegistry>();
builder.Services.AddSingleton(sp => new TabletModeService(
    sp.GetRequiredService<ITabletModeRegistry>(), enableHardware, sp.GetService<ILogger<TabletModeService>>()));
builder.Services.AddSingleton<KeyboardBacklightService>();

// Advanced (hardware-gated) controls: LED/RGB, battery charge limit, undervolt/Curve Optimizer.
// All three follow the same honesty stance as TabletModeService/KeyboardBacklightService above:
// real pure validators/encoders (unit-tested), a real injectable write-attempt interface where one
// conceptually exists (LED, charge limit), and applied:false + an advisory whenever there is no
// verified path to actually reach the hardware — which today is unconditionally true for all three
// on this HX370 (see each service's file header for specifics). Never a blind EC/registry/SMU write.
builder.Services.AddSingleton<ILedHidWriter, HidLedWriter>();
builder.Services.AddSingleton(sp => new LedService(
    sp.GetRequiredService<ILedHidWriter>(), enableHardware, sp.GetService<ILogger<LedService>>()));
builder.Services.AddSingleton<IChargeLimitBackend, UnavailableChargeLimitBackend>();
builder.Services.AddSingleton(sp => new ChargeLimitService(
    sp.GetRequiredService<IChargeLimitBackend>(), enableHardware, sp.GetService<ILogger<ChargeLimitService>>()));
builder.Services.AddSingleton(sp => new CurveOptimizerService(enableHardware, sp.GetService<ILogger<CurveOptimizerService>>()));

// The fan preference is restored from disk: in memory only, every reboot or reinstall handed the
// fan back to firmware. /panic's Aggressive is deliberately NOT saved — it is an emergency, not a
// preference.
builder.Services.AddSingleton(_ => new FanPreferenceStore(DataRoot.Current));
builder.Services.AddSingleton(sp =>
{
    var saved = sp.GetRequiredService<FanPreferenceStore>().Read();
    return new FanState(saved);
});
builder.Services.AddSingleton<FanControlState>();
builder.Services.AddSingleton<BatteryService>();
builder.Services.AddSingleton<IProcessSuspender, NtProcessSuspender>();
builder.Services.AddSingleton<FreezerService>(sp =>
    new FreezerService(sp.GetRequiredService<IProcessSuspender>(), lister: null, logger: sp.GetService<ILogger<FreezerService>>()));
builder.Services.AddSingleton<FpsTdpController>();
builder.Services.AddSingleton<AutoFpsState>();
builder.Services.AddSingleton<GuardianService>();
builder.Services.AddSingleton<IAlertClock, SystemAlertClock>();
builder.Services.AddSingleton<AlertStore>(sp =>
{
    return new AlertStore(DataRoot.Current, sp.GetRequiredService<IAlertClock>());
});
builder.Services.AddSingleton<AlertService>();

// Auto-tuner: sweeps STAPM and picks the best point for a goal (max fps / best efficiency / hold a
// target fps). ForgeWorker steps the sweep each tick; TunerState just holds config + recorded
// points (see core/Tuner/). Not gated behind GPDFORGE_ENABLE_HARDWARE — it only ever applies TDP
// through the same ITdpController every other feature here already uses.
builder.Services.AddSingleton<TunerState>();

// Update checker: read-only GitHub REST call with a short timeout, degrades to "no update" on any
// failure (see core/Update/). Not a hardware/BIOS write, so NOT gated behind GPDFORGE_ENABLE_HARDWARE.
builder.Services.AddSingleton<ILatestReleaseSource, GitHubReleaseSource>();
// The running version comes from the assembly, not from a literal. Handing it in explicitly is what
// makes "is there an update?" a real comparison rather than a comparison against a forgotten constant.
builder.Services.AddSingleton(sp => new UpdateService(
    sp.GetRequiredService<ILatestReleaseSource>(),
    GpdForge.Build.BuildInfo.Current.Version));

// Migration + per-power-source config: reading MotionAssistant's saved profiles is read-only
// filesystem access (same trust level as the WMI reads above), so it is NOT gated behind
// GPDFORGE_ENABLE_HARDWARE.
builder.Services.AddSingleton<IIniFileSource, FileIniSource>();
builder.Services.AddSingleton(sp => new PowerSourceState(DataRoot.Current, sp.GetService<ILogger<PowerSourceState>>()));

// Play sessions: one row per stretch during which an app actually presented frames. The recorder
// takes IFrameRateProbe as a NULLABLE dependency on purpose — when the FPS gate above is closed the
// probe is unregistered, GetService returns null, and the recorder honestly records nothing rather
// than inventing sessions out of "a game was probably running" (see core/Sessions/SessionModels.cs).
// Forge Advisor (plan F3): the per-game thermal ceiling the worker learns from the guardian, and the
// dismissed / applied record. Both persist beside the other state files.
builder.Services.AddSingleton(_ => new ThermalCeilingLearner(DataRoot.Current));
builder.Services.AddSingleton(_ => new AdvisorService(DataRoot.Current));
builder.Services.AddSingleton(_ => new SessionStore(DataRoot.Current));
builder.Services.AddSingleton(sp => new SessionRecorder(
    sp.GetRequiredService<SessionStore>(),
    sp.GetService<IFrameRateProbe>(),
    logger: sp.GetService<ILogger<SessionRecorder>>(),
    frameTimes: sp.GetService<IFrameTimeSource>(),
    mode: () => sp.GetRequiredService<ModeState>().Active,
    frameCap: () => sp.GetRequiredService<GpuDesiredState>().FrameCapFps));
// /history and the session tracker are fed by the SAMPLER, one row per published sample
// (core/History/SampleRecorder.cs). ForgeWorker fed them from its tick, which skips any sample
// superseded while a ryzenadj write is in flight (audit round 3, 2026-09-24).
builder.Services.AddSingleton<ITelemetrySink, SampleRecorder>();

builder.Services.AddHostedService<ForgeWorker>();

// The fan's own loop: a fixed 1 s timer over the sampler's cached temperature, so a slow ryzenadj
// apply in ForgeWorker's tick can never delay a fan response (see core/Fan/FanWorker.cs). Always
// registered: IGpdFanController is the no-op stand-in whenever the fan gates are closed.
// It reads the active power mode each tick so `ai` runs the chosen curve sustained (ROADMAP Phase 3,
// the thermal half of ProfileShaper's flat power); it adds no write path the gates do not cover.
builder.Services.AddHostedService(sp => ActivatorUtilities.CreateInstance<FanWorker>(sp,
    (Func<bool>)(() => FanWorker.IsSustainedMode(sp.GetRequiredService<ModeState>().Active))));

// Manual release. Keep existing app rules editable, but do not drive mode or game overrides
// from the foreground, even on installs that retained GPDFORGE_AUTO_PROFILES=1.
const bool autoProfiles = false;

// The rule store is registered OUTSIDE that gate: the rules are user-owned data that must stay
// readable and editable even when nothing is applying them. Turning auto-switching off pauses the
// feature; it does not delete the user's rules or hide them from the UI.
builder.Services.AddSingleton<IAppRuleStore>(_ => new AppRuleStore(DataRoot.Current));

// Foreground detection is registered OUTSIDE the auto-profiles gate: it is a read-only query, and the
// FPS probe needs it to know whose frames to read even when mode switching is off. The installed
// service is in session 0, where the local Win32 query is always null, so the answer comes from the
// user-session agent while it reports (POST /session/foreground; core/Profiles/SessionForegroundApp.cs).
builder.Services.AddSingleton(_ => new SessionForegroundApp(new Win32ForegroundApp()));
builder.Services.AddSingleton<IForegroundApp>(sp => sp.GetRequiredService<SessionForegroundApp>());

// Per-game overrides (F1): the in-memory "which profile is in force" record behind GET /profiles/active,
// the fan layer that keeps a game's fan mode out of fan.json, and the applier the focus worker drives.
// Registered outside the gate so the endpoint answers ("nothing active") with auto-profiles off.
builder.Services.AddSingleton<FanOverride>();
builder.Services.AddSingleton<ActiveGameProfileState>();
// The cap a game profile owes back, on disk so a restart mid-game cannot leave the game's cap on the
// driver for good (F1 audit round 4). Replayed once at startup, below, whatever the auto-profiles gate.
builder.Services.AddSingleton(_ => new CapRestoreStore(DataRoot.Current));
// F5: a game's "freeze in background" list, frozen through the same FreezerService and thawed on every
// exit path; the PIDs are on disk while frozen, so a crash is recovered at the next start (below).
builder.Services.AddSingleton(_ => new FreezeRecordStore(DataRoot.Current));
builder.Services.AddSingleton(sp => new GameFreezer(sp.GetRequiredService<FreezerService>(),
    sp.GetRequiredService<IProcessSuspender>(), lister: null, sp.GetRequiredService<FreezeRecordStore>(),
    sp.GetService<ILogger<GameFreezer>>()));
builder.Services.AddSingleton<GameProfileApplier>();

// Bind the local API to loopback only (see docs/api.md — remote access is opt-in).
// Localhost only, port overridable. The port was hard-coded, which meant a second daemon could never
// be run beside the installed service — so an end-to-end check of a change required replacing the
// running one, elevation and all. Verifying against a throwaway instance is exactly the thing that
// should be easy. Still 127.0.0.1: this override is about which port, never about exposure.
var forgePort = Environment.GetEnvironmentVariable("GPDFORGE_PORT") is string p && int.TryParse(p, out var parsedPort)
    ? parsedPort
    : 8787;
builder.WebHost.UseUrls($"http://127.0.0.1:{forgePort}");

var app = builder.Build();

// Load persisted preset overlays before hosted workers start and replay the active mode's TDP.
ModeProfiles.Initialize(app.Services.GetRequiredService<ModePresetStore>().Read());

// Before any worker can ask for a cap: a request made after this is newer and wins anyway, but one made
// before it would make the replay skip itself for no reason.
app.Services.GetRequiredService<GameProfileApplier>().RecoverPendingCap();
// Before the focus loop can freeze anything new: resume what a crashed or killed run left suspended.
try { app.Services.GetRequiredService<GameFreezer>().RecoverAtStartup(); }
catch (Exception ex) { app.Logger.LogWarning(ex, "Game freeze recovery failed."); }
app.UseCors();
// Serve the web UI (wwwroot) so it can be opened in a browser at http://127.0.0.1:8787 — no
// unsigned desktop binary needed (works under Smart App Control).
app.UseDefaultFiles();
app.UseStaticFiles();

app.MapGet("/health", (ServiceWatchdog watchdog) =>
{
    var status = watchdog.Inspect();
    return Results.Json(new
    {
        ok = status.Healthy,
        watchdog = status,
        // Read from the assembly, never a literal. The hand-typed "0.1.0" that used to sit here could not
        // go stale in a way anyone would notice, and the update checker believed it.
        version = GpdForge.Build.BuildInfo.Current.Version,
        model = "GPD Win 4 (G1618-04)",
    });
});

// What this build actually is. Exists because of the 2026-08-28 incident: the shell in Program Files
// predated the commit that fixed telemetry, the daemon was healthy the whole time, and the only way
// to establish that was hunting marker strings inside the installed binary. `builtUtc` answers that
// by being read; `commit` is null when the build did not record one, because unknown must read as
// unknown. The UI compares its own build against this to surface a stale shell on sight.
app.MapGet("/version", () =>
{
    var b = GpdForge.Build.BuildInfo.Current;
    return Results.Json(new
    {
        version = b.Version,
        commit = b.Commit,
        builtUtc = b.BuiltUtc,
        runtime = GpdForge.Build.BuildInfo.Runtime,
        model = "GPD Win 4 (G1618-04)",
    });
});

app.MapGet("/alerts", (HttpContext ctx, AlertService alerts) =>
{
    var rawLimit = ctx.Request.Query["limit"].FirstOrDefault();
    if (rawLimit is not null && (!int.TryParse(rawLimit, out var parsed) || parsed is < 1 or > 500))
        return Results.BadRequest(new { error = "limit must be between 1 and 500" });
    var unreadOnly = string.Equals(ctx.Request.Query["unreadOnly"].FirstOrDefault(), "true", StringComparison.OrdinalIgnoreCase);
    return Results.Json(new { alerts = alerts.List(unreadOnly, rawLimit is null ? null : int.Parse(rawLimit)) });
});
app.MapGet("/alerts/summary", (AlertService alerts) => Results.Json(alerts.Summary()));
app.MapPost("/alerts/{id:guid}/ack", (Guid id, AlertService alerts) =>
    alerts.Acknowledge(id) ? Results.Json(new { acknowledged = true, id }) : Results.NotFound(new { error = "alert not found or already acknowledged" }));
app.MapPost("/alerts/ack-all", (AlertService alerts) => Results.Json(new { acknowledged = alerts.AcknowledgeAll() }));
app.MapDelete("/alerts/{id:guid}", (Guid id, AlertService alerts) =>
    alerts.Delete(id) ? Results.NoContent() : Results.NotFound(new { error = "alert not found" }));

// Update checker: compares the running version against the latest GitHub release. Never throws — any
// failure (offline, rate-limited, malformed response) degrades honestly to updateAvailable:false.
app.MapGet("/update/check", async (UpdateService updates, CancellationToken ct) =>
{
    var r = await updates.CheckAsync(ct);
    return Results.Json(new { current = r.Current, latest = r.Latest, updateAvailable = r.UpdateAvailable, url = r.Url });
});

// Hibernate policy. The roadmap called this an "S0<->S3 toggle"; the firmware on this board reports
// S1/S2/S3 unsupported, so the only real choice is how long the machine idles in Modern Standby
// before hibernating instead. That is the control that decides what a closed lid costs overnight.
// Processor power policy (plan F4). `desired` is the current mode's plan (null for standby); `current`
// is read fresh from `powercfg /q` on the active scheme, so a value another tool changed shows up here
// rather than whatever GPD Forge last wrote.
app.MapGet("/power-policy", async (PowerPolicyService svc, ModeState mode, CancellationToken ct) =>
{
    var read = await svc.ReadAsync(ct);
    var desired = ProcessorPowerPolicy.Plan(mode.Active);
    var last = svc.LastApply;
    return Results.Json(new
    {
        enabled = enableHardware,
        mode = mode.Active,
        scheme = read.Scheme,
        desired = PolicyJson(desired),
        current = PolicyJson(read.Current),
        // Null when there is nothing to compare: no plan for this mode, or the readback failed.
        matches = desired is null || read.Current is null ? (bool?)null : desired == read.Current,
        originalsCaptured = svc.OriginalsCaptured,
        lastApply = last is null ? null : new { atUtc = last.AtUtc, mode = last.Mode, verified = last.Verified, detail = last.Detail },
        detail = read.Detail,
    });

    static object? PolicyJson(ProcessorPolicy? p) => p is null ? null : new { ac = SettingsJson(p.Ac), dc = SettingsJson(p.Dc) };
    static object SettingsJson(ProcessorSettings s) => new { epp = s.Epp, boostMode = s.BoostMode, maxProcessorState = s.MaxProcessorState };
});

app.MapGet("/standby/hibernate", async (HibernateService svc, CancellationToken ct) =>
{
    var s = await svc.ReadAsync(ct);
    return Results.Json(new
    {
        hibernateAvailable = s.HibernateAvailable,
        // Null when hibernate IS available — there is no reason to report, and inventing one would
        // be noise. Populated with powercfg's own explanation when it is not.
        unavailable = s.Unavailable,
        // Seconds. 0 means "never"; null means the value could not be read, which is a different
        // thing entirely — "we do not know when this machine hibernates" is not "it never does".
        onAc = new { standbyIdleSeconds = s.OnAc.StandbyIdleSeconds, hibernateIdleSeconds = s.OnAc.HibernateIdleSeconds },
        onBattery = new { standbyIdleSeconds = s.OnBattery.StandbyIdleSeconds, hibernateIdleSeconds = s.OnBattery.HibernateIdleSeconds },
    });
});

app.MapPost("/standby/hibernate", async (HibernateIdleRequest r, HibernateService svc, CancellationToken ct) =>
{
    foreach (var v in new[] { r.OnBatterySeconds, r.OnAcSeconds })
        if (v is int seconds && HibernatePolicy.Reject(seconds) is string why)
            return Results.Json(new { applied = false, reason = why }, statusCode: 400);

    if (r.OnBatterySeconds is null && r.OnAcSeconds is null)
        return Results.Json(new { applied = false, reason = "Nothing to change: supply onBatterySeconds and/or onAcSeconds." }, statusCode: 400);

    var (applied, detail, state) = await svc.SetHibernateIdleAsync(r.OnBatterySeconds, r.OnAcSeconds, ct);
    return Results.Json(new
    {
        applied,
        reason = detail,
        onAc = new { standbyIdleSeconds = state.OnAc.StandbyIdleSeconds, hibernateIdleSeconds = state.OnAc.HibernateIdleSeconds },
        onBattery = new { standbyIdleSeconds = state.OnBattery.StandbyIdleSeconds, hibernateIdleSeconds = state.OnBattery.HibernateIdleSeconds },
    });
});

// Firmware. GPD Forge does NOT update the BIOS and this endpoint does not pretend otherwise: it
// reports what is installed and whether the machine is in a state where an update would be safe to
// attempt by hand. A tool that flashed firmware on a handheld with no recovery path, from a daemon,
// would be the most dangerous thing in this repository by a wide margin.
app.MapGet("/firmware", () =>
{
    string? version = null, releaseDate = null;
    try
    {
        using var searcher = new System.Management.ManagementObjectSearcher(
            "SELECT SMBIOSBIOSVersion, ReleaseDate FROM Win32_BIOS");
        foreach (var o in searcher.Get())
        {
            version = o["SMBIOSBIOSVersion"] as string;
            releaseDate = o["ReleaseDate"] as string;
            break;
        }
    }
    catch (System.Management.ManagementException) { /* unknown stays null */ }

    return Results.Json(new
    {
        biosVersion = version,
        biosReleaseDate = releaseDate,
        model = "GPD Win 4 (G1618-04)",
        // Preconditions, checked rather than recited. A firmware update interrupted by a flat battery
        // is how a handheld becomes a brick, so AC and charge are the two that matter.
        canAttempt = false,
        advisory =
            "GPD Forge does not update firmware and will not attempt to. It reports what is installed "
            + "so you can compare against GPD's release notes. If you do update by hand: run on AC, "
            + "above 50% charge, close GPD Forge and any other power tool first, and do not let the "
            + "machine sleep during the flash. This board has no vendor recovery path if it fails.",
    });
});

// Every hardware write this daemon made, newest first. Read-only.
//
// The question this answers is "what touched this machine, and did it take?" — on a handheld where
// MotionAssistant, GPD Tool and Adrenalin write to the same silicon, being able to say GPD Forge
// wrote nothing in the last hour is worth more than any amount of reasoning about it.
//
// `verified` is deliberately three-valued. true = written and read back; false = the write was
// rejected or reverted; **null = we could not confirm either way**, which is the honest answer for a
// call that returns void and cannot report failure. Collapsing null into true would turn this log
// into the kind of confident record that is worse than none.
app.MapGet("/doctor", () => Results.Json(GpdForge.Api.DoctorReport.Read(DataRoot.Current, DateTimeOffset.UtcNow)));

app.MapGet("/audit", (HardwareAuditLog audit, int? limit) =>
{
    var (total, failed, unconfirmed) = audit.Tally();
    return Results.Json(new
    {
        // Held in memory and capped: a write log that fills the disk of a one-SSD handheld would be a
        // worse bug than the one it helps diagnose. Anything a user must see after a reboot lives in
        // the alert store instead.
        capacity = HardwareAuditLog.Capacity,
        total,
        failed,
        unconfirmed,
        writes = audit.Recent(limit ?? 100).Select(w => new
        {
            atUtc = w.AtUtc,
            subsystem = w.Subsystem,
            operation = w.Operation,
            detail = w.Detail,
            verified = w.Verified,
        }),
    });
});

// The sampler's last reading — a field load, not a hardware read. Carries two additive fields,
// sampledAtMs and sampleAgeMs, so a client can tell a live reading from one a stalled sampler left
// behind (see core/Telemetry/TelemetryWire.cs). Serialised with the app's own options so the
// snapshot's fields come out exactly as they always have.
app.MapGet("/telemetry", async (ITelemetrySource t, Microsoft.Extensions.Options.IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions> json, CancellationToken ct) =>
    Results.Json(TelemetryWire.ToJson(await t.ReadAsync(ct), DateTimeOffset.UtcNow, json.Value.SerializerOptions)));

// Frame pacing (plan F2): the target's last 10 s of frame times and their metrics. The source is
// resolved per request rather than injected because it is optional — unregistered when the FPS gate is
// closed or PresentMon is absent — and "no source" must answer available:false, not a 500.
app.MapGet("/frames", (HttpContext ctx) =>
{
    if (ctx.RequestServices.GetService<IFrameTimeSource>() is IFrameTimeSource source
        && source.TryGetFrameTimes(out var series))
    {
        return Results.Json(new
        {
            available = true,
            process = series.Process,
            // Capped for the wire (a 380 px graph), after the metrics saw the whole buffer.
            frametimesMs = FramePacing.Latest(series.FrameTimesMs, 1000).Select(t => Math.Round(t, 2)),
            metrics = FramePacing.Compute(series.FrameTimesMs),
        });
    }
    return Results.Json(new { available = false, process = (string?)null, frametimesMs = Array.Empty<double>(), metrics = (FramePacingMetrics?)null });
});

// Telemetry history (ring buffer, filled once per worker tick) + CSV export.
app.MapGet("/history", (int? minutes, TelemetryHistory history) =>
{
    int clampedMinutes = Math.Clamp(minutes ?? 5, 1, 60);
    long since = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - clampedMinutes * 60_000L;
    return Results.Json(new { samples = history.Since(since) });
});
app.MapGet("/history/export.csv", (HttpContext ctx, TelemetryHistory history) =>
{
    ctx.Response.Headers["Content-Disposition"] = "attachment; filename=\"gpd-forge-telemetry.csv\"";
    return Results.Text(CsvExport.ToCsv(history.Since(0)), "text/csv");
});

app.MapGet("/mode", (ModeState m, IAppRuleStore rules) => Results.Json(ModeView.From(m, rules.LastMatch)));

// Older clients may still turn Auto off. Reject enabling it even with a legacy settings file.
app.MapPost("/mode/auto", (ModeAutoRequest r, ModeState m, IAppRuleStore rules) =>
{
    if (r.Enabled is not false)
        return Results.BadRequest(new { error = new { code = "bad_auto", message = "Only manual selection and power source presets are available." } });
    return Results.Json(ModeView.From(m, rules.LastMatch));
});

app.MapPost("/mode", async (ModeRequest req, ModeState m, ProfileApplier applier,
                            GpuDesiredState gpuDesired, AutoFpsState autoFps, CancellationToken ct) =>
{
    if (ModeCatalogue.Find(req.Name) is not { } preset)
        return Results.BadRequest(new { error = new { code = "bad_mode", message = "A known preset name is required." } });

    m.Pick(preset.Id);
    string outcome = (await applier.ApplyAsync(preset.Id, ct)).ToString();
    string? frameCap = null;

    // A mode may request a frame cap through the user-session agent. Never submit an older
    // preset's cap if the selection changed while the TDP write was in flight.
    if (m.Active == preset.Id && preset.RecommendedFrameCapFps is int cap)
    {
        var conflict = FrameRateGovernance.Conflict(autoFps.Enabled, autoFps.TargetFps, cap);
        if (conflict is null)
        {
            gpuDesired.RequestFrameCap(cap, DateTimeOffset.UtcNow);
            frameCap = $"requested {cap} FPS";
        }
        else frameCap = $"not applied — {conflict}";
    }

    return Results.Json(new { active = m.Active, tdp = outcome, frameCap });
});

// What TDP is in force, and WHO put it there.
//
// There was no GET /tdp at all until 2026-09-02 — only the POST. So the daemon could report the
// number through /telemetry and could not answer "which of the ten writers set it", which is the
// difference between a reading and a fact. A handheld sitting at 12 W looks the same whether the
// thermal guardian is protecting it, the charge guard is cooling it, or a mode preset simply says so.
//
// `manualStapmW` (2026-09-24): the manual override POST /tdp set for the ACTIVE mode, or null. The UI
// seeds its TDP controls from it; before, they started at a hardcoded 20 W or the preset while a
// remembered 12 W was in force.
app.MapGet("/tdp", (TdpState state, TdpIntent intent, ModeState m) =>
{
    var ownership = state.Ownership;
    var active = m.Active;
    int? manualStapmW = intent.Manual(active)?.StapmW;
    // What the user wants in force (manual ?? game profile ?? the mode's preset), as opposed to `stapmW`,
    // the last write by ANY owner — mid-throttle that is the guardian's ceiling. The overlay's "save as
    // profile" captures this, so a throttle cannot become a game's permanent watts (F1 audit round 1).
    int? intentStapmW = intent.Resolve(active)?.StapmW;
    if (ownership.Last is not TdpSnapshot last)
        // Null, not a zeroed row: "nothing has written TDP since this daemon started" is a real
        // answer and must not be dressed up as 0 W applied by nobody.
        return Results.Json(new
        {
            stapmW = (int?)null,
            stale = ownership.Stale,
            writing = ownership.Writing,
            owner = (string?)null,
            verified = (bool?)null,
            backend = (string?)null,
            observedStapmW = (int?)null,
            observedPptW = (int?)null,
            attempts = (int?)null,
            atUtc = (DateTimeOffset?)null,
            error = (string?)null,
            verificationStatus = (string?)null,
            note = "No TDP write has happened since the daemon started.",
            manualStapmW,
            intentStapmW,
        });

    return Results.Json(new
    {
        stapmW = last.Requested.StapmW,
        stale = ownership.Stale,
        writing = ownership.Writing,
        owner = last.Owner,
        // Three-valued, like the audit log: true (read back and matched), false (the firmware
        // refused), null (no readback was possible).
        verified = last.Verified,
        backend = last.Backend,
        observedStapmW = last.Observed.StapmW,
        observedPptW = last.Observed.PptW,
        attempts = last.Attempts,
        atUtc = last.AtUtc,
        error = last.Error,
        verificationStatus = last.VerificationStatus,
        note = last.Backend == "stub"
            ? "The hardware gate is closed: the stub backend echoes the request, so 'verified' means the echo matched, not the silicon."
            : null,
        manualStapmW,
        intentStapmW,
    });
});

// A manual sustained limit. Writes to the SMU only with the hardware gate open (otherwise the stub).
//
// Since 2026-09-24 it is REMEMBERED: the value is the override for the active mode until the mode
// changes, so the guardian's throttle-clear restore, the resume restore and the 30 s reassert put it
// back instead of the preset (core/Profiles/TdpIntent.cs). Its thermal limit is the active mode's —
// it was a hardcoded 90 °C, which in `windows` (92) or `gaming` (95) lowered Tctl as a side effect of
// asking for fewer watts. And the band is enforced: docs/api.md always promised a 400 outside it and
// the mock daemon gave one, while this handed any number straight to ryzenadj. Validated before the
// override is recorded, because a remembered bad value would be re-asserted every 30 s.
//
// 409 `tdp_superseded` (audit round 2, 2026-09-24): a POST /mode that landed while this write waited
// for the gate ended the override, and writing it anyway left the old mode's manual profile in force
// under the new mode (core/Profiles/ManualTdpWrite.cs). Nothing was written.
app.MapPost("/tdp", async (TdpRequest req, SerializedTdpController tdp, ModeState m, TdpIntent intent,
    GuardianService guardian, IPowerControllerDetector detector, TunerState tuner, CancellationToken ct) =>
{
    if (!TdpIntent.IsManualInRange(req.StapmW))
        return Results.BadRequest(new { error = new { code = "bad_tdp",
            message = $"stapmW must be {TdpIntent.ManualMinW}..{TdpIntent.ManualMaxW}" } });

    string? blockedBy = null;
    bool CanWrite()
    {
        blockedBy = guardian.Throttling ? "Thermal protection is active."
            : tuner.Running ? "A tuner sweep is running."
            : detector.OthersRunning(out _) ? "Another power controller is running."
            : null;
        return blockedBy is null;
    }
    if (await ManualTdpWrite.ApplyAsync(tdp, m, intent, req.StapmW, ct, CanWrite) is not TdpApplyResult r)
    {
        if (blockedBy is not null)
            return Results.Json(new { error = new { code = "tdp_protected", message = blockedBy } }, statusCode: 409);
        return Results.Json(new { error = new { code = "tdp_superseded",
            message = "A newer selection superseded this request. Nothing was written." } },
            statusCode: 409);
    }
    return Results.Json(new
    {
        requested = r.Requested.StapmW,
        observed = r.Observed.StapmW,
        verified = r.Verified,
        error = r.Error,
        verificationStatus = r.VerificationStatus,
    });
});

// Panic cool: an immediate, dead-simple safety floor. Applies a flat 8W ceiling through the same
// closed-loop controller every other TDP write uses (so it's honestly reported, not a blind write)
// and pushes the fan preference to Aggressive. `applied` mirrors the closed loop's verification —
// never claims success the firmware didn't actually hold.
app.MapPost("/panic", async (ITdpController tdp, FanState fan, FanOverride fanOverride, CancellationToken ct) =>
{
    var floor = new TdpProfile(8, 8, 8, 90);
    var r = await tdp.ApplyAsync(floor, TdpOwner.Panic, ct);
    // An emergency outranks a game profile: leaving the game must not put a quieter fan back.
    fanOverride.Release();
    fan.Mode = "Aggressive";
    return Results.Json(new { applied = r.Verified, stapmW = floor.StapmW });
});

// Agents / AI — job queue. Runs a job only while its constraints hold (here: requireAC on battery → blocked).
app.MapGet("/jobs", (JobsState j) => Results.Json(j.All));
app.MapPost("/jobs", async (JobRequest req, JobsState j, ITelemetrySource t, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(req.Cmd)) return Results.BadRequest(new { error = new { code = "bad_job", message = "cmd required" } });
    // Unsampled reads as "on battery", so a requireAC job is blocked rather than run on a guess.
    var tele = (await t.ReadAsync(ct)).Snapshot;
    var status = req.Constraints?.RequireAC == true && !tele.AcConnected ? "blocked" : "running";
    var job = j.Add(req.Cmd!, req.Constraints, status);
    return Results.Json(new { id = job.Id, status = job.Status });
});

// Agents / AI — anti-Modern-Standby, sustained power shaping, VRAM/UMA advisory.
app.MapGet("/ai", (AntiStandbyService anti, IVramReader vram, AiState ai, VramHistory vramHistory, InferenceHoldState inference) =>
{
    // One source of truth: ModeProfiles.For already shapes the sustained mode, so this reports the
    // profile that actually gets applied rather than recomputing a parallel one for display.
    var shaped = ModeProfiles.For(ModeProfiles.SustainedMode) ?? ProfileShaper.Shape(25, 90);
    var v = vram.Read();

    // Observing here — on the read path — is deliberate. The split only changes across a reboot, so
    // there is no event to hook; the first /ai call after a boot is the earliest honest chance to
    // notice. VramHistory throttles its own writes, so this does not turn a GET into a write storm.
    var history = vramHistory.Observe(v);

    var held = inference.Current;
    return Results.Json(new
    {
        antiStandby = new { active = anti.Active, holders = anti.HolderCount, manual = ai.ManualAntiStandby },
        sustainedProfile = new { stapmW = shaped.StapmW, fastW = shaped.FastW, slowW = shaped.SlowW, tctlC = shaped.TctlC },
        vram = new
        {
            reportedMb = v.ReportedMb,
            adapterName = v.AdapterName,
            available = v.Available,
            advisory = v.Advisory,
            // The confirmation half of P3.3. `rebootConfirmed` is the honest bit: false means we could
            // not establish that a reboot happened between the two readings, NOT that none did.
            history = new
            {
                kind = history.Kind.ToString(),
                summary = history.Summary,
                previousMb = history.PreviousMb,
                sinceUtc = history.SinceUtc,
                bootUtc = history.BootUtc,
                rebootConfirmed = history.RebootConfirmed,
            },
        },
        inferenceHold = new
        {
            enforcing = held.Enforcing,
            holding = held.Holding,
            holdingSince = held.HoldingSince,
            workers = held.Workers.Select(w => new { pid = w.Pid, name = w.Name, cpuFraction = w.CpuFraction, busySince = w.BusySince }),
            // See /ai/inference-hold: a watched process we could not read is NOT a process that is idle.
            unmeasured = held.Unmeasured.Select(u => new { name = u.Name, pid = u.Pid, why = u.Why }),
        },
    });
});

// Which third-party inference process, if any, is keeping the machine awake — and since when. A
// machine that will not sleep and will not say why is the complaint this feature otherwise creates.
//
// The nulls here are load-bearing, not placeholders: `lastTickAt` is null until the worker has
// actually ticked, `holdingSince` is null when nothing is held, and a worker's `cpuFraction` is null
// when that tick produced no usable measurement (a new PID with no baseline, a recycled PID, a stepped
// clock, or a process whose CPU time we were refused). None of them is ever filled with a plausible
// number — render null as "—", never as 0. `cpuFraction` is a fraction of the WHOLE machine's CPU
// capacity, not of one core.
app.MapGet("/ai/inference-hold", (InferenceHoldState state) =>
{
    var s = state.Current;
    return Results.Json(new
    {
        enforcing = s.Enforcing,
        holding = s.Holding,
        holdingSince = s.HoldingSince,
        lastTickAt = s.LastTickAt,
        reason = s.LastReason,
        watchedNames = s.WatchedNames,
        busyCpuFraction = s.BusyCpuFraction,
        workers = s.Workers.Select(w => new
        {
            pid = w.Pid,
            name = w.Name,
            cpuFraction = w.CpuFraction,
            busySince = w.BusySince,
        }),
        // "We could not see it" is a different fact from "it is not working", and the difference is the
        // whole reason this endpoint is trustworthy. An unelevated daemon cannot read an elevated
        // ollama's CPU time; without this list the panel would report "no sustained inference work" —
        // confidently, and wrongly. Empty is the normal case.
        unmeasured = s.Unmeasured.Select(u => new { name = u.Name, pid = u.Pid, why = u.Why }),
    });
});

// Manual override for the keep-awake hold. Idempotent: re-posting the same enable value doesn't
// double-acquire or double-release — only the true→false / false→true edge touches the ref count.
app.MapPost("/ai/anti-standby", (AntiStandbyRequest r, AntiStandbyService anti, AiState ai) =>
{
    if (r.Enable && !ai.ManualAntiStandby) { anti.Start(); ai.ManualAntiStandby = true; }
    else if (!r.Enable && ai.ManualAntiStandby) { anti.Stop(); ai.ManualAntiStandby = false; }
    return Results.Json(new { active = anti.Active, holders = anti.HolderCount, manual = ai.ManualAntiStandby });
});

// AMD GPU profiles. `available:false` means the UI hides the section entirely rather than greying it
// out — a disabled row still reads as "nearly working", and the honest answer here is either "this
// machine cannot" or "you have not switched it on".
// AMD GPU profiles. The daemon reports what the user-session agent last told it: ADLX cannot be
// reached from a session-0 service, so these values are second-hand by construction and the response
// says so rather than presenting them as a live reading.
//
// `available:false` means the UI hides the section entirely rather than greying it out — a disabled
// row still reads as "nearly working", and the honest answers here are "no agent has looked yet",
// "the agent went quiet" or "ADLX said no", which are three different things.
app.MapGet("/gpu", (GpuAgentState agent, IVramReader vram) =>
{
    var (report, usable, explanation) = agent.Current(DateTimeOffset.UtcNow);
    var adapter = vram.Read().AdapterName;

    if (report is null || !usable)
        return Results.Json(new
        {
            available = false,
            status = report?.Status ?? "NoAgent",
            detail = explanation,
            adapter,
            // Present but stale is a different situation from never-reported, and a client that wants
            // to say "last seen 4 minutes ago" needs the timestamp to do it.
            lastReportUtc = report?.AtUtc,
        });

    static object? Feature(GpuFeatureState? f) => f is null
        ? null   // null = the driver did not answer. NOT "unsupported", NOT "off".
        // min/max are the DRIVER's supported range, null when it did not report one. They are what
        // lets a rejected value be explained ("the lowest supported cap is 30 FPS") instead of the
        // user watching a setting silently not take.
        : new { supported = f.Supported, enabled = f.Enabled, value = f.Value, min = f.Min, max = f.Max };

    var s = report.Settings;
    return Results.Json(new
    {
        available = true,
        status = report.Status,
        adlxVersion = report.AdlxVersion,
        adapter,
        detail = report.Detail,
        lastReportUtc = report.AtUtc,
        settings = s is null ? null : new
        {
            antiLag = Feature(s.AntiLag),
            chill = Feature(s.Chill),
            boost = Feature(s.Boost),
            imageSharpening = Feature(s.ImageSharpening),
            frameRateCap = Feature(s.FrameRateTargetControl),
            // RSR (F4). value = its sharpness, min/max = the driver's sharpness range. Null when the
            // agent could not obtain the interface — an older driver — which the UI shows as absent.
            superResolution = Feature(s.RadeonSuperResolution),
        },
        modeProfiles = GpuModeProfiles.Modes.ToDictionary(m => m, m =>
        {
            var p = GpuModeProfiles.For(m)!;
            return new { name = p.Name, antiLag = p.AntiLag, chill = p.Chill, boost = p.Boost };
        }),
    });
});

// The driver's own frame-rate cap (FRTC). This is a REAL cap — the driver holds each frame back —
// which is a different thing from the Power page's auto-FPS, that steers TDP toward a target and does
// not stop the GPU exceeding it.
//
// The daemon cannot apply it (session 0 cannot reach ADLX), so this records an INTENT and answers
// `applied:false` with `pending:true`. It deliberately does not claim success: the agent reconciles
// within a few seconds and GET /gpu then shows what the driver actually reports. An endpoint that
// answered "applied" here would be describing work that had not happened yet.
app.MapPost("/gpu/frame-cap", (FrameCapRequest r, GpuDesiredState desired, GpuAgentState agent, AutoFpsState autoFps) =>
{
    var (report, usable, explanation) = agent.Current(DateTimeOffset.UtcNow);
    if (!usable)
        return Results.Json(new { applied = false, pending = false, reason = explanation }, statusCode: 409);

    // Validate against the range the DRIVER reported, so an out-of-range value is explained rather
    // than silently dropped by ADLX later, where the user would only see nothing happening.
    var frtc = report?.Settings?.FrameRateTargetControl;
    if (frtc is { Supported: false })
        return Results.Json(new { applied = false, pending = false, reason = "This GPU does not support a driver frame-rate cap." }, statusCode: 409);

    if (GpuDesiredState.Reject(r.Fps, frtc?.Min, frtc?.Max) is string why)
        return Results.Json(new { applied = false, pending = false, reason = why }, statusCode: 400);

    // Checked on BOTH endpoints, not just here. A rule enforced on one door is a rule you can walk
    // around by using the other one — and the pathological pair is just as harmful whichever setting
    // was changed last.
    if (FrameRateGovernance.Conflict(autoFps.Enabled, autoFps.TargetFps, r.Fps) is string clash)
        return Results.Json(new { applied = false, pending = false, reason = clash }, statusCode: 409);

    desired.RequestFrameCap(r.Fps, DateTimeOffset.UtcNow);
    return Results.Json(new
    {
        applied = false,
        pending = true,
        requested = r.Fps,
        reason = r.Fps is null
            ? "Frame cap will be turned off by the GPU agent within a few seconds."
            : $"Frame cap of {r.Fps} FPS handed to the GPU agent; GET /gpu will show what the driver applied.",
    });
});

// What the agent should reconcile towards. Only the agent reads this.
app.MapGet("/gpu/desired", (GpuDesiredState desired) => Results.Json(new
{
    // `requested:false` means nobody has asked for anything, and the agent must then leave the GPU
    // alone. Starting the daemon is not a reason to change someone's Adrenalin settings.
    requested = desired.Requested,
    frameCapFps = desired.FrameCapFps,
    requestedAtUtc = desired.RequestedAtUtc,
    // Rises on every request (F1 audit round 4). With requestedAtUtc it is the request's identity: the
    // agent carries out a NEW request even when its value is the one it last wrote, because the user
    // may have changed the cap in Adrenalin since — and never re-asserts an old one over that change.
    capVersion = desired.CapVersion,
    // A game profile's Radeon features over the mode's (F1); null = the mode decides.
    antiLag = desired.AntiLag,
    chill = desired.Chill,
    // RSR / RIS to set (F4); null = nothing asked. Carried out once per imageVersion, like the cap.
    image = desired.Image is { } img
        ? new { rsr = img.Rsr, rsrSharpness = img.RsrSharpness, ris = img.Ris, risSharpness = img.RisSharpness }
        : null,
    imageVersion = desired.ImageVersion,
}));

// A fixed GPU clock (2026-10-13; core/Gpu/GpuClock.cs). The 890M offers no clock tuning through ADLX,
// so this is PSMU 0x89 — what Motion Assistant's GPUClock does: it FIXES the clock, idle included, and
// only a restart hands it back to the driver. 0 is refused: it pinned the GPU at 0 MHz on this device.
app.MapGet("/gpu/clock", (GpuClockService clock) => Results.Json(clock.View()));
app.MapPost("/gpu/clock", async (GpuClockRequest r, GpuClockService clock, CancellationToken ct) =>
{
    if (r.Mhz is not int mhz)
        return Results.BadRequest(new { error = new { code = "bad_mhz", message = "mhz is required." } });
    var outcome = await clock.SetAsync(mhz, ct);
    if (outcome.Ok) return Results.Json(outcome.View);
    var v = outcome.View;
    var body = new
    {
        error = new { code = outcome.Code, message = outcome.Error },
        supported = v.Supported, forcedMhz = v.ForcedMhz, sinceUtc = v.SinceUtc,
        minMhz = v.MinMhz, maxMhz = v.MaxMhz, resetsOnRestart = v.ResetsOnRestart, note = v.Note,
    };
    int status = outcome.Code switch
    {
        "bad_mhz" => StatusCodes.Status400BadRequest,
        "not_supported" => StatusCodes.Status409Conflict,
        _ => StatusCodes.Status503ServiceUnavailable,   // the SMU refused or did not confirm it
    };
    return Results.Json(body, statusCode: status);
});

// RSR and Image Sharpening from the Display page (F4). The same contract as /gpu/frame-cap: an
// INTENT the agent carries out within a few seconds, answered `applied:false, pending:true` — the
// daemon cannot reach ADLX, and claiming "applied" here would describe work not yet done. Validated
// against what the agent last reported, so an unsupported feature or an out-of-range sharpness is
// explained now instead of the user watching nothing happen.
app.MapPost("/gpu/image", (GpuImageBody r, GpuDesiredState desired, GpuAgentState agent) =>
{
    var (report, usable, explanation) = agent.Current(DateTimeOffset.UtcNow);
    if (!usable)
        return Results.Json(new { applied = false, pending = false, reason = explanation }, statusCode: 409);

    var request = new GpuImageRequest(r.Rsr, r.RsrSharpness, r.Ris, r.RisSharpness);
    if (request.IsEmpty)
        return Results.Json(new { applied = false, pending = false, reason = "Nothing to set: give rsr, rsrSharpness, ris or risSharpness." }, statusCode: 400);

    var rsr = report?.Settings?.RadeonSuperResolution;
    var ris = report?.Settings?.ImageSharpening;
    bool wantsRsr = r.Rsr is not null || r.RsrSharpness is not null;
    bool wantsRis = r.Ris is not null || r.RisSharpness is not null;
    // Absent (null) as well as supported:false: a driver whose RSR interface could not be obtained
    // cannot be asked for it either, and the agent would only log the refusal where nobody looks.
    if (wantsRsr && rsr is not { Supported: true })
        return Results.Json(new { applied = false, pending = false, reason = "This GPU or driver does not offer Radeon Super Resolution." }, statusCode: 409);
    if (wantsRis && ris is not { Supported: true })
        return Results.Json(new { applied = false, pending = false, reason = "This GPU or driver does not offer Radeon Image Sharpening." }, statusCode: 409);

    if ((GpuImageRequest.Reject(r.RsrSharpness, rsr?.Min, rsr?.Max, "RSR")
         ?? GpuImageRequest.Reject(r.RisSharpness, ris?.Min, ris?.Max, "Image Sharpening")) is string why)
        return Results.Json(new { applied = false, pending = false, reason = why }, statusCode: 400);

    desired.RequestImage(request);
    return Results.Json(new
    {
        applied = false,
        pending = true,
        requested = new { rsr = r.Rsr, rsrSharpness = r.RsrSharpness, ris = r.Ris, risSharpness = r.RisSharpness },
        reason = "Handed to the GPU agent; GET /gpu will show what the driver applied within a few seconds.",
    });
});

// Where the agent checks in. Localhost-only like the rest of this API.
app.MapPost("/gpu/state", (GpuAgentReportRequest r, GpuAgentState agent) =>
{
    // Stamped HERE rather than trusting a timestamp from the caller: freshness is the one thing this
    // endpoint exists to establish, and a clock we do not control is not evidence about it.
    agent.Report(new GpuAgentReport(
        r.Available, r.Status ?? "Unknown", r.AdlxVersion, r.Detail ?? string.Empty,
        r.Settings, DateTimeOffset.UtcNow));
    return Results.Json(new { accepted = true });
});

// The foreground app as the user's session sees it. The service runs in session 0, where
// GetForegroundWindow is always NULL — so until 2026-09-24 the FPS target and the auto-profile worker
// were blind on every installed machine. The user-session agent posts what is in front every 3 s;
// the answer is trusted for 10 s (core/Profiles/SessionForegroundApp.cs). The GET says where the
// current answer came from, which is how "is the agent reporting?" is checked on a device.
app.MapPost("/session/foreground", (SessionForegroundRequest r, SessionForegroundApp foreground) =>
{
    if (!SessionForegroundApp.IsValidProcessName(r.Process))
        return Results.BadRequest(new { error = new { code = "bad_process",
            message = $"process must be null or a bare process name of at most {SessionForegroundApp.MaxProcessNameLength} characters" } });
    foreground.Report(r.Process);
    return Results.Json(new { accepted = true });
});

app.MapGet("/session/foreground", (SessionForegroundApp foreground) =>
{
    var d = foreground.Describe();
    return Results.Json(new { process = d.Process, source = d.Source, ageMs = d.AgeMs });
});

// VRAM/UMA is a BIOS setting (GOP/_DSM at boot) — GPD Forge reads it live but never writes it
// blindly. Honest by construction: always applied:false + why, never fake success.
app.MapPost("/ai/vram", (VramRequest _, IVramReader vram) =>
{
    var v = vram.Read();
    return Results.Json(new
    {
        reportedMb = v.ReportedMb, adapterName = v.AdapterName, available = v.Available,
        applied = false, requiresBiosReboot = true, advisory = v.Advisory,
    });
});

// Standby Doctor. Everything here is measured or null: an unreadable powercfg reports itself
// unavailable rather than "no blockers", and a restore step that ran against a stub backend says it
// restored nothing. This endpoint used to answer with hardcoded literals — 6.2 %/h, a fingerprint
// wake reason, one blocker — while core/Standby/StandbyDoctor.cs sat unwired. See
// core/Standby/StandbyService.cs.
app.MapGet("/standby", async (IStandbyService standby, CancellationToken ct) =>
    Results.Json(await standby.GetStatusAsync(ct)));

// Restores what the user had — a manual override set in this mode, else the preset (TdpIntent).
app.MapPost("/standby/restore", async (IStandbyService standby, ModeState mode, TdpIntent intent, CancellationToken ct) =>
    Results.Json(await standby.RestoreAsync(intent.Resolve(mode.Active), ct)));

// Editable per-mode TDP presets (like MotionAssistant profiles).
app.MapGet("/profiles", () => Results.Json(
    ModeProfiles.Snapshot().ToDictionary(
        k => k.Key,
        v => new { stapmW = v.Value.StapmW, fastW = v.Value.FastW, slowW = v.Value.SlowW, tctlC = v.Value.TctlC })));
app.MapPost("/profiles/{mode}", (string mode, ProfileEdit e, ModePresetStore store) =>
{
    if (!ModeCatalogue.Exists(mode)) return Results.BadRequest(new { error = $"Unknown mode '{mode}'." });
    GpdForge.Tdp.TdpProfile s;
    try { s = ModeProfiles.PersistSet(store, mode, new GpdForge.Tdp.TdpProfile(e.StapmW, e.FastW, e.SlowW, e.TctlC)); }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        app.Logger.LogError(ex, "Could not save TDP preset for {Mode}.", mode);
        return Results.Json(new { error = "Unable to save the TDP preset. Check the data folder permissions and try again." },
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }
    // `sustained` tells the client WHY the boost figures it posted came back equal to STAPM, instead
    // of leaving it to guess that its edit was ignored.
    return Results.Json(new
    {
        mode,
        stapmW = s.StapmW,
        fastW = s.FastW,
        slowW = s.SlowW,
        tctlC = s.TctlC,
        sustained = string.Equals(mode, ModeProfiles.SustainedMode, StringComparison.OrdinalIgnoreCase),
    });
});

// Per-app profile rules: "while this process is in the foreground, run in this mode", in precedence
// order. The prefix is /app-rules and NOT /profiles/rules — POST /profiles/{mode} above already
// claims that space, and a literal segment living under a parameterized route would make this
// endpoint depend on ASP.NET's literal-vs-parameter precedence rather than on its own path.
//
// Every mutation answers with the WHOLE ruleset (not just the row that changed) so a client cannot
// end up rendering a list the daemon no longer holds. A rejected rule comes back as
// 400 { error: "<message>" }, with AppRulePolicy's message passed through verbatim: it is written
// for the person reading it, and the UI shows it as-is.
//
// F1 (2026-09-25): a rule can carry `overrides` (per-game stapmW, frameCapFps, fanMode, gpu, freeze).
// Absent keeps what the rule has (the Profiles page's enable toggle never sends it), null clears, an
// object replaces. A refusal now also carries a `code` BESIDE the sentence — `error` stays the bare
// string every client already shows: bad_rule for the rule itself, bad_stapm / bad_frame_cap /
// bad_fan_mode / bad_gpu / bad_freeze / bad_overrides for the overrides.
app.MapGet("/app-rules", (IAppRuleStore rules) => Results.Json(RulesPayload(rules, autoProfiles)));

app.MapPost("/app-rules", (AppRuleEdit e, IAppRuleStore rules) =>
{
    var overrides = RuleOverridesJson.Parse(e.Overrides);
    if (overrides.Error is OverrideError bad) return RuleRejected(bad.Code, bad.Message);
    try { rules.Add(e.Match, e.Mode, e.Enabled ?? true, overrides.Value); }
    catch (ArgumentException ex) { return RuleRejectedFrom(ex); }
    return Results.Json(RulesPayload(rules, autoProfiles));
});

app.MapPut("/app-rules/{id:guid}", (Guid id, AppRuleEdit e, IAppRuleStore rules) =>
{
    var overrides = RuleOverridesJson.Parse(e.Overrides);
    if (overrides.Error is OverrideError bad) return RuleRejected(bad.Code, bad.Message);
    try
    {
        if (overrides.Present) rules.Update(id, e.Match, e.Mode, e.Enabled ?? true, overrides.Value);
        else rules.Update(id, e.Match, e.Mode, e.Enabled ?? true);
    }
    catch (KeyNotFoundException) { return Results.NotFound(new { error = "That rule no longer exists." }); }
    catch (ArgumentException ex) { return RuleRejectedFrom(ex); }
    return Results.Json(RulesPayload(rules, autoProfiles));
});

// Which game profile is in force right now (F1) — the source of the "Elden Ring profile applied:
// 22 W · 60 FPS · Aggressive" notice. `applied` is what was actually layered, `skipped` what the rule
// asked for and was refused (with why), `freeze` is stored only until F5. In memory: `active:false`
// after a restart until the focus loop settles on the game again, and always with auto-profiles off.
app.MapGet("/profiles/active", (ActiveGameProfileState state, TdpIntent intent, FanOverride gameFan, GpuDesiredState gpu,
    GuardianService guardian, IPowerControllerDetector detector, GpuAgentState agent) =>
{
    // Each field is checked against its owner as it is asked (ActiveGameProfileWire): the overlay shows
    // this as a live line, and a record made when the game settled goes stale the moment the user acts.
    var p = state.Current;
    var live = new ProfileLiveState(
        ManualStapmW: p is null ? null : intent.Manual(p.Mode)?.StapmW,
        FanHeldByGame: gameFan.Active,
        CapVersion: gpu.CapVersion,
        GuardianThrottleW: guardian.ThrottledToW,
        RivalsNow: () => detector.OthersRunning(out var names) ? names : [],
        // The Radeon side is the agent's to carry out; its report is what says whether it did.
        Agent: agent.Last,
        Now: DateTimeOffset.UtcNow,
        ImageVersion: gpu.ImageVersion);
    return Results.Json(ActiveGameProfileWire.From(p, live));
});

app.MapDelete("/app-rules/{id:guid}", (Guid id, IAppRuleStore rules) =>
    rules.Delete(id)
        ? Results.Json(RulesPayload(rules, autoProfiles))
        : Results.NotFound(new { error = "That rule no longer exists." }));

app.MapPost("/app-rules/{id:guid}/move", (Guid id, AppRuleMove m, IAppRuleStore rules) =>
{
    // Move() also returns false for a rule already at the end it was asked to move towards. That is
    // not an error — the ruleset is exactly what the caller wanted — so only an unknown id is a 404.
    if (!rules.List().Any(r => r.Id == id)) return Results.NotFound(new { error = "That rule no longer exists." });
    rules.Move(id, m.Delta);
    return Results.Json(RulesPayload(rules, autoProfiles));
});

// Play-session history. `fpsAvailable` is the honest reason an empty list can be empty: with no
// frame-rate probe the daemon has no evidence a game ran, so it records nothing at all and the UI
// says so rather than implying the user has not played.
app.MapGet("/sessions", (string? appFilter, int? limit, SessionStore sessions, SessionRecorder recorder) =>
    Results.Json(new
    {
        fpsAvailable = recorder.FpsAvailable,
        current = recorder.CurrentApp,
        sessions = sessions.List(appFilter, Math.Clamp(limit ?? 100, 1, 500)),
    }));
// Only what could be a game: the compositor, browsers and launchers present frames too, and on the
// device dwm.exe headed this list (37 sessions at 3.5 FPS, 2026-09-25) — as a "detected game" the Games
// page offered to profile. Their sessions stay in GET /sessions; they are just not games.
app.MapGet("/sessions/games", (SessionStore sessions, SessionRecorder recorder) =>
    Results.Json(new { fpsAvailable = recorder.FpsAvailable, games = SessionMath.GamesOnly(sessions.PerGame()) }));
app.MapGet("/sessions/{id:guid}", (Guid id, SessionStore sessions) =>
    sessions.Get(id) is GameSession s ? Results.Json(s) : Results.NotFound(new { error = "session not found" }));
app.MapDelete("/sessions/{id:guid}", (Guid id, SessionStore sessions) =>
    sessions.Delete(id) ? Results.NoContent() : Results.NotFound(new { error = "session not found" }));

// Forge Advisor (plan F3). GET proposes; nothing changes until POST /advisor/apply, which writes the one
// suggestion into the game's profile (F1 rule overrides) and records it. Apply takes only an id and
// re-derives the suggestion from the live state, so a client cannot write arbitrary values through it,
// and advice that no longer holds (the throttle ended, the cap was set) is refused as stale.
app.MapGet("/advisor/suggestions", (string? game, HttpContext ctx) => Results.Json(AdvisorPayload(ctx.RequestServices, game)));
app.MapPost("/advisor/apply", (AdvisorRequest r, HttpContext ctx, AdvisorService advisor, IAppRuleStore rules, ModeState mode) =>
{
    if (AdvisorRules.GameOf(r.Id) is not string game)
        return Results.BadRequest(new { error = "Unknown suggestion id.", code = "bad_id" });
    if (AdvisorPayload(ctx.RequestServices, game).Suggestions.FirstOrDefault(s => s.Id == r.Id) is not AdvisorSuggestion suggestion)
        return Results.Conflict(new { error = "That suggestion no longer applies.", code = "stale_suggestion" });
    if (!suggestion.Applicable)
        return Results.BadRequest(new { error = "This suggestion is advice only; there is nothing to apply.", code = "not_applicable" });
    try { advisor.Apply(suggestion, rules, mode.Active, DateTimeOffset.UtcNow); }
    catch (ArgumentException ex) { return RuleRejectedFrom(ex); }
    return Results.Json(AdvisorPayload(ctx.RequestServices, game));
});
app.MapPost("/advisor/dismiss", (AdvisorRequest r, HttpContext ctx, AdvisorService advisor) =>
{
    if (AdvisorRules.GameOf(r.Id) is not string game)
        return Results.BadRequest(new { error = "Unknown suggestion id.", code = "bad_id" });
    advisor.Dismiss(r.Id!);
    return Results.Json(AdvisorPayload(ctx.RequestServices, game));
});

// MotionAssistant .ini importer: read-only, never throws. Only RETURNS parsed profiles — applying
// one reuses the existing POST /profiles/:mode above.
app.MapPost("/import/motionassistant", (IIniFileSource src) =>
{
    string path = src.ProfilesDirectory;
    if (!src.DirectoryExists())
        return Results.Json(new { found = 0, profiles = Array.Empty<ImportedProfile>(), path });

    var profiles = new List<ImportedProfile>();
    foreach (var text in src.ReadAllIniFiles())
        profiles.AddRange(MotionAssistantImporter.ParseIni(text));

    return Results.Json(new { found = profiles.Count, profiles, path });
});

// First-run setup wizard: are MotionAssistant / GPD Tool currently running? Reuses the same
// IPowerControllerDetector ProfileApplier already yields to, so the wizard's advice ("run the
// installer's -Substitute") and the daemon's actual yield-while-running behavior can never disagree.
app.MapGet("/system/incumbents", (IPowerControllerDetector detector) =>
{
    detector.OthersRunning(out var names);
    var s = IncumbentsCheck.From(names);
    return Results.Json(new { motionAssistant = s.MotionAssistant, gpdTool = s.GpdTool });
});

// Per-power-source auto mode-switch (AC vs battery). ForgeWorker applies it on the AC/battery edge.
app.MapGet("/power-input", async (PowerInputMonitor input, CancellationToken ct) =>
    Results.Json(await input.ReadAsync(ct)));
app.MapGet("/power-source", (PowerSourceState s) => Results.Json(s.Config));
app.MapPost("/power-source", (PowerSourceRequest r, PowerSourceState s) =>
    UpdatePowerSource(s, r, out var saved) ?? Results.Json(saved));

// Display brightness (WMI, no driver).
// Fan mode preference (Auto/Quiet/Balanced/Aggressive/Manual) + manual duty. `controllable` reports
// whether GPD Forge is actually gated to WRITE the EC right now (GPDFORGE_ENABLE_HARDWARE=1 AND
// GPDFORGE_ENABLE_FAN_CONTROL=1 AND a matched board) — see core/Fan/FanWorker.cs for the 1 s loop that
// applies this, and core/Fan/GpdFanController.cs for the write path itself.
static IResult FanResponse(FanState state, IGpdFanController controller, FanControlState control)
{
    var (preference, status) = state.Read(control);
    return Results.Json(new
    {
        mode = preference.Mode,
        manualDuty = preference.ManualDuty,
        curve = preference.Curve,
        controllable = controller.Available,
        status,
    });
}

app.MapGet("/fan", (FanState f, IGpdFanController controller, FanControlState controlState) =>
    FanResponse(f, controller, controlState));
app.MapPost("/fan", (FanRequest r, FanState f, FanPreferenceStore store, FanOverride gameFan, IGpdFanController controller,
    FanControlState controlState, ILogger<FanState> log) =>
{
    if (r.Mode is not null && !FanControlPolicy.IsValidMode(r.Mode))
        return Results.BadRequest(new { error = new { code = "bad_mode", message = "mode must be one of Auto, Quiet, Balanced, Aggressive, Manual, Custom" } });
    if (r.Curve is not null && r.Mode != "Custom")
        return Results.BadRequest(new { error = "La curva requiere el modo personalizado." });
    if (SaveFanPreference(store, f, gameFan, log, r, controlState) is { } failed) return failed;
    return FanResponse(f, controller, controlState);
});

app.MapGet("/display", (DisplayService d) => Results.Json(new { brightness = d.GetBrightness() }));
app.MapPost("/display/brightness", (BrightnessRequest r, DisplayService d) =>
{
    d.SetBrightness(r.Level);
    return Results.Json(new { brightness = d.GetBrightness() ?? r.Level });
});

// Refresh-rate switching (REAL — Win32 EnumDisplaySettingsEx / ChangeDisplaySettingsEx).
app.MapGet("/display/refresh", (RefreshRateService r) =>
{
    var info = r.GetInfo();
    return Results.Json(new { current = info.CurrentHz, supported = info.SupportedHz });
});
app.MapPost("/display/refresh", (RefreshRateRequest req, RefreshRateService r) =>
{
    var (info, error) = r.SetHz(req.Hz);
    return Results.Json(new { current = info.CurrentHz, supported = info.SupportedHz, error });
});

// Night mode (REAL — GDI gamma ramp; deliberately NOT Windows Night Light, see NightModeService.cs).
app.MapGet("/display/night", (NightModeService n) => Results.Json(new { on = n.On, warmth = n.Warmth }));
app.MapPost("/display/night", (NightModeRequest req, NightModeService n) =>
{
    var (on, warmth) = n.Set(req.On, req.Warmth);
    return Results.Json(new { on, warmth });
});

// Tablet mode (ADVISORY; write GATED behind GPDFORGE_ENABLE_HARDWARE=1 — see TabletModeService.cs).
app.MapGet("/display/tablet", (TabletModeService t) =>
{
    var s = t.Get();
    return Results.Json(new { convertible = s.Convertible, raw = s.Raw, applied = s.Applied, advisory = s.Advisory });
});
app.MapPost("/display/tablet", (TabletModeRequest req, TabletModeService t) =>
{
    var s = t.Set(req.Enable);
    return Results.Json(new { convertible = s.Convertible, raw = s.Raw, applied = s.Applied, advisory = s.Advisory });
});

// Keyboard backlight (ADVISORY — EC-controlled, no known safe write path; see KeyboardBacklightService.cs).
app.MapGet("/display/keyboard-backlight", (KeyboardBacklightService k) =>
{
    var s = k.Get();
    return Results.Json(new { controllable = s.Controllable, applied = s.Applied, advisory = s.Advisory });
});
app.MapPost("/display/keyboard-backlight", (KeyboardBacklightService k) =>
{
    var s = k.Set();
    return Results.Json(new { controllable = s.Controllable, applied = s.Applied, advisory = s.Advisory });
});

// --- Advanced (hardware-gated): LED/RGB, battery charge limit, undervolt/Curve Optimizer ---------
// All three: real validators/encoders below (unit-tested in core.tests), write GATED behind
// GPDFORGE_ENABLE_HARDWARE=1, and honest applied:false + advisory wherever no verified write path
// exists — which today is every case on this HX370 (see LedService.cs / ChargeLimitService.cs /
// CurveOptimizerService.cs). Never a blind EC/registry/SMU write.
app.MapGet("/led", (LedService led) =>
{
    var s = led.Get();
    return Results.Json(new { mode = s.Mode, color = s.Color, controllable = s.Controllable, applied = s.Applied, advisory = s.Advisory });
});
app.MapPost("/led", (LedRequest req, LedService led) =>
{
    if (!Enum.TryParse<LedMode>(req.Mode, ignoreCase: true, out var mode))
        return Results.BadRequest(new { error = new { code = "bad_mode", message = "mode must be one of Off, Solid, Breathe, Rotate" } });

    LedColor? color = null;
    if (!string.IsNullOrWhiteSpace(req.Color))
    {
        if (!LedColor.TryParse(req.Color, out var parsed))
            return Results.BadRequest(new { error = new { code = "bad_color", message = "color must be #RRGGBB or RRGGBB" } });
        color = parsed;
    }

    var s = led.Set(mode, color);
    return Results.Json(new { mode = s.Mode, color = s.Color, controllable = s.Controllable, applied = s.Applied, advisory = s.Advisory });
});

app.MapGet("/battery/charge-limit", (ChargeLimitService cl) =>
{
    var s = cl.Get();
    return Results.Json(new { percent = s.Percent, available = s.Available, applied = s.Applied, advisory = s.Advisory });
});
app.MapPost("/battery/charge-limit", (ChargeLimitRequest req, ChargeLimitService cl) =>
{
    var s = cl.Set(req.Percent);
    return Results.Json(new { percent = s.Percent, available = s.Available, applied = s.Applied, advisory = s.Advisory });
});

app.MapGet("/undervolt", (CurveOptimizerService uv) =>
{
    var s = uv.Get();
    return Results.Json(new { coCount = s.CoCount, offsetMv = s.OffsetMv, applied = s.Applied, advisory = s.Advisory });
});
app.MapPost("/undervolt", (UndervoltRequest req, CurveOptimizerService uv) =>
{
    var s = uv.Set(req.CoCount, req.OffsetMv);
    return Results.Json(new { coCount = s.CoCount, offsetMv = s.OffsetMv, applied = s.Applied, advisory = s.Advisory });
});

// Battery budget (minutes left + projections at other TDPs).
// Plan F6: plus `game`, the same charge spent on the game in front (`?game=` asks about another one)
// at what its own recorded battery play drained per hour; null when there is no game or not enough
// battery play of it, and the overlay then keeps the live-rate figure.
app.MapGet("/battery/budget", (string? game, BatteryService b, SessionRecorder recorder, SessionStore sessions, ModeState mode) =>
{
    var budget = b.GetBudget();
    var app = AppRulePolicy.Normalize(!string.IsNullOrWhiteSpace(game) ? game : recorder.CurrentApp);
    if (app.Length == 0 || FrameTarget.IsNonGame(app)) return Results.Json(budget);
    var played = sessions.List(null, 500).Where(s => AppRulePolicy.Normalize(s.App) == app);
    return SessionMath.BatteryRate(played, mode.Active) is var (whPerHour, rateMode)
        ? Results.Json(budget with { Game = BatteryEstimator.ForGame(app, budget.RemainingWh, whPerHour, rateMode) })
        : Results.Json(budget);
});

// The charge guard. It does NOT stop charging and cannot: see the advisory below and
// GET /battery/charge-limit. What it does is count the hours the pack spends plugged in and full —
// the pattern that ages lithium — and, opt-in, hold a cooler ceiling while that is happening,
// because temperature is the multiplier this daemon can actually influence.
app.MapGet("/battery/charge-guard", (ChargeGuardService guard) =>
{
    var now = DateTimeOffset.UtcNow;
    var s = guard.State;
    return Results.Json(new
    {
        enabled = guard.Config.Enabled,
        highSocPct = guard.Config.HighSocPct,
        alertAfterHours = guard.Config.AlertAfterHours,
        coolWhileCharging = guard.Config.CoolWhileCharging,
        coolToW = guard.Config.CoolToW,
        totalHoursAtHighSoc = guard.TotalHoursAtHighSoc(now),
        episodes = s.Episodes,
        episodeStartedUtc = s.EpisodeStartedUtc,
        // Null when no episode is running — not 0, which would read as "an episode that just began".
        episodeHours = s.EpisodeStartedUtc is { } started && now > started
            ? Math.Round((now - started).TotalHours, 2)
            : (double?)null,
        canStopCharging = false,
        advisory =
            "GPD Forge cannot stop charging on this board, and this is measured rather than assumed " +
            "(docs/adr/0004): no vendor tool implements a charge limit, ACPI declares no _BMC/_BMD, " +
            "and the EC fields that look like a threshold are never referenced by any firmware " +
            "method. Guessing an EC register for a charge controller on hardware with no vendor " +
            "recovery is not a risk worth taking. What this " +
            "does instead is measure the ageing pattern and, if you enable it, keep the machine " +
            "cooler while the pack sits full — lithium ages from time at high charge multiplied by " +
            "temperature, and temperature is the half that is reachable from here.",
    });
});

app.MapPost("/battery/charge-guard", (ChargeGuardRequest req, ChargeGuardService guard) =>
{
    var current = guard.Config;
    var applied = guard.Configure(new ChargeGuardConfig(
        Enabled: req.Enabled ?? current.Enabled,
        HighSocPct: req.HighSocPct ?? current.HighSocPct,
        AlertAfterHours: req.AlertAfterHours ?? current.AlertAfterHours,
        CoolWhileCharging: req.CoolWhileCharging ?? current.CoolWhileCharging,
        CoolToW: req.CoolToW ?? current.CoolToW));

    return Results.Json(new
    {
        enabled = applied.Enabled,
        highSocPct = applied.HighSocPct,
        alertAfterHours = applied.AlertAfterHours,
        coolWhileCharging = applied.CoolWhileCharging,
        coolToW = applied.CoolToW,
    });
});

// What the pack can still hold, against what it left the factory with. The values that this board
// does not expose are null with a stated reason — never a plausible substitute:
//   cycleCount     the EC returns 0 for a pack that has demonstrably lost capacity, so 0 means
//                  "not reported". Showing it would print "0 cycles" beside "91 % health".
//   cellTempC      the BatteryTemperature WMI class has no instances here.
// See core/Battery/BatteryHealth.cs for the full reasoning.
app.MapGet("/battery/health", (IBatteryHealthProbe probe, BatteryHealthHistory history) =>
{
    var r = probe.Read();
    return Results.Json(new
    {
        designedMwh = r.DesignedMilliwattHours,
        fullChargeMwh = r.FullChargeMilliwattHours,
        healthPercent = r.HealthPercent,
        cycleCount = r.CycleCount,
        cycleCountUnavailable = r.CycleCount is null
            ? "This board's EC does not report cycle count (it returns 0, which would read as an unused pack)."
            : null,
        cellTemperatureC = r.CellTemperatureC,
        cellTemperatureUnavailable = r.CellTemperatureC is null
            ? "No BatteryTemperature instance is exposed on this device."
            : null,
        chemistry = r.Chemistry,
        unavailable = r.Unavailable,
        degradationPoints = history.DegradationPoints(),
        trendUnavailable = history.TrendUnavailableReason(),
        samples = history.Samples()
            .OrderBy(s => s.AtUtc)
            .Select(s => new { atUtc = s.AtUtc, fullChargeMwh = s.FullChargeMilliwattHours, healthPercent = s.HealthPercent }),
    });
});

// Freezer: suspend/resume background processes (critical processes are protected).
app.MapGet("/freezer", (FreezerService f) => Results.Json(new { frozen = f.Frozen }));
// F5: what the Games editor offers to freeze while a game plays — the measured suggestions and any heavy
// app that is running, never the protected list. `game` (the rule's match) keeps the game itself out.
app.MapGet("/freezer/candidates", (string? game) =>
    game is { Length: > AppRulePolicy.MaxMatchLength }
        ? Results.BadRequest(new { error = new { code = "bad_game", message = $"game is at most {AppRulePolicy.MaxMatchLength} characters" } })
        : Results.Json(new { suggested = GameFreezer.Suggested, running = FreezeCandidates.Rank(FreezeCandidates.Snapshot(), game) }));
app.MapPost("/freezer/freeze", (FreezerRequest req, FreezerService f) =>
    string.IsNullOrWhiteSpace(req.Name)
        ? Results.BadRequest(new { error = new { code = "bad_name", message = "name required" } })
        : Results.Json(new { name = req.Name, suspended = f.FreezeByName(req.Name!), frozen = f.Frozen }));
app.MapPost("/freezer/thaw", (FreezerRequest req, FreezerService f) =>
    string.IsNullOrWhiteSpace(req.Name)
        ? Results.BadRequest(new { error = new { code = "bad_name", message = "name required" } })
        : Results.Json(new { name = req.Name, resumed = f.Thaw(req.Name!), frozen = f.Frozen }));

// Auto-TDP to target FPS (steers TDP in gaming mode once FPS telemetry is available).
app.MapGet("/auto-fps", (AutoFpsState s) => Results.Json(new { enabled = s.Enabled, targetFps = s.TargetFps }));
app.MapPost("/auto-fps", (AutoFpsRequest req, AutoFpsState s) =>
{
    if (req.Enable || req.Enabled == true)
        return Results.BadRequest(new { error = "Auto-FPS is unavailable in manual mode." });
    if (req.TargetFps > 0) s.TargetFps = req.TargetFps;
    return Results.Json(new { enabled = s.Enabled, targetFps = s.TargetFps });
});

// Auto-tuner: sweeps STAPM and picks the best point for a goal (ForgeWorker steps the sweep each
// tick — see TunerState.Tick). Honesty gate: on hardware without FPS telemetry wired yet (this
// HX370, today), a sweep runs but records nothing usable, so `best` stays null with a `note`
// explaining why rather than a faked reading — see core/Tuner/TunerState.cs.
app.MapGet("/tuner", (TunerState tuner) => Results.Json(new
{
    running = tuner.Running, goal = tuner.Goal.ToString(), targetFps = tuner.TargetFps,
    minW = tuner.MinW, maxW = tuner.MaxW, tempCapC = tuner.TempCapC, currentStapmW = tuner.CurrentStapmW,
    points = tuner.Points, best = tuner.Best, note = tuner.Note,
}));
app.MapPost("/tuner/start", (TunerStartRequest req, TunerState tuner) =>
{
    if (!Enum.TryParse<TuneGoal>(req.Goal, ignoreCase: true, out var goal))
        return Results.BadRequest(new { error = new { code = "bad_goal", message = "goal must be one of MaxFps, BestEfficiency, HoldTarget" } });

    tuner.Start(goal, req.TargetFps, req.MinW, req.MaxW, req.TempCapC);
    return Results.Json(new
    {
        running = tuner.Running, goal = tuner.Goal.ToString(), targetFps = tuner.TargetFps,
        minW = tuner.MinW, maxW = tuner.MaxW, tempCapC = tuner.TempCapC, currentStapmW = tuner.CurrentStapmW,
        points = tuner.Points, best = tuner.Best, note = tuner.Note,
    });
});

// Thermal/battery guardian: auto-throttles TDP on overheat and surfaces the latest alert.
app.MapGet("/guardian", (GuardianService g) => Results.Json(new
{
    enabled = g.Config.Enabled,
    autoThrottle = g.Config.AutoThrottle,
    tempThrottleC = g.Config.TempThrottleC,
    tempCriticalC = g.Config.TempCriticalC,
    throttleFloorW = g.Config.ThrottleFloorW,
    batteryLowPct = g.Config.BatteryLowPct,
    batteryCriticalPct = g.Config.BatteryCriticalPct,
    throttling = g.Throttling,
    throttledToW = g.ThrottledToW,
    lastAlert = g.LastAlert,
    lastSeverity = g.LastSeverity,
}));
app.MapPost("/guardian", (GuardianRequest r, GuardianService g) =>
{
    var c = g.Config;
    g.Configure(c with
    {
        Enabled = r.Enabled ?? c.Enabled,
        AutoThrottle = r.AutoThrottle ?? c.AutoThrottle,
        TempThrottleC = r.TempThrottleC ?? c.TempThrottleC,
        TempCriticalC = r.TempCriticalC ?? c.TempCriticalC,
        ThrottleFloorW = r.ThrottleFloorW ?? c.ThrottleFloorW,
        BatteryLowPct = r.BatteryLowPct ?? c.BatteryLowPct,
        BatteryCriticalPct = r.BatteryCriticalPct ?? c.BatteryCriticalPct,
    });
    return Results.Json(new
    {
        enabled = g.Config.Enabled, autoThrottle = g.Config.AutoThrottle,
        tempThrottleC = g.Config.TempThrottleC, tempCriticalC = g.Config.TempCriticalC,
        throttleFloorW = g.Config.ThrottleFloorW, batteryLowPct = g.Config.BatteryLowPct,
        batteryCriticalPct = g.Config.BatteryCriticalPct,
    });
});

// System health check / anomaly detection: pure rules (GpdForge.Health.HealthCheck) evaluated
// against a REAL live snapshot. Catches things like this unit's parked-fan-while-warm state, a
// firmware that's silently reverting TDP, or a critical-temp / high-discharge condition.
//
// Graded WITH the reading's age (audit, 2026-09-24): a sampler whose hardware read hangs keeps serving
// its last snapshot, and grading that alone reported "ok" while the guardian had stopped.
//
// And with the one daemon-side fact that was silent (audit round 2, 2026-09-24): the installed service
// is in session 0 and sees no foreground app of its own, so `foreground_unreported` says when no
// session agent is reporting one. `ac_unknown` comes from the snapshot itself.
app.MapGet("/health/check", async (ITelemetrySource t, SessionForegroundApp foreground, CancellationToken ct) =>
{
    var reading = await t.ReadAsync(ct);
    var signals = new HealthSignals(ForegroundUnreported: HealthSignals.ForegroundBlind(
        DaemonSession.Id, foreground.Describe().Source));
    var report = HealthCheck.Evaluate(reading, DateTimeOffset.UtcNow, new HealthContext(), signals);
    return Results.Json(report);
});

// Settings backup / restore: a straightforward aggregation over the existing services/state above
// (no new persistence layer). Import is tolerant — each section applies only if present, unknown
// JSON fields are ignored by the default deserializer, and every value still goes through the same
// clamping/merge the section's own POST endpoint uses.
app.MapGet("/settings/export", (GuardianService guardian, FanState fan, FanOverride gameFan, DisplayService display, PowerSourceState powerSource, AutoFpsState autoFps) =>
{
    FanPreference snapshot;
    lock (gameFan.Sync)
        snapshot = fan.Snapshot with { Mode = gameFan.PersistableMode(fan) };
    return Results.Json(new
    {
        modePresets = ModeProfiles.Snapshot().ToDictionary(
            k => k.Key,
            v => new { stapmW = v.Value.StapmW, fastW = v.Value.FastW, slowW = v.Value.SlowW, tctlC = v.Value.TctlC }),
        guardian = new
        {
            enabled = guardian.Config.Enabled, autoThrottle = guardian.Config.AutoThrottle,
            tempThrottleC = guardian.Config.TempThrottleC, tempCriticalC = guardian.Config.TempCriticalC,
            throttleFloorW = guardian.Config.ThrottleFloorW, batteryLowPct = guardian.Config.BatteryLowPct,
            batteryCriticalPct = guardian.Config.BatteryCriticalPct,
        },
        fanCurve = snapshot.Curve,
        fanManualDuty = snapshot.ManualDuty,
        fanMode = snapshot.Mode,   // a backup holds the user's fan, not a game's
        brightness = display.GetBrightness(),
        powerSource = powerSource.Config,
        autoFps = new { enabled = autoFps.Enabled, targetFps = autoFps.TargetFps },
    });
});

app.MapPost("/settings/import", (SettingsImportRequest req, GuardianService guardian, FanState fan, FanPreferenceStore fanStore, FanOverride gameFan, ILogger<FanState> fanLog, FanControlState controlState, DisplayService display, PowerSourceState powerSource, AutoFpsState autoFps, ModePresetStore presetStore) =>
{
    var applied = new List<string>();
    if (req.FanCurve?.IsValid() == false || (req.FanMode == "Custom" && req.FanCurve is null))
        return Results.BadRequest(new { error = "Curva de ventilador incompleta o inválida." });
    if (req.AutoFps?.Enable == true || req.AutoFps?.Enabled == true)
        return Results.BadRequest(new { error = "Auto-FPS is unavailable in manual mode." });
    if (req.PowerSource is { } source &&
        (source.OnBatteryMode is not null && !ModeCatalogue.Exists(source.OnBatteryMode)
        || source.OnAcMode is not null && !ModeCatalogue.Exists(source.OnAcMode)))
        return Results.BadRequest(new { error = "Unknown battery or AC preset." });

    // Detect unavailable destinations before committing any section. A later disk failure
    // can still happen, so always identify which sections were actually committed.
    IResult ImportFailure(string section, int status = StatusCodes.Status503ServiceUnavailable) =>
        applied.Count == 0
            ? Results.Json(new { error = $"Unable to save {section}.", failed = section }, statusCode: status)
            : Results.Json(new { error = $"Unable to save {section}.", failed = section, applied }, statusCode: status);
    foreach (var (requested, file, section) in new[] {
        (req.ModePresets is not null, "mode-presets.json", "modePresets"),
        (req.PowerSource is not null, "power-source.json", "powerSource"),
        (FanControlPolicy.IsValidMode(req.FanMode), "fan.json", "fanMode") })
    {
        if (!requested) continue;
        string path = Path.Combine(DataRoot.Current, file);
        try
        {
            if (Directory.Exists(path)) return ImportFailure(section);
            if (!File.Exists(path)) continue;
            if ((File.GetAttributes(path) & (FileAttributes.ReadOnly | FileAttributes.ReparsePoint)) != 0)
                return ImportFailure(section);
            using var probe = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return ImportFailure(section);
        }
    }

    if (req.ModePresets is not null)
    {
        var presets = new Dictionary<string, GpdForge.Tdp.TdpProfile>(StringComparer.OrdinalIgnoreCase);
        foreach (var (presetMode, edit) in req.ModePresets)
        {
            if (string.IsNullOrWhiteSpace(presetMode) || edit is null)
                return Results.BadRequest(new { error = "modePresets entries require a known mode and a complete profile." });
            if (!ModeCatalogue.Exists(presetMode))
                return Results.BadRequest(new { error = $"Unknown mode '{presetMode}' in modePresets." });
            presets[presetMode] = new GpdForge.Tdp.TdpProfile(edit.StapmW, edit.FastW, edit.SlowW, edit.TctlC);
        }
        try
        {
            ModeProfiles.PersistMany(presetStore, presets);
            applied.Add("modePresets");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            app.Logger.LogError(ex, "Could not save imported mode presets.");
            return ImportFailure("modePresets");
        }
    }
    // Persist the power mapping before changing live protection, fan or display settings.
    if (req.PowerSource is not null)
    {
        if (UpdatePowerSource(powerSource, req.PowerSource, out _) is { } error)
            return ImportFailure("powerSource", (error as IStatusCodeHttpResult)?.StatusCode ?? 503);
        applied.Add("powerSource");
    }
    if (FanControlPolicy.IsValidMode(req.FanMode))
    {
        var request = new FanRequest(req.FanMode, req.FanManualDuty, req.FanCurve);
        if (SaveFanPreference(fanStore, fan, gameFan, fanLog, request, controlState) is { } failed)
            return ImportFailure("fanMode", (failed as IStatusCodeHttpResult)?.StatusCode ?? 503);
        applied.Add("fanMode");
    }
    if (req.Guardian is not null)
    {
        var r = req.Guardian; var c = guardian.Config;
        guardian.Configure(c with
        {
            Enabled = r.Enabled ?? c.Enabled,
            AutoThrottle = r.AutoThrottle ?? c.AutoThrottle,
            TempThrottleC = r.TempThrottleC ?? c.TempThrottleC,
            TempCriticalC = r.TempCriticalC ?? c.TempCriticalC,
            ThrottleFloorW = r.ThrottleFloorW ?? c.ThrottleFloorW,
            BatteryLowPct = r.BatteryLowPct ?? c.BatteryLowPct,
            BatteryCriticalPct = r.BatteryCriticalPct ?? c.BatteryCriticalPct,
        });
        applied.Add("guardian");
    }
    if (req.Brightness is int level) { display.SetBrightness(level); applied.Add("brightness"); }
    if (req.AutoFps is not null)
    {
        if (req.AutoFps.TargetFps > 0) autoFps.TargetFps = req.AutoFps.TargetFps;
        applied.Add("autoFps");
    }

    return Results.Json(new { applied });
});

// SPA fallback: any non-API path returns index.html (no-op if wwwroot/index.html is absent).
app.MapFallbackToFile("index.html");

app.Run();

static IResult? UpdatePowerSource(PowerSourceState state, PowerSourceRequest request, out PowerSourceConfig? saved)
{
    saved = null;
    try { saved = state.Update(request); return null; }
    catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        return Results.Json(new { error = "Power source settings could not be saved." }, statusCode: 503);
    }
}

// The single shape every /app-rules response uses. `modes` and `autoProfiles` ride along because the
// editor cannot be honest without them: it has to offer exactly the modes a rule may select, and it
// has to be able to say "these are stored but nothing is applying them" when the gate is closed.
// Publish the fan request only if it has been durably saved.
static IResult? SaveFanPreference(FanPreferenceStore store, FanState f, FanOverride gameFan, ILogger log,
    FanRequest request, FanControlState control)
{
    try
    {
        if (!f.Save(request, store.Write, gameFan, control))
            return Results.BadRequest(new { error = "Curva incompleta, descendente o fuera del intervalo permitido." });
        return null;
    }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        log.LogWarning(ex, "Could not persist fan preference.");
        return Results.Json(new { error = "No se pudo guardar la preferencia del ventilador." }, statusCode: 503);
    }
}

// 400 { error, code }: the sentence the UI shows verbatim, and a stable code beside it.
static IResult RuleRejected(string code, string message) => Results.BadRequest(new { error = message, code });
static IResult RuleRejectedFrom(ArgumentException ex) =>
    RuleRejected(ex is AppRuleRejectedException r ? r.Code : "bad_rule", ex.Message);

// Forge Advisor (plan F3): gathers what the pure rules judge. The game is the one asked about, else the
// one presenting frames, else the session recorder's current app. Live readings (frame pacing, the
// guardian, the cap and limit in force) count only when that game is the one in front — for any other
// game the advice rests on its last session and its stored profile.
static AdvisorView AdvisorPayload(IServiceProvider sp, string? gameQuery)
{
    var frames = sp.GetService<IFrameTimeSource>();
    FrameTimeSeries? series = frames is not null && frames.TryGetFrameTimes(out var s) ? s : null;
    var recorder = sp.GetRequiredService<SessionRecorder>();
    var game = AppRulePolicy.Normalize(!string.IsNullOrWhiteSpace(gameQuery) ? gameQuery : series?.Process ?? recorder.CurrentApp);
    var advisor = sp.GetRequiredService<AdvisorService>();
    if (game.Length == 0)
        return new AdvisorView(null, false, null, null, [], advisor.Applied.Take(10).ToArray());

    var liveMetrics = series is not null && AppRulePolicy.Normalize(series.Process) == game ? FramePacing.Compute(series.FrameTimesMs) : null;
    var live = liveMetrics is not null;
    int? hz = null;
    try { hz = sp.GetRequiredService<RefreshRateService>().GetInfo().CurrentHz is > 0 and var h ? h : null; }
    catch (Exception) { /* no refresh reading: the cap rules stay quiet rather than guess */ }
    var rules = sp.GetRequiredService<IAppRuleStore>();
    var profile = rules.RuleFor(game)?.Overrides;
    var played = sp.GetRequiredService<SessionStore>().List(null, 500)
        .Where(x => AppRulePolicy.Normalize(x.App) == game).ToArray();
    var last = played.FirstOrDefault(x => x.FpsAvg is not null);
    // Plan F6: unplugged is judged from the sampler's last reading; an unsampled daemon is not "on battery".
    var reading = sp.GetRequiredService<TelemetrySampler>().Latest;
    var ceiling = sp.GetRequiredService<ThermalCeilingLearner>().CeilingFor(game);
    var input = new AdvisorInput(
        Game: game,
        Live: liveMetrics,
        LastSession: last,
        RefreshHz: hz,
        FrameCapFps: live ? sp.GetRequiredService<GpuDesiredState>().FrameCapFps : null,
        GuardianThrottling: live && sp.GetRequiredService<GuardianService>().Throttling,
        LearnedCeilingW: ceiling,
        StapmW: profile?.StapmW ?? (live ? sp.GetRequiredService<TdpState>().Last?.Requested.StapmW : null),
        Profile: profile,
        OnBattery: reading.IsSampled && !reading.Snapshot.AcConnected,
        Mode: sp.GetRequiredService<ModeState>().Active,
        ModeHistory: SessionMath.CompareModes(played));
    return new AdvisorView(game, live, hz, ceiling is double c ? Math.Round(c, 1) : null,
        advisor.Visible(AdvisorRules.Advise(input)),
        advisor.Applied.Where(a => a.Game == game).Take(10).ToArray());
}

static object RulesPayload(IAppRuleStore rules, bool autoProfilesEnabled) => new
{
    rules = rules.List(),
    modes = AppRulePolicy.SelectableModes,
    autoProfiles = autoProfilesEnabled,
    lastMatch = rules.LastMatch,
};

namespace GpdForge.Api
{
    // ModeState: core/Api/ModeState.cs (persisted since audit round 2, 2026-09-24).

    public sealed record ModeRequest(string? Name);
    public sealed record ModeAutoRequest(bool? Enabled);
    public sealed record TdpRequest(int StapmW);
    // An incomplete edit would otherwise turn missing values into zero, silently clamping
    // a saved profile to 5 W or 60 C. Both import and single-preset edits require all limits.
    public sealed record ProfileEdit(
        [property: JsonRequired] int StapmW, [property: JsonRequired] int FastW,
        [property: JsonRequired] int SlowW, [property: JsonRequired] int TctlC);

    /// <summary>Body of POST/PUT /app-rules. Nullable so a malformed body reaches
    /// <c>AppRulePolicy.Validate</c> and comes back as a sentence the user can act on, rather than as
    /// a model-binding failure.</summary>
    /// <para><c>Overrides</c> is kept raw (F1): an absent key must stay distinguishable from null, and a
    /// wrong type must come back as a coded 400 — RuleOverridesJson reads it.</para>
    public sealed record AppRuleEdit(string? Match, string? Mode, bool? Enabled, System.Text.Json.JsonElement Overrides = default);

    /// <summary>Body of POST /app-rules/{id}/move. Negative moves the rule towards higher precedence.</summary>
    public sealed record AppRuleMove(int Delta);
    /// <summary>Body of POST /advisor/apply and /advisor/dismiss: a suggestion id from GET /advisor/suggestions.</summary>
    public sealed record AdvisorRequest(string? Id);
    public sealed record BrightnessRequest(int Level);
    public sealed record RefreshRateRequest(int Hz);
    public sealed record NightModeRequest(bool On, int? Warmth);
    public sealed record TabletModeRequest(bool Enable);

    // --- Advanced (hardware-gated): LED/RGB, battery charge limit, undervolt/Curve Optimizer ---
    public sealed record LedRequest(string? Mode, string? Color);
    public sealed record ChargeLimitRequest(int Percent);
    public sealed record UndervoltRequest(int? CoCount, int? OffsetMv);

    /// <summary>Mode is Auto/Quiet/Balanced/Aggressive/Manual/Custom; ManualDuty (0..255) is the fixed duty
    /// used only while Mode == "Manual" — see core/Fan/FanTickPolicy.cs.</summary>
    public sealed record FanRequest(string? Mode, int? ManualDuty, CustomFanCurve? Curve = null);
    public sealed record FreezerRequest(string? Name);
    public sealed record AutoFpsRequest(double TargetFps, bool Enable, bool? Enabled = null);
    public sealed class AutoFpsState { public bool Enabled { get; set; } public double TargetFps { get; set; } = 60; public int CurrentStapm { get; set; } = 25; }
    public sealed record GuardianRequest(bool? Enabled, bool? AutoThrottle, double? TempThrottleC, double? TempCriticalC, int? ThrottleFloorW, int? BatteryLowPct, int? BatteryCriticalPct);

    // --- Auto-tuner (POST /tuner/start body) — see core/Tuner/TunerState.cs for the rest. ---
    public sealed record TunerStartRequest(string? Goal, int? TargetFps, int? MinW, int? MaxW, int? TempCapC);

    // --- Migration + config: per-power-source auto mode-switch + settings backup/restore ---
    public sealed record PowerSourceRequest(bool? Enabled, string? OnBatteryMode, string? OnAcMode);

    /// <summary>Tolerant settings-restore payload: every section is optional, and each one that IS
    /// present is applied through the same logic its own POST endpoint uses (see
    /// POST /settings/import). Unknown top-level JSON fields are ignored by the default
    /// deserializer, matching the "apply what's present, ignore unknown" contract.</summary>
    public sealed record SettingsImportRequest(
        Dictionary<string, ProfileEdit>? ModePresets,
        GuardianRequest? Guardian,
        string? FanMode,
        int? Brightness,
        PowerSourceRequest? PowerSource,
        AutoFpsRequest? AutoFps,
        CustomFanCurve? FanCurve = null,
        int? FanManualDuty = null);

    public sealed record JobConstraints(bool? RequireAC, int? MaxTempC, string? Window);
    public sealed record JobRequest(string? Cmd, JobConstraints? Constraints);
    public sealed record Job(string Id, string Cmd, string Status);

    /// <summary>In-memory job store for the local API. A "running" job holds an anti-standby lock
    /// for as long as it stays running (see GpdForge.Ai.AntiStandbyService) — an unattended AI batch
    /// job must not get silently paused by Modern Standby.</summary>
    public sealed class JobsState(AntiStandbyService antiStandby)
    {
        private readonly List<Job> _jobs = [];
        private readonly HashSet<string> _holding = new(StringComparer.Ordinal);
        private readonly object _gate = new();
        private int _seq;

        public IReadOnlyList<Job> All { get { lock (_gate) return _jobs.ToArray(); } }

        /// <summary>
        /// Records a job. Deliberately does NOT take an anti-standby hold — see below.
        ///
        /// 🔴 It used to. Until 2026-09-02 a `running` job called <c>antiStandby.Start()</c>, and the
        /// only thing that releases a hold is <see cref="Finish"/>, which nothing in this codebase
        /// calls: there is no job executor, jobs resolve their status synchronously on POST /jobs and
        /// never progress. So every POST /jobs on AC pinned Windows awake for the remaining uptime of
        /// the service.
        ///
        /// Observed on the live daemon before the fix: holders 0 → 1 after one request, still 1
        /// twenty seconds later, and <c>POST /ai/anti-standby {enable:false}</c> could not clear it —
        /// there was no route back at all short of restarting the service.
        ///
        /// The damage is worse than a stuck counter: it silently defeats the Standby Doctor, which is
        /// this project's flagship subsystem. A user who ran one job would find their handheld never
        /// sleeping again and nothing on screen saying why.
        ///
        /// The hold/release wiring stays (see <see cref="Finish"/>) because it is correct and tested;
        /// what is removed is ACQUIRING a hold that nothing can release. A future job runner may call
        /// Start again — on the same day it can guarantee Finish.
        /// </summary>
        /// <param name="_">Constraints are accepted and discarded. Only RequireAC is evaluated, by the
        /// caller, before this is called. maxTempC and window are documented but not enforced.</param>
        public Job Add(string cmd, JobConstraints? _, string status)
        {
            lock (_gate)
            {
                var job = new Job($"job-{++_seq}", cmd, status);
                _jobs.Add(job);
                return job;
            }
        }

        /// <summary>
        /// Marks a job finished (status "done") and releases its anti-standby hold, if it held one.
        /// Nothing in this phase calls this automatically yet — there is no job executor here, jobs
        /// resolve their status synchronously on POST /jobs — but the hold/release wiring itself is
        /// real and unit-tested, ready for whichever future job runner actually drives a job to
        /// completion. Returns false if the id is unknown.
        /// </summary>
        public bool Finish(string id)
        {
            lock (_gate)
            {
                int idx = _jobs.FindIndex(j => j.Id == id);
                if (idx < 0) return false;
                if (_holding.Remove(id)) antiStandby.Stop();
                _jobs[idx] = _jobs[idx] with { Status = "done" };
                return true;
            }
        }
    }

    // --- Agents / AI mode ---
    public sealed record AntiStandbyRequest(bool Enable);

    /// <summary>What the user-session GPU agent posts to /gpu/state. No timestamp: the daemon stamps
    /// arrival itself, because freshness is exactly what this endpoint exists to establish and a
    /// clock we do not control is not evidence about it.</summary>
    /// <summary>POST /gpu/frame-cap. Null Fps disables the cap, which is an intent, not an omission.</summary>
    public sealed record FrameCapRequest(int? Fps);
    public sealed record GpuClockRequest(int? Mhz);
    public sealed record GpuImageBody(bool? Rsr, int? RsrSharpness, bool? Ris, int? RisSharpness);

    /// <summary>POST /standby/hibernate. Seconds of idle before hibernating; 0 means never. Null for
    /// a field leaves that power source untouched.</summary>
    public sealed record HibernateIdleRequest(int? OnBatterySeconds, int? OnAcSeconds);

    /// <summary>Every field nullable so a caller can change one setting without restating the rest —
    /// a partial POST that silently reset the others to their defaults would be a trap.</summary>
    public sealed record ChargeGuardRequest(
        bool? Enabled,
        int? HighSocPct,
        double? AlertAfterHours,
        bool? CoolWhileCharging,
        int? CoolToW);

    public sealed record GpuAgentReportRequest(
        bool Available,
        string? Status,
        string? AdlxVersion,
        string? Detail,
        GpdForge.Gpu.GpuSettingsSnapshot? Settings);
    /// <summary>What the user-session agent posts to /session/foreground: the foreground process
    /// name without a path, or null when nothing is in front.</summary>
    public sealed record SessionForegroundRequest(string? Process);
    public sealed record VramRequest(double? RequestedMb);

    /// <summary>Tracks whether the manual "keep awake" override (POST /ai/anti-standby) is on, so a
    /// repeated POST with the same value doesn't double-acquire/-release the ref-counted hold.</summary>
    public sealed class AiState { public bool ManualAntiStandby { get; set; } }
}
