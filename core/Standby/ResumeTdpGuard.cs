// GPL-3.0-or-later
using GpdForge.Api;
using GpdForge.Battery;
using GpdForge.Guardian;
using GpdForge.Profiles;
using GpdForge.Tdp;
using GpdForge.Tuner;

namespace GpdForge.Standby;

// Both HTTP restores and automatic wake restoration pass through the same serialized writer.
// Capture BEFORE the fan step, then check again under the TDP gate after any queued writes.
public sealed class ResumeTdpGuard(SerializedTdpController tdp, TdpState state, ModeState mode,
    TdpIntent intent, GuardianService guardian, ChargeGuardService charge,
    TunerState tuner, IPowerControllerDetector detector)
{
    public long Generation => state.Generation;

    public Task<TdpApplyResult?> ApplyAsync(long generation, TdpProfile profile, CancellationToken ct) =>
        tdp.ApplyIfAsync(() => StillWanted(generation, profile), profile, TdpOwner.ResumeRestore, ct);

    private bool StillWanted(long generation, TdpProfile profile)
    {
        var current = state.Ownership;
        if (current.Generation != generation || current.Stale || current.Writing) return false;
        if (current.Last is { } last && (last.Owner is TdpOwner.Panic or TdpOwner.ThermalGuardian
            or TdpOwner.ChargeGuard or TdpOwner.Tuner or TdpOwner.AutoFps ||
            (last.Owner == TdpOwner.Reassert && last.Requested != profile))) return false;
        if (charge.Config is { Enabled: true, CoolWhileCharging: true } && charge.State.EpisodeStartedUtc.HasValue)
            return false;
        return !detector.OthersRunning(out _) && !guardian.Throttling && !tuner.Running &&
            intent.Resolve(mode.Active) == profile && state.Generation == generation;
    }
}
