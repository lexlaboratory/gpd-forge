// GPL-3.0-or-later
using GpdForge.Api;
using GpdForge.Fan;
using GpdForge.Telemetry;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace GpdForge.Core.Tests;

public sealed class FanPublicationTests
{
    private static readonly CustomFanCurve Curve = new(20, 40, 60, 85, 95);
    private static readonly FanPreference Original = new("Custom", 128, Curve);
    private static readonly FanRequest Edit = new("Custom", null, Curve with { P70 = 75 });

    private sealed class SimulatedFan : IGpdFanController
    {
        public bool Available => true;
        public bool IsManual => true;
        public int? LastDuty { get; private set; }
        public Action? OnRead { get; set; }
        public int? ReadDuty() { OnRead?.Invoke(); return LastDuty; }
        public bool SetManualDuty(int duty) { LastDuty = duty; return true; }
        public void SetAuto() => LastDuty = null;
        public void Dispose() {}
    }

    private static FanWorker Worker(FanState state, SimulatedFan fan, FanControlState status, int temperature) =>
        new(new FixedTelemetrySource(TelemetrySnapshot.Unmeasured with { CpuTempC = temperature }),
            state, fan, NullLogger<FanWorker>.Instance, controlState: status);

    [Fact]
    public async Task A_stalled_disk_never_delays_emergency_cooling()
    {
        var state = new FanState(Original);
        var status = new FanControlState();
        using var fan = new SimulatedFan();
        using var worker = Worker(state, fan, status, 96);
        using var release = new ManualResetEventSlim();
        var writing = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var save = Task.Run(() => state.Save(Edit, _ =>
        {
            writing.SetResult();
            if (!release.Wait(TimeSpan.FromSeconds(10))) throw new TimeoutException();
        }, new FanOverride(), status));
        try
        {
            await writing.Task.WaitAsync(TimeSpan.FromSeconds(4));
            await Task.Run(worker.Tick).WaitAsync(TimeSpan.FromSeconds(2));
            Assert.Equal(255, fan.LastDuty);
            Assert.Same(Original, state.Snapshot);
        }
        finally { release.Set(); await save; }
        Assert.Equal(Edit.Curve, state.Snapshot.Curve);
    }

    [Fact]
    public void Failed_save_keeps_both_the_active_curve_and_its_verification()
    {
        var state = new FanState(Original);
        var status = new FanControlState();
        using var fan = new SimulatedFan();
        using var worker = Worker(state, fan, status, 70);
        worker.Tick();
        var before = state.Read(status);
        Assert.True(before.Status.Verified);
        Assert.Throws<IOException>(() => state.Save(Edit, _ => throw new IOException(), new FanOverride(), status));
        Assert.Equal(before, state.Read(status));
    }

    [Fact]
    public void A_previous_curve_cannot_verify_its_replacement_or_an_ABA_change()
    {
        var state = new FanState(Original);
        var status = new FanControlState();
        var game = new FanOverride();
        using var fan = new SimulatedFan();
        using var worker = Worker(state, fan, status, 70);
        fan.OnRead = () =>
        {
            fan.OnRead = null;
            state.Save(Edit, _ => {}, game, status);
            state.Save(Edit with { Curve = Curve }, _ => {}, game, status);
        };
        worker.Tick();
        Assert.Null(status.Snapshot.Verified);
        Assert.Null(status.Snapshot.RequestedDuty);
        worker.Tick();
        Assert.True(status.Snapshot.Verified);
    }
}
