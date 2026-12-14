// GPD Forge — ForgeWorker's TDP duties, end to end over a fake SMU. GPL-3.0-or-later.
//
// The pieces (TdpIntent, TdpReasserter, AutoFpsStep) are tested on their own; these tests pin that
// the worker actually USES them, with the production controller stack underneath (audit decorator →
// closed loop → backend). Each test drives the real loop one published sample at a time.
using GpdForge.Alerts;
using GpdForge.Api;
using GpdForge.Battery;
using GpdForge.Broker;
using GpdForge.Fan;
using GpdForge.Guardian;
using GpdForge.History;
using GpdForge.Profiles;
using GpdForge.Sessions;
using GpdForge.SystemControl;
using GpdForge.Tdp;
using GpdForge.Telemetry;
using GpdForge.Tuner;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class ForgeWorkerTdpTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "gpdforge-tests", Guid.NewGuid().ToString("n"));

    private readonly FakeSilicon _silicon = new();
    private readonly HardwareAuditLog _audit = new();
    private readonly AlertStore _alertStore;
    private readonly AlertService _alerts;
    private readonly TdpState _state = new();
    private readonly SwitchableDetector _detector = new();
    private readonly ManualTimeProvider _clock = new();
    private readonly ScriptedTelemetrySource _source = new();
    private readonly ModeState _mode = new();
    private readonly AutoFpsState _autoFps = new();
    private readonly GuardianService _guardian = new();
    private readonly TdpIntent _intent = new();
    private readonly PowerSourceState _powerSource = new();
    private readonly ForgeWorker _worker;

    public ForgeWorkerTdpTests()
    {
        Directory.CreateDirectory(_dir);
        _alertStore = new AlertStore(_dir);
        _alerts = new AlertService(_alertStore);
        var tdp = new SerializedTdpController(
            new AuditingTdpController(new ClosedLoopTdpController(_silicon, new NoWait()), _audit, _state, "test"), _state);
        _worker = new ForgeWorker(
            NullLogger<ForgeWorker>.Instance, tdp, new StubFanController(), _source, _mode, _autoFps,
            new FpsTdpController(), new FreezerService(new NullSuspender()), _guardian,
            new ProfileApplier(tdp, _detector, intent: _intent, state: _state, guardian: _guardian), _powerSource, new TunerState(),
            _alerts, new ChargeGuardService(new MemoryChargeGuardStore()),
            new SessionRecorder(new SessionStore(_dir)),
            _intent, _state, new TdpReasserter(_silicon, tdp, _state, _detector, _intent, _mode, _clock));
    }

    public void Dispose()
    {
        try { _worker.StopAsync(CancellationToken.None).GetAwaiter().GetResult(); } catch { }
        _worker.Dispose();
        try { Directory.Delete(_dir, recursive: true); } catch { }
    }

    private static TelemetrySnapshot Cool(double? fps = null) =>
        TelemetrySnapshot.Unmeasured with { CpuTempC = 55, BatteryPct = 60, Fps = fps, AcUnknown = false };

    private IEnumerable<string> Writes(string owner) =>
        _audit.Recent(500).Where(w => w.Subsystem == "tdp" && w.Detail.StartsWith($"[{owner}]")).Select(w => w.Detail);

    /// <summary>Publishes one sample and waits until the worker has finished the tick it causes.</summary>
    private async Task TickAsync(TelemetrySnapshot snapshot)
    {
        _source.Publish(snapshot);
        long published = _source.Latest.Sequence;
        // The worker asks to wait past sample N only once it has finished everything tick N does,
        // TDP writes included — an exact completion signal, where a history count would fire at the
        // START of the tick.
        await Until(() => _source.LastWaitAfter >= published);
    }

    private static async Task Until(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(5);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("condition not reached in 5 s");
            await Task.Delay(10);
        }
    }

    [Fact]
    public async Task Thermal_episode_survives_history_changes_and_escalates_until_recovery()
    {
        _guardian.Configure(new GuardianConfig(AutoThrottle: false));
        Assert.False(_alerts.Summary().Monitoring);
        await _worker.StartAsync(CancellationToken.None);
        await TickAsync(Cool() with { CpuTempC = 91 });
        var wire = System.Text.Json.JsonSerializer.SerializeToElement(_alerts.Summary(),
            new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)
            { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } });
        Assert.True(wire.TryGetProperty("active", out var active));
        var first = Assert.Single(active.EnumerateArray());
        Assert.Equal("thermal", first.GetProperty("key").GetString());
        Assert.Equal("Aviso", first.GetProperty("severity").GetString());
        Assert.Equal(1, first.GetProperty("count").GetInt32());
        Assert.Equal(first.GetProperty("sinceUtc").GetDateTimeOffset(), first.GetProperty("lastSeenUtc").GetDateTimeOffset());
        var id = first.GetProperty("episodeId").GetGuid();
        var previous = Assert.Single(_alerts.List());
        Assert.True(_alerts.Summary().Monitoring);
        Assert.Equal(id, previous.EpisodeId);
        Assert.True(_alerts.Acknowledge(previous.Id));
        Assert.True(_alerts.Delete(previous.Id));
        Assert.Equal(id, Assert.Single(_alerts.Summary().Active).EpisodeId);
        await TickAsync(Cool() with { CpuTempC = 98 });
        var critical = Assert.Single(_alerts.Summary().Active);
        Assert.Equal(id, critical.EpisodeId);
        Assert.Equal(2, critical.Count);
        Assert.Equal(AlertSeverity.Critica, critical.Severity);
        await TickAsync(Cool() with { CpuTempC = null });
        Assert.Contains(_alerts.Summary().Active, x => x.Key == "sensor");
        await TickAsync(Cool() with { CpuTempC = 88 });
        Assert.Equal(id, Assert.Single(_alerts.Summary().Active).EpisodeId);
        await TickAsync(Cool() with { CpuTempC = null });
        await TickAsync(Cool() with { CpuTempC = 86 });
        Assert.Empty(_alerts.Summary().Active);
        Assert.Contains(_alerts.List(), x => x.DedupeKey == "guardian:thermal-recovered" && x.EpisodeId == id);
        await TickAsync(Cool() with { CpuTempC = 98 });
        Assert.NotEqual(id, Assert.Single(_alerts.Summary().Active).EpisodeId);
        Assert.Equal(2, _alerts.List().Count(x => x.DedupeKey == GuardianKind.ThermalCritical));
        var reopened = new AlertService(new AlertStore(_dir));
        Assert.False(reopened.Summary().Monitoring);
        Assert.Contains(reopened.List(), x => x.DedupeKey == GuardianKind.ThermalCritical && x.EpisodeId == id);
        Assert.Empty(reopened.Summary().Active);
    }

    // ---------------------------------------------------------------------------------------------
    // (a) The active mode is applied when the daemon starts
    // ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task At_start_the_active_modes_profile_is_applied_once()
    {
        // Before 2026-09-24 a restarted daemon applied nothing until the mode CHANGED, so the
        // machine ran on whatever the last writer — or the firmware default — had left.
        _mode.Active = "windows";
        await _worker.StartAsync(CancellationToken.None);

        await Until(() => _state.Last is not null);

        var last = _state.Last!.Value;
        Assert.Equal(TdpOwner.Mode, last.Owner);
        Assert.Equal(ModeProfiles.For("windows"), last.Requested);
        Assert.Single(Writes(TdpOwner.Mode));
    }

    [Fact]
    public async Task At_start_it_yields_to_a_rival_controller()
    {
        _detector.Rival = true;
        await _worker.StartAsync(CancellationToken.None);

        await TickAsync(Cool());

        Assert.Null(_state.Last);
        Assert.Equal(0, _silicon.Writes);
    }

    // ---------------------------------------------------------------------------------------------
    // (b) The 30 s readback reassert runs from the worker's tick
    // ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task A_limit_the_firmware_moved_is_put_back_on_the_next_due_tick_and_not_before()
    {
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        _silicon.Limits = new TdpReadout(25, 30);

        _clock.Advance(TimeSpan.FromSeconds(29));
        await TickAsync(Cool());
        Assert.Empty(Writes(TdpOwner.Reassert));

        _clock.Advance(TimeSpan.FromSeconds(1));
        await TickAsync(Cool());
        await Until(() => Writes(TdpOwner.Reassert).Any());
        Assert.Equal(ModeProfiles.For("windows"), _state.Last!.Value.Requested);
    }

    [Fact]
    public async Task A_limit_that_holds_is_only_read_on_the_due_tick()
    {
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        int writes = _silicon.Writes, reads = _silicon.Reads;

        _clock.Advance(TimeSpan.FromSeconds(30));
        await TickAsync(Cool());
        await Until(() => _silicon.Reads > reads);

        Assert.Equal(writes, _silicon.Writes);
    }

    // ---------------------------------------------------------------------------------------------
    // (c) The manual override survives the guardian
    // ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task Clearing_a_throttle_restores_the_manual_override_not_the_preset()
    {
        // The complaint this fixes: set 20 W by hand, get throttled by a hot spell, come out of it at
        // the `windows` preset (15/20/17) with nothing saying why.
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        var manual = TdpIntent.ManualProfile(20, "windows");
        _intent.SetManual("windows", manual);

        await TickAsync(Cool() with { CpuTempC = 97 });   // at/above critical: the raw reading acts at once
        Assert.Equal(TdpOwner.ThermalGuardian, _state.Last!.Value.Owner);

        _guardian.Configure(_guardian.Config with { Enabled = false });   // clears the throttle next tick
        await TickAsync(Cool());

        var last = _state.Last!.Value;
        Assert.Equal(TdpOwner.Restore, last.Owner);
        Assert.Equal(manual, last.Requested);
    }

    [Fact]
    public async Task A_throttle_never_raises_a_manual_override_that_is_already_lower()
    {
        // The throttle is a ceiling under what is IN FORCE. Built on the preset, a 10 W override met
        // a 12 W throttle floor and went UP to 12 W while the machine was at its critical limit.
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        _intent.SetManual("windows", TdpIntent.ManualProfile(10, "windows"));

        await TickAsync(Cool() with { CpuTempC = 97 });

        var last = _state.Last!.Value;
        Assert.Equal(TdpOwner.ThermalGuardian, last.Owner);
        Assert.True(last.Requested.StapmW <= 10, $"throttle raised STAPM to {last.Requested.StapmW} W");
        Assert.True(last.Requested.FastW <= 10);
    }

    [Fact]
    public async Task A_throttle_alert_says_nothing_was_lowered_when_the_limit_in_force_is_already_under_it()
    {
        // 2026-10-10 on this device: 1,746 alerts of "CPU 91°C — requesting a thermal limit of 24 W"
        // while the user's 12 W held. Read on screen, that is Forge lifting a 12 W handheld to 24 W.
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        _intent.SetManual("windows", TdpIntent.ManualProfile(12, "windows"));

        for (var i = 0; i < 5; i++) await TickAsync(Cool() with { CpuTempC = 91 });

        var alert = Assert.Single(_alertStore.List(), x => x.DedupeKey == GuardianKind.ThermalThrottle);
        Assert.Contains("12 W limit in force", alert.Message);
        Assert.DoesNotContain("requesting", alert.Message);
    }

    [Fact]
    public async Task A_throttle_alert_still_names_the_ceiling_when_it_lowers_the_limit()
    {
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        _intent.SetManual("windows", TdpIntent.ManualProfile(25, "windows"));

        for (var i = 0; i < 5; i++) await TickAsync(Cool() with { CpuTempC = 91 });

        var alert = Assert.Single(_alertStore.List(), x => x.DedupeKey == GuardianKind.ThermalThrottle);
        Assert.Contains("requesting a thermal limit of 23 W", alert.Message);
    }

    [Theory]
    [InlineData(93, AlertSeverity.Aviso)]
    [InlineData(98, AlertSeverity.Critica)]
    public async Task An_unverified_thermal_limit_publishes_a_deduped_alert(int temperature, AlertSeverity severity)
    {
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        _silicon.ThrowOnApply = true;

        await TickAsync(Cool() with { CpuTempC = temperature });

        var last = _state.Last!.Value;
        Assert.Equal(TdpOwner.ThermalGuardian, last.Owner);
        Assert.False(last.Verified);
        var snapshotType = typeof(TdpSnapshot);
        Assert.Equal("unavailable", snapshotType.GetProperty("VerificationStatus")?.GetValue(last));
        Assert.Equal("simulated SMU unavailable", snapshotType.GetProperty("Error")?.GetValue(last));
        var alert = Assert.Single(_alertStore.List(), x => x.DedupeKey == "guardian:control-unverified");
        Assert.Equal(severity, alert.Severity);
        Assert.Contains("not verified", alert.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("simulated SMU unavailable", alert.Message);
        Assert.DoesNotContain("holding", alert.Message, StringComparison.OrdinalIgnoreCase);
        var failed = Assert.Single(_alerts.Summary().Active, x => x.Key == "control");
        Assert.Equal(severity, failed.Severity);
        await TickAsync(Cool() with { CpuTempC = temperature });
        Assert.Contains(failed, _alerts.Summary().Active);
        _silicon.ThrowOnApply = false;
        _intent.SetManual("windows", TdpIntent.ManualProfile(8, "windows"));
        await TickAsync(Cool() with { CpuTempC = temperature });
        Assert.DoesNotContain(_alerts.Summary().Active, x => x.Key == "control");
    }

    [Fact]
    public async Task Failed_control_names_the_lower_requested_limit()
    {
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);
        _intent.SetManual("windows", TdpIntent.ManualProfile(8, "windows"));
        _silicon.ThrowOnApply = true;
        await TickAsync(Cool() with { CpuTempC = 98 });
        var alert = Assert.Single(_alerts.List(), x => x.DedupeKey == "guardian:control-unverified");
        Assert.Contains("8 W", alert.Message);
        Assert.Contains("requestedStapmW=8;", alert.TechnicalData);
    }

    [Fact]
    public async Task Battery_episode_can_overlap_heat_and_survives_missing_readings()
    {
        await _worker.StartAsync(CancellationToken.None);
        var low = Cool() with { CpuTempC = 97, AcConnected = false, BatteryPct = 11 };
        await TickAsync(low);
        var first = Assert.Single(_alerts.Summary().Active, x => x.Key == "battery");
        await TickAsync(low with { BatteryPct = null, AcUnknown = true });
        Assert.Contains(first, _alerts.Summary().Active);
        await TickAsync(low with { BatteryPct = 7 });
        var critical = Assert.Single(_alerts.Summary().Active, x => x.Key == "battery");
        Assert.Equal(first.EpisodeId, critical.EpisodeId);
        Assert.Equal(AlertSeverity.Critica, critical.Severity);
        await TickAsync(low with { AcConnected = true });
        Assert.Equal("thermal", Assert.Single(_alerts.Summary().Active).Key);
        _guardian.Configure(_guardian.Config with { Enabled = false });
        await TickAsync(low);
        Assert.Empty(_alerts.Summary().Active);
    }

    // ---------------------------------------------------------------------------------------------
    // (d) Auto-FPS does not write inside its deadband
    // ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task On_target_the_governor_writes_nothing_tick_after_tick()
    {
        _mode.Active = "gaming";
        _autoFps.Enabled = true;
        _autoFps.TargetFps = 60;
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);

        for (int i = 0; i < 5; i++) await TickAsync(Cool(fps: 60));

        Assert.Empty(Writes(TdpOwner.AutoFps));
        Assert.Equal(ModeProfiles.For("gaming")!.Value.StapmW, _autoFps.CurrentStapm);
    }

    [Fact]
    public async Task Off_target_it_writes_each_step_and_holds_once_on_target()
    {
        _mode.Active = "gaming";
        _autoFps.Enabled = true;
        _autoFps.TargetFps = 60;
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);

        await TickAsync(Cool(fps: 40));
        await Until(() => Writes(TdpOwner.AutoFps).Count() == 1);
        int raised = _state.Last!.Value.Requested.StapmW;
        Assert.True(raised > 25);
        Assert.Equal(raised, _autoFps.CurrentStapm);

        for (int i = 0; i < 3; i++) await TickAsync(Cool(fps: 60));

        Assert.Single(Writes(TdpOwner.AutoFps));
        Assert.Equal(raised, _state.Last!.Value.Requested.StapmW);
    }

    // ---------------------------------------------------------------------------------------------
    // (e) A failed battery query is not an unplug (audit, 2026-09-24)
    // ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task A_failed_battery_query_does_not_switch_the_mode_but_a_real_unplug_still_does()
    {
        // The query's "on battery" fallback is cached for 5 s, and this loop read it as an AC edge:
        // mode to battery, then back to windows, on one WMI glitch — ending any manual override too.
        _powerSource.Update(new(true, null, null));
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);

        await TickAsync(Cool() with { AcConnected = true });
        await TickAsync(Cool() with { AcConnected = false, AcUnknown = true });
        Assert.Equal("windows", _mode.Active);
        await TickAsync(Cool() with { AcConnected = true });
        Assert.Equal("windows", _mode.Active);
        Assert.Single(Writes(TdpOwner.Mode));   // the startup apply, and nothing since

        // The control: the same config does act on an observed unplug.
        await TickAsync(Cool() with { AcConnected = false });
        Assert.Equal("battery", _mode.Active);
    }

    [Fact]
    public async Task A_power_edge_on_the_first_critical_sample_never_writes_the_hotter_preset()
    {
        _mode.Pick("battery");
        _powerSource.Update(new(true, "battery", "gaming"));
        await _worker.StartAsync(CancellationToken.None);
        await TickAsync(Cool() with { AcConnected = false });
        int writes = _silicon.Writes;

        await TickAsync(Cool() with { AcConnected = true, CpuTempC = 99 });

        Assert.Equal("gaming", _mode.Active);
        Assert.Equal(writes + 1, _silicon.Writes);
        Assert.Equal(TdpOwner.ThermalGuardian, _state.Last!.Value.Owner);
        Assert.True(_state.Last.Value.Requested.StapmW <= _guardian.Config.ThrottleFloorW);
        Assert.True(_state.Last.Value.Requested.StapmW <= ModeProfiles.For("battery")!.Value.StapmW);
        await TickAsync(Cool() with { AcConnected = true, CpuTempC = 99 });
        Assert.Equal(writes + 1, _silicon.Writes);

        _guardian.Configure(_guardian.Config with { Enabled = false });
        await TickAsync(Cool() with { AcConnected = true });
        Assert.Equal(TdpOwner.Restore, _state.Last!.Value.Owner);
        Assert.Equal(ModeProfiles.For("gaming"), _state.Last.Value.Requested);
    }

    [Fact]
    public async Task A_transition_yielding_to_a_rival_does_not_reassert_the_old_manual_limit()
    {
        _mode.Pick("windows");
        _powerSource.Update(new(true, "battery", "gaming"));
        await _worker.StartAsync(CancellationToken.None);
        await TickAsync(Cool() with { AcConnected = true });
        _intent.SetManual("windows", TdpIntent.ManualProfile(17, "windows"));
        _detector.Rival = true;
        await TickAsync(Cool() with { AcConnected = false });
        Assert.True(_state.Ownership.Stale);
        Assert.Equal("battery", _mode.Active);
        Assert.Null(_intent.Manual("windows"));
        Assert.Empty(Writes("power-source"));

        _detector.Rival = false;
        _clock.Advance(TimeSpan.FromSeconds(30));
        await TickAsync(Cool() with { AcConnected = false });
        Assert.False(_state.Ownership.Stale);
        Assert.Equal(TdpOwner.Reassert, _state.Last!.Value.Owner);
        Assert.Equal(ModeProfiles.For("battery"), _state.Last.Value.Requested);
    }

    [Fact]
    public async Task A_power_transition_can_reapply_the_same_preset_over_a_temporary_manual_override()
    {
        _mode.Pick("windows");
        _powerSource.Update(new(true, null, null));
        await _worker.StartAsync(CancellationToken.None);
        await TickAsync(Cool() with { AcConnected = false });
        _intent.SetManual("windows", TdpIntent.ManualProfile(10, "windows"));
        await TickAsync(Cool() with { AcConnected = false });
        Assert.NotNull(_intent.Manual("windows"));
        await TickAsync(Cool() with { AcConnected = true });
        Assert.Null(_intent.Manual("windows"));
        Assert.Equal(ModeProfiles.For("windows"), _state.Last!.Value.Requested);
        Assert.Equal("power-source", _state.Last.Value.Owner);
        Assert.True(_state.Last.Value.Verified);
    }

    [Fact]
    public async Task A_manual_pick_holds_until_an_explicitly_configured_power_transition()
    {
        _mode.Pick("gaming");
        await _worker.StartAsync(CancellationToken.None);
        await Until(() => _state.Last is not null);

        await TickAsync(Cool() with { AcConnected = true });
        await TickAsync(Cool() with { AcConnected = false });

        Assert.Equal("gaming", _mode.Active);
        Assert.True(_mode.ChosenByUser);
        Assert.Single(Writes(TdpOwner.Mode));   // the startup apply, and nothing since

        _powerSource.Update(new(true, null, null));
        await TickAsync(Cool() with { AcConnected = false });
        Assert.Equal("gaming", _mode.Active);
        await TickAsync(Cool() with { AcConnected = true });
        Assert.Equal("windows", _mode.Active);
        await TickAsync(Cool() with { AcConnected = false });
        Assert.Equal("battery", _mode.Active);
        Assert.False(_mode.Auto);
        Assert.Single(Writes(TdpOwner.Mode));
        Assert.Equal(2, Writes("power-source").Count());
    }

    private sealed class NullSuspender : IProcessSuspender
    {
        public void Suspend(int pid) { }
        public void Resume(int pid) { }
    }

    private sealed class MemoryChargeGuardStore : IChargeGuardStore
    {
        private ChargeGuardState _state = new();
        public ChargeGuardState Read() => _state;
        public void Write(ChargeGuardState state) => _state = state;
    }
}
