// GPD Forge — re-applies fan and power limits automatically when the machine wakes up.
// GPL-3.0-or-later.
//
// This is the piece that turns POST /standby/restore from a button into a behaviour. See
// ResumeDetector.cs for why the resume is detected from clock divergence rather than from a power
// broadcast: a Windows Service has no message pump, and WM_POWERBROADCAST would mean hosting a
// hidden window purely to be told something two clock reads already prove.
//
// The poll is deliberately faster than StandbyDrainWorker's. That one samples once a minute because
// the resolution that matters to a drain figure is the length of the sleep; here the resolution that
// matters is how long the machine runs with an uninitialized EC after waking, and a minute of hot
// and silent is the whole failure this is meant to prevent.
using GpdForge.Api;
using GpdForge.Profiles;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace GpdForge.Standby;

public sealed class ResumeRestoreWorker(
    IStandbyService standby,
    ModeState mode,
    IUnbiasedClock? clock = null,
    ILogger<ResumeRestoreWorker>? logger = null,
    TimeSpan? interval = null,
    Func<DateTimeOffset>? now = null,
    TdpIntent? intent = null,
    GpdForge.Gpu.GpuClockService? gpuClock = null) : BackgroundService
{
    private static readonly TimeSpan DefaultInterval = TimeSpan.FromSeconds(5);

    private readonly IUnbiasedClock _clock = clock ?? new Win32UnbiasedClock();
    private readonly TimeSpan _interval = interval ?? DefaultInterval;
    private readonly Func<DateTimeOffset> _now = now ?? (() => DateTimeOffset.UtcNow);
    private readonly ResumeDetector _detector = new();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                var unbiased = _clock.Read();
                if (unbiased is null)
                {
                    // Without a sleep-excluding clock a suspend is unprovable, and polling on would
                    // burn a syscall every five seconds forever to learn nothing. Say so once and
                    // stop: the manual POST /standby/restore still works.
                    logger?.LogWarning(
                        "Automatic resume restore is off: QueryUnbiasedInterruptTime is unavailable, " +
                        "so a suspend cannot be detected. POST /standby/restore still works.");
                    return;
                }

                var slept = _detector.Observe(_now(), unbiased.Value);
                if (slept is not null)
                {
                    try { await RestoreAsync(slept.Value, stoppingToken); }
                    catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
                    {
                        logger?.LogWarning(ex, "Resume restore failed. Monitoring subsequent wakes.");
                    }
                }

                await Task.Delay(_interval, stoppingToken);
            }
        }
        catch (OperationCanceledException) { /* shutting down */ }
        catch (Exception ex)
        {
            // Same rule as the drain sampler: a dead worker costs its own feature, never the service.
            logger?.LogWarning(ex, "Automatic resume restore stopped.");
        }
    }

    private async Task RestoreAsync(TimeSpan slept, CancellationToken ct)
    {
        logger?.LogInformation(
            "Resume detected after {Minutes} min suspended; re-applying fan and power limits for mode {Mode}.",
            Math.Round(slept.TotalMinutes, 1), mode.Active);

        // RestoreAsync never throws and reports per step whether the write actually reached
        // hardware, so the log below is the outcome, not the intention.
        // What the user had before the suspend: a manual override set in this mode, else the preset.
        // Optional only so a test can leave it out; the daemon always registers one.
        var profile = intent is not null ? intent.Resolve(mode.Active) : ModeProfiles.For(mode.Active);
        var outcome = await standby.RestoreAsync(profile, ct);

        foreach (var step in outcome.Steps)
        {
            if (step.Restored) logger?.LogInformation("Resume restore [{Step}]: {Detail}", step.Name, step.Detail);
            else logger?.LogWarning("Resume restore [{Step}] did not restore: {Detail}", step.Name, step.Detail);
        }

        // A fixed GPU clock is re-sent: whether a suspend drops it is not known, and the screen must not
        // say "fixed" over a clock that is automatic again (core/Gpu/GpuClock.cs).
        if (gpuClock?.Forced is { } forced)
        {
            if (await gpuClock.ReapplyAsync(ct)) logger?.LogInformation("Resume restore [gpu-clock]: {Mhz} MHz re-applied", forced.Mhz);
            else logger?.LogWarning("Resume restore [gpu-clock] did not re-apply {Mhz} MHz", forced.Mhz);
        }
    }
}
