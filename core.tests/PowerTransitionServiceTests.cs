// GPD Forge — power transitions and error reporting with private files and simulated powercfg. GPL-3.0-or-later.
using GpdForge.Battery;
using GpdForge.Standby;
using GpdForge.Tdp;
using GpdForge.Telemetry;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class PowerTransitionServiceTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "gpdforge-tests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_dir)) Directory.Delete(_dir, recursive: true);
    }

    private sealed class PowerRunner : IProcessRunner
    {
        public List<string> Arguments { get; } = [];
        public string? FailOn { get; init; }
        public string States { get; init; } = "    Hibernate";

        public Task<string> RunAsync(string exePath, string arguments, CancellationToken ct)
        {
            Assert.Equal("powercfg.exe", exePath);
            Arguments.Add(arguments);
            if (FailOn != null && arguments.StartsWith(FailOn))
                throw new IOException("Simulated policy denial");
            return Task.FromResult(arguments == "/a" ? States : "");
        }
    }

    [Fact]
    public async Task Simulated_hibernate_changes_require_a_readback_before_claiming_success()
    {
        var runner = new PowerRunner();
        var service = new HibernateService(runner);
        var read = await service.ReadAsync(CancellationToken.None);
        // Deliberately request a different DC value. No real powercfg process is ever launched.
        int requested = read.OnBattery.HibernateIdleSeconds == 900 ? 1200 : 900;
        var result = await service.SetHibernateIdleAsync(requested, 1800, CancellationToken.None);
        Assert.False(result.Applied);
        Assert.Contains("reads", result.Detail);
        Assert.Equal(new[]
        {
            "/a", "/a",
            $"/setdcvalueindex SCHEME_CURRENT SUB_SLEEP {HibernatePolicy.HibernateIdleSetting} {requested}",
            $"/setacvalueindex SCHEME_CURRENT SUB_SLEEP {HibernatePolicy.HibernateIdleSetting} 1800",
            "/setactive SCHEME_CURRENT", "/a"
        }, runner.Arguments);
    }

    [Theory]
    [InlineData("/a")]
    [InlineData("/setacvalueindex")]
    public async Task A_failed_power_command_is_reported_and_stops_the_transaction(string failOn)
    {
        var runner = new PowerRunner { FailOn = failOn };
        var service = new HibernateService(runner);
        var result = await service.SetHibernateIdleAsync(null, 1800, CancellationToken.None);
        Assert.False(result.Applied);
        Assert.Contains("Simulated policy denial", result.Detail);
        Assert.DoesNotContain("/setactive SCHEME_CURRENT", runner.Arguments);
    }

    [Fact]
    public async Task No_idle_timeouts_are_sent_if_the_firmware_refuses_hibernate()
    {
        var runner = new PowerRunner { States = "    Hibernate\n        Not supported" };
        var result = await new HibernateService(runner).SetHibernateIdleAsync(500, 700, CancellationToken.None);
        Assert.False(result.Applied);
        Assert.Contains("Not supported", result.Detail);
        Assert.Equal("/a", Assert.Single(runner.Arguments));
    }

    [Fact]
    public void Charge_episodes_survive_restart_without_double_counting_the_plugged_in_time()
    {
        var now = DateTimeOffset.UnixEpoch;
        var full = TelemetrySnapshot.Unmeasured with { AcConnected = true, AcUnknown = false, BatteryPct = 100 };
        var guard = new ChargeGuardService(new FileChargeGuardStore(_dir));
        guard.Observe(full, now);

        var restored = new ChargeGuardService(new FileChargeGuardStore(_dir));
        Assert.Equal(2, restored.TotalHoursAtHighSoc(now.AddHours(2)));
        Assert.NotNull(restored.Observe(full, now.AddHours(5)).Alert);
        Assert.Null(restored.Observe(full, now.AddHours(6)).Alert);
        var clear = restored.Observe(full with { AcConnected = false }, now.AddHours(7));
        Assert.True(clear.ClearCool);

        var state = new FileChargeGuardStore(_dir).Read();
        Assert.Equal(7, state.TotalHoursAtHighSoc);
        Assert.Equal(1, state.Episodes);
        Assert.Null(state.EpisodeStartedUtc);
    }

    [Fact]
    public void A_broken_charge_store_is_quarantined_and_guarding_continues_if_writes_fail()
    {
        var store = new FileChargeGuardStore(_dir);
        var path = Path.Combine(_dir, "charge-guard.json");
        File.WriteAllText(path, "{");
        var guard = new ChargeGuardService(store);
        Assert.Single(Directory.GetFiles(_dir, "charge-guard.json.corrupt-*"));
        Directory.CreateDirectory(path);
        guard.Configure(guard.Config with { CoolWhileCharging = true, CoolToW = 14 });
        var full = TelemetrySnapshot.Unmeasured with { AcConnected = true, AcUnknown = false, BatteryPct = 100 };
        Assert.Equal(14, guard.Observe(full, DateTimeOffset.UnixEpoch).CoolToW);
        Assert.Equal(DateTimeOffset.UnixEpoch, guard.State.EpisodeStartedUtc);
        Assert.True(guard.Observe(full with { AcConnected = false }, DateTimeOffset.UnixEpoch.AddHours(1)).ClearCool);
        Assert.Equal(1, guard.State.Episodes);
        Assert.Empty(Directory.GetFiles(_dir, "charge-guard.json.tmp-*"));
    }
}
