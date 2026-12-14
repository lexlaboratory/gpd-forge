// GPL-3.0-or-later
using GpdForge.Profiles;
using GpdForge.Telemetry;
using Xunit;

namespace GpdForge.Core.Tests;

public class ResilienceTests
{
    [Fact]
    public void Corrupt_mode_recovers_last_intact_previous_generation()
    {
        var dir = Directory.CreateTempSubdirectory();
        try
        {
            var store = new ModeStore(dir.FullName);
            store.Write("battery", true, false);
            store.Write("gaming", true, false);
            File.WriteAllText(Path.Combine(dir.FullName, "mode.json"), "{");
            Assert.Equal(new ModeStore.Entry("battery", true, false), store.ReadEntry());
            Assert.Equal("battery", new ModeStore(dir.FullName).Read());
            Assert.Single(dir.EnumerateFiles("mode.json.corrupt-*"));
        }
        finally { dir.Delete(true); }
    }

    [Fact]
    public async Task A_blocked_fan_is_detected_even_while_control_and_telemetry_stay_fresh()
    {
        var clock = new ManualTimeProvider();
        var sampler = new TelemetrySampler(new CountingTelemetryReader(), time: clock);
        using var watcher = new ServiceWatchdog(sampler, clock: clock, monitorFan: true);
        await sampler.SampleOnceAsync(default);
        watcher.CompletedTick();
        Assert.Equal("starting", watcher.Inspect().State);
        watcher.CompletedFanTick();
        Assert.Equal("ready", watcher.Inspect().State);
        clock.Advance(TimeSpan.FromSeconds(6));
        await sampler.SampleOnceAsync(default);
        watcher.CompletedTick();
        var stalled = watcher.Inspect();
        Assert.False(stalled.Healthy);
        Assert.Equal("fan-stalled", stalled.State);
        Assert.Equal(6000L, stalled.FanAgeMs);
        watcher.CompletedFanTick();
        Assert.Equal("ready", watcher.Inspect().State);
    }

    private sealed class FailedSensor : IHardwareSensors
    {
        public bool TryRead(out HwSample sample) => throw new IOException("sensor disconnected");
        public void Dispose() {}
    }

    [Fact]
    public async Task Sensor_exception_preserves_independent_data()
    {
        using var reader = new WmiTelemetryService(new FailedSensor(), wmi: new FakeWmiQueries());
        var sample = await reader.ReadAsync(default);
        Assert.Equal(50, sample.CpuTempC);
        Assert.Null(sample.PackageW);
    }

    [Fact]
    public async Task Health_distinguishes_hung_sampling_from_hung_control_and_recovers()
    {
        var clock = new ManualTimeProvider();
        var sampler = new TelemetrySampler(new CountingTelemetryReader(), time: clock);
        using var watchdog = new ServiceWatchdog(sampler, clock: clock);
        Assert.Equal("starting", watchdog.Inspect().State);
        clock.Advance(TimeSpan.FromSeconds(6));
        Assert.False(watchdog.Inspect().Healthy);
        Assert.Equal("sampler-stalled", watchdog.Inspect().State);
        clock.Advance(TimeSpan.FromSeconds(10));
        await sampler.SampleOnceAsync(default);
        Assert.Equal("control-stalled", watchdog.Inspect().State);
        watchdog.CompletedTick();
        Assert.Equal("ready", watchdog.Inspect().State);
        clock.Advance(TimeSpan.FromSeconds(15));
        await sampler.SampleOnceAsync(default);
        Assert.Equal("control-stalled", watchdog.Inspect().State);
        watchdog.CompletedTick();
        Assert.True(watchdog.Inspect().Healthy);
    }

    [Theory]
    [InlineData(true, null, "1", false)]
    [InlineData(true, "0", "1", false)]
    [InlineData(true, "1", null, false)]
    [InlineData(true, "1", "0", false)]
    [InlineData(true, "1", "1", true)]
    [InlineData(false, "1", null, true)]
    [InlineData(false, null, null, false)]
    public void Gpu_temperature_requires_explicit_permission_in_addition_to_the_hardware_gate(
        bool gpu, string? hardware, string? temperature, bool expected) =>
        Assert.Equal(expected, SensorHost.Permitted(gpu, hardware, temperature));

    private sealed class Channel(Func<Task<HwSample>> read) : ISensorChannel
    {
        public bool Closed { get; private set; }
        public Task<HwSample> ReadAsync() => read();
        public void Dispose() => Closed = true;
    }

    private static readonly HwSample Healthy = new(18, 65, 77, 1700);

    [Fact]
    public async Task A_hung_host_has_one_deadline_then_a_cooldown_before_replacement()
    {
        var clock = new ManualTimeProvider();
        var blocked = new TaskCompletionSource<HwSample>(TaskCreationOptions.RunContinuationsAsynchronously);
        var old = new Channel(() => blocked.Task);
        var next = new Channel(() => Task.FromResult(Healthy));
        int launches = 0;
        using var host = new SensorSupervisor(() => ++launches == 1 ? old : next, clock,
            TimeSpan.FromMilliseconds(30), TimeSpan.FromSeconds(10));
        Assert.Equal(default, await host.PollAsync());
        Assert.True(old.Closed);
        blocked.SetResult(Healthy);
        Assert.Equal(default, await host.PollAsync());
        Assert.Equal(1, launches);
        clock.Advance(TimeSpan.FromSeconds(11));
        Assert.Equal(Healthy, await host.PollAsync());
        Assert.Equal(2, launches);
        host.Dispose();
        Assert.True(next.Closed);
        Assert.Equal(default, await host.PollAsync());
    }

    [Fact]
    public void Gpu_is_separate_and_discards_pre_suspend_samples()
    {
        var clock = new ManualTimeProvider();
        SensorSupervisor Host() => new(() => new Channel(() => Task.FromResult(Healthy)),
            clock, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2));
        using var reader = new IsolatedHardwareSensors(Host(), Host(), clock);
        Assert.True(reader.TryRead(out var first));
        Assert.Equal(0, first.GpuTempC);
        Assert.True(reader.TryRead(out var later));
        Assert.Equal(Healthy, later);
        clock.AdvanceWallOnly(TimeSpan.FromHours(8));
        Assert.True(reader.TryRead(out var woke));
        Assert.Equal(first, woke);
        using var cpu = new IsolatedHardwareSensors(Host(), null, clock);
        Assert.True(cpu.TryRead(out var plain));
        Assert.Equal(first, plain);
    }

    [Fact]
    public void Gpu_exception_never_removes_cpu_temperature()
    {
        var clock = new ManualTimeProvider();
        SensorSupervisor Host(Func<Task<HwSample>> f) => new(() => new Channel(f), clock,
            TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2));
        using var reader = new IsolatedHardwareSensors(Host(() => Task.FromResult(Healthy)),
            Host(() => throw new EndOfStreamException()), clock);
        Assert.True(reader.TryRead(out var first));
        Assert.True(reader.TryRead(out var second));
        Assert.Equal(Healthy with { GpuTempC = 0 }, first);
        Assert.Equal(first, second);
    }

    [Fact]
    public void Sensor_protocol_exits_on_eof_and_ignores_other_commands()
    {
        var output = new StringWriter();
        SensorHost.Serve(new StringReader("sample\nsample\n"), output, () => Healthy);
        var lines = output.ToString().Split(Environment.NewLine, StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        Assert.Equal(Healthy, System.Text.Json.JsonSerializer.Deserialize<HwSample>(lines[0]));
        SensorHost.Serve(new StringReader("write\n"), output, () => throw new InvalidOperationException());
        var cpu = SensorHost.StartInfo("dotnet.exe", false);
        Assert.True(cpu.CreateNoWindow && cpu.RedirectStandardInput && cpu.RedirectStandardOutput);
        Assert.False(cpu.UseShellExecute);
        Assert.Equal(3, cpu.ArgumentList.Count);
        Assert.Equal("cpu", cpu.ArgumentList.Last());
        Assert.Equal(new[] { "--sensor-host", "gpu" }, SensorHost.StartInfo("GpdForge.Service.exe", true).ArgumentList);
    }
}
