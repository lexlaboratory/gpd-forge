// GPL-3.0-or-later
using GpdForge.Api;
using GpdForge.Battery;
using GpdForge.Guardian;
using GpdForge.Profiles;
using GpdForge.Standby;
using GpdForge.Tdp;
using GpdForge.Telemetry;
using GpdForge.Tuner;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class ResumeTdpGuardTests
{
    private sealed class Store : IChargeGuardStore
    {
        public ChargeGuardState Read() => default;
        public void Write(ChargeGuardState state) { }
    }

    private sealed class Recorder : ITdpController
    {
        public int Calls { get; private set; }
        public Task<TdpApplyResult> ApplyAsync(TdpProfile profile, string owner, CancellationToken ct)
        {
            Calls++;
            return Task.FromResult(new TdpApplyResult(profile, new TdpReadout(profile.StapmW, profile.FastW), true, 1));
        }
    }

    private readonly Recorder _recorder = new();
    private readonly TdpState _state = new();
    private readonly ModeState _mode = new();
    private readonly TdpIntent _intent = new();
    private readonly GuardianService _guardian = new();
    private readonly ChargeGuardService _charge = new(new Store());
    private readonly SwitchableDetector _rival = new();
    private readonly SerializedTdpController _controller;
    private readonly ResumeTdpGuard _guard;
    private readonly TdpProfile _profile = new(20, 20, 20, 90);
    private readonly TelemetrySnapshot _hot = new(99, 0, 0, 0, 0, 0, 0, 0, 99, 0, true, true);

    public ResumeTdpGuardTests()
    {
        _controller = new SerializedTdpController(_recorder, _state);
        _intent.SetManual(_mode.Active, _profile);
        _guard = new ResumeTdpGuard(_controller, _state, _mode, _intent, _guardian, _charge, new TunerState(), _rival);
    }

    [Fact]
    public async Task A_valid_restore_runs_once_but_a_newer_generation_wins()
    {
        var generation = _guard.Generation;
        Assert.NotNull(await _guard.ApplyAsync(generation, _profile, default));
        Assert.Null(await _guard.ApplyAsync(generation, _profile, default));
        _rival.Rival = true;
        Assert.Null(await _guard.ApplyAsync(_guard.Generation, _profile, default));
        _rival.Rival = false;
        _state.MarkStale();
        Assert.Null(await _guard.ApplyAsync(_guard.Generation, _profile, default));
        Assert.Equal(1, _recorder.Calls);
    }

    [Theory]
    [InlineData("guardian")]
    [InlineData("charge")]
    [InlineData("manual")]
    [InlineData("writer")]
    public async Task Recheck_ownership_inside_the_gate(string interruption)
    {
        var lease = await _controller.AcquireIfUnchangedAsync(_guard.Generation, default);
        Assert.NotNull(lease);
        var queued = _guard.ApplyAsync(_guard.Generation, _profile, default);
        Assert.False(queued.IsCompleted);
        switch (interruption)
        {
            case "guardian": _guardian.Observe(_hot); break;
            case "charge":
                _charge.Configure(new ChargeGuardConfig(CoolWhileCharging: true));
                _charge.Observe(_hot, DateTimeOffset.UtcNow);
                break;
            case "manual": _intent.SetManual(_mode.Active, _profile with { StapmW = 13 }); break;
            case "writer": await lease.ApplyAsync(_profile, TdpOwner.Manual, default); break;
        }
        lease.Dispose();
        Assert.Null(await queued);
        Assert.Equal(interruption == "writer" ? 1 : 0, _recorder.Calls);
    }

    [Theory]
    [InlineData(TdpOwner.ThermalGuardian)]
    [InlineData(TdpOwner.Panic)]
    [InlineData(TdpOwner.ChargeGuard)]
    [InlineData(TdpOwner.Reassert)]
    [InlineData(TdpOwner.Tuner)]
    public async Task Temporary_limit_is_not_replaced_by_the_pre_sleep_intent(string owner)
    {
        _state.Record(new TdpSnapshot(new(8, 8, 8, 90), default, true, 1, owner, "fake", DateTimeOffset.UtcNow));
        Assert.Null(await _guard.ApplyAsync(_guard.Generation, _profile, default));
        Assert.Equal(0, _recorder.Calls);
    }
}
