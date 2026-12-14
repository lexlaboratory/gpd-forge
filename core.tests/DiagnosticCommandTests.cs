// GPD Forge — read-only diagnostics on isolated input. GPL-3.0-or-later.
using System.Diagnostics;
using GpdForge.SystemControl;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class DiagnosticCommandTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("gpdforge-probe-").FullName;

    public void Dispose() => Directory.Delete(_dir, recursive: true);

    private async Task<string> Probe(params string[] args)
    {
        var start = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = _dir, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
        };
        start.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "GpdForge.Service.dll"));
        foreach (var arg in args) start.ArgumentList.Add(arg);
        start.Environment[DataRoot.OverrideVariable] = _dir;
        start.Environment["GPDFORGE_ENABLE_HARDWARE"] = "0";
        start.Environment["GPDFORGE_ENABLE_FAN_CONTROL"] = "0";
        start.Environment["GPDFORGE_ENABLE_GPU_PROFILES"] = "0";
        start.Environment["GPDFORGE_RYZENADJ"] = Path.Combine(_dir, "missing.exe");
        using var child = Process.Start(start)!;
        var output = child.StandardOutput.ReadToEndAsync();
        var error = child.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try { await child.WaitForExitAsync(timeout.Token); }
        finally { if (!child.HasExited) child.Kill(entireProcessTree: true); }
        Assert.True(child.ExitCode == 0, await error);
        return await output;
    }

    [Fact]
    public async Task A_missing_reader_is_explicit_and_never_reported_as_zero_watts()
    {
        string report = await Probe("--probe-tdp");
        Assert.Contains("ryzenadj not found", report);
        Assert.DoesNotContain("STAPM LIMIT", report);
    }

    [Fact]
    public async Task A_file_diff_shows_offsets_and_detects_unchanged_or_mismatched_inputs()
    {
        File.WriteAllBytes(Path.Combine(_dir, "a.bin"), [0, 1, 2, 3]);
        File.WriteAllBytes(Path.Combine(_dir, "b.bin"), [0, 1, 255, 3]);
        var report = await Probe("--probe-hid-diff", "a.bin", "b.bin");
        Assert.Contains("1 byte(s) changed of 4", report);
        Assert.Contains("0x002  02 -> FF", report);
        Assert.Contains("Nothing moved", await Probe("--probe-hid-diff", "a.bin", "a.bin"));
        File.WriteAllBytes(Path.Combine(_dir, "b.bin"), [0]);
        Assert.Contains("different sizes", await Probe("--probe-hid-diff", "a.bin", "b.bin"));
    }

    [Fact]
    public async Task Existing_sleep_reports_explain_failed_resumes_and_stop_codes_without_elevation()
    {
        const string file = "example report.html";
        Assert.Contains("no such report", await Probe("--probe-sleepstudy", file));
        File.WriteAllText(Path.Combine(_dir, file), """
            <script>var LocalSprData = {"ScenarioInstances":[
              {"Type":5,"Duration":3600000000,"EntryTimestamp":"2026-07-01T00:00:00Z","ExitTimestamp":"2026-07-01T01:00:00Z"},
              {"Type":9,"Duration":0,"EntryTimestamp":"2026-07-01T01:00:00Z","ExitTimestamp":"2026-07-01T01:00:00Z"},
              {"Type":10,"Duration":0,"EntryTimestamp":"2026-07-01T02:00:00Z","ExitTimestamp":"2026-07-01T02:00:00Z",
               "Metadata":{"Values":[{"Key":"EventLog.BugcheckCode","Value":"0x133"}]}}
            ]};</script>
            """);
        var report = await Probe("--probe-sleepstudy", file);
        Assert.Contains("sessions parsed  : 3", report);
        Assert.Contains("failed resume", report);
        Assert.Contains("stop code 0x133", report);
        Assert.Contains("abnormal shutdowns: 1", report);
    }

    [Theory]
    [InlineData("--probe", "cpuTempC", "ac         =")]
    [InlineData("--probe-display", "brightness", "display probe")]
    [InlineData("--probe-power-policy", "Active scheme", "originals recorded: False")]
    [InlineData("--probe-standby", "last wake reason", "sleep blockers")]
    public async Task Read_only_probes_keep_a_stable_shape_on_machines_without_sensors(
        string option, string expected, string other)
    {
        var report = await Probe(option);
        Assert.Contains(expected, report);
        Assert.Contains(other, report);
        Assert.Empty(Directory.GetFiles(_dir));
    }
}
