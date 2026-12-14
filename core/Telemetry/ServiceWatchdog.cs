// GPL-3.0-or-later
namespace GpdForge.Telemetry;

// Independent of both loops. It is possible for HTTP and telemetry to be healthy while a
// controller is blocked, and unsafe to start a second writer while the first is in a driver.
public sealed class ServiceWatchdog(ITelemetrySource source, ILogger<ServiceWatchdog>? logger = null,
    TimeProvider? clock = null, bool monitorFan = false) : BackgroundService
{
    private readonly TimeProvider _time = clock ?? TimeProvider.System;
    private readonly long _start = (clock ?? TimeProvider.System).GetTimestamp();
    private long _completed = (clock ?? TimeProvider.System).GetTimestamp();
    private int _ready;
    private long _fanCompleted = (clock ?? TimeProvider.System).GetTimestamp();
    private int _fanReady;

    public void CompletedFanTick()
    {
        Interlocked.Exchange(ref _fanCompleted, _time.GetTimestamp());
        Volatile.Write(ref _fanReady, 1);
    }

    public void CompletedTick()
    {
        Interlocked.Exchange(ref _completed, _time.GetTimestamp());
        Volatile.Write(ref _ready, 1);
    }

    public sealed record Status(string State, long? SampleAgeMs, long? ControlAgeMs, long? FanAgeMs = null)
    {
        public bool Healthy => State is "starting" or "ready";
    }

    public Status Inspect()
    {
        var latest = source.Latest;
        long? sample = latest.AgeMs(_time.GetUtcNow());
        bool started = Volatile.Read(ref _ready) == 1;
        long control = (long)_time.GetElapsedTime(Interlocked.Read(ref _completed)).TotalMilliseconds;
        bool fanStarted = Volatile.Read(ref _fanReady) == 1;
        long fan = (long)_time.GetElapsedTime(Interlocked.Read(ref _fanCompleted)).TotalMilliseconds;
        long uptime = (long)_time.GetElapsedTime(_start).TotalMilliseconds;
        string state = (sample ?? uptime) >= 6000 ? "sampler-stalled"
            : control >= 15000 ? "control-stalled"
            : monitorFan && fan >= 6000 ? "fan-stalled"
            : sample is null || !started || (monitorFan && !fanStarted) ? "starting" : "ready";
        return new(state, sample, started ? control : null, monitorFan && fanStarted ? fan : null);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        string last = "starting";
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            Status current = Inspect();
            if (last == current.State) continue;
            if (current.Healthy) logger?.LogInformation("Control and sampling status: {State}", current.State);
            else logger?.LogWarning("Service watchdog: {State}", current.State);
            last = current.State;
        }
    }
}
